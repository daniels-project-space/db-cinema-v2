"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQueries, useMutation, type RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useAccount } from "@/components/account/AccountProvider";
import { api } from "@cvx/_generated/api";
import { formatRate, quote as computeQuote, type Pricing } from "@/lib/pricing";
import { Calendar } from "@/components/booking/Calendar";
import { useCalendarStock } from "./useCalendarStock";
import { addDaysIso, dayMs } from "@/lib/dates";
import { withinRentalDateSpan } from "@/lib/dateSelection";
import { rentalPricingDays } from "../../../shared/rentalDuration";
import { validNewRentalDateRange } from "../../../shared/newRentalDates";
import { londonDateKey } from "../../../shared/sameDayRentalFee";
import { londonRentalInstant, RENTAL_TIME_SLOTS } from "../../../shared/rentalWindow";
import { useCart } from "@/components/cart/CartProvider";
import { useRentalPickupClockHour } from "@/components/cart/useLondonRentalDay";
import { IconCheck, IconX } from "@/components/icons";
import { stockDisplayState } from "@/lib/stockDisplayState";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { cartReplacementSnapshot } from "../../../shared/cartReplacementSet";
import { recordUnavailableDemand } from "@/lib/demandTracking";
import { withActionDeadline } from "@/lib/withActionDeadline";
import { ClosedDayNotice } from "@/components/HolidayHours";


function WaitlistForm({ listingId, start, end }: { listingId: string; start: number; end: number }) {
  const account = useAccount();
  return <ScopedWaitlistForm key={JSON.stringify([account.me?._id, account.token, account.me?.email])} listingId={listingId} start={start} end={end} />;
}

function ScopedWaitlistForm({ listingId, start, end }: { listingId: string; start: number; end: number }) {
  const account = useAccount();
  const addWait = useMutation(api.waitlist.add);
  const joinDemand = useMutation(api.waitlistEntries.join);
  const [email, setEmail] = useState(account.me?.email ?? "");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const pending = useRef(false);
  const attempt = useRef(0);
  const recipient = (account.me?.email ?? email).trim();
  const valid = recipient.length <= 200 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(recipient);
  async function go() {
    if (!valid || pending.current || account.loading) return;
    pending.current = true;
    const requestId = ++attempt.current;
    setBusy(true);
    setErr(null);
    try {
      const request = Promise.all([addWait({ email: recipient, token: account.me ? account.token ?? undefined : undefined, listingId: listingId as any, start, end }), joinDemand({ email: recipient, token: account.me ? account.token ?? undefined : undefined, itemId: listingId as any, startDate: start, endDate: end })]).then(([result]) => result).then(result => {
        if (result?.ok !== true) throw new Error("Availability alert acknowledgement missing.");
      });
      void request.then(() => {
        if (attempt.current !== requestId) return;
        setErr(null);
        setDone(true);
      }, () => {});
      await withActionDeadline(request, "Couldn’t confirm the alert. Try again.");
    } catch {
      if (attempt.current === requestId) setErr("Couldn’t confirm the alert. Try again.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  if (done)
    return (
      <div role="status" className="mt-3 rounded-lg bg-emerald-500/10 px-3 py-2.5 text-center text-xs text-emerald-300">
        We’ll email you if it frees up for these dates.
      </div>
    );
  return (
    <div className="mt-3 rounded-lg bg-white/[0.03] p-3">
      <div className="text-center text-xs text-white/55">Notify me if these dates open up</div>
      <form className="mt-2 flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); void go(); }}>
        <input
          value={account.me?.email ?? email}
          onChange={(e) => { attempt.current++; setEmail(e.target.value); setErr(null); }}
          aria-label="Availability alert email"
          placeholder="you@email.com"
          type="email"
          autoComplete="email"
          readOnly={!!account.me}
          disabled={busy}
          className="input min-w-0 basis-full text-sm min-[400px]:flex-1"
        />
        <button
          type="submit"
          disabled={!valid || busy || account.loading}
          className="min-h-11 shrink-0 rounded-full bg-accent-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-accent-600 disabled:opacity-50"
        >
          {busy ? "Setting alert…" : "Notify me if these dates open up"}
        </button>
      </form>
      {err && <p role="alert" className="mt-2 text-xs text-rose-300">{err}</p>}
    </div>
  );
}

type Listing = {
  _id: string;
  slug: string;
  title: string;
  heroImage: string | null;
  pricing: Pricing;
  depositAmount: number;
  minimumRentalDays: number;
  marketingOnly?: boolean;
  bookable?: boolean;
};

export function BookingPanel({
  listing,
  start,
  end,
  month,
  onPick,
  onEndChange,
  onMonthChange,
  unavailable,
  demand = 0,
  onAdded,
  touchFriendlyCalendar = false,
  pricesReady = true,
}: {
  listing: Listing;
  start: string | null;
  end: string | null;
  month: Date;
  onPick: (iso: string) => void;
  onEndChange: (iso: string) => void;
  onMonthChange: (d: Date) => void;
  unavailable: Set<string>;
  demand?: number;
  onAdded?: () => void;
  touchFriendlyCalendar?: boolean;
  pricesReady?: boolean;
}) {
  const cart = useCart();
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<{ selection: string; message: string } | null>(null);
  const [selectionReadAttempt, setSelectionReadAttempt] = useState(0);
  const addPending = useRef(false);
  const track = useMutation(api.analytics.track);
  const { data: policy } = useOptionalConvexQuery(api.settings.get, {});
  const pickupClockHour = useRentalPickupClockHour();
  const startMs = start ? dayMs(start) : 0;
  const endMs = end ? dayMs(end) : 0;
  const rentalDay = londonDateKey(pickupClockHour);
  const latestPickup = RENTAL_TIME_SLOTS[RENTAL_TIME_SLOTS.length - (start === end ? 2 : 1)];
  const pickupPassed = !!start && (start < rentalDay || start === rentalDay && londonRentalInstant(startMs, latestPickup) <= pickupClockHour);
  const validRange = !!start && !!end && validNewRentalDateRange(startMs, endMs);
  const monthStart = new Date(Date.UTC(month.getFullYear(), month.getMonth(), 1)).toISOString().slice(0, 10);
  const monthEnd = new Date(Date.UTC(month.getFullYear(), month.getMonth() + 1, 0)).toISOString().slice(0, 10);
  // Use standalone day stock if the visible month is wholly beyond the current range.
  const closestDay = start && start < monthStart ? monthStart : start && start > monthEnd ? monthEnd : start;
  const calendarAnchor = !pickupPassed && start && (!end || start === end) && closestDay && withinRentalDateSpan(start, closestDay) ? start : null;
  const calendarStock = useCalendarStock(listing._id, month, cart.items, !!listing.marketingOnly, calendarAnchor);
  const blockedDays = new Set([...unavailable, ...calendarStock.unavailable]);
  const validOrder = !start || !end || start <= end;
  const minimumDays = listing.minimumRentalDays ?? 1;
  const validMinimum = Number.isSafeInteger(minimumDays) && minimumDays > 0;
  const days = validRange ? rentalPricingDays(startMs, endMs) : 0;
  const meetsMinimum = !pickupPassed && validMinimum && days >= minimumDays;
  const q = useMemo(
    () => pricesReady && meetsMinimum ? computeQuote(listing.pricing, days) : null,
    [listing.pricing, days, meetsMinimum, pricesReady],
  );
  const rateLadder = useMemo(
    () => validMinimum ? computeQuote(listing.pricing, 1).ladder.filter((tier) => tier.days >= minimumDays && (tier.days === 3 || tier.days === 7)) : [],
    [listing.pricing, minimumDays, validMinimum],
  );
  const securitySummary = policy === undefined
    ? "At checkout"
    : policy.setupIntentSecurityEnabled
      ? "No hold"
      : policy.cardHoldSecurityEnabled
        ? "Temporary hold"
        : policy.assessmentSecurityEnabled
          ? "Kit-based amount"
          : policy.refundableDepositEnabled
            ? "Refundable amount"
            : "No hold";
  const securityHeading = "Rental security";
  const securityDetails = "See the rental security terms at checkout before you pay.";

  const followingDay = end ? addDaysIso(end, 1) : null;
  const nextEnd = followingDay && validNewRentalDateRange(startMs, dayMs(followingDay)) ? followingDay : null;
  const kitFull = cart.items.length >= 100;
  const browseOnly = !!listing.marketingOnly || listing.bookable === false;
  const canCheckSelection = validRange && !pickupPassed && !kitFull && !browseOnly;
  const subscriptions = useMemo((): RequestForQueries => {
    if (!canCheckSelection) return {};
    const stockInputs = cart.items.map(item => ({
      listingId: item.listingId,
      start: dayMs(item.start),
      end: dayMs(item.end),
      pickupTime: item.pickupTime,
      returnTime: item.returnTime,
    }));
    const request = (end: number) => ({
      query: api.availability.forCartLines,
      args: { items: [...stockInputs, { listingId: listing._id, start: startMs, end }], ...(selectionReadAttempt ? {readAttempt: selectionReadAttempt} : {}) },
    });
    return { fit: request(endMs), ...(nextEnd ? { extension: request(dayMs(nextEnd)) } : {}) };
  }, [cart.items, canCheckSelection, endMs, listing._id, nextEnd, selectionReadAttempt, startMs]);
  const stockResults = useQueries(subscriptions);
  const fitResult: FunctionReturnType<typeof api.availability.forCartLines> | Error | undefined = stockResults.fit;
  const extensionResult: typeof fitResult = stockResults.extension;
  const selectionTimedOut = useChatReadTimeout(subscriptions.fit && fitResult === undefined
    ? JSON.stringify(subscriptions.fit.args) : null);
  const extensionTimedOut = useChatReadTimeout(subscriptions.extension && extensionResult === undefined
    ? JSON.stringify(subscriptions.extension.args) : null);
  const selectionStockFailed = fitResult instanceof Error || selectionTimedOut;
  const extensionStockFailed = extensionResult instanceof Error || extensionTimedOut;
  const fit = fitResult instanceof Error ? undefined : fitResult;
  const durationExtensionAvailability = extensionResult instanceof Error ? undefined : extensionResult;
  const extensionState = browseOnly && validRange && !pickupPassed && !kitFull && nextEnd ? "not-checked"
    : !nextEnd || !canCheckSelection ? "unavailable"
    : extensionStockFailed ? "unknown"
    : stockDisplayState(durationExtensionAvailability?.lines.at(-1));
  const canExtendDuration = extensionState === "available" || extensionState === "not-checked";
  function extendDuration() {
    if (nextEnd && canExtendDuration) onEndChange(nextEnd);
  }
  function retrySelectionStock() {
    // The calendar and selected kit use different queries. Refresh the
    // inventory mirror and issue fresh reads for the exact selected windows.
    setSelectionReadAttempt(attempt => attempt + 1);
    void calendarStock.retry();
  }
  const threeDayQuote = pricesReady && days === 2 && validMinimum && minimumDays <= 3 ? computeQuote(listing.pricing, 3) : null;
  const thirdDayCost = threeDayQuote && q ? Math.round((threeDayQuote.total - q.total) * 100) / 100 : null;
  const thirdDayPrice = thirdDayCost === null ? null : thirdDayCost > 0
    ? `£${formatRate(thirdDayCost)} more in total`
    : thirdDayCost < 0 ? `£${formatRate(-thirdDayCost)} less in total` : "the same total";
  const minimumTotal = threeDayQuote && minimumDays === 3 ? `£${formatRate(threeDayQuote.total)} total` : null;
  const minimumThreeDaySaving = threeDayQuote && threeDayQuote.saved > 0
    ? ` and save £${formatRate(threeDayQuote.saved)} against three daily rates`
    : "";
  const minimumThreeDayUnavailable = !!minimumTotal && (extensionState === "unavailable" || extensionState === "kit-limit");
  const extendLabel = canExtendDuration ? minimumTotal ?? thirdDayPrice : null;
  const durationIssue = pickupPassed ? null
    : kitFull ? "Your kit has reached its item limit."
    : !nextEnd ? "Choose an earlier date range to check another day."
    : extensionState === "checking" ? "Checking the extra day…"
    : extensionState === "unavailable" || extensionState === "kit-limit" ? "This item can’t be extended by one day on these dates."
    : null;
  // Keep the entire basket as stock input. Use the result for this candidate
  // so an unavailable rental in a different period cannot hide this offer.
  const candidateState = stockDisplayState(fit?.lines.at(-1));
  // Marketing requests are recorded by cart.add; the basket checks stock and
  // offers replacements before checkout rather than blocking demand collection.
  const needsRequestReview = listing.marketingOnly || listing.bookable === false || !calendarStock.ready || candidateState !== "available";
  const existingDateOnlyItem = cart.items.find(item => item.listingId === listing._id && item.start === start && item.end === end
    && !item.pickupTime && !item.returnTime && !item.offerType);
  const canAddCopy = !!existingDateOnlyItem && !needsRequestReview;
  const canAdd = !!(start && end && q && validOrder && !kitFull && (listing.marketingOnly || listing.bookable !== false)
    && (!existingDateOnlyItem || canAddCopy));
  const selectionKey = JSON.stringify([listing._id, start, end, q?.total, existingDateOnlyItem?.key, canAdd]);
  const latestSelection = useRef({ key: selectionKey });
  const mounted = useRef(false);
  if (latestSelection.current.key !== selectionKey) latestSelection.current = { key: selectionKey };
  useEffect(() => {
    setAddError(null);
  }, [selectionKey]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function addToKit() {
    if (!canAdd || !q || !start || !end || addPending.current) return;
    if (londonRentalInstant(startMs, latestPickup) <= Date.now()) {
      setAddError({ selection: selectionKey, message: "The pickup date has passed. Choose new dates." });
      return;
    }
    const submittedSelection = latestSelection.current;
    const isCurrent = () => mounted.current && latestSelection.current === submittedSelection
      && londonRentalInstant(startMs, latestPickup) > Date.now();
    addPending.current = true;
    setAdding(true);
    setAddError(null);
    let added: boolean;
    try {
      if (existingDateOnlyItem) {
        await cart.duplicateItemAsync(existingDateOnlyItem.key, cartReplacementSnapshot(cart.items), isCurrent);
        added = true;
      } else {
        added = await cart.addAsync({
          listingId: listing._id,
          slug: listing.slug,
          title: listing.title,
          heroImage: listing.heroImage,
          start,
          end,
          days,
          perDay: q.perDay,
          total: q.total,
          deposit: listing.depositAmount,
          marketingOnly: listing.marketingOnly,
          minimumRentalDays: listing.minimumRentalDays,
        }, isCurrent);
      }
    } catch {
      if (mounted.current && latestSelection.current === submittedSelection) {
        setAddError({
          selection: selectionKey,
          message: isCurrent() ? "Couldn’t confirm the update. Check your kit before trying again." : "The pickup date has passed. Choose new dates.",
        });
      }
      return;
    } finally {
      addPending.current = false;
      if (mounted.current) setAdding(false);
    }
    if (!added || !mounted.current) return;
    if (listing.marketingOnly) void recordUnavailableDemand(track, { listingId: listing._id, title: listing.title, start, end }, 1).catch(() => {});
    onAdded?.();
  }

  return (
    <div className="flex flex-col gap-4">
      <Calendar
        month={month}
        onMonthChange={onMonthChange}
        start={start}
        end={end}
        unavailable={blockedDays}
        unconfirmed={calendarStock.unconfirmed}
        rangeAvailabilityAlreadyChecked={!listing.marketingOnly && calendarStock.ready && !!calendarAnchor}
        partial={calendarStock.partial}
        allowUnavailable
        showUnavailableRequestHint={!listing.marketingOnly}
        touchFriendly={touchFriendlyCalendar}
        onPick={onPick}
      />

      {calendarStock.error || calendarStock.refreshRequired ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200/20 bg-amber-200/5 p-2 pl-3 text-sm text-amber-100/85">
          <p role="status">Some dates need a stock check.</p>
          <button type="button" data-testid="retry-calendar-stock" className="min-h-11 rounded-lg border border-amber-200/20 px-3 text-accent-300 hover:bg-amber-200/10" onClick={() => void calendarStock.retry()}>
            Retry availability
          </button>
        </div>
      ) : !calendarStock.ready && <p role="status" className="text-sm text-white/70">Checking available dates…</p>}

      {start&&end&&<p className="rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2.5 text-xs text-white/50">Exact pickup and return times are chosen at checkout. Discounts and fees are confirmed there too.</p>}
      {start&&end&&<ClosedDayNotice ranges={[{ start, end }]} />}
      {start&&end&&needsRequestReview&&!listing.marketingOnly&&<p role="status" className="rounded-xl border border-amber-300/20 bg-amber-300/[.05] p-3 text-xs leading-5 text-amber-100/80">{listing.bookable === false ? "This listing needs an availability check." : "These dates need a check. Add the item to your kit and we’ll confirm the full kit before payment."}</p>}
      <div className="spot gradient-border rounded-2xl p-5">
        {/* base rate row */}
        <div className="flex items-baseline justify-between">
          <span className="hud-label">Day rate from</span>
          <div>
            {pricesReady ? <span className="font-display text-2xl font-bold text-accent-400">£{formatRate(listing.pricing.daily)}</span> : <span data-testid="live-price" data-state="pending" className="inline-block h-8 w-24 animate-pulse rounded bg-white/10" aria-hidden="true" />}
            <span className="text-sm text-white/40"> /day</span>
          </div>
        </div>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-white/45" aria-label="Multi-day rental rates">
          {pricesReady ? rateLadder.map((tier) => (
            <span key={tier.days}>
              {tier.label} <span className="font-medium text-white/70">£{formatRate(tier.total)} total</span>
            </span>
          )) : <span data-testid="live-price" data-state="pending">Checking the live rate…</span>}
        </div>

        {demand >= 120 && !listing.marketingOnly && (
          <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-full bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-300">
            In demand — book early to lock your dates
          </div>
        )}

        {days > 0 ? (
          <div className="mt-4 border-t border-white/5 pt-4">
            {!pricesReady && <p role="status" className="text-sm text-white/60">Checking the live price…</p>}
            {q && (
              <>
                <div className="flex items-baseline justify-between">
                  <span className="text-sm text-white/60">
                    Estimated gear · {days} day{days > 1 ? "s" : ""}
                    <span className="ml-2 rounded bg-accent-500/15 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wide text-accent-300">
                      {q.tier.label}
                    </span>
                  </span>
                  <span key={q.total} data-testid="booking-rental-total" className="price-pop font-display text-3xl font-bold text-white">
                    £{q.total}
                  </span>
                </div>
                {q.saved > 0 && (
                  <div className="mt-1.5 text-right text-xs font-medium text-emerald-300" role="status" data-testid="booking-duration-saving">
                    ✓ {q.tier.label} discount applied · save £{formatRate(q.saved)}{(q.days === 3 && listing.pricing.day3Total !== undefined) || (q.days === 7 && listing.pricing.day7Total !== undefined) ? "" : ` (${q.discountPercent}% before whole-pound rounding)`}
                  </div>
                )}
              </>
            )}
            {start && end && (
              <div className="mt-3 rounded-xl border border-white/[0.08] bg-black/20 p-2.5" data-testid="booking-duration-control">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs text-white/60">Rental length</span>
                  <div className="inline-flex items-center gap-2">
                    <button type="button" data-testid="booking-duration-decrease" aria-label="Remove one rental day" onClick={() => days > 1 && onEndChange(addDaysIso(end, -1))} disabled={days <= 1} className="grid size-11 place-items-center rounded-full border border-white/10 text-base text-white/75 transition hover:border-accent-300/40 hover:text-white disabled:cursor-not-allowed disabled:opacity-35">−</button>
                    <span className="min-w-14 text-center text-xs font-medium text-white/80">{days} day{days === 1 ? "" : "s"}</span>
                    <button type="button" data-testid="booking-duration-increase" aria-label={extendLabel ? `Add one day for ${extendLabel}` : "Add one rental day"} onClick={extendDuration} disabled={!canExtendDuration} className="grid size-11 place-items-center rounded-full border border-accent-200/25 bg-accent-200/[.08] text-base text-accent-100 transition hover:bg-accent-200/[.16] disabled:cursor-not-allowed disabled:opacity-35">+</button>
                  </div>
                </div>
                {threeDayQuote && !pickupPassed && (
                  <div className={canExtendDuration ? "mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-emerald-300/25 bg-gradient-to-br from-emerald-300/[.12] to-emerald-300/[.03] px-3 py-2" : "mt-2 border-t border-white/[.07] pt-2"} data-testid="booking-third-day-offer">
                    <p className="min-w-0 flex-[1_1_15rem] text-xs leading-5 text-white/70" role="status">
                    {kitFull ? "Your kit has reached its item limit."
                      : !nextEnd ? "Choose an earlier date range to check a third day."
                      : extensionState === "checking" ? "Checking the extra day…"
                      : extensionState === "unknown" ? <>Stock check needs a refresh. <button type="button" className="min-h-11 underline text-accent-300" onClick={retrySelectionStock}>Retry extra day</button></>
                      : canExtendDuration
                        ? minimumTotal
                          ? <>3-day minimum · Add one day for <span className="font-medium text-white">{minimumTotal}</span>{minimumThreeDaySaving}.</>
                          : <>Add one day for <span className="font-medium text-white">{thirdDayPrice}</span>{thirdDayCost !== null && thirdDayCost > 0 && threeDayQuote.saved > 0 && <> and save <span className="font-medium text-emerald-200">£{formatRate(threeDayQuote.saved)}</span> against three daily rates</>}.</>
                        : minimumTotal
                          ? "3-day minimum · Choose dates with three available days."
                          : "This item can’t be extended by one day on these dates."}
                    </p>
                    {canExtendDuration && <button type="button" data-testid="booking-apply-third-day"
                      onClick={extendDuration}
                      className="flex min-h-11 flex-[1_0_10rem] items-center justify-between gap-2 rounded-md border border-emerald-200/25 bg-emerald-200/[.09] px-3 text-left text-xs font-semibold text-emerald-100 transition-colors hover:bg-emerald-200/[.18] focus-visible:outline-2 focus-visible:outline-emerald-200 sm:flex-none">
                      Add the third day <span aria-hidden="true">→</span>
                    </button>}
                  </div>
                )}
                {!threeDayQuote && !pickupPassed && (extensionState === "unknown" || durationIssue) && (
                  <div className="mt-2 flex flex-wrap items-center gap-x-3 border-t border-white/[.07] pt-2 text-xs leading-5 text-white/70" data-testid="booking-duration-stock">
                    <span role="status">{extensionState === "unknown" ? "Stock check needs a refresh." : durationIssue}</span>
                    {extensionState === "unknown" && <button type="button" className="min-h-11 text-accent-300 underline" onClick={retrySelectionStock}>Retry extra day</button>}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="mt-4 rounded-lg bg-white/[0.03] px-3 py-2.5 text-center text-xs text-white/40">
            Pick your dates on the calendar — longer rentals cost less per day
          </div>
        )}

        {q && (
          <div data-testid="desktop-security-details" className="mt-3 hidden rounded-xl bg-white/[0.03] p-3 text-xs text-white/55 sm:block">
            <p className="font-medium text-white/75">{securityHeading}</p>
            <p className="mt-1">{securityDetails}</p>
          </div>
        )}
        <details data-testid="mobile-security-details" className="group mt-3 rounded-xl border border-white/[0.07] bg-white/[0.025] sm:hidden">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl px-3 py-2 text-[11px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black">
            <span className="min-w-0 flex-1 truncate font-medium text-white/75">{securityHeading}</span>
            <span className="shrink-0 rounded-full bg-white/[0.05] px-2 py-1 text-[10px] text-white/55">{securitySummary}</span>
            <span aria-hidden="true" className="shrink-0 text-accent-300 transition-transform group-open:rotate-180">⌄</span>
          </summary>
          <p className="border-t border-white/[0.07] px-3 pb-3 pt-2 text-xs text-white/55">{securityDetails}</p>
        </details>

        {/* availability (unit-aware, whole-cart) */}
        {start && end && !browseOnly && (
          <div className="mt-3 flex justify-center text-xs">
            {pickupPassed ? (
              <span className="text-amber-200">The pickup date has passed. Choose new dates.</span>
            ) : !validRange ? (
              <span className="text-amber-200">Choose a valid date range.</span>
            ) : kitFull ? (
              <span className="text-amber-200">Your kit has reached its item limit.</span>
            ) : selectionStockFailed ? (
              <span className="text-amber-300">Couldn’t check these dates. <button type="button" data-testid="booking-retry-selection-stock" className="min-h-11 underline" onClick={retrySelectionStock}>Retry availability</button></span>
            ) : fit === undefined || !calendarStock.ready ? (
              <span className="text-white/50">{calendarStock.error || calendarStock.refreshRequired ? "Check availability in the calendar above." : "Checking availability…"}</span>
            ) : candidateState === "checking" ? (
              <span className="text-white/30">Checking availability…</span>
            ) : candidateState === "unknown" ? (
              <span className="text-amber-300">Stock check needs a refresh. <button type="button" className="min-h-11 underline" onClick={retrySelectionStock}>Retry availability</button></span>
            ) : candidateState === "available" && !meetsMinimum ? (
              <span data-testid="booking-minimum-status" className="text-amber-200">Select the minimum rental length to continue.</span>
            ) : candidateState === "available" ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-3 py-1 text-emerald-300">
                <IconCheck className="h-3 w-3" /> {(fit?.lines.at(-1) as { partial?: boolean } | undefined)?.partial ? "Available at selected times" : "Available for these dates"}
              </span>
            ) : candidateState === "unavailable" ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-rec-500/10 px-3 py-1 text-red-300">
                <IconX className="h-3 w-3" /> Not available for these dates
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/10 px-3 py-1 text-amber-300">
                <IconX className="h-3 w-3" /> That exceeds our stock — max already in your kit
              </span>
            )}
          </div>
        )}

        {start && end && !listing.marketingOnly && listing.bookable !== false && candidateState === "unavailable" && (
          <WaitlistForm key={JSON.stringify([listing._id, startMs, endMs])} listingId={listing._id} start={startMs} end={endMs} />
        )}

        {validRange && !pickupPassed && !meetsMinimum && !(minimumTotal && canExtendDuration) && !minimumThreeDayUnavailable && <p role="status" className="mt-3 text-center text-xs text-amber-200">{validMinimum ? `Choose at least ${minimumDays} rental days for this item.` : "This item's minimum rental period needs a fresh check."}</p>}
        {listing.marketingOnly && pickupPassed && <p role="status" className="mt-3 text-center text-xs text-amber-200">The pickup date has passed. Choose new dates.</p>}
        <button
          onClick={addToKit}
          disabled={!canAdd || adding}
          data-testid="booking-add-to-kit"
          className="btn-primary mt-5 w-full py-3"
        >
          {adding ? "Adding…" : !validRange || pickupPassed ? "Choose rental dates" : !pricesReady ? "Checking price…" : kitFull ? "Kit full" : canAddCopy ? "Add another to kit" : existingDateOnlyItem ? "Already in your kit" : listing.marketingOnly ? "Add to kit" : needsRequestReview ? "Add request to kit" : "Add to kit"}
        </button>
        {addError?.selection === selectionKey && <p role="alert" className="mt-3 text-center text-sm text-amber-200">{addError.message}</p>}

        {!listing.marketingOnly && <div className="mt-3 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] text-white/40">
          <span>✓ Delivered across London</span>
          <span>✓ Security terms shown before payment</span>
          <span>✓ Pro-checked gear</span>
        </div>}
      </div>
    </div>
  );
}
