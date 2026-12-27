"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAction } from "convex/react";
import { api } from "@cvx/_generated/api";
import { rentalDayMs as dayMs, addDaysIso } from "@/lib/dates";
import { rentalTitle } from "@/lib/rentalPresentation";
import { useAccount } from "@/components/account/AccountProvider";
import { formatGbp } from "@/lib/pricing";
import { isRentalDayCount, rentalPricingDays } from "../../../shared/rentalDuration";
import { validNewRentalDateRange } from "../../../shared/newRentalDates";
import { checkoutDurationNudgeDays, checkoutDurationUpsellDays } from "../../../shared/checkoutDurationOffers";
import { CART_STOCK_SYNC_MAX_AGE_MS } from "../../../shared/cartStockFreshness";
import { cartReplacementSnapshot } from "../../../shared/cartReplacementSet";
import { checkoutPaymentFingerprint } from "@/lib/checkoutResume";
import { withCheckoutReadDeadline } from "@/lib/withCheckoutReadDeadline";
import { useCart, type CartItem } from "./CartProvider";
import { quoteWhileRentalCheckoutEnabled } from "../../../shared/checkoutQuoteGate";
import { checkoutQuoteError } from "../../../shared/checkoutQuoteError";
import { accessoryOfferRecovery, type AccessoryOfferRecovery } from "../../../shared/checkoutAccessoryOffer";
import { CheckoutAccessoryRecovery } from "../checkout/CheckoutAccessoryRecovery";

type Preview = { context: string; end: string; change: -1 | 1; total: number; dailyRate: number; saving: number; extra: number | null; days: number; available: boolean; silent: boolean; expiresAt: number; otherUnconfirmedKeys: string; otherUnconfirmedTitles: string[] };
export type AppliedDuration = { context: string; saving: number; extra: number | null; restoreFocusIndex?: number };
const durationDate = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function adjustedRentalDays(item: CartItem, end: string): number | null {
  const startDay = dayMs(item.start), endDay = dayMs(end), minimum = item.minimumRentalDays ?? 1;
  if (!isRentalDayCount(minimum) || !validNewRentalDateRange(startDay, endDay)) return null;
  try {
    const days = rentalPricingDays(startDay, endDay, item.pickupTime, item.returnTime);
    return days >= minimum ? days : null;
  } catch {
    return null;
  }
}

function thirdDayOfferTitle(extra: number | null, deliverySelected: boolean): string {
  const scope = deliverySelected ? " on this item" : "";
  if (extra !== null && extra < 0) return `Add one more day and save ${formatGbp(-extra)}${scope}`;
  if (extra === null) return "See your three-day minimum price";
  if (extra > 0) return `Add one more day for ${formatGbp(extra)} more${scope}`;
  return deliverySelected ? "Add one more day at the same item price" : "Add one more day at no extra cost";
}

export function CartThirdDayOffer({ item, currentTotal, customerEmail, quoteEnabled = false, currentQuoteReady = false, deliverySelected = false, applied, onApplied }: { item: CartItem; currentTotal: number; customerEmail?: string; quoteEnabled?: boolean; currentQuoteReady?: boolean; deliverySelected?: boolean; applied: AppliedDuration | null; onApplied: (receipt: AppliedDuration) => void }) {
  const cart = useCart(), account = useAccount();
  const priceQuote = useAction(api.checkout.priceQuote);
  const refreshStock = useAction(api.sync.refreshCartDurationStock);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [accessoryRecovery, setAccessoryRecovery] = useState<AccessoryOfferRecovery | null>(null);
  const [failedChange, setFailedChange] = useState<-1 | 1 | null>(null);
  const autoOfferKey = useRef<string | null>(null);
  const mounted = useRef(true);
  const checkingDuration = useRef<object | null>(null);
  const addDayButton = useRef<HTMLButtonElement>(null);
  const removeDayButton = useRef<HTMLButtonElement>(null);
  const applyButton = useRef<HTMLButtonElement>(null);
  const durationControl = useRef<HTMLDivElement>(null);
  const restoredReceipt = useRef<AppliedDuration | null>(null);
  const quoteEnabledRef = useRef(quoteEnabled);
  quoteEnabledRef.current = quoteEnabled;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const pricingEmail = customerEmail || account.me?.email || "";
  const context = JSON.stringify({ key: item.key, items: cartReplacementSnapshot(cart.items), minimumDays: item.minimumRentalDays, currentTotal, currentQuoteReady, membership: cart.membership, promo: cart.promo, scope: cart.checkoutScope, account: pricingEmail, token: account.token });
  const latestContext = useRef(context);
  latestContext.current = context;
  useEffect(() => {
    checkingDuration.current = null;
    autoOfferKey.current = null;
    setPreview(null);
    setBusy(false);
    setError(null);
    setFailedChange(null);
    setAccessoryRecovery(null);
  }, [context, quoteEnabled]);
  const activePreview = quoteEnabled && preview?.context === context ? preview : null;
  // Keep the result to suppress the savings nudge after a background stock
  // conflict. Show the explanation only when the renter requests the change.
  const showPreview = activePreview && (activePreview.available || !activePreview.silent);
  const thirdDayOffer = !!activePreview && activePreview.change === 1 &&
    item.days === 2 && activePreview.days === 3;
  const canShorten = item.days > 1 && adjustedRentalDays(item, addDaysIso(item.end, -1)) !== null;
  const extendedDays = adjustedRentalDays(item, addDaysIso(item.end, 1));
  const canExtend = extendedDays !== null;
  const upsellDays = checkoutDurationUpsellDays(item.days, extendedDays);
  const baselineQuoteReady = currentQuoteReady && Number.isFinite(currentTotal);
  // An old basket can contain a two-day line after the listing's minimum has
  // changed to three days. Its current quote correctly fails validation, but
  // the renter still needs a safe way to re-quote that same line at three days.
  // The target price and stock are still checked against the full basket below.
  const canRepairThreeDayMinimum = item.days === 2 && item.minimumRentalDays === 3 && extendedDays === 3;
  const canCompareDuration = !!cart.checkoutScope && (baselineQuoteReady || (quoteEnabled && canRepairThreeDayMinimum));
  const nudgeDays = checkoutDurationNudgeDays(upsellDays, quoteEnabled, canCompareDuration, !!activePreview, busy, !!error);
  const appliedContext = (line: CartItem, total: number) => JSON.stringify({
    listingId: line.listingId, start: line.start, end: line.end, pickupTime: line.pickupTime,
    returnTime: line.returnTime, days: line.days, total, membership: cart.membership,
    promo: cart.promo, account: pricingEmail, token: account.token,
    otherItems: cartReplacementSnapshot(cart.items.filter(other => other.key !== item.key)),
  });
  const appliedToThisItem = !!applied && applied.context === appliedContext(item, currentTotal);
  useEffect(() => {
    if (!applied || applied.restoreFocusIndex === undefined || applied.restoreFocusIndex !== cart.items.findIndex(line => line.key === item.key) || !appliedToThisItem || restoredReceipt.current === applied) return;
    restoredReceipt.current = applied;
    if (document.activeElement === document.body) durationControl.current?.focus({ preventScroll: true });
  }, [applied, appliedToThisItem, cart.items, item.key]);

  const checkDuration = useCallback(async (change: -1 | 1, confirmed?: Preview, silent = false) => {
    if (!quoteEnabledRef.current || !cart.checkoutScope || !canCompareDuration || checkingDuration.current || !Number.isFinite(currentTotal)) return;
    const request = {};
    checkingDuration.current = request;
    const isCurrent = () => mounted.current && checkingDuration.current === request && quoteEnabledRef.current && latestContext.current === context;
    setBusy(true); setError(null); setAccessoryRecovery(null); setFailedChange(null);
    if (!confirmed) setPreview(null);
    try {
      const expectedBasket = cartReplacementSnapshot(cart.items);
      const expectedPricing = checkoutPaymentFingerprint(cart.items, cart.membership, cart.promo, cart.checkoutScope);
      const nextEnd = addDaysIso(item.end, change);
      const billableDays = adjustedRentalDays(item, nextEnd);
      if (billableDays === null) throw new Error("Choose a date range that meets this item's minimum rental period.");
      const nextItems = cart.items.map(line => ({
        listingId: line.listingId as any,
        title: line.title,
        start: dayMs(line.start),
        end: dayMs(line.key === item.key ? nextEnd : line.end),
        pickupTime: line.pickupTime || undefined,
        returnTime: line.returnTime || undefined,
        qty: 1,
        total: line.total,
        deposit: line.deposit,
        offerType: line.offerType,
      }));
      const quote = await quoteWhileRentalCheckoutEnabled(quoteEnabledRef.current, () => withCheckoutReadDeadline(priceQuote({
        items: nextItems,
        customerEmail: pricingEmail,
        token: account.token && account.me ? account.token : undefined,
        selectedMembership: cart.membership ? { tier: cart.membership.tier, intro: cart.membership.intro } : undefined,
        promoCode: cart.promo ?? undefined,
        fulfilment: "pickup",
        protection: "verify",
      }), "The price check took too long. Your dates are unchanged."));
      if (!isCurrent()) return;
      const lineIndex = cart.items.findIndex(line => line.key === item.key);
      const pricedLine = quote.items[lineIndex];
      if (!pricedLine || quote.items.length !== nextItems.length || quote.items.some((line, index) => line.listingId !== String(nextItems[index].listingId) || line.start !== nextItems[index].start || line.end !== nextItems[index].end || (line.pickupTime ?? "") !== (nextItems[index].pickupTime ?? "") || (line.returnTime ?? "") !== (nextItems[index].returnTime ?? "") || (line.offerType ?? "") !== (nextItems[index].offerType ?? "")) || !Number.isFinite(pricedLine.total) || pricedLine.total < 0 || !Number.isFinite(pricedLine.dailyRate) || pricedLine.dailyRate < 0) throw new Error("The updated rental price could not be checked. Please try again.");
      const stock = await withCheckoutReadDeadline(refreshStock({
        items: nextItems.map(({ listingId, start, end, pickupTime, returnTime, qty }) => ({ listingId, start, end, pickupTime, returnTime, qty })),
        lineIndex,
      }), "The stock check took too long. Your dates are unchanged.");
      if (!isCurrent()) return;
      if (!Number.isSafeInteger(stock?.checkedAt) || stock.checkedAt < 1 || typeof stock.available !== "boolean" ||
          !Array.isArray(stock.otherUnconfirmedIndices) || stock.otherUnconfirmedIndices.some(index => !Number.isSafeInteger(index) || index < 0 || index >= nextItems.length || index === lineIndex))
        throw new Error("Availability could not be checked. Please try again.");
      const { available } = stock;
      const otherUnconfirmedTitles = [...new Set(stock.otherUnconfirmedIndices.map(index =>
        rentalTitle(nextItems[index].title || "Rental item"),
      ))];
      const otherUnconfirmedKeys = JSON.stringify([...new Set(stock.otherUnconfirmedIndices.map(index => cart.items[index].key))].sort());
      const total = Math.round(pricedLine.total * 100) / 100;
      const extra = baselineQuoteReady ? Math.round((total - currentTotal) * 100) / 100 : null;
      const saving = Math.max(0, Math.round((pricedLine.dailyRate * billableDays - total) * 100) / 100);
      const receivedAt = Date.now();
      const expiresAt = Math.max(receivedAt + 1000, Math.min(stock.checkedAt, receivedAt) + CART_STOCK_SYNC_MAX_AGE_MS);
      const nextPreview = { context, end: nextEnd, change, total, dailyRate: pricedLine.dailyRate, saving, extra, days: billableDays, available, silent, expiresAt, otherUnconfirmedKeys, otherUnconfirmedTitles };
      if (confirmed && !available) {
        setPreview(nextPreview);
      } else if (confirmed && confirmed.context === context && confirmed.end === nextEnd && confirmed.change === change && confirmed.days === billableDays && confirmed.total === total && confirmed.extra === extra && confirmed.saving === saving && confirmed.otherUnconfirmedKeys === otherUnconfirmedKeys) {
        const restoreFocus = document.activeElement === applyButton.current;
        await cart.updateDatesAsync(item.key, item.start, nextEnd, total, item.pickupTime, item.returnTime,
          `${billableDays} rental day${billableDays === 1 ? "" : "s"} · ${formatGbp(total)} updated in your basket.`, { preserveMembership: true, expectedBasket, expectedPricing, isCurrent });
        onApplied({ context: appliedContext({ ...item, end: nextEnd, days: billableDays }, total), saving, extra, ...(restoreFocus ? { restoreFocusIndex: lineIndex } : {}) });
        if (isCurrent()) setPreview(null);
      } else {
        setPreview(nextPreview);
        if (confirmed) setError("The offer changed. Review the updated price and availability before applying it.");
      }
    } catch (reason) {
      if (isCurrent() && !silent) {
        setPreview(null);
        setError(checkoutQuoteError(reason, "Could not check this rental duration."));
        const recovery = accessoryOfferRecovery(reason, cart.items, cart.checkoutScope);
        setAccessoryRecovery(recovery);
        setFailedChange(recovery ? null : change);
      }
    } finally {
      if (checkingDuration.current === request) {
        checkingDuration.current = null;
        if (mounted.current) setBusy(false);
      }
    }
  }, [account.me, account.token, baselineQuoteReady, canCompareDuration, cart, context, currentTotal, item, onApplied, priceQuote, pricingEmail, refreshStock]);

  useEffect(() => {
    if (!quoteEnabled || !canCompareDuration || upsellDays === null || busy || activePreview) return;
    const key = context;
    if (autoOfferKey.current === key) return;
    autoOfferKey.current = key;
    void checkDuration(1, undefined, true);
  }, [canCompareDuration, busy, checkDuration, context, item.days, activePreview, quoteEnabled, upsellDays]);

  useEffect(() => {
    if (!activePreview || busy) return;
    const timer = setTimeout(() => {
      autoOfferKey.current = null;
      setPreview(current => current === activePreview ? null : current);
    }, Math.max(0, activePreview.expiresAt - Date.now() + 1));
    return () => clearTimeout(timer);
  }, [activePreview, busy]);

  function apply() {
    if (!quoteEnabled || !canCompareDuration || !activePreview || busy) return;
    void checkDuration(activePreview.change, activePreview);
  }

  return <div ref={durationControl} tabIndex={-1} aria-label={`Rental duration for ${rentalTitle(item.title)}`} className="min-w-0 rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100" data-testid="cart-duration-control">
    <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
      <span className="cart-duration-price whitespace-nowrap font-display text-lg font-bold text-accent-400" data-testid="cart-item-price">{formatGbp(currentTotal)}</span>
      <div className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-amber-100/20 bg-gradient-to-br from-white/[.07] to-white/[.02] p-0.5 shadow-lg shadow-black/15" aria-label={`Rental duration, ${item.days} ${item.days === 1 ? "day" : "days"}`}>
        <button ref={removeDayButton} type="button" aria-label={`Remove one rental day from ${rentalTitle(item.title)}`} onClick={() => void checkDuration(-1)} disabled={!quoteEnabled || !cart.checkoutScope || !baselineQuoteReady || busy || !canShorten} className="grid h-11 w-11 min-h-11 min-w-11 place-items-center rounded-full text-white/65 transition hover:bg-amber-100/10 hover:text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:cursor-not-allowed disabled:opacity-30">
          <svg aria-hidden="true" viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M4 10h12"/></svg>
        </button>
        <span className="min-w-[2.4rem] px-1 text-center text-sm font-bold tabular-nums text-amber-50">{item.days}<small className="ml-0.5 text-[10px] font-medium text-white/55">d</small></span>
        <button ref={addDayButton} type="button" aria-label={`Add one rental day to ${rentalTitle(item.title)}`} onClick={() => void checkDuration(1)} disabled={!quoteEnabled || !canCompareDuration || busy || !canExtend} className="grid h-11 w-11 min-h-11 min-w-11 place-items-center rounded-full text-white/65 transition hover:bg-amber-100/10 hover:text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:cursor-not-allowed disabled:opacity-40">
          <svg aria-hidden="true" viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M10 4v12M4 10h12"/></svg>
        </button>
      </div>
    </div>
    {nudgeDays !== null && <div className="mt-2 flex items-center gap-2 rounded-xl border border-amber-100/15 bg-gradient-to-r from-amber-200/[.08] to-white/[.02] px-2.5 py-2 text-left text-amber-50" data-testid="cart-duration-nudge">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-amber-100/20 bg-amber-100/[.07] text-amber-200" aria-hidden="true"><svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M4 17.5 9.1 12l3.2 3.2L20 7.5"/><path d="M14.8 7.5H20v5.2"/></svg></span>
      <button type="button" onClick={() => void checkDuration(1)} className="min-h-11 text-left text-xs font-semibold text-amber-50 underline decoration-amber-100/35 underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">{canRepairThreeDayMinimum && !baselineQuoteReady ? "Check the 3-day minimum price" : `See the ${nudgeDays}-day total and savings`}</button>
    </div>}
    {busy && <p className="mt-2 flex items-center justify-end gap-2 text-xs text-white/60" role="status"><span aria-hidden="true" className="h-2 w-2 animate-pulse rounded-full bg-amber-200"/><span>Checking availability and price…</span></p>}
    {showPreview && activePreview && <div className="relative isolate mt-2 overflow-hidden rounded-2xl border border-amber-100/25 bg-[radial-gradient(ellipse_at_0%_0%,rgba(240,195,137,.12),transparent_58%),linear-gradient(145deg,rgba(37,34,31,.97),rgba(22,23,25,.96)_62%,rgba(34,30,27,.97))] p-3 text-left text-white shadow-raised shadow-black/25 before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:bg-[linear-gradient(112deg,transparent_12%,rgba(255,255,255,.035)_43%,transparent_62%)]" data-testid="cart-duration-preview" aria-live="polite">
      <div className="flex min-w-0 items-center gap-2">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-amber-100/25 bg-amber-100/[.08] text-amber-200 shadow-[0_0_18px_rgba(240,195,137,.1)]" aria-hidden="true"><svg className="h-6 w-6 animate-[spin_18s_linear_infinite] motion-reduce:animate-none" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.35"><path d="M16 3.5v5M16 23.5v5M3.5 16h5M23.5 16h5M7.16 7.16l3.54 3.54m10.6 10.6 3.54 3.54m0-17.68-3.54 3.54m-10.6 10.6-3.54 3.54"/><circle cx="16" cy="16" r="8.5"/><circle cx="16" cy="16" r="2"/></svg></span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold leading-snug text-amber-50" data-testid="cart-duration-offer-title">{!activePreview.available ? "Dates unavailable" : thirdDayOffer ? thirdDayOfferTitle(activePreview.extra, deliverySelected) : `${activePreview.days}-day rental quote`}</p>
        </div>
      </div>
      {activePreview.available && <>
        <div className="my-3 flex gap-1" aria-hidden="true">
          {Array.from({ length: Math.min(activePreview.days, 7) }, (_, dayIndex) => <span key={dayIndex} className="h-[3px] flex-1 rounded-full bg-gradient-to-r from-[#c28d5c] to-[#f3d09d] shadow-[0_0_8px_rgba(243,208,157,.2)]"/>)}
        </div>
        <div className="flex items-center justify-between gap-2 rounded-xl border border-white/[.08] bg-black/20 px-3 py-2">
          <div><span className="block text-xs text-white/65">Item rental total</span><strong className="mt-0.5 block text-base font-bold tabular-nums text-amber-50">{formatGbp(activePreview.total)}</strong></div>
          {activePreview.extra === null
            ? <span className="shrink-0 rounded-full border border-amber-100/20 bg-amber-100/[.06] px-2 py-1 text-[10px] font-bold text-amber-100">Minimum applies</span>
            : <span className={`shrink-0 rounded-full border px-2 py-1 text-[10px] font-bold tabular-nums ${activePreview.extra > 0 ? "border-amber-100/20 bg-amber-100/[.06] text-amber-100" : activePreview.extra < 0 ? "border-emerald-200/20 bg-emerald-200/[.07] text-emerald-100" : "border-white/10 bg-white/[.04] text-white/70"}`}>{activePreview.extra > 0 ? `+${formatGbp(activePreview.extra)}` : activePreview.extra < 0 ? `−${formatGbp(-activePreview.extra)}` : deliverySelected ? "Same item price" : "Same price"}</span>}
        </div>
        <p data-testid="cart-duration-proposed-return" className="mt-2 text-xs leading-relaxed text-white/75">
          Return {durationDate.format(dayMs(activePreview.end))}{item.returnTime ? ` at ${item.returnTime} London time` : ""}
          {activePreview.days !== item.days + activePreview.change && <> · {activePreview.days} billable {activePreview.days === 1 ? "day" : "days"} based on your times.</>}
        </p>
        {activePreview.saving > 0 && <p className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-emerald-200" data-testid="cart-duration-rate-saving"><span aria-hidden="true" className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-emerald-200/10">↘</span>Save {formatGbp(activePreview.saving)} compared with {thirdDayOffer ? "three daily rates" : "daily pricing"}</p>}
      </>}
      {activePreview.available && activePreview.otherUnconfirmedTitles.length > 0 && <p className="mt-2 text-xs leading-5 text-amber-100/85" data-testid="cart-duration-other-unavailable">
        Review availability for these other items before checkout: {activePreview.otherUnconfirmedTitles.join(", ")}.
      </p>}
      {activePreview.available && deliverySelected && <p className="mt-2 text-xs leading-5 text-white/65" data-testid="cart-duration-delivery-note">The delivery fare is recalculated for your new dates after you apply this offer. Review it before paying.</p>}
      {!activePreview.available && <div className="mt-2 rounded-xl border border-amber-200/20 bg-amber-100/[.045] p-2.5" data-testid="cart-duration-unavailable" role="status">
        <p className="text-xs font-medium text-amber-100">Unavailable for these dates: {rentalTitle(item.title || "Rental item")}.</p>
        <p className="mt-1 text-xs leading-5 text-white/65">Your current dates are unchanged. Gaffer can check for compatible alternatives.</p>
        <button type="button" onClick={() => window.dispatchEvent(new CustomEvent("dbc:open-gaffer-chat", { detail: { prompt: `Check availability for my kit from ${item.start} to ${activePreview.end}. Suggest compatible alternatives for ${rentalTitle(item.title || "Rental item")} for those dates.` } }))} className="mt-2 min-h-11 rounded-lg border border-amber-200/25 px-3 text-xs font-medium text-amber-100 transition hover:bg-amber-100/[.08] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Ask Gaffer for alternatives</button>
      </div>}
      <div className={activePreview.available ? "mt-3 flex flex-wrap gap-2" : "mt-3 flex justify-end"}>
        {activePreview.available && <button ref={applyButton} type="button" data-testid="cart-duration-apply" onClick={apply} aria-disabled={busy} className="min-h-11 min-w-32 flex-1 whitespace-nowrap rounded-xl border border-[#f9dcb4]/80 bg-gradient-to-br from-[#f2d09e] to-[#c89460] px-3.5 py-1.5 text-sm font-bold text-[#21180f] shadow-lg shadow-[#aa7039]/20 transition hover:-translate-y-px hover:from-[#f8deb4] hover:to-[#d6a572] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 motion-reduce:transform-none aria-disabled:cursor-wait aria-disabled:opacity-65">{busy ? "Checking offer…" : activePreview.days !== item.days + activePreview.change ? "Apply return date" : `Apply ${activePreview.days} ${activePreview.days === 1 ? "day" : "days"}`}</button>}
        <button type="button" data-testid="cart-duration-keep" disabled={busy} onClick={() => {
          (activePreview.change === 1 ? addDayButton : removeDayButton).current?.focus();
          setPreview(null);
          setError(null);
        }} className="min-h-11 min-w-32 flex-1 whitespace-nowrap rounded-xl border border-white/10 bg-white/[.03] px-2 py-1.5 text-sm font-medium text-white/70 transition hover:border-white/20 hover:bg-white/[.07] hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Keep current dates</button>
      </div>
    </div>}
    {quoteEnabled && applied?.context === appliedContext(item, currentTotal) && <p className="mt-1.5 text-right text-xs font-medium text-emerald-200" role="status" data-testid="cart-third-day-applied">
      {item.days}-day price applied{applied.extra !== null && applied.extra < 0
        ? ` · −${formatGbp(-applied.extra)} from previous item total`
        : applied.saving > 0 ? ` · save ${formatGbp(applied.saving)} total vs daily rates` : ""}
    </p>}
    {error && <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200/20 bg-amber-100/[.045] px-3 py-2 text-left text-xs leading-5 text-amber-100" role="alert"><span className="min-w-0 flex-1">{error}</span>{failedChange !== null && <button type="button" onClick={() => void checkDuration(failedChange)} disabled={busy} className="min-h-11 rounded-lg px-2 font-semibold text-amber-100 underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:opacity-40">Try again</button>}</div>}
    {error && <CheckoutAccessoryRecovery recovery={accessoryRecovery} items={cart.items} scope={cart.checkoutScope} removeMany={cart.removeManyAsync} onRemoved={() => { setError(null); setAccessoryRecovery(null); }} />}
  </div>;
}
