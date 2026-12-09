"use client";
import { useState } from "react";
import Link from "next/link";
import { useConvex, useQuery, useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import type { FunctionReference } from "convex/server";
import { recordReplacement } from "@/lib/demandTracking";
import { dayMs } from "@/lib/dates";
import { formatGbp } from "@/lib/pricing";
import { rentalTitle } from "@/lib/rentalPresentation";
import { SmartImage } from "@/components/SmartImage";
import { useCart, type CartItem } from "./CartProvider";
import { sameVisibleReplacementOffers } from "../../../shared/cartReplacementOffer";

const componentPreviewQuery = (api as unknown as {componentReplacementPreview:{basketPreview:FunctionReference<"query", "public", {items:{key:string;listingId:any;start:number;end:number;pickupTime?:string|null;returnTime?:string|null;qty?:number}[];sourceKey:string;scope?:"single"|"group"}, {status:"ready"|"refresh_required";reason?:"retained_mapping";options:{optionId:string;original:string;replacement:string;equipmentPricePence:number;priceAdjustmentPence:number;quantity:number}[]}>}}).componentReplacementPreview.basketPreview;
const retainedStockReview = "Stock for another item in this rental window needs a team check.";

export function ReplacementSets({ item, onReviewComponent }: { item: CartItem; onReviewComponent?: (key: string, optionId: string) => void }) {
  const cart = useCart(), convex = useConvex();
  const track = useMutation(api.analytics.track);
  const [limit, setLimit] = useState(2), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const args = { items: cart.items.map(i => ({ key: i.key, listingId: i.listingId as any, start: dayMs(i.start), end: dayMs(i.end),pickupTime:i.pickupTime,returnTime:i.returnTime })), sourceKey: item.key, limit: Math.min(20, limit + 1) };
  const data = useQuery(api.cartReplacements.sets, args);
  const groupLeader = cart.items.find(candidate => candidate.listingId === item.listingId && candidate.start === item.start && candidate.end === item.end && candidate.pickupTime === item.pickupTime && candidate.returnTime === item.returnTime)?.key === item.key;
  const canReviewComponent = !!onReviewComponent;
  const componentPreview = useQuery(componentPreviewQuery, groupLeader && data !== null && !(data?.status === "ready" && "sourceAvailable" in data && data.sourceAvailable) ? { items: args.items, sourceKey: item.key, scope: "single" } : "skip");
  const needsStockReview = (data?.status === "refresh_required" && data.reason === "retained_mapping") || componentPreview?.reason === "retained_mapping";
  // Repeated cart rows share one quantity-aware replacement panel.
  if (data?.status === "ready" && (data.keys[0] !== item.key || ("sourceAvailable" in data && data.sourceAvailable))) return null;
  async function apply(optionId: string, index?: number, single = false) {
    if (busy) return;
    const expected = JSON.stringify(cart.items);
    setBusy(true); setError("");
    try {
      const fresh = await convex.query(api.cartReplacements.sets, args);
      if (fresh?.status === "refresh_required" && fresh.reason === "retained_mapping") throw Error(retainedStockReview);
      if (!fresh || fresh.status !== "ready") throw Error("Shared stock is refreshing. Try again in a moment.");
      if (single && fresh.coverage) throw Error("Open the listing to book this item separately.");
      const option = fresh.options.find(o => o.id === optionId);
      const choices = single ? fresh.singles.filter(c => c.listingId === optionId) : index == null ? option?.items : option && [option.items[index]];
      if (!choices?.length) throw Error("Stock changed. Choose a currently available replacement.");
      if (choices.some(c => !c)) throw Error("This replacement changed. Try again.");
      const shownOption = data?.status === "ready" ? data.options.find(o => o.id === optionId) : undefined;
      const shownChoices = data?.status !== "ready" ? undefined : single ? data.singles.filter(c => c.listingId === optionId) : index == null ? shownOption?.items : shownOption && [shownOption.items[index]];
      if (!single && index == null && (data?.status !== "ready" || data.originalTotal !== fresh.originalTotal)) throw Error("The original equipment rate changed. Review the updated alternative before switching.");
      if (!sameVisibleReplacementOffers(shownChoices, choices)) throw Error("The price or included equipment changed. Review the updated alternative before switching.");
      if (single || index != null) await cart.addReplacementAsync(expected, item.key, { ...choices[0], start: item.start, end: item.end,pickupTime:item.pickupTime,returnTime:item.returnTime });
      else await cart.switchSetAsync(expected, fresh.keys, choices.map(c => ({ ...c, start: item.start, end: item.end,pickupTime:item.pickupTime,returnTime:item.returnTime })));
      recordReplacement(track,item,choices);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not add replacements."); }
    finally { setBusy(false); }
  }
  return <section aria-busy={busy} className="min-w-0 rounded-2xl border border-accent-400/20 bg-accent-500/[.04] p-4">
    <h3 className="text-sm font-semibold text-white">Alternatives for {rentalTitle(item.title)}</h3>
    <p className="mt-1 text-xs text-white/55">{item.start} → {item.end} · {data?.status === "ready" && data.requested === null ? "Kit quantity needs a team check" : `${data?.status === "ready" ? data.requested : "Checking"} requested`} · same rental period</p>

    {!needsStockReview && componentPreview?.status === "ready" && componentPreview.options.length > 0 && <div className="mt-4 rounded-xl border border-accent-300/25 bg-white/[.04] p-3" data-testid="component-replacement-preview">
      <p className="text-sm font-semibold text-white">Possible kit change</p>
      {componentPreview.options.map(option => <div key={option.optionId}><p className="mt-2 text-xs leading-5 text-white/75">{option.original} → {option.replacement} · one kit · {option.priceAdjustmentPence === 0 ? "No equipment price change" : `${option.priceAdjustmentPence > 0 ? "+" : "−"}${formatGbp(Math.abs(option.priceAdjustmentPence) / 100)} equipment price`} · {formatGbp(option.equipmentPricePence / 100)} equipment estimate</p>{canReviewComponent && <button type="button" onClick={() => onReviewComponent!(item.key, option.optionId)} className="mt-2 rounded-lg border border-accent-300/40 px-3 py-2 text-xs text-accent-100">Review this kit change</button>}</div>)}
      <p className="mt-2 text-xs leading-5 text-white/55">Stock is not reserved. Other basket items may still need attention. {canReviewComponent ? process.env.NEXT_PUBLIC_COMPONENT_REPLACEMENT_CHECKOUT_EXPERIMENT === "true" ? "Review the full quote for discounts and fees before confirming." : "The full quote includes discounts and fees. Online payment is not available for this change yet." : "This change cannot be booked online yet; ask our team to check it. Discounts and fees are not included."}</p>
    </div>}
    {needsStockReview ? <p role="status" className="mt-3 text-sm text-white/60">{retainedStockReview} <Link href="/contact" className="underline underline-offset-4">Contact the team</Link>.</p> : data === undefined ? <p role="status" className="mt-3 text-sm text-white/50">Checking shared stock and alternatives…</p> : data === null ? <p role="status" className="mt-3 text-sm text-white/60">We couldn’t find this item in your basket or catalogue. Refresh your basket or ask our team for help.</p> : data.status === "refresh_required" ? <p role="status" className="mt-3 text-sm text-white/60">Checking the latest stock. Try again in a moment.</p> : !data.options.length ? <p className="mt-3 text-sm text-white/60">{data.coverage === "partial" ? "These items are available separately. A complete replacement kit still needs a check." : data.coverage === "review_required" || data.requested === null ? "A complete replacement kit needs a team check." : data.searchLimited ? "We haven’t found a complete set within the automatic search. Ask our team to check this larger kit." : "No complete suitable replacement set is available for these dates. Add available items separately, change the dates or ask our team."}</p> : data.options.slice(0, limit).map((option, setIndex) => <div key={option.id} className="mt-4 rounded-xl border border-white/10 p-3">
      <p className="mb-1 text-xs text-accent-300">{setIndex === 0 ? "Suggested alternatives" : "More alternatives"} · {formatGbp(option.total)}</p>
      <p className="mb-3 text-xs text-white/55">{option.total === data.originalTotal ? "Same equipment rate" : `${option.total > data.originalTotal ? "+" : "−"}${formatGbp(Math.abs(option.total - data.originalTotal))} equipment rate`} · before discounts and fees</p>
      <div className="flex gap-3 overflow-x-auto pb-2">{option.items.map((choice, index) => <article key={`${choice.listingId}-${index}`} className="w-40 shrink-0 rounded-xl border border-white/10 bg-charcoal-900 p-2">
        <SmartImage fit="contain" src={choice.heroImage} fallbackSources={choice.imageSources} alt={rentalTitle(choice.title)} className="aspect-[4/3] w-full rounded-lg" />
        <p className="mt-2 line-clamp-2 text-xs leading-5 text-white/85">{rentalTitle(choice.title)}</p>
        {[...new Set([...(choice.included??[]),...(choice.verifiedComponentContents??[])])].length>0&&<p className="mt-1 line-clamp-3 text-[10px] leading-4 text-white/45">Includes: {[...new Set([...(choice.included??[]),...(choice.verifiedComponentContents??[])])].slice(0,4).join(" · ")}</p>}
        <p className="mt-1 text-xs text-white/60">{formatGbp(choice.total)}</p>
        <button type="button" disabled={busy} onClick={() => void apply(option.id, index)} aria-label={`Add ${rentalTitle(choice.title)} alongside ${rentalTitle(item.title)}`} className="mt-3 w-full rounded-lg border border-white/15 px-2 py-2 text-xs text-white disabled:opacity-40">Add alongside</button>
      </article>)}</div>
      <button type="button" disabled={busy} onClick={() => void apply(option.id)} className="btn-primary mt-3 w-full py-2.5 text-sm disabled:opacity-40">{option.items.length === 1 ? "Replace this item" : `Replace with ${option.items.length}-item kit`}</button>
    </div>)}
    {!needsStockReview && data?.status === "ready" && !data.options.length && !!data.singles.length && <div className="mt-4 flex gap-3 overflow-x-auto pb-2">{data.singles.slice(0, limit).map(choice => <article key={choice.listingId} className="w-40 shrink-0 rounded-xl border border-white/10 bg-charcoal-900 p-2"><SmartImage fit="contain" src={choice.heroImage} fallbackSources={choice.imageSources} alt={rentalTitle(choice.title)} className="aspect-[4/3] w-full rounded-lg" /><p className="mt-2 text-xs leading-5 text-white/85">{rentalTitle(choice.title)}</p><p className="mt-1 text-xs text-white/60">{formatGbp(choice.total)}</p>{data.coverage === "partial"
      ? <Link href={`/gear/${choice.slug}`} className="mt-3 flex min-h-11 w-full items-center justify-center rounded-lg border border-accent-200/30 px-2 text-xs font-semibold text-accent-100 hover:bg-accent-200/10">View gear</Link>
      : <button disabled={busy} onClick={() => void apply(choice.listingId, undefined, true)} className="mt-3 w-full rounded-lg border border-white/15 px-2 py-2 text-xs text-white disabled:opacity-40">Add alongside</button>}</article>)}</div>}
    {!needsStockReview && data?.status === "ready" && (data.options.length > limit || (!data.options.length && data.singles.length > limit)) && limit < 20 && <button onClick={() => setLimit(n => Math.min(20, n + 2))} className="btn-secondary mt-3 w-full py-2 text-sm">Show more replacements</button>}
    {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}{error === retainedStockReview && <> <Link href="/contact" className="underline underline-offset-4">Contact the team</Link>.</>}</p>}
  </section>;
}
