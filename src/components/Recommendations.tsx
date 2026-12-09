"use client";
import { useLiveRecommendations } from "@/components/useLiveRecommendations";
import { SmartImage } from "@/components/SmartImage";

import { useState, useEffect, useRef } from "react";
import { liveWindow, stockLines } from "@/lib/liveRecommendations";
import { automaticRecommendation } from "../../shared/recommendationPolicy";
import { useAction, useConvex, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import { formatGbp, formatRate } from "@/lib/pricing";
import { useCart } from "@/components/cart/CartProvider";
import { useCheckoutStatus } from "@/components/cart/CheckoutStatus";
import { useAccount } from "@/components/account/AccountProvider";
import { addDaysIso, rentalDayMs as dayMs } from "@/lib/dates";
import { assertMinimumRentalDays, rentalPricingDays } from "../../shared/rentalDuration";
import { IconCheck, IconPlus } from "@/components/icons";
import { quoteWhileRentalCheckoutEnabled } from "../../shared/checkoutQuoteGate";
import { checkoutQuoteError } from "../../shared/checkoutQuoteError";
import { stockDisplayState } from "@/lib/stockDisplayState";

type PricedRecommendation = { id: string; total: number; perDay: number };
type RecommendationPreview = { key: string; items: PricedRecommendation[]; total: number; saving: number; days: number; usesMinimumRate: boolean };

export function Recommendations({
  slug,
  start,
  end,
  days,
  title = "Frequently rented together",
  onChooseDates,
}: {
  slug?: string;
  start: string | null;
  end: string | null;
  days: number;
  title?: string;
  onChooseDates?: () => void;
}) {
  const cart = useCart();
  const checkout = useCheckoutStatus("rental");
  const checkoutEnabled = checkout.enabled === true;
  const account = useAccount();
  const convex = useConvex();
  const priceQuote = useAction(api.checkout.priceQuote);
  const cartIds = cart.items.map((i) => i.listingId as any);
  const seeds =
    useQuery(api.recommendations.forContext, {
      slug,
      cartListingIds: cartIds,
      limit: 8,
    }) ?? [];
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [extraDays, setExtraDays] = useState(0);
  const [preview, setPreview] = useState<RecommendationPreview | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const quoteRequest = useRef(0);
  const addInFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const listing=useQuery(api.catalog.getListingBySlug,slug?{slug}:"skip");
  const types=[...new Set(seeds.map(r=>r.itemType??"accessory"))];
  const live:any=useLiveRecommendations(types.length?{groups:types.map(type=>({key:type,types:[type],...liveWindow({start,end})})),basket:stockLines(cart.items),selectedIds:listing&&!cartIds.includes(listing._id)?[listing._id]:[]}:null);
  const recs:any[]=[];
  if(live){
    const groups=types.map(type=>live.groups[type]?.options??[]);
    const context=[...live.basket,...live.selected];
    for(let round=0;round<36&&recs.length<8;round++)for(const group of groups){
      const option=group[round];
      if(option&&option.available!==false&&option.automaticEligible&&automaticRecommendation(option,[...context,...recs],live.compatibilityKits))recs.push(option);
      if(recs.length===8)break;
    }
  }
  const recKey=recs.map(r=>r._id).join(",");
  useEffect(()=>{setSelected(previous=>{const next=new Set([...previous].filter(id=>recs.some(r=>r._id===id)));return next.size===previous.size?previous:next;});},[recKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const haveDates = !!(start && end && days > 0);
  const offerEnd = haveDates ? addDaysIso(end!, extraDays) : null;
  const offerDays = haveDates ? rentalPricingDays(dayMs(start!), dayMs(offerEnd!)) : days;
  const selectedRecs = recs.filter((r) => selected.has(r._id));
  const selectedKey = selectedRecs.map((r) => r._id).join(",");
  const basketAvailabilityLines = cart.items.map((item) => ({ listingId: item.listingId as any, start: dayMs(item.start), end: dayMs(item.end), qty: 1, pickupTime: item.pickupTime || undefined, returnTime: item.returnTime || undefined }));
  const kitHasRoom = cart.items.length + selectedRecs.length <= 100;
  const selectedAvailability = useQuery(api.availability.forCartLines, haveDates && offerEnd && selectedRecs.length && kitHasRoom ? { items: [...basketAvailabilityLines, ...selectedRecs.map((r) => ({ listingId: r._id as any, start: dayMs(start!), end: dayMs(offerEnd), qty: 1 }))] } : "skip");
  const availabilityStamp = JSON.stringify(selectedAvailability?.lines.slice(basketAvailabilityLines.length) ?? null);
  const quoteKey = JSON.stringify({ checkoutEnabled, selected: selectedRecs.map(r => [r._id, r.minimumRentalDays]), start, offerEnd, basket: cart.items.map((item) => [item.listingId, item.start, item.end, item.pickupTime, item.returnTime]), membership: cart.membership, promo: cart.promo, email: account.me?.email, token: account.token, availabilityStamp });
  const latestQuoteKey = useRef(quoteKey);
  latestQuoteKey.current = quoteKey;

  async function getPreview(items: any[], rentalEnd: string, requestKey: string, includeRateComparison: boolean) {
    await quoteWhileRentalCheckoutEnabled(checkout.enabled, async () => true);
    const rentalDays = rentalPricingDays(dayMs(start!), dayMs(rentalEnd));
    const minimums = items.map(r => r.minimumRentalDays ?? 1);
    items.forEach((r, index) => assertMinimumRentalDays(rentalDays, minimums[index], r.title));
    if (basketAvailabilityLines.length + items.length > 100) throw new Error("Your kit has reached its item limit.");
    const availabilityItems = [...basketAvailabilityLines, ...items.map((r) => ({
      listingId: r._id as any,
      start: dayMs(start!),
      end: dayMs(rentalEnd),
      qty: 1,
    }))];
    const checkAvailability = async () => {
      const availability = await convex.query(api.availability.forCartLines, { items: availabilityItems });
      // Keep every cart line in the stock calculation, but evaluate the items
      // being added. Checkout independently checks all retained requests.
      for (const [index, item] of items.entries()) {
        const state = stockDisplayState(availability.lines[basketAvailabilityLines.length + index]);
        if (state === "checking" || state === "unknown") {
          throw new Error("Stock check needs a refresh. Try again shortly.");
        }
        if (state !== "available") {
          throw new Error(`${item.title} is not available for those dates. Try another item or a shorter rental.`);
        }
      }
    };
    await checkAvailability();
    const args = {
      items: items.map((r) => ({
        listingId: r._id as any,
        title: r.title,
        start: dayMs(start!),
        end: dayMs(rentalEnd),
        qty: 1,
        total: 0,
        deposit: r.depositAmount,
      })),
      customerEmail: account.me?.email ?? "",
      token: account.token && account.me ? account.token : undefined,
      selectedMembership: cart.membership ? { tier: cart.membership.tier, intro: cart.membership.intro } : undefined,
      fulfilment: "pickup" as const,
      promoCode: cart.promo ?? undefined,
      protection: "verify" as const,
    };
    const requestQuote = (quoteArgs: typeof args) => quoteWhileRentalCheckoutEnabled(checkout.enabled, () => priceQuote(quoteArgs));
    const minimumItems = args.items.map((item, index) => ({ ...item, end: dayMs(addDaysIso(start!, minimums[index] - 1)) }));
    const usesMinimumRate = minimums.some(minimum => minimum > 1);
    const [quoted, baseline] = await Promise.all([
      requestQuote(args),
      includeRateComparison && minimums.some(minimum => minimum < rentalDays)
        ? requestQuote({ ...args, items: minimumItems }).catch(() => null)
        : Promise.resolve(null),
    ]);
    const sameQuoteLines = (quoteItems: typeof quoted.items, requested: typeof args.items) =>
      quoteItems.length === requested.length && quoteItems.every((line, index) => {
        const input = requested[index];
        return String(line.listingId) === String(input.listingId) && line.start === input.start && line.end === input.end &&
          !line.pickupTime && !line.returnTime && !line.offerType && Number.isFinite(line.total) && line.total >= 0 &&
          Number.isFinite(line.dailyRate) && line.dailyRate >= 0;
      });
    if (!sameQuoteLines(quoted.items, args.items))
      throw new Error("The live rental quote changed. Please select the items again.");
    if (!includeRateComparison) await checkAvailability();
    const total = quoted.items.reduce((sum, item) => sum + item.total, 0);
    const comparisonTotal = baseline && sameQuoteLines(baseline.items, minimumItems)
      ? baseline.items.reduce((sum, item, index) => sum + item.total / minimums[index] * rentalDays, 0)
      : total;
    const saving = Math.max(0, Math.round((comparisonTotal - total) * 100) / 100);
    return {
      key: requestKey,
      items: quoted.items.map((item, index) => ({ id: items[index]._id, total: item.total, perDay: Math.round(item.total / rentalDays * 100) / 100 })),
      total,
      saving,
      days: rentalDays,
      usesMinimumRate,
    } satisfies RecommendationPreview;
  }

  useEffect(() => {
    if (!checkoutEnabled || !haveDates || !offerEnd || selectedRecs.length === 0) {
      setPreview(null);
      setQuoteLoading(false);
      setQuoteError(null);
      return;
    }
    const requestId = ++quoteRequest.current;
    setPreview(null);
    setQuoteError(null);
    setQuoteLoading(true);
    const timer = setTimeout(() => {
      void getPreview(selectedRecs, offerEnd, quoteKey, true)
        .then((result) => {
          if (requestId === quoteRequest.current) setPreview(result);
        })
        .catch((reason) => {
          if (requestId === quoteRequest.current) setQuoteError(checkoutQuoteError(reason, "Could not check this rental price."));
        })
        .finally(() => {
          if (requestId === quoteRequest.current) setQuoteLoading(false);
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      if (requestId === quoteRequest.current) quoteRequest.current++;
    };
  }, [checkoutEnabled, quoteKey, selectedKey, haveDates, offerEnd]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setExtraDays(0);
  }, [start, end]);

  if (recs.length === 0) return null;

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  async function addSelected() {
    if (!checkoutEnabled || !haveDates || !offerEnd || selectedRecs.length === 0 || addInFlight.current) return;
    if (preview?.key !== quoteKey) return;
    addInFlight.current = true;
    setAdding(true);
    setAddError(null);
    try {
      const result = await getPreview(selectedRecs, offerEnd, quoteKey, false);
      if (!mounted.current) return;
      if (latestQuoteKey.current !== quoteKey) throw new Error("Your dates or basket changed. Review the updated quote and try again.");
      if (result.items.length !== selectedRecs.length) throw new Error("The live quote could not be matched to all selected items.");
      const priceChanged = result.items.some((item, index) => {
        const shown = preview.items[index];
        return shown?.id !== item.id || shown.total !== item.total;
      });
      if (priceChanged) {
        setPreview(result);
        setAddError("The live price changed. Review the updated price before adding to your kit.");
        return;
      }
      const verifiedLines = selectedRecs.map((r) => {
        const line = result.items.find((item) => item.id === r._id);
        if (!line || !Number.isFinite(line.total) || line.total < 0 || !Number.isFinite(line.perDay) || line.perDay < 0) throw new Error(`The price for ${r.title} could not be verified.`);
        return {
          listingId: r._id,
          slug: r.slug,
          title: r.title,
          heroImage: r.heroImage,
          start: start!,
          end: offerEnd,
          days: result.days,
          perDay: line.perDay,
          total: line.total,
          deposit: r.depositAmount,
          minimumRentalDays: r.minimumRentalDays,
        };
      });
      if (!await cart.addManyAsync(verifiedLines)) throw new Error("Could not add these items. Check your basket and try again.");
      setSelected(new Set());
      setExtraDays(0);
      if (slug) cart.open();
    } catch (reason) {
      if (mounted.current) setAddError(checkoutQuoteError(reason, "Could not add the selected items. Please try again."));
    } finally {
      addInFlight.current = false;
      if (mounted.current) setAdding(false);
    }
  }

  return (
    <section className="mt-14">
      <div className="hud-label mb-2 !text-accent-400/90">Complete your kit</div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="font-display text-2xl font-bold text-white/90">{title}</h2>
        <button type="button"
          onClick={!haveDates ? onChooseDates : () => void addSelected()}
          aria-controls={!haveDates && onChooseDates ? "rental-booking-panel" : undefined}
          disabled={!checkoutEnabled || (!haveDates ? !onChooseDates : selected.size === 0 || quoteLoading || adding || preview?.key !== quoteKey || !!quoteError)}
          className="btn-primary px-5 py-2 text-sm"
        >
          {!checkoutEnabled ? "Checkout paused" : !haveDates ? "Pick dates to add" : adding ? "Checking & adding…" : quoteLoading && selected.size ? "Checking live price…" : `Add ${selected.size || ""} to kit`.trim()}
        </button>
      </div>
      {!checkoutEnabled && <p data-testid="recommendations-checkout-paused" role="status" className="mt-3 text-xs text-white/55">Live rental prices and add-ons are paused right now.</p>}
      {haveDates && <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-accent-300/15 bg-white/[.025] px-4 py-3" data-testid="recommendation-duration-offer">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-white/85">Multi-day rental</p>
          <p className="mt-0.5 text-[11px] text-white/50">Extend selected add-ons; live pricing and availability update together.</p>
        </div>
        <div className="flex items-center gap-2 rounded-full border border-white/10 bg-black/20 p-1">
          <button type="button" aria-label="Shorten add-on rental by one day" data-testid="recommendation-day-minus" disabled={extraDays <= 0 || adding} onClick={() => setExtraDays((value) => Math.max(0, value - 1))} className="grid h-11 w-11 place-items-center rounded-full text-lg text-white/75 transition hover:bg-white/10 disabled:opacity-35">−</button>
          <span className="min-w-[5.5rem] text-center text-xs font-medium text-white" data-testid="recommendation-rental-days">{offerDays} day{offerDays === 1 ? "" : "s"}</span>
          <button type="button" aria-label="Extend add-on rental by one day" data-testid="recommendation-day-plus" disabled={adding} onClick={() => setExtraDays((value) => value + 1)} className="grid h-11 w-11 place-items-center rounded-full text-lg text-accent-200 transition hover:bg-accent-300/10 disabled:opacity-35">+</button>
        </div>
        {selectedRecs.length > 0 && <div className="w-full border-t border-white/[.08] pt-2 text-xs" aria-live="polite" data-testid="recommendation-duration-quote" data-total={preview?.key === quoteKey ? preview.total : undefined} data-saving={preview?.key === quoteKey ? preview.saving : undefined}>
          {quoteLoading ? <span className="text-white/55">Checking the live multi-day price…</span> : quoteError ? <span className="text-amber-200">{quoteError}</span> : preview?.key === quoteKey ? <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-white/70"><span>{preview.days}-day gear subtotal · <strong className="text-white">{formatGbp(preview.total)}</strong></span>{preview.saving > 0 && <span className="font-medium text-emerald-200">Save {formatGbp(preview.saving)} vs {preview.usesMinimumRate ? "the shortest hire rate" : "daily rate"}</span>}<span className="w-full text-white/50">Basket discounts and fees are calculated at checkout.</span></span> : <span className="text-white/55">Select an item to check its live price.</span>}
        </div>}
      </div>}
      {addError && <p role="alert" className="mt-3 text-xs text-amber-200">{addError}</p>}
      <div className="mt-5 grid grid-cols-2 gap-4 md:grid-cols-4">
        {recs.map((r) => {
          const on = selected.has(r._id);
          const quotedItem = preview?.key === quoteKey ? preview.items.find((item) => item.id === r._id) : null;
          return (
            <button
              key={r._id}
              onClick={() => toggle(r._id)}
              disabled={adding}
              aria-pressed={on}
              className={`group relative flex flex-col overflow-hidden rounded-2xl text-left transition-all ${
                on ? "spot ring-2 ring-accent-400" : "spot gradient-border"
              }`}
            >
              <span
                className={`absolute right-2 top-2 z-10 flex h-6 w-6 items-center justify-center rounded-full transition-colors ${
                  on ? "bg-accent-500 text-white" : "bg-black/40 text-white/50 group-hover:text-white"
                }`}
              >
                {on ? <IconCheck className="h-3 w-3" /> : <IconPlus className="h-3 w-3" />}
              </span>
              <div className="aspect-[4/3] overflow-hidden bg-charcoal-800">
                <SmartImage fit="contain" src={r.heroImage} fallbackSources={r.imageSources} alt={r.title} className="h-full w-full" />
              </div>
              <div className="flex flex-1 flex-col gap-1 p-3">
                <span className="hud-label !text-accent-400/90">
                  {r.itemType?.replace("-", " ")}
                </span>
                <span className="line-clamp-2 text-xs text-white/70">{r.title}</span>
                <span className="mt-auto pt-1 text-sm text-accent-400">
                  {quotedItem ? <>{formatGbp(quotedItem.perDay)}<span className="text-xs text-white/35">/day</span><span className="ml-1 text-xs text-white/55">· {formatGbp(quotedItem.total)} total</span></> : <>{formatRate(r.pricing.daily)}<span className="text-xs text-white/35">/day</span></>}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
