"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useAction, useConvex, useQueries, useMutation, type RequestForQueries } from "convex/react";
import { CHECKOUT_READ_TIMEOUT_MS, withCheckoutReadDeadline } from "@/lib/withCheckoutReadDeadline";
import { withActionDeadline } from "@/lib/withActionDeadline";
import { api } from "@cvx/_generated/api";
import type { FunctionReference, FunctionReturnType } from "convex/server";
import { recordReplacement } from "@/lib/demandTracking";
import { dayMs } from "@/lib/dates";
import { datedListingHref } from "@/lib/datedListingHref";
import { formatGbp } from "@/lib/pricing";
import { rentalTitle } from "@/lib/rentalPresentation";
import { SmartImage } from "@/components/SmartImage";
import { useCart, type CartItem } from "./CartProvider";
import { sameVisibleReplacementOffers } from "../../../shared/cartReplacementOffer";
import { sameRentalSchedule } from "../../../shared/rentalWindow";

const componentPreviewQuery = (api as unknown as {componentReplacementPreview:{basketPreview:FunctionReference<"query", "public", {items:{key:string;listingId:any;start:number;end:number;pickupTime?:string|null;returnTime?:string|null;qty?:number}[];sourceKey:string;scope?:"single"|"group"}, {status:"ready"|"refresh_required";reason?:"retained_mapping";options:{optionId:string;original:string;replacement:string;equipmentPricePence:number;priceAdjustmentPence:number;quantity:number}[]}>}}).componentReplacementPreview.basketPreview;
const retainedStockReview = "Stock for another item in this rental window needs a team check.";
const basketCommitTimeout = "Replacement basket update timed out";
const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function rentalPeriod(start: string, end: string) {
  const first = dayMs(start), last = dayMs(end);
  return first && last && first <= last ? dateFormat.formatRange(first, last) : null;
}

function priceDifference(pence: number) {
  return pence === 0 ? "No price change" : `${pence > 0 ? "+" : "−"}${formatGbp(Math.abs(pence) / 100)}`;
}

export function ReplacementSets({ item, onReviewComponent, onSourceRecovered }: {
  item: CartItem;
  onReviewComponent?: (key: string, optionId: string) => void;
  onSourceRecovered?: () => void;
}) {
  const cart = useCart(), convex = useConvex();
  const track = useMutation(api.analytics.track);
  const refreshStock = useAction(api.sync.refreshCartStock);
  const [limit, setLimit] = useState(2), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [delayedCommit, setDelayedCommit] = useState<string | null>(null);
  const [restartSet, setRestartSet] = useState(false);
  const [restartComponent, setRestartComponent] = useState(false);
  const [refreshingStock, setRefreshingStock] = useState(false);
  const [timedOutSet, setTimedOutSet] = useState<RequestForQueries | null>(null);
  const [timedOutComponent, setTimedOutComponent] = useState<RequestForQueries | null>(null);
  const args = useMemo(() => ({
    items: cart.items.map(i => ({ key: i.key, listingId: i.listingId as any, start: dayMs(i.start), end: dayMs(i.end),pickupTime:i.pickupTime,returnTime:i.returnTime })),
    sourceKey: item.key, limit: Math.min(20, limit + 1),
  }), [cart.items, item.key, limit]);
  const setRequests = useMemo((): RequestForQueries => restartSet ? {} : { sets: { query: api.cartReplacements.sets, args } }, [args, restartSet]);
  const setResult: FunctionReturnType<typeof api.cartReplacements.sets> | Error | undefined = useQueries(setRequests).sets;
  const [recheckedSet, setRecheckedSet] = useState<{ scope: typeof args; prior: string | undefined; value: NonNullable<FunctionReturnType<typeof api.cartReplacements.sets>> } | null>(null);
  const setLookupFailed = setResult instanceof Error || setResult === undefined && timedOutSet === setRequests;
  const subscribedSetSignature = recheckedSet ? JSON.stringify(setResult) : undefined;
  const data = recheckedSet?.scope === args && recheckedSet.prior === subscribedSetSignature ? recheckedSet.value
    : setResult instanceof Error ? undefined : setResult;
  const sourceLine = args.items.find(candidate => candidate.key === item.key);
  const sourceKeys = sourceLine ? args.items
    .filter(candidate => candidate.listingId === sourceLine.listingId && sameRentalSchedule(candidate, sourceLine))
    .map(candidate => candidate.key) : [];
  const groupLeader = sourceKeys[0] === item.key;
  const canReviewComponent = !!onReviewComponent;
  const componentArgs = useMemo(() => ({ items: args.items, sourceKey: item.key, scope: "single" as const }), [args.items, item.key]);
  const checkComponent = !restartComponent && groupLeader && data !== null && data?.status !== "expired" && !(data?.status === "ready" && "sourceAvailable" in data && data.sourceAvailable);
  const componentRequests = useMemo((): RequestForQueries => checkComponent ? { component: { query: componentPreviewQuery, args: componentArgs } } : {}, [checkComponent, componentArgs]);
  const componentResult: FunctionReturnType<typeof componentPreviewQuery> | Error | undefined = useQueries(componentRequests).component;
  const [recheckedComponent, setRecheckedComponent] = useState<{ scope: typeof componentArgs; prior: string | undefined; value: FunctionReturnType<typeof componentPreviewQuery> } | null>(null);
  const componentLookupFailed = componentResult instanceof Error || componentResult === undefined && timedOutComponent === componentRequests;
  const subscribedComponentSignature = recheckedComponent ? JSON.stringify(componentResult) : undefined;
  const componentPreview = recheckedComponent?.scope === componentArgs && recheckedComponent.prior === subscribedComponentSignature
    ? recheckedComponent.value : componentResult instanceof Error ? undefined : componentResult;
  const needsStockReview = (data?.status === "refresh_required" && data.reason === "retained_mapping") || componentPreview?.reason === "retained_mapping";
  const period = rentalPeriod(item.start, item.end);
  const setStockStale = !needsStockReview && data?.status === "refresh_required";
  const componentStockStale = !needsStockReview && componentPreview?.status === "refresh_required";
  const componentScope = JSON.stringify(componentArgs);
  const checkingBasket = delayedCommit === componentScope;
  const notifiedRecovery = useRef<string | null>(null);
  const recoveryStatus = useRef<HTMLParagraphElement>(null);
  const recoveryFocusOrigin = useRef<HTMLElement | null>(null);
  const sourceRecovered = data?.status === "ready" && "sourceAvailable" in data && data.sourceAvailable === true &&
    groupLeader && data.keys.length === sourceKeys.length && data.keys.every((key, index) => key === sourceKeys[index]);
  useEffect(() => {
    if (!sourceRecovered) {
      if (data?.status === "ready") notifiedRecovery.current = null;
      return;
    }
    if (notifiedRecovery.current === componentScope) return;
    notifiedRecovery.current = componentScope;
    const origin = recoveryFocusOrigin.current;
    recoveryFocusOrigin.current = null;
    if (origin && (document.activeElement === origin || document.activeElement === document.body)) {
      recoveryStatus.current?.focus({ preventScroll: true });
    }
    onSourceRecovered?.();
  }, [sourceRecovered, data?.status, componentScope, onSourceRecovered]);
  const activeReview = useRef({ scope: componentScope, onReviewComponent, mounted: false });
  activeReview.current = { ...activeReview.current, scope: componentScope, onReviewComponent };
  const reviewInProgress = useRef(false);
  const replacementInProgress = useRef(false);
  const stockRefreshInProgress = useRef(false);
  useEffect(() => {
    activeReview.current.mounted = true;
    return () => { activeReview.current.mounted = false; };
  }, []);
  useEffect(() => {
    if (restartSet) setRestartSet(false);
    if (restartComponent) setRestartComponent(false);
  }, [restartComponent, restartSet]);
  useEffect(() => {
    if (recheckedSet && (recheckedSet.scope !== args || recheckedSet.prior !== subscribedSetSignature)) setRecheckedSet(null);
    if (recheckedComponent && (recheckedComponent.scope !== componentArgs || recheckedComponent.prior !== subscribedComponentSignature)) setRecheckedComponent(null);
  }, [args, componentArgs, recheckedComponent, recheckedSet, subscribedComponentSignature, subscribedSetSignature]);
  useEffect(() => {
    if (!setRequests.sets || setResult !== undefined) return;
    const timer = setTimeout(() => setTimedOutSet(setRequests), CHECKOUT_READ_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [setRequests, setResult]);
  useEffect(() => {
    if (!componentRequests.component || componentResult !== undefined) return;
    const timer = setTimeout(() => setTimedOutComponent(componentRequests), CHECKOUT_READ_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [componentRequests, componentResult]);
  // Repeated cart rows share one quantity-aware replacement panel.
  if (data?.status === "ready" && data.keys[0] !== item.key) return null;
  if (sourceRecovered) {
    return <p ref={recoveryStatus} tabIndex={-1} role="status" className="rounded-xl border border-emerald-400/20 bg-emerald-400/[.06] px-4 py-3 text-sm text-emerald-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-300">Your original item is available again.</p>;
  }
  async function retrySharedStock() {
    if (stockRefreshInProgress.current || replacementInProgress.current || reviewInProgress.current) return;
    stockRefreshInProgress.current = true;
    recoveryFocusOrigin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setRefreshingStock(true);
    setError("");
    const isCurrent = () => activeReview.current.mounted && activeReview.current.scope === componentScope;
    try {
      await withCheckoutReadDeadline(refreshStock({ items: args.items.map(({ key: _key, ...line }) => line) }));
      if (!isCurrent()) return;
      if (setStockStale) {
        setRecheckedSet(null);
        setRestartSet(true);
      }
      if (componentStockStale) {
        setRecheckedComponent(null);
        setRestartComponent(true);
      }
    } catch {
      if (isCurrent()) setError("Couldn’t refresh stock. Please try again.");
    } finally {
      stockRefreshInProgress.current = false;
      if (activeReview.current.mounted) setRefreshingStock(false);
    }
  }
  async function reviewComponent(option: NonNullable<typeof componentPreview>["options"][number]) {
    if (busy || reviewInProgress.current || replacementInProgress.current || stockRefreshInProgress.current || !onReviewComponent) return;
    reviewInProgress.current = true;
    setBusy(true);
    setError("");
    const canOpen = () => activeReview.current.mounted && activeReview.current.scope === componentScope && !!activeReview.current.onReviewComponent;
    try {
      const current = await withCheckoutReadDeadline(convex.query(componentPreviewQuery, componentArgs)).catch(() => undefined);
      if (!canOpen()) return;
      if (current?.status === "refresh_required") {
        setRecheckedComponent({ scope: componentArgs, prior: JSON.stringify(componentResult), value: current });
        return;
      }
      if (current?.status !== "ready") throw Error("Couldn’t confirm the kit change. Please try again.");
      const fresh = current.options.find(choice => choice.optionId === option.optionId);
      const reviewLatest = (message: string): never => {
        setRecheckedComponent({ scope: componentArgs, prior: JSON.stringify(componentResult), value: current });
        throw Error(message);
      };
      if (!fresh) return reviewLatest("This kit change is no longer available. Review the current options.");
      if (fresh.equipmentPricePence !== option.equipmentPricePence || fresh.priceAdjustmentPence !== option.priceAdjustmentPence)
        reviewLatest("The kit change price has changed. Review the current option before continuing.");
      if (fresh.original !== option.original || fresh.replacement !== option.replacement || fresh.quantity !== option.quantity)
        reviewLatest("The kit change details have changed. Review the current option before continuing.");
      activeReview.current.onReviewComponent?.(item.key, option.optionId);
    } catch (reason) {
      if (canOpen()) setError(reason instanceof Error ? reason.message : "Couldn’t confirm the kit change. Please try again.");
    } finally {
      reviewInProgress.current = false;
      if (activeReview.current.mounted) setBusy(false);
    }
  }
  async function apply(optionId: string, index?: number, single = false) {
    if (busy || replacementInProgress.current || reviewInProgress.current || stockRefreshInProgress.current || needsStockReview) return;
    recoveryFocusOrigin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    replacementInProgress.current = true;
    const expected = JSON.stringify(cart.items);
    const isCurrent = () => activeReview.current.mounted && activeReview.current.scope === componentScope;
    let commitTimedOut = false;
    setBusy(true); setError("");
    try {
      const fresh = await withCheckoutReadDeadline(convex.query(api.cartReplacements.sets, args)).catch(() => undefined);
      if (!isCurrent()) return;
      if (fresh?.status === "refresh_required" || fresh?.status === "expired") {
        setRecheckedSet({ scope: args, prior: JSON.stringify(setResult), value: fresh });
        return;
      }
      if (fresh === undefined) throw Error("Couldn’t check that replacement. Please try again.");
      if (!fresh || fresh.status !== "ready") throw Error("Shared stock is refreshing. Try again in a moment.");
      if ("sourceAvailable" in fresh && fresh.sourceAvailable) {
        if (!groupLeader || fresh.keys.length !== sourceKeys.length || fresh.keys.some((key, index) => key !== sourceKeys[index])) {
          throw Error("Couldn’t confirm the original item. Check your basket before trying again.");
        }
        setRecheckedSet({ scope: args, prior: JSON.stringify(setResult), value: fresh });
        return;
      }
      if (!single && index == null && (data?.status !== "ready" || !groupLeader ||
        [data.keys, fresh.keys].some(keys => keys.length !== sourceKeys.length || keys.some((key, position) => key !== sourceKeys[position])))) {
        setRestartSet(true);
        throw Error("The items this replacement would change couldn’t be confirmed. Check your basket before trying again.");
      }
      if ((single || index != null) && fresh.canAddAlongside === false) throw Error("Your basket is full. Replace an item or remove one before adding another.");
      if (single && fresh.coverage) throw Error("Open the listing to book this item separately.");
      const option = fresh.options.find(o => o.id === optionId);
      const choices = single ? fresh.singles.filter(c => c.listingId === optionId) : index == null ? option?.items : option && [option.items[index]];
      const reviewLatest = (message: string): never => {
        setRecheckedSet({ scope: args, prior: JSON.stringify(setResult), value: fresh });
        throw Error(message);
      };
      if (!choices?.length) return reviewLatest("Stock changed. Choose a currently available replacement.");
      if (choices.some(c => !c)) return reviewLatest("This replacement changed. Review the current options.");
      if ((single || index != null) && choices[0].canAddAlongside === false) throw Error("This alternative needs the same stock as your current item. Replace it instead.");
      const shownOption = data?.status === "ready" ? data.options.find(o => o.id === optionId) : undefined;
      const shownChoices = data?.status !== "ready" ? undefined : single ? data.singles.filter(c => c.listingId === optionId) : index == null ? shownOption?.items : shownOption && [shownOption.items[index]];
      if (!single && index == null && (data?.status !== "ready" || data.originalTotal !== fresh.originalTotal)) reviewLatest("The original equipment rate changed. Review the updated alternative before switching.");
      if (!sameVisibleReplacementOffers(shownChoices, choices)) reviewLatest("The price or included equipment changed. Review the updated alternative before switching.");
      const rentalWindow = { start: item.start, end: item.end, pickupTime: item.pickupTime, returnTime: item.returnTime };
      const canDispatch = () => !commitTimedOut && isCurrent();
      const commit = single || index != null
        ? cart.addReplacementAsync(expected, item.key, { ...choices[0], ...rentalWindow }, canDispatch)
        : cart.switchSetAsync(expected, sourceKeys, choices.map(choice => ({ ...choice, ...rentalWindow })), canDispatch);
      try {
        await withActionDeadline(commit, basketCommitTimeout);
      } catch (reason) {
        if (!(reason instanceof Error) || reason.message !== basketCommitTimeout) throw reason;
        commitTimedOut = true;
        if (isCurrent()) setDelayedCommit(componentScope);
        try {
          await commit;
        } catch {
          if (isCurrent()) setError("Couldn’t confirm the basket change. Check your basket before trying again.");
          return;
        }
      }
      recordReplacement(track,item,choices);
    } catch (e) {
      if (isCurrent()) setError(e instanceof Error ? e.message : "Couldn’t update your basket.");
    } finally {
      replacementInProgress.current = false;
      if (activeReview.current.mounted) {
        setBusy(false);
        setDelayedCommit(null);
      }
    }
  }
  return <section aria-busy={busy && !checkingBasket} className="relative mx-auto w-full min-w-0 max-w-5xl overflow-hidden rounded-[24px] border border-white/10 bg-[linear-gradient(145deg,rgba(255,255,255,.075),rgba(22,23,22,.92)_48%,rgba(180,128,80,.09))] p-3 shadow-[inset_0_1px_0_rgba(255,255,255,.08),0_18px_48px_rgba(0,0,0,.22)] backdrop-blur-xl sm:p-5">
    <div aria-hidden="true" className="pointer-events-none absolute -right-20 -top-24 h-52 w-52 rounded-full bg-[#d5a56d]/[.07] blur-3xl" />
    <div className="relative">
    <header className="flex min-w-0 items-start gap-3">
      <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg border border-[#d9b891]/25 bg-[#d9b891]/10 text-[#e7c196]">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M4 8h15m-4-4 4 4-4 4M20 16H5m4-4-4 4 4 4"/></svg>
      </span>
      <div className="min-w-0">
        <h3 className="text-base font-semibold leading-snug tracking-tight text-white/95 [overflow-wrap:anywhere]">Alternatives for {rentalTitle(item.title)}</h3>
        {(period || data?.status === "ready") && <p className="mt-1 text-xs leading-snug text-white/65">
          {period}
          {data?.status === "ready" && (data.requested === null ? `${period ? " · " : ""}Kit quantity needs a team check` : `${period ? " · " : ""}${data.requested} requested`)}
        </p>}
      </div>
    </header>
    {checkingBasket && <p role="status" className="mt-3 rounded-lg border border-amber-300/20 bg-amber-300/5 p-3 text-sm text-amber-200">Still checking whether your basket changed. Check your basket before trying again.</p>}

    {!needsStockReview && componentPreview?.status === "ready" && componentPreview.options.length > 0 && <div className="mt-4 rounded-2xl border border-white/10 bg-white/[.035] p-3 shadow-[inset_0_1px_0_rgba(255,255,255,.04)] backdrop-blur-lg sm:p-4" data-testid="component-replacement-preview">
      <h4 className="text-sm font-semibold text-white/90">Possible kit change</h4>
      {componentPreview.options.map(option => <div key={option.optionId} className="mt-2 rounded-xl border border-[#d9b891]/15 bg-gradient-to-br from-black/20 to-[#d9b891]/[.07] p-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          {(item.heroImage || item.imageSources?.length) && <SmartImage data-testid="component-replacement-source-image" fit="contain" src={item.heroImage} fallbackSources={item.imageSources} alt={`Listing photo for ${rentalTitle(item.title)}`} className="size-12 shrink-0 rounded-lg border border-white/[.09] bg-black/25 sm:size-16" />}
          <dl className="grid min-w-0 flex-1 gap-1 text-xs leading-4">
            <div className="grid grid-cols-[3.5rem_minmax(0,1fr)] gap-1.5"><dt className="text-white/65">Replace</dt><dd className="text-white/75 [overflow-wrap:anywhere]">{option.original}</dd></div>
            <div className="grid grid-cols-[3.5rem_minmax(0,1fr)] gap-1.5"><dt className="text-[#e7c196]">With</dt><dd className="font-semibold text-white [overflow-wrap:anywhere]">{option.replacement}</dd></div>
          </dl>
        </div>
        <p className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 border-t border-white/10 pt-2 text-xs text-white/75">
          <span>Equipment estimate <strong className="whitespace-nowrap text-white">{formatGbp(option.equipmentPricePence / 100)}</strong></span>
          <strong data-testid="component-replacement-price-change" className="whitespace-nowrap text-sm tabular-nums text-[#ecc499]">{priceDifference(option.priceAdjustmentPence)}</strong>
        </p>
        {canReviewComponent && <button type="button" disabled={busy || refreshingStock} onClick={() => void reviewComponent(option)} className="mt-2 min-h-11 w-full rounded-lg border border-[#d9b891]/35 bg-[#d9b891]/10 px-3 text-xs font-semibold text-[#ecd3b4] hover:bg-[#d9b891]/[.16] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#edc591] disabled:opacity-40 sm:w-auto">Review kit quote</button>}
      </div>)}
      <p className="mt-2 text-[11px] leading-4 text-white/65">{canReviewComponent && process.env.NEXT_PUBLIC_COMPONENT_REPLACEMENT_CHECKOUT_EXPERIMENT === "true" ? "Stock not reserved. Review the full quote before applying." : <>Stock not reserved. Not bookable online yet. <Link href="/contact" className="text-[#ecd3b4] underline underline-offset-2">Ask the team</Link>.</>}</p>
    </div>}
    {componentLookupFailed && <p role="status" className="mt-3 text-xs text-amber-200">Couldn’t check individual kit changes. <button type="button" className="underline underline-offset-2" onClick={() => setRestartComponent(true)}>Retry kit changes</button></p>}
    {(setStockStale || componentStockStale) && <div className="mt-3 flex flex-wrap items-center gap-2">
      <p role="status" className="text-sm text-white/70">Stock needs a fresh check for {setStockStale && componentStockStale ? "these alternatives" : setStockStale ? "replacement sets" : "kit changes"}.</p>
      <button type="button" data-testid="replacement-stock-refresh" disabled={busy || refreshingStock} onClick={() => void retrySharedStock()} className="btn-secondary px-3 py-2 text-sm">{refreshingStock ? "Checking stock…" : "Refresh availability"}</button>
    </div>}
    {data?.status === "expired" && <p role="status" className="mt-3 text-sm text-white/70">Choose new dates to see alternatives.</p>}
    {needsStockReview ? <p role="status" className="mt-3 text-sm text-white/60">{retainedStockReview} <Link href="/contact" className="underline underline-offset-4">Contact the team</Link>.</p> : setLookupFailed ? <p role="status" className="mt-3 text-xs text-amber-200">Couldn’t check replacement sets. <button type="button" data-testid="replacement-set-retry" className="underline underline-offset-2" onClick={() => setRestartSet(true)}>Retry sets</button></p> : data === undefined ? <p role="status" className="mt-3 text-sm text-white/50">Checking shared stock and alternatives…</p> : data === null ? <p role="status" className="mt-3 text-sm text-white/60">We couldn’t find this item in your basket or catalogue. Refresh your basket or ask our team for help.</p> : data.status !== "ready" ? null : !data.options.length ? <p className="mt-3 text-sm text-white/60">{data.coverage === "partial" ? "These items are available separately. A complete replacement kit still needs a check." : data.coverage === "review_required" || data.requested === null ? "A complete replacement kit needs a team check." : data.searchLimited ? "We haven’t found a complete set within the automatic search. Ask our team to check this larger kit." : "No complete suitable replacement set is available for these dates. Add available items separately, change the dates or ask our team."}</p> : data.options.slice(0, limit).map((option, setIndex) => <div key={option.id} className="mt-4 rounded-2xl border border-white/10 bg-white/[.035] p-3 shadow-[inset_0_1px_0_rgba(255,255,255,.045)] backdrop-blur-lg sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h4 className="text-sm font-semibold text-white/90">{setIndex === 0 ? "Suggested alternative" : "Other alternative"}</h4>
        <strong className="rounded-md border border-[#d9b891]/20 bg-[#d9b891]/[.08] px-2 py-1 text-sm tabular-nums text-[#ecc499]" aria-label={`Equipment price difference: ${priceDifference(Math.round((option.total - data.originalTotal) * 100))}`}>{priceDifference(Math.round((option.total - data.originalTotal) * 100))}</strong>
      </div>
      <div className={`mt-3 grid gap-3 ${option.items.length === 1 ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2"}`}>{option.items.map((choice, index) => <article key={`${choice.listingId}-${index}`} className={`min-w-0 overflow-hidden rounded-2xl border border-white/10 bg-[linear-gradient(130deg,rgba(255,255,255,.055),rgba(255,255,255,.018))] p-2.5 sm:p-3 ${option.items.length === 1 ? "grid grid-cols-[78px_minmax(0,1fr)] gap-3 sm:grid-cols-[minmax(150px,220px)_minmax(0,1fr)] sm:gap-4" : "grid grid-cols-[78px_minmax(0,1fr)] gap-3"}`}>
        <SmartImage data-testid="replacement-set-listing-image" fit="contain" src={choice.heroImage} fallbackSources={choice.imageSources} alt={rentalTitle(choice.title)} className={`w-full rounded-xl border border-white/[.06] bg-black/25 ${option.items.length === 1 ? "h-[78px] sm:h-[150px]" : "h-[78px]"}`} />
        <div className="flex min-w-0 flex-col justify-center">
          <p className="line-clamp-2 text-sm font-semibold leading-5 text-white/90">{rentalTitle(choice.title)}</p>
          {[...new Set([...(choice.included??[]),...(choice.verifiedComponentContents??[])])].length>0&&<p className="mt-1 line-clamp-2 text-[10px] leading-4 text-white/45">Includes: {[...new Set([...(choice.included??[]),...(choice.verifiedComponentContents??[])])].slice(0,4).join(" · ")}</p>}
          {option.items.length > 1 && <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-0.5"><span className="text-xs text-white/65">Item rental</span><strong className="text-sm font-semibold text-white">{formatGbp(choice.total)}</strong></div>}
          {data.canAddAlongside !== false && choice.canAddAlongside !== false && <button type="button" disabled={busy || refreshingStock} onClick={() => void apply(option.id, index)} aria-label={`Add ${rentalTitle(choice.title)} alongside ${rentalTitle(item.title)}`} className="mt-2 min-h-11 w-fit rounded-lg border border-white/15 bg-white/[.035] px-3 text-[11px] font-medium text-white/80 transition hover:border-[#d9b891]/40 hover:bg-white/[.07] disabled:opacity-40">Add alongside</button>}
        </div>
      </article>)}</div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-white/[.07] pt-3">
        <div>
          <p className="text-sm text-white/80">Equipment total <strong className="ml-1 font-semibold tabular-nums text-white">{formatGbp(option.total)}</strong></p>
          <p className="mt-0.5 text-[11px] text-white/65">Before member discounts and delivery.</p>
        </div>
        <button type="button" data-testid="replacement-apply" disabled={busy || refreshingStock} onClick={() => void apply(option.id)} className="min-h-11 w-full rounded-xl border border-[#f4d0a0]/75 bg-gradient-to-br from-[#f3d09e] via-[#d6aa73] to-[#bc8e59] px-4 text-sm font-semibold text-[#20150d] hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#edc591] disabled:opacity-40 sm:w-auto">{option.items.length === 1 ? "Replace this item" : `Replace with ${option.items.length}-item kit`}</button>
      </div>
    </div>)}
    {!needsStockReview && data?.status === "ready" && !data.options.length && !!data.singles.length && <div className="mt-4 grid gap-2 sm:grid-cols-2">{data.singles.slice(0, limit).map(choice => <article key={choice.listingId} className="grid min-w-0 grid-cols-[78px_minmax(0,1fr)] items-center gap-3 rounded-2xl border border-white/10 bg-white/[.035] p-2.5 backdrop-blur-lg"><SmartImage fit="contain" src={choice.heroImage} fallbackSources={choice.imageSources} alt={rentalTitle(choice.title)} className="h-[78px] w-full rounded-xl border border-white/[.06] bg-black/25" /><div className="min-w-0"><p className="line-clamp-2 text-xs font-semibold leading-5 text-white/85">{rentalTitle(choice.title)}</p><p className="mt-1 text-xs text-white/55">{formatGbp(choice.total)} rental rate</p>{data.coverage === "partial"
      ? <Link href={datedListingHref(choice.slug, item.start, item.end)} aria-label={`Check dates for ${rentalTitle(choice.title)}`} className="mt-2 inline-flex min-h-11 items-center rounded-full border border-[#d9b891]/25 bg-[#d9b891]/[.07] px-3 text-[11px] font-medium text-[#ecd3b4] hover:bg-[#d9b891]/[.12] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#edc591]">Check dates</Link>
      : <button disabled={busy || refreshingStock} onClick={() => void apply(choice.listingId, undefined, true)} className="mt-2 min-h-9 rounded-full border border-white/15 bg-white/[.035] px-3 text-[10px] font-medium text-white/80 disabled:opacity-40">Add alongside</button>}</div></article>)}</div>}
    {!needsStockReview && data?.status === "ready" && (data.options.length > limit || (!data.options.length && data.singles.length > limit)) && limit < 20 && <button onClick={() => setLimit(n => Math.min(20, n + 2))} className="btn-secondary mt-3 w-full py-2 text-sm">Show more replacements</button>}
    {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}
    </div>
  </section>;
}
