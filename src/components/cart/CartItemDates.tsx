"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useAction, useConvex, useQueries, type RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@cvx/_generated/api";
import type { Id } from "@cvx/_generated/dataModel";
import { addDaysIso, rentalDayMs as dayMs, isCalendarDate } from "@/lib/dates";
import { rentalTitle } from "@/lib/rentalPresentation";
import { isRentalDayCount, rentalPricingDays } from "../../../shared/rentalDuration";
import { MAX_RENTAL_DATE_SPAN_DAYS, validNewRentalDateRange } from "../../../shared/newRentalDates";
import { validBasketClocks } from "../../../shared/checkoutTimeSelection";
import { londonDateKey } from "../../../shared/sameDayRentalFee";
import { cartReplacementSnapshot } from "../../../shared/cartReplacementSet";
import { type CartItem, useCart } from "./CartProvider";
import { stockDisplayState } from "@/lib/stockDisplayState";
import { CHECKOUT_READ_TIMEOUT_MS, withCheckoutReadDeadline } from "@/lib/withCheckoutReadDeadline";
import { RENTAL_DRAFT_RELEASE_READY } from "../../../shared/rentalAgreementRelease";
import { useAccount } from "@/components/account/AccountProvider";
import { checkoutPaymentFingerprint } from "@/lib/checkoutResume";
import { quoteWhileRentalCheckoutEnabled } from "../../../shared/checkoutQuoteGate";
import { checkoutQuoteError } from "../../../shared/checkoutQuoteError";
import { accessoryOfferRecovery, type AccessoryOfferRecovery } from "../../../shared/checkoutAccessoryOffer";
import { CheckoutAccessoryRecovery } from "../checkout/CheckoutAccessoryRecovery";
import { useRentalPickupClockHour } from "./useLondonRentalDay";
import { ClosedDayNotice } from "@/components/HolidayHours";

function dateEditQuoteLines(items: CartItem[], key: string, start: string, end: string, now: number) {
  const today = londonDateKey(now);
  return items.flatMap(line => {
    const editing = line.key === key;
    const { pickupExpired, pickupTime, returnTime } = validBasketClocks(line, now);
    if (!editing && (line.start < today || pickupExpired)) return [];
    const nextMorningReturn = editing && line.end === line.start && start === line.start && isCalendarDate(end) && end === addDaysIso(line.start, 1);
    const keepTimes = !editing || (start === line.start && end === line.end) || nextMorningReturn;
    return [{
      key: line.key,
      listingId: line.listingId as Id<"listings">,
      title: line.title,
      start: dayMs(editing ? start : line.start),
      end: dayMs(editing ? end : line.end),
      pickupTime: keepTimes ? pickupTime : undefined,
      returnTime: keepTimes ? returnTime : undefined,
      siblingClocksNeedReview: !editing && (pickupTime !== line.pickupTime || returnTime !== line.returnTime),
      qty: 1,
      total: line.total,
      deposit: line.deposit,
      offerType: line.offerType,
    }];
  });
}

function dateEditStockLines(lines: ReturnType<typeof dateEditQuoteLines>) {
  return lines.map(({ listingId, start, end, pickupTime, returnTime }) =>
    ({ listingId, start, end, pickupTime, returnTime }));
}

export function CartItemDates({ item, quoteEnabled = false }: { item: CartItem; quoteEnabled?: boolean }) {
  const cart = useCart(), convex = useConvex(), priceQuote = useAction(api.checkout.priceQuote), refreshStock = useAction(api.sync.refreshCartStock);
  const account = useAccount();
  const id = useId();
  const [open, setOpen] = useState(false), [start, setStart] = useState(item.start), [end, setEnd] = useState(item.end);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const [accessoryRecovery, setAccessoryRecovery] = useState<AccessoryOfferRecovery | null>(null);
  const [refreshing, setRefreshing] = useState(false), [refreshError, setRefreshError] = useState<string | null>(null);
  const [restartSubscription, setRestartSubscription] = useState(false);
  const [timedOutRequest, setTimedOutRequest] = useState<RequestForQueries | null>(null);
  const quoteEnabledRef = useRef(quoteEnabled);
  quoteEnabledRef.current = quoteEnabled;
  const pickupClockHour = useRentalPickupClockHour();
  const today = londonDateKey(pickupClockHour);
  const ukDate = (value: string) => isCalendarDate(value)
    ? new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }).format(new Date(`${value}T00:00:00Z`))
    : "Choose date";
  const validDates = isCalendarDate(start) && isCalendarDate(end) && start >= today && end >= start;
  const valid = validDates && validNewRentalDateRange(dayMs(start), dayMs(end));
  const latestReturn = isCalendarDate(start) ? addDaysIso(start, MAX_RENTAL_DATE_SPAN_DAYS) : undefined;
  const minimumDays = item.minimumRentalDays ?? 1;
  const validMinimum = isRentalDayCount(minimumDays) && minimumDays <= MAX_RENTAL_DATE_SPAN_DAYS + 1;
  const earliestReturn = (validMinimum && isCalendarDate(start)) ? addDaysIso(start, minimumDays - 1) : today;
  const previewClocks = validBasketClocks(item, Date.now());
  const keepPreviewTimes = (start === item.start && end === item.end) || (item.end === item.start && start === item.start && isCalendarDate(end) && end === addDaysIso(item.start, 1));
  const rentalDays = valid ? rentalPricingDays(dayMs(start), dayMs(end), keepPreviewTimes ? previewClocks.pickupTime : undefined, keepPreviewTimes ? previewClocks.returnTime : undefined) : 0;
  const meetsMinimum = validMinimum && rentalDays >= minimumDays;
  const quoteLines = useMemo(() => dateEditQuoteLines(cart.items, item.key, start, end, Date.now()),
    [cart.items, item.key, start, end, pickupClockHour]);
  const prospective = useMemo(() => dateEditStockLines(quoteLines), [quoteLines]);
  const itemIndex = quoteLines.findIndex(line => line.key === item.key);
  const remainingExpiredDates = quoteLines.length < cart.items.length;
  const remainingInvalidTimes = quoteLines.some(line => line.siblingClocksNeedReview);
  const canCheck = RENTAL_DRAFT_RELEASE_READY && quoteEnabled && open && valid && meetsMinimum && itemIndex >= 0;
  const stockRequestItems = canCheck && !restartSubscription ? prospective : null;
  const requests = useMemo((): RequestForQueries => {
    if (!stockRequestItems) return {};
    return { fit: { query: api.availability.forCartLines, args: { items: stockRequestItems } } };
  }, [stockRequestItems]);
  const result: FunctionReturnType<typeof api.availability.forCartLines> | Error | undefined = useQueries(requests).fit;
  const lookupFailed = result instanceof Error || result === undefined && timedOutRequest === requests;
  const fit = result instanceof Error ? undefined : result;
  const stockState = stockDisplayState(itemIndex < 0 ? undefined : fit?.lines[itemIndex]);

  useEffect(() => {
    if (restartSubscription) setRestartSubscription(false);
  }, [restartSubscription]);
  useEffect(() => {
    if (!stockRequestItems || result !== undefined) return;
    const timer = setTimeout(() => setTimedOutRequest(requests), CHECKOUT_READ_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [requests, result, stockRequestItems]);

  async function retryAvailability() {
    if (!canCheck || refreshing || restartSubscription) return;
    setRefreshError(null);
    if (lookupFailed) {
      setRestartSubscription(true);
      return;
    }
    setRefreshing(true);
    try {
      await withCheckoutReadDeadline(refreshStock({ items: prospective }));
    } catch {
      setRefreshError("Couldn’t check stock. Try again.");
    } finally {
      setRefreshing(false);
    }
  }

  async function save() {
    if (!quoteEnabled) {
      setError("Checkout is temporarily paused. Your basket has not changed.");
      return;
    }
    if (!canCheck || busy || stockState !== "available") return;
    setBusy(true); setError(null); setAccessoryRecovery(null);
    try {
      if (itemIndex < 0) throw Error("This item is no longer in your basket.");
      const expectedBasket = cartReplacementSnapshot(cart.items);
      if (!cart.checkoutScope) throw Error("Your account is still loading. Please try again.");
      const expectedPricing = checkoutPaymentFingerprint(cart.items, cart.membership, cart.promo, cart.checkoutScope);
      const currentLines = dateEditQuoteLines(cart.items, item.key, start, end, Date.now());
      const currentIndex = currentLines.findIndex(line => line.key === item.key);
      if (currentIndex < 0) throw Error("This item is no longer in your basket.");
      const needsMoreDates = currentLines.length !== cart.items.length;
      const needsMoreTimes = currentLines.some(line => line.siblingClocksNeedReview);
      const partialRepair = needsMoreDates || needsMoreTimes;
      const checked = await withCheckoutReadDeadline(convex.query(api.availability.forCartLines, { items: dateEditStockLines(currentLines) })).catch(() => null);
      const checkedItem = checked?.lines[currentIndex];
      const checkedState = stockDisplayState(checkedItem);
      if (checkedState === "unknown" || checkedState === "checking") throw Error("Couldn’t confirm stock. Retry the availability check.");
      if (checkedState !== "available") throw Error("This item isn't available with your kit on those dates. Try another date range.");
      const { pickupTime, returnTime } = currentLines[currentIndex];
      // Check the edited dates and get a base estimate while other expired rows still need repair.
      // Keep every stored row and offer so the complete basket can be repriced once eligible.
      const quotedLines = currentLines.map(({ key: _key, siblingClocksNeedReview: _review, ...line }) =>
        partialRepair ? { ...line, offerType: undefined } : line);
      const quote = await withCheckoutReadDeadline(quoteWhileRentalCheckoutEnabled(quoteEnabledRef.current, () => priceQuote({
        items: quotedLines, customerEmail: account.me?.email ?? "", token: account.token && account.me ? account.token : undefined,
        selectedMembership: !partialRepair && cart.membership ? { tier: cart.membership.tier, intro: cart.membership.intro } : undefined,
        promoCode: partialRepair ? undefined : cart.promo ?? undefined, fulfilment: "pickup", protection: "verify",
      })), "Couldn’t check the updated rental price. Please try again.");
      const quotedItem = quote.items[currentIndex];
      if (quote.items.length !== quotedLines.length || quote.items.some((line, index) => line.listingId !== String(quotedLines[index].listingId) || line.start !== quotedLines[index].start || line.end !== quotedLines[index].end || (line.pickupTime ?? "") !== (quotedLines[index].pickupTime ?? "") || (line.returnTime ?? "") !== (quotedLines[index].returnTime ?? "") || (line.offerType ?? "") !== (quotedLines[index].offerType ?? "")) || !quotedItem || !Number.isFinite(quotedItem.total) || quotedItem.total < 0) throw Error("The updated rental price could not be checked. Please try again.");
      const notice = needsMoreDates ? "Dates saved. Update the remaining expired rentals to get a new basket total."
        : needsMoreTimes ? "Dates saved. Review the other saved rental times at checkout." : undefined;
      await cart.updateDatesAsync(item.key, start, end, quotedItem.total, pickupTime, returnTime, notice,
        { expectedBasket, expectedPricing, preserveMembership: true, isCurrent: () => quoteEnabledRef.current });
      setOpen(false);
    } catch (e) {
      setAccessoryRecovery(accessoryOfferRecovery(e, cart.items, cart.checkoutScope));
      setError(checkoutQuoteError(e, "Couldn't update dates. Please try again."));
    }
    finally { setBusy(false); }
  }

  return <div className="mt-2" data-cart-dates={item.key}>
    <button type="button" aria-expanded={open} aria-controls={id} onClick={() => { setStart(item.start); setEnd(item.end); setError(null); setOpen(!open); }} disabled={busy || !quoteEnabled} title={!quoteEnabled ? "Checkout is temporarily paused" : undefined} className="inline-flex min-h-8 items-center gap-1.5 text-xs text-white/60 underline decoration-white/20 underline-offset-4 hover:text-white disabled:cursor-not-allowed disabled:opacity-50">
      <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true"><rect x="3" y="4" width="14" height="13" rx="2"/><path d="M6 2v4m8-4v4M3 8h14m-10 4h2m2 0h2"/></svg>
      {open ? "Close date editor" : "Change dates"}
    </button>
    {open && <div id={id} className="mt-2 rounded-xl border border-white/10 bg-black/20 p-3">
      <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-2">
        <label className="min-w-0 text-[10px] text-white/50"><span className="mb-1 flex items-center justify-between gap-1"><span>Pickup</span><span className="font-medium text-white/75">{ukDate(start)}</span></span><input aria-label={`Pickup date for ${rentalTitle(item.title)}`} type="date" min={today} value={start} disabled={busy} onChange={e => { const date = e.target.value; setStart(date); if (validMinimum && isCalendarDate(date)) { const firstReturn = addDaysIso(date, minimumDays - 1); if (end < firstReturn) setEnd(firstReturn); } setError(null); }} className="input w-full min-w-0 !px-2 !py-2 text-xs [color-scheme:dark]"/></label>
        <label className="min-w-0 text-[10px] text-white/50"><span className="mb-1 flex items-center justify-between gap-1"><span>Return</span><span className="font-medium text-white/75">{ukDate(end)}</span></span><input aria-label={`Return date for ${rentalTitle(item.title)}`} type="date" min={earliestReturn} max={latestReturn} value={end} disabled={busy} onChange={e => { setEnd(e.target.value); setError(null); }} className="input w-full min-w-0 !px-2 !py-2 text-xs [color-scheme:dark]"/></label>
      </div>
      <p className="mt-2 text-[10px] leading-4 text-white/45" aria-live="polite">{!quoteEnabled ? "Checkout is paused. Your basket is saved." : !validDates ? "Choose a valid date range from today onwards." : !valid && latestReturn ? `Choose a return on or before ${ukDate(latestReturn)}.` : !validMinimum ? "The minimum rental period needs a fresh listing check." : !meetsMinimum ? `This item requires at least ${minimumDays} rental days. Choose a return on or after ${ukDate(earliestReturn)}.` : !canCheck ? "Availability checks are unavailable." : lookupFailed || stockState === "unknown" ? <>Couldn’t confirm stock yet. <button type="button" onClick={() => void retryAvailability()} disabled={refreshing || restartSubscription} className="underline text-accent-300 disabled:opacity-50">{refreshing || restartSubscription ? "Checking…" : "Retry"}</button></> : stockState === "checking" ? "Checking availability for your kit…" : stockState !== "available" ? "Unavailable with your kit. Try different dates." : `${rentalDays} rental day${rentalDays === 1 ? "" : "s"} · date availability checked. Choose exact times at checkout.`}</p>
      {canCheck && (remainingExpiredDates || remainingInvalidTimes) && <p role="status" className="mt-1 text-xs text-amber-200">
        {remainingExpiredDates ? "You can save these dates now. Update the other expired rentals to get a new basket total."
          : "You can save these dates now and review the other saved rental times at checkout."}
      </p>}
      {refreshError && <p role="alert" className="mt-1 text-[10px] text-amber-200">{refreshError}</p>}
      {error && <p role="alert" className="mt-2 text-xs text-red-300">{error}</p>}
      {error && <CheckoutAccessoryRecovery recovery={accessoryRecovery} items={cart.items} scope={cart.checkoutScope} removeMany={cart.removeManyAsync} onRemoved={() => { setError(null); setAccessoryRecovery(null); }} />}
      <ClosedDayNotice ranges={[{ start, end }]} className="mt-2" />
      <button type="button" data-cart-date-save onClick={save} disabled={!canCheck || stockState !== "available" || busy} className="btn-ghost mt-3 min-h-9 w-full !px-3 !py-2 text-xs">{busy ? "Updating…" : "Save dates"}</button>
    </div>}
  </div>;
}
