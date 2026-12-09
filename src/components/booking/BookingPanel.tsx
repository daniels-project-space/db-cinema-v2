"use client";

import { useMemo, useRef, useState } from "react";
import { useQuery, useMutation } from "convex/react";
import { useAccount } from "@/components/account/AccountProvider";
import { api } from "@cvx/_generated/api";
import { formatRate, quote as computeQuote, type Pricing } from "@/lib/pricing";
import { Calendar } from "@/components/booking/Calendar";
import { useCalendarStock } from "./useCalendarStock";
import { addDaysIso, dayMs } from "@/lib/dates";
import { rentalPricingDays } from "../../../shared/rentalDuration";
import { useCart } from "@/components/cart/CartProvider";
import { IconCheck, IconX } from "@/components/icons";
import { stockDisplayState } from "@/lib/stockDisplayState";
import { recordUnavailableDemand } from "@/lib/demandTracking";


function WaitlistForm({ listingId, start, end }: { listingId: string; start: number; end: number }) {
  const account = useAccount();
  const addWait = useMutation(api.waitlist.add);
  const [email, setEmail] = useState(account.me?.email ?? "");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const valid = /\S+@\S+\.\S+/.test(email);
  async function go() {
    if (!valid) return;
    setBusy(true);
    setErr(null);
    try {
      await addWait({ email: email.trim(), token: account.token ?? undefined, listingId: listingId as any, start, end });
      setDone(true);
    } catch (e: any) {
      const m = String(e?.message || "").match(/Uncaught Error:\s*(.+?)(?:\n|$)/);
      setErr(m ? m[1] : "Couldn't set the alert — please try again.");
    } finally {
      setBusy(false);
    }
  }
  if (done)
    return (
      <div className="mt-3 rounded-lg bg-emerald-500/10 px-3 py-2.5 text-center text-xs text-emerald-300">
        Done — we'll email you if it frees up for these dates ✓
      </div>
    );
  return (
    <div className="mt-3 rounded-lg bg-white/[0.03] p-3">
      <div className="text-center text-xs text-white/55">Booked out — get an email if it frees up:</div>
      <div className="mt-2 flex gap-2">
        <input
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@email.com"
          type="email"
          className="input flex-1 text-sm"
        />
        <button
          onClick={go}
          disabled={!valid || busy}
          className="shrink-0 rounded-full bg-accent-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-accent-600 disabled:opacity-50"
        >
          {busy ? "…" : "Notify me"}
        </button>
      </div>
      {err && <div className="mt-1 text-center text-[11px] text-rose-300">{err}</div>}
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
}) {
  const cart = useCart();
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const addPending = useRef(false);
  const track = useMutation(api.analytics.track);
  const policy = useQuery(api.settings.get, {});
  const calendarStock=useCalendarStock(listing._id,month,cart.items,!!listing.marketingOnly,start&&!end?start:null);
  const validOrder = !start || !end || start <= end;
  const blockedDays=new Set([...unavailable,...calendarStock.unavailable]);
  const minimumDays = listing.minimumRentalDays ?? 1;
  const validMinimum = Number.isSafeInteger(minimumDays) && minimumDays > 0;
  const days = start && end && validOrder ? rentalPricingDays(dayMs(start), dayMs(end)) : 0;
  const meetsMinimum = validMinimum && days >= minimumDays;
  const q = useMemo(
    () => meetsMinimum ? computeQuote(listing.pricing, days) : null,
    [listing.pricing, days, meetsMinimum],
  );
  const rateLadder = useMemo(
    () => validMinimum ? computeQuote(listing.pricing, 1).ladder.filter((tier) => tier.days >= minimumDays && (tier.days === 3 || tier.days === 7)) : [],
    [listing.pricing, minimumDays, validMinimum],
  );
  const securitySummary = policy === undefined
    ? "Checking"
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
  const securityDetails = policy === undefined
    ? "Checking rental terms…"
    : "The exact amount and terms are shown in checkout before you pay.";

  const startMs = start ? dayMs(start) : 0;
  const endMs = end ? dayMs(end) : 0;
  const nextEnd = end ? addDaysIso(end, 1) : null;
  const kitFull = cart.items.length >= 100;
  const stockInputs = cart.items.map(item => ({
    listingId: item.listingId as any,
    start: dayMs(item.start),
    end: dayMs(item.end),
    pickupTime: item.pickupTime,
    returnTime: item.returnTime,
  }));
  const canCheckSelection = !!start && !!end && validOrder && !kitFull && !listing.marketingOnly;
  const durationExtensionAvailability = useQuery(
    api.availability.forCartLines,
    canCheckSelection && nextEnd && listing.bookable !== false
      ? { items: [...stockInputs, { listingId: listing._id as any, start: startMs, end: dayMs(nextEnd) }] }
      : "skip",
  );
  const extensionState = stockDisplayState(durationExtensionAvailability?.lines.at(-1));
  const canExtendDuration = extensionState === "available";
  const threeDayQuote = days === 2 && validMinimum && minimumDays <= 3 ? computeQuote(listing.pricing, 3) : null;
  const thirdDayCost = threeDayQuote && q ? Math.round((threeDayQuote.total - q.total) * 100) / 100 : null;
  const thirdDayPrice = thirdDayCost === null ? null : thirdDayCost > 0
    ? `£${formatRate(thirdDayCost)} more in total`
    : thirdDayCost < 0 ? `£${formatRate(-thirdDayCost)} less in total` : "the same total";
  const minimumTotal = threeDayQuote && minimumDays === 3 ? `£${formatRate(threeDayQuote.total)} total` : null;
  const extendLabel = canExtendDuration ? minimumTotal ?? thirdDayPrice : null;
  // Keep the entire basket as stock input. Use the result for this candidate
  // so an unavailable rental in a different period cannot hide this offer.
  const fit = useQuery(
    api.availability.forCartLines,
    canCheckSelection
      ? { items: [...stockInputs, { listingId: listing._id as any, start: startMs, end: endMs }] }
      : "skip",
  );
  const candidateState = stockDisplayState(fit?.lines.at(-1));
  // Marketing requests are recorded by cart.add; the basket checks stock and
  // offers replacements before checkout rather than blocking demand collection.
  const needsRequestReview = !!(listing.marketingOnly || listing.bookable === false || candidateState === "unavailable" || candidateState === "kit-limit");
  const canAdd = !!(start && end && q && validOrder && !kitFull && (listing.marketingOnly || listing.bookable !== false));

  async function addToKit() {
    if (!canAdd || !q || !start || !end || addPending.current) return;
    addPending.current = true;
    setAdding(true);
    setAddError(null);
    let added: boolean;
    try {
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
      });
    } catch {
      setAddError("Couldn’t confirm the update. Check your kit before trying again.");
      return;
    } finally {
      addPending.current = false;
      setAdding(false);
    }
    if (!added) return;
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
        partial={calendarStock.partial}
        allowUnavailable
        touchFriendly={touchFriendlyCalendar}
        onPick={onPick}
      />

      {!calendarStock.ready && <div role="status" className="text-sm text-white/70">{calendarStock.error ? <>Couldn’t check these dates. <button type="button" className="underline text-accent-300" onClick={()=>void calendarStock.retry()}>Retry availability</button></> : "Checking available dates…"}</div>}

      {start&&end&&<p className="rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2.5 text-xs text-white/50">Exact pickup and return times are chosen at checkout.</p>}
      {start&&end&&needsRequestReview&&!listing.marketingOnly&&<p role="status" className="rounded-xl border border-amber-300/20 bg-amber-300/[.05] p-3 text-xs leading-5 text-amber-100/80">{listing.bookable === false ? "This listing needs an availability check." : "These dates need a check. Add the item to your kit and we’ll confirm the full kit before payment."}</p>}
      <div className="spot gradient-border rounded-2xl p-5">
        {/* base rate row */}
        <div className="flex items-baseline justify-between">
          <span className="hud-label">Day rate from</span>
          <div>
            <span className="font-display text-2xl font-bold text-accent-400">
              £{formatRate(listing.pricing.daily)}
            </span>
            <span className="text-sm text-white/40"> /day</span>
          </div>
        </div>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-white/45" aria-label="Multi-day rental rates">
          {rateLadder.map((tier) => (
            <span key={tier.days}>
              {tier.label} <span className="font-medium text-white/70">£{formatRate(tier.total)} total</span>
            </span>
          ))}
        </div>

        {demand >= 120 && !listing.marketingOnly && (
          <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-full bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-300">
            In demand — book early to lock your dates
          </div>
        )}

        {days > 0 ? (
          <div className="mt-4 border-t border-white/5 pt-4">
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
                <p className="mt-1 text-right text-[11px] text-white/50">Discounts and fees are confirmed at checkout.</p>
                {q.saved > 0 && (
                  <div className="mt-1.5 text-right text-xs font-medium text-emerald-300" role="status" data-testid="booking-duration-saving">
                    ✓ {q.tier.label} discount applied · save £{formatRate(q.saved)}{(q.days === 3 && listing.pricing.day3Total !== undefined) || (q.days === 7 && listing.pricing.day7Total !== undefined) ? "" : ` (${q.discountPercent}% before whole-pound rounding)`}
                  </div>
                )}
              </>
            )}
            {start && end && !listing.marketingOnly && listing.bookable !== false && (
              <div className="mt-3 rounded-xl border border-white/[0.08] bg-black/20 p-2.5" data-testid="booking-duration-control">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs text-white/60">Rental length</span>
                  <div className="inline-flex items-center gap-2">
                    <button type="button" data-testid="booking-duration-decrease" aria-label="Remove one rental day" onClick={() => days > 1 && onEndChange(addDaysIso(end, -1))} disabled={days <= 1} className="grid h-8 w-8 place-items-center rounded-full border border-white/10 text-base text-white/75 transition hover:border-accent-300/40 hover:text-white disabled:cursor-not-allowed disabled:opacity-35">−</button>
                    <span className="min-w-14 text-center text-xs font-medium text-white/80">{days} day{days === 1 ? "" : "s"}</span>
                    <button type="button" data-testid="booking-duration-increase" aria-label={extendLabel ? `Add one day for ${extendLabel}` : "Add one rental day"} onClick={() => nextEnd && canExtendDuration && onEndChange(nextEnd)} disabled={!canExtendDuration} className="grid h-8 w-8 place-items-center rounded-full border border-accent-200/25 bg-accent-200/[.08] text-base text-accent-100 transition hover:bg-accent-200/[.16] disabled:cursor-not-allowed disabled:opacity-35">+</button>
                  </div>
                </div>
                {threeDayQuote && (
                  <p className="mt-2 border-t border-white/[.07] pt-2 text-[11px] leading-4 text-white/65" role="status" data-testid="booking-third-day-offer">
                    {kitFull ? "Your kit has reached its item limit."
                      : extensionState === "checking" ? "Checking the extra day…"
                      : extensionState === "unknown" ? <>Stock check needs a refresh. <button type="button" className="underline text-accent-300" onClick={() => void calendarStock.retry()}>Retry</button></>
                      : canExtendDuration
                        ? minimumTotal
                          ? <>3-day minimum · <span className="font-medium text-white">{minimumTotal}</span></>
                          : <>Add one day for <span className="font-medium text-white">{thirdDayPrice}</span>{thirdDayCost !== null && thirdDayCost > 0 && threeDayQuote.saved > 0 && <> and save <span className="font-medium text-emerald-200">£{formatRate(threeDayQuote.saved)}</span> against three daily rates</>}.</>
                        : "This item can’t be extended by one day on these dates."}
                  </p>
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
        <details data-testid="mobile-security-details" aria-label="Deposit and card authorisation details" className="group mt-3 rounded-xl border border-white/[0.07] bg-white/[0.025] sm:hidden">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl px-3 py-2 text-[11px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black">
            <span className="min-w-0 flex-1 truncate font-medium text-white/75">Rental security</span>
            <span className="shrink-0 rounded-full bg-white/[0.05] px-2 py-1 text-[10px] text-white/55">{securitySummary}</span>
            <span aria-hidden="true" className="shrink-0 text-accent-300 transition-transform group-open:rotate-180">⌄</span>
          </summary>
          <div className="border-t border-white/[0.07] px-3 pb-3 pt-2 text-xs text-white/55">
            <p className="font-medium text-white/75">{securityHeading}</p>
            <p className="mt-1">{securityDetails}</p>
          </div>
        </details>

        {/* availability (unit-aware, whole-cart) */}
        {start && end && !listing.marketingOnly && (
          <div className="mt-3 flex justify-center text-xs">
            {!validOrder ? (
              <span className="text-amber-200">Choose a valid date range.</span>
            ) : kitFull ? (
              <span className="text-amber-200">Your kit has reached its item limit.</span>
            ) : fit === undefined || !calendarStock.ready ? (
              <span className="text-white/30">{calendarStock.refreshRequired ? <>Stock check needs a refresh. <button type="button" className="underline text-accent-300" onClick={() => void calendarStock.retry()}>Retry</button></> : "Checking availability…"}</span>
            ) : candidateState === "checking" ? (
              <span className="text-white/30">Checking availability…</span>
            ) : candidateState === "unknown" ? (
              <span className="text-amber-300">Stock check needs a refresh. <button type="button" className="underline" onClick={() => void calendarStock.retry()}>Retry</button></span>
            ) : candidateState === "available" ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-3 py-1 text-emerald-300">
                <IconCheck className="h-3 w-3" /> Available for these dates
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
          <WaitlistForm listingId={listing._id} start={startMs} end={endMs} />
        )}

        {start && end && validOrder && !meetsMinimum && !(minimumTotal && canExtendDuration) && <p role="status" className="mt-3 text-center text-xs text-amber-200">{validMinimum ? `Choose at least ${minimumDays} rental days for this item.` : "This item's minimum rental period needs a fresh check."}</p>}
        <button
          onClick={addToKit}
          disabled={!canAdd || adding}
          data-testid="booking-add-to-kit"
          className="btn-primary mt-5 w-full py-3"
        >
          {adding ? "Adding…" : !start || !end ? "Choose rental dates" : kitFull ? "Kit full" : needsRequestReview && !listing.marketingOnly ? "Add request to kit" : "Add to kit"}
        </button>
        {addError && <p role="alert" className="mt-3 text-center text-sm text-amber-200">{addError}</p>}

        {!listing.marketingOnly && <div className="mt-3 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] text-white/40">
          <span>✓ Delivered across London</span>
          <span>✓ Security terms shown before payment</span>
          <span>✓ Pro-checked gear</span>
        </div>}
      </div>
    </div>
  );
}
