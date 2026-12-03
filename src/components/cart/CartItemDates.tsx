"use client";

import { useId, useState } from "react";
import { useAction, useConvex, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import { rentalDayMs as dayMs, isCalendarDate } from "@/lib/dates";
import { rentalTitle } from "@/lib/rentalPresentation";
import { rentalPricingDays } from "../../../shared/rentalDuration";
import { cartReplacementSnapshot } from "../../../shared/cartReplacementSet";
import { type CartItem, useCart } from "./CartProvider";
import { stockDisplayState } from "@/lib/stockDisplayState";
import { RENTAL_DRAFT_RELEASE_READY } from "../../../shared/rentalAgreementRelease";
import { useAccount } from "@/components/account/AccountProvider";
import { checkoutPaymentFingerprint } from "@/lib/checkoutResume";
import { useCheckoutStatus } from "./CheckoutStatus";
import { quoteWhileRentalCheckoutEnabled } from "../../../shared/checkoutQuoteGate";

export function CartItemDates({ item }: { item: CartItem }) {
  const cart = useCart(), convex = useConvex(), priceQuote = useAction(api.checkout.priceQuote), refreshStock = useAction(api.sync.refreshCartStock);
  const checkout = useCheckoutStatus();
  const account = useAccount();
  const id = useId();
  const [open, setOpen] = useState(false), [start, setStart] = useState(item.start), [end, setEnd] = useState(item.end);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false), [refreshError, setRefreshError] = useState<string | null>(null);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());
  const ukDate = (value: string) => isCalendarDate(value)
    ? new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }).format(new Date(`${value}T00:00:00Z`))
    : "Choose date";
  const valid = isCalendarDate(start) && isCalendarDate(end) && start >= today && end >= start;
  const itemIndex = cart.items.findIndex(line => line.key === item.key);
  const keepChosenTimes = start === item.start && end === item.end;
  const prospective = cart.items.map(i => ({ listingId: i.listingId as any, start: dayMs(i.key === item.key ? start : i.start), end: dayMs(i.key === item.key ? end : i.end), pickupTime: i.key === item.key && !keepChosenTimes ? undefined : i.pickupTime, returnTime: i.key === item.key && !keepChosenTimes ? undefined : i.returnTime }));
  const fit = useQuery(api.availability.forCartLines, RENTAL_DRAFT_RELEASE_READY && open && valid && itemIndex >= 0 ? { items: prospective } : "skip");
  const stockState = stockDisplayState(itemIndex < 0 ? undefined : fit?.lines[itemIndex]);

  async function retryAvailability() {
    if (refreshing || !valid) return;
    setRefreshing(true);
    setRefreshError(null);
    try {
      await refreshStock({ items: prospective });
    } catch {
      setRefreshError("Couldn’t check stock. Try again.");
    } finally {
      setRefreshing(false);
    }
  }

  async function save() {
    if (!checkout.enabled) {
      setError("Checkout is temporarily paused. Your basket has not changed.");
      return;
    }
    if (!valid || busy) return;
    setBusy(true); setError(null);
    try {
      if (itemIndex < 0) throw Error("This item is no longer in your basket.");
      const expectedBasket = cartReplacementSnapshot(cart.items);
      if (!cart.checkoutScope) throw Error("Your account is still loading. Please try again.");
      const expectedPricing = checkoutPaymentFingerprint(cart.items, cart.membership, cart.promo, cart.checkoutScope);
      const checked = await convex.query(api.availability.forCartLines, { items: prospective });
      const checkedItem = checked.lines[itemIndex];
      const checkedState = stockDisplayState(checkedItem);
      if (checkedState === "unknown" || checkedState === "checking") throw Error("Couldn’t confirm stock. Retry the availability check.");
      if (checkedState !== "available") throw Error("This item isn't available with your kit on those dates. Try another date range.");
      const pickupTime = keepChosenTimes ? item.pickupTime : undefined;
      const returnTime = keepChosenTimes ? item.returnTime : undefined;
      const quotedLines = cart.items.map(line => ({ listingId: line.listingId as any, title: line.title, start: dayMs(line.key === item.key ? start : line.start), end: dayMs(line.key === item.key ? end : line.end), pickupTime: line.key === item.key ? pickupTime : line.pickupTime, returnTime: line.key === item.key ? returnTime : line.returnTime, qty: 1, total: line.total, deposit: line.deposit, offerType: line.offerType }));
      const quote = await quoteWhileRentalCheckoutEnabled(checkout.enabled, () => priceQuote({ items: quotedLines, customerEmail: account.me?.email ?? "", token: account.token && account.me ? account.token : undefined, selectedMembership: cart.membership ? { tier: cart.membership.tier, intro: cart.membership.intro } : undefined, promoCode: cart.promo ?? undefined, fulfilment: "pickup", protection: "verify" }));
      const quotedItem = quote.items[itemIndex];
      if (quote.items.length !== quotedLines.length || quote.items.some((line, index) => line.listingId !== String(quotedLines[index].listingId) || line.start !== quotedLines[index].start || line.end !== quotedLines[index].end || (line.pickupTime ?? "") !== (quotedLines[index].pickupTime ?? "") || (line.returnTime ?? "") !== (quotedLines[index].returnTime ?? "") || (line.offerType ?? "") !== (quotedLines[index].offerType ?? "")) || !quotedItem || !Number.isFinite(quotedItem.total) || quotedItem.total < 0) throw Error("The updated rental price could not be checked. Please try again.");
      await cart.updateDatesAsync(item.key, start, end, quotedItem.total, pickupTime, returnTime, undefined, { expectedBasket, expectedPricing, preserveMembership: true });
      setOpen(false);
    } catch (e) { setError(e instanceof Error ? e.message : "Couldn't update dates. Please try again."); }
    finally { setBusy(false); }
  }

  return <div className="mt-2" data-cart-dates={item.key}>
    <button type="button" aria-expanded={open} aria-controls={id} onClick={() => { setStart(item.start); setEnd(item.end); setError(null); setOpen(!open); }} disabled={busy || !checkout.enabled} title={!checkout.enabled ? "Checkout is temporarily paused" : undefined} className="inline-flex min-h-8 items-center gap-1.5 text-xs text-white/60 underline decoration-white/20 underline-offset-4 hover:text-white disabled:cursor-not-allowed disabled:opacity-50">
      <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true"><rect x="3" y="4" width="14" height="13" rx="2"/><path d="M6 2v4m8-4v4M3 8h14m-10 4h2m2 0h2"/></svg>
      {open ? "Close date editor" : "Change dates"}
    </button>
    {open && <div id={id} className="mt-2 rounded-xl border border-white/10 bg-black/20 p-3">
      <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-2">
        <label className="min-w-0 text-[10px] text-white/50"><span className="mb-1 flex items-center justify-between gap-1"><span>Pickup</span><span className="font-medium text-white/75">{ukDate(start)}</span></span><input aria-label={`Pickup date for ${rentalTitle(item.title)}`} type="date" min={today} value={start} disabled={busy} onChange={e => { setStart(e.target.value); if (e.target.value > end) setEnd(e.target.value); setError(null); }} className="input w-full min-w-0 !px-2 !py-2 text-xs [color-scheme:dark]"/></label>
        <label className="min-w-0 text-[10px] text-white/50"><span className="mb-1 flex items-center justify-between gap-1"><span>Return</span><span className="font-medium text-white/75">{ukDate(end)}</span></span><input aria-label={`Return date for ${rentalTitle(item.title)}`} type="date" min={start || today} value={end} disabled={busy} onChange={e => { setEnd(e.target.value); setError(null); }} className="input w-full min-w-0 !px-2 !py-2 text-xs [color-scheme:dark]"/></label>
      </div>
      <p className="mt-2 text-[10px] leading-4 text-white/45" aria-live="polite">{!valid ? "Choose a valid date range from today onwards." : stockState === "checking" ? "Checking availability for your kit…" : stockState === "unknown" ? <>Couldn’t confirm stock yet. <button type="button" onClick={() => void retryAvailability()} disabled={refreshing} className="underline text-accent-300 disabled:opacity-50">{refreshing ? "Checking…" : "Retry"}</button></> : stockState !== "available" ? "Unavailable with your kit. Try different dates." : `${rentalPricingDays(dayMs(start), dayMs(end))} rental day${rentalPricingDays(dayMs(start), dayMs(end)) === 1 ? "" : "s"} · date availability checked. Choose exact times at checkout.`}</p>
      {refreshError && <p role="alert" className="mt-1 text-[10px] text-amber-200">{refreshError}</p>}
      {error && <p role="alert" className="mt-2 text-xs text-red-300">{error}</p>}
      <button type="button" data-cart-date-save onClick={save} disabled={!checkout.enabled || !valid || stockState !== "available" || busy} className="btn-ghost mt-3 min-h-9 w-full !px-3 !py-2 text-xs">{busy ? "Updating…" : "Save dates"}</button>
    </div>}
  </div>;
}
