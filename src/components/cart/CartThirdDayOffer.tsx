"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAction } from "convex/react";
import { api } from "@cvx/_generated/api";
import { rentalDayMs as dayMs, addDaysIso } from "@/lib/dates";
import { rentalTitle } from "@/lib/rentalPresentation";
import { useAccount } from "@/components/account/AccountProvider";
import { formatGbp } from "@/lib/pricing";
import { rentalPricingDays } from "../../../shared/rentalDuration";
import { checkoutDurationUpsellDays } from "../../../shared/checkoutDurationOffers";
import { cartReplacementSnapshot } from "../../../shared/cartReplacementSet";
import { checkoutPaymentFingerprint } from "@/lib/checkoutResume";
import { useCart, type CartItem } from "./CartProvider";
import { quoteWhileRentalCheckoutEnabled } from "../../../shared/checkoutQuoteGate";
import { checkoutQuoteError } from "../../../shared/checkoutQuoteError";

type Preview = { context: string; end: string; change: -1 | 1; total: number; dailyRate: number; saving: number; extra: number; days: number };
type AppliedDuration = { context: string; saving: number };

export function CartThirdDayOffer({ item, currentTotal, customerEmail, quoteEnabled = false }: { item: CartItem; currentTotal: number; customerEmail?: string; quoteEnabled?: boolean }) {
  const cart = useCart(), account = useAccount();
  const priceQuote = useAction(api.checkout.priceQuote);
  const refreshStock = useAction(api.sync.refreshCartStock);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [applied, setApplied] = useState<AppliedDuration | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failedChange, setFailedChange] = useState<-1 | 1 | null>(null);
  const autoOfferKey = useRef<string | null>(null);
  const mounted = useRef(true);
  const quoteEnabledRef = useRef(quoteEnabled);
  quoteEnabledRef.current = quoteEnabled;
  useEffect(() => {
    if (quoteEnabled) return;
    autoOfferKey.current = null;
    setPreview(null);
    setError(null);
    setFailedChange(null);
  }, [quoteEnabled]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const pricingEmail = customerEmail || account.me?.email || "";
  const context = JSON.stringify({ items: cart.items, currentTotal, membership: cart.membership, promo: cart.promo, account: pricingEmail, token: account.token });
  const latestContext = useRef(context);
  latestContext.current = context;
  const activePreview = quoteEnabled && preview?.context === context ? preview : null;
  const upsellDays = checkoutDurationUpsellDays(item.days);
  const appliedContext = (line: CartItem, total: number) => JSON.stringify({
    listingId: line.listingId, start: line.start, end: line.end, pickupTime: line.pickupTime,
    returnTime: line.returnTime, days: line.days, total, membership: cart.membership,
    promo: cart.promo, account: pricingEmail, token: account.token,
    otherItems: cartReplacementSnapshot(cart.items.filter(other => other.key !== item.key)),
  });

  const checkDuration = useCallback(async (change: -1 | 1, confirmed?: Preview, silent = false) => {
    if (!quoteEnabledRef.current || busy || !Number.isFinite(currentTotal)) return;
    setBusy(true); setError(null); setFailedChange(null); setPreview(null);
    try {
      const expectedBasket = cartReplacementSnapshot(cart.items);
      if (!cart.checkoutScope) throw new Error("Your account is still loading. Please try again.");
      const expectedPricing = checkoutPaymentFingerprint(cart.items, cart.membership, cart.promo, cart.checkoutScope);
      const nextEnd = addDaysIso(item.end, change);
      if (nextEnd < item.start) throw new Error("A rental needs at least one day.");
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
      const stock = await refreshStock({ items: nextItems.map(({ listingId, start, end, pickupTime, returnTime, qty }) => ({ listingId, start, end, pickupTime, returnTime, qty })) });
      if (!quoteEnabledRef.current) return;
      if (!Number.isSafeInteger(stock?.checkedAt) || stock.checkedAt < 1 || !Array.isArray(stock.lines) || stock.lines.length !== nextItems.length || stock.lines.some(line => typeof line.ok !== "boolean")) throw new Error("Availability could not be checked. Please try again.");
      if (stock.lines.some(line => !line.ok)) throw new Error("That duration does not fit the available stock for your whole kit.");
      const quote = await quoteWhileRentalCheckoutEnabled(quoteEnabledRef.current, () => priceQuote({
        items: nextItems,
        customerEmail: pricingEmail,
        token: account.token && account.me ? account.token : undefined,
        selectedMembership: cart.membership ? { tier: cart.membership.tier, intro: cart.membership.intro } : undefined,
        promoCode: cart.promo ?? undefined,
        fulfilment: "pickup",
        protection: "verify",
      }));
      if (!quoteEnabledRef.current) return;
      const lineIndex = cart.items.findIndex(line => line.key === item.key);
      const pricedLine = quote.items[lineIndex];
      if (!pricedLine || quote.items.length !== nextItems.length || quote.items.some((line, index) => line.listingId !== String(nextItems[index].listingId) || line.start !== nextItems[index].start || line.end !== nextItems[index].end || (line.pickupTime ?? "") !== (nextItems[index].pickupTime ?? "") || (line.returnTime ?? "") !== (nextItems[index].returnTime ?? "") || (line.offerType ?? "") !== (nextItems[index].offerType ?? "")) || !Number.isFinite(pricedLine.total) || pricedLine.total < 0 || !Number.isFinite(pricedLine.dailyRate) || pricedLine.dailyRate < 0) throw new Error("The updated rental price could not be checked. Please try again.");
      const billableDays = rentalPricingDays(dayMs(item.start), dayMs(nextEnd), item.pickupTime, item.returnTime);
      const total = Math.round(pricedLine.total * 100) / 100;
      const extra = Math.round((total - currentTotal) * 100) / 100;
      const saving = Math.max(0, Math.round((pricedLine.dailyRate * billableDays - total) * 100) / 100);
      if (!mounted.current) return;
      if (latestContext.current !== context) throw new Error("Your basket changed. Review the refreshed offer and try again.");
      const nextPreview = { context, end: nextEnd, change, total, dailyRate: pricedLine.dailyRate, saving, extra, days: billableDays };
      if (confirmed && confirmed.context === context && confirmed.end === nextEnd && confirmed.change === change && confirmed.days === billableDays && confirmed.total === total && confirmed.extra === extra) {
        await cart.updateDatesAsync(item.key, item.start, nextEnd, total, item.pickupTime, item.returnTime,
          `${billableDays} rental day${billableDays === 1 ? "" : "s"} · ${formatGbp(total)} updated in your basket.`, { preserveMembership: true, expectedBasket, expectedPricing, isCurrent: () => mounted.current && latestContext.current === context });
        setApplied({ context: appliedContext({ ...item, end: nextEnd, days: billableDays }, total), saving });
      } else {
        setPreview(nextPreview);
        if (confirmed) setError("The price changed. Review the updated offer before applying it.");
      }
    } catch (reason) {
      if (mounted.current && quoteEnabledRef.current && !silent) {
        setError(checkoutQuoteError(reason, "Could not check this rental duration."));
        setFailedChange(change);
      }
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, [account.me, account.token, busy, cart, context, currentTotal, item, priceQuote, pricingEmail, quoteEnabled, refreshStock]);

  useEffect(() => {
    if (!quoteEnabled || upsellDays === null || busy || activePreview) return;
    const key = context;
    if (autoOfferKey.current === key) return;
    autoOfferKey.current = key;
    void checkDuration(1, undefined, true);
  }, [busy, checkDuration, context, item.days, activePreview, quoteEnabled, upsellDays]);

  function apply() {
    if (!quoteEnabled || !activePreview || busy) return;
    void checkDuration(activePreview.change, activePreview);
  }

  return <div className="min-w-0" data-testid="cart-duration-control">
    <div className="flex items-center justify-end gap-2">
      <span className="cart-duration-price whitespace-nowrap font-display text-lg font-bold text-accent-400" data-testid="cart-item-price">{formatGbp(currentTotal)}</span>
      <div className="inline-flex shrink-0 items-center rounded-full border border-white/10 bg-white/[.035] p-0.5" aria-label={`Rental duration, ${item.days} ${item.days === 1 ? "day" : "days"}`}>
        <button type="button" aria-label={`Remove one rental day from ${rentalTitle(item.title)}`} onClick={() => void checkDuration(-1)} disabled={!quoteEnabled || busy || item.days <= 1} style={{ minWidth: 44, minHeight: 44 }} className="grid h-11 w-11 place-items-center rounded-full text-white/65 transition hover:bg-white/10 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:cursor-not-allowed disabled:opacity-30">
          <svg aria-hidden="true" viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M4 10h12"/></svg>
        </button>
        <span className="min-w-[2.8rem] px-1 text-center text-[10px] font-medium tabular-nums text-white/70">{item.days}d</span>
        <button type="button" aria-label={`Add one rental day to ${rentalTitle(item.title)}`} onClick={() => void checkDuration(1)} disabled={!quoteEnabled || busy} style={{ minWidth: 44, minHeight: 44 }} className="grid h-11 w-11 place-items-center rounded-full text-white/65 transition hover:bg-white/10 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:cursor-wait disabled:opacity-40">
          <svg aria-hidden="true" viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M10 4v12M4 10h12"/></svg>
        </button>
      </div>
    </div>
    {upsellDays !== null && !activePreview && !busy && !error && <p className="mt-1 text-right text-xs leading-4 text-white/60">Use + to check the {upsellDays}-day offer</p>}
    {busy && <p className="mt-1 text-right text-xs text-white/60" role="status">Checking stock and price…</p>}
    {activePreview && <div className="mt-2 rounded-xl border border-emerald-200/15 bg-emerald-200/[.055] p-2.5 text-left" data-testid="cart-duration-preview" aria-live="polite">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs">
        <span className="font-medium text-white/80">{activePreview.days} {activePreview.days === 1 ? "day" : "days"} · {formatGbp(activePreview.total)}</span>
        {activePreview.extra > 0 ? <span className="text-white/55">+{formatGbp(activePreview.extra)}</span> : activePreview.extra < 0 ? <span className="text-emerald-200">−{formatGbp(-activePreview.extra)}</span> : <span className="text-emerald-200">Same price</span>}
      </div>
      {activePreview.days !== item.days + activePreview.change && <p className="mt-1 text-xs leading-5 text-white/75">Return {new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(dayMs(activePreview.end)))} · {activePreview.days} billable {activePreview.days === 1 ? "day" : "days"} based on your times.</p>}
      <p className="mt-1 text-xs leading-5 text-white/65">Gear estimate · discounts and fees confirmed at checkout</p>
      {activePreview.saving > 0 && <p className="mt-1 text-xs leading-5 text-emerald-200">{upsellDays === activePreview.days ? "Add one day · " : ""}save {formatGbp(activePreview.saving)} vs the daily rate</p>}
      <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
        <button type="button" onClick={() => setPreview(null)} style={{ minHeight: 44 }} className="rounded-full px-3 text-xs text-white/65 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Dismiss preview</button>
        <button type="button" onClick={apply} style={{ minHeight: 44 }} className="rounded-full bg-emerald-200 px-3.5 text-xs font-semibold text-emerald-950 transition hover:bg-emerald-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">{activePreview.days !== item.days + activePreview.change ? "Apply new return date" : `Apply ${activePreview.days} ${activePreview.days === 1 ? "day" : "days"}`}</button>
      </div>
    </div>}
    {applied?.context === appliedContext(item, currentTotal) && <p className="mt-1 text-right text-xs font-medium text-emerald-200" role="status" data-testid="cart-third-day-applied">{item.days}-day price applied{applied.saving > 0 ? ` · save ${formatGbp(applied.saving)} vs daily rate` : ""}</p>}
    {error && <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200/20 bg-amber-100/[.045] px-3 py-2 text-left text-xs leading-5 text-amber-100" role="alert"><span className="min-w-0 flex-1">{error}</span>{failedChange !== null && <button type="button" onClick={() => void checkDuration(failedChange)} disabled={busy} className="min-h-11 rounded-lg px-2 font-semibold text-amber-100 underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:opacity-40">Try again</button>}</div>}
  </div>;
}
