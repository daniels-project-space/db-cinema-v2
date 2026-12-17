"use client";
import { SmartImage } from "@/components/SmartImage";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useAction, useConvex, useQueries, useMutation, type RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@cvx/_generated/api";
import { recordReplacement } from "@/lib/demandTracking";
import { dayMs } from "@/lib/dates";
import { formatGbp } from "@/lib/pricing";
import { rentalTitle } from "@/lib/rentalPresentation";
import { useCart, type CartItem } from "./CartProvider";
import { cartReplacementSnapshot } from "../../../shared/cartReplacementSet";
import { sameVisibleReplacementOffers } from "../../../shared/cartReplacementOffer";
import { CHECKOUT_READ_TIMEOUT_MS, withCheckoutReadDeadline } from "@/lib/withCheckoutReadDeadline";

const windowStockReview = "Stock for this rental window needs a team check.";

export function CartReplacements({ item }: { item: CartItem }) {
  const cart = useCart(), convex = useConvex();
  const track = useMutation(api.analytics.track);
  const refreshStock = useAction(api.sync.refreshCartStock);
  const [visible, setVisible] = useState(2);
  const [restartStock, setRestartStock] = useState(false);
  const [timedOutRequest, setTimedOutRequest] = useState<RequestForQueries | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const args = useMemo(() => ({
    items: cart.items.map(i => ({ key: i.key, listingId: i.listingId as any, start: dayMs(i.start), end: dayMs(i.end),pickupTime:i.pickupTime,returnTime:i.returnTime })),
    limit: visible + 1,
  }), [cart.items, visible]);
  const requests = useMemo((): RequestForQueries => restartStock ? {} : {
    alternatives: { query: api.cartReplacements.forCart, args },
  }, [args, restartStock]);
  const result: FunctionReturnType<typeof api.cartReplacements.forCart> | Error | undefined = useQueries(requests).alternatives;
  const [rechecked, setRechecked] = useState<{ scope: typeof args; key: string; prior: string | undefined; value: NonNullable<FunctionReturnType<typeof api.cartReplacements.forCart>> } | null>(null);
  const lookupFailed = result instanceof Error || result === undefined && timedOutRequest === requests;
  const subscribedSignature = rechecked ? JSON.stringify(result) : undefined;
  const replacementData = rechecked?.scope === args && rechecked.key === item.key && rechecked.prior === subscribedSignature
    ? rechecked.value : result instanceof Error ? undefined : result;
  useEffect(() => {
    if (rechecked && (rechecked.scope !== args || rechecked.key !== item.key || rechecked.prior !== subscribedSignature)) setRechecked(null);
  }, [args, item.key, rechecked, subscribedSignature]);
  useEffect(() => {
    if (!requests.alternatives || result !== undefined) return;
    const timer = setTimeout(() => setTimedOutRequest(requests), CHECKOUT_READ_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [requests, result]);
  useEffect(() => {
    if (restartStock) setRestartStock(false);
  }, [restartStock]);
  const choices = replacementData?.status === "ready" ? replacementData.results[item.key] : undefined;
  const needsStockReview = replacementData?.status === "ready" && replacementData.lineStatusByKey?.[item.key] === "unconfirmed";
  const pickupExpired = replacementData?.status === "ready" && replacementData.lineStatusByKey?.[item.key] === "expired";
  const sourceAvailable = replacementData?.status === "ready" && replacementData.lineStatusByKey?.[item.key] === "available";
  const needsKitCheck = replacementData?.status === "ready" && replacementData.coverageByKey?.[item.key] === "review_required";
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const active = useRef({ args, key: item.key, mounted: false });
  active.current = { ...active.current, args, key: item.key };
  const switching = useRef(false);
  useEffect(() => {
    active.current.mounted = true;
    return () => { active.current.mounted = false; };
  }, []);
  async function retryAvailability() {
    if (refreshing || restartStock) return;
    setError(null);
    setRechecked(null);
    if (lookupFailed) {
      setRestartStock(true);
      return;
    }
    setRefreshing(true);
    try {
      const items = args.items.map(({ key: _key, ...item }) => item);
      await withCheckoutReadDeadline(refreshStock({ items }));
      setRestartStock(true);
    } catch {
      setError("Couldn’t refresh stock. Please try again.");
    } finally {
      setRefreshing(false);
    }
  }
  async function switchTo(listingId: string) {
    if (switching.current) return;
    switching.current = true;
    setBusy(true); setError(null);
    const expected = cartReplacementSnapshot(cart.items);
    const isCurrent = () => active.current.mounted && active.current.args === args && active.current.key === item.key;
    try {
      const current = await withCheckoutReadDeadline(convex.query(api.cartReplacements.forCart, args)).catch(() => undefined);
      if (!isCurrent()) return;
      if (!current) throw Error("Couldn’t check that alternative. Please try again.");
      const showLatest = (message: string): never => {
        setRechecked({ scope: args, key: item.key, prior: JSON.stringify(result), value: current });
        throw Error(message);
      };
      if (current.status === "ready" && current.lineStatusByKey?.[item.key] === "available") {
        setRechecked({ scope: args, key: item.key, prior: JSON.stringify(result), value: current });
        return;
      }
      if (current.status === "ready" && current.lineStatusByKey?.[item.key] === "expired") throw Error("Choose new dates to see alternatives.");
      if (current.status === "ready" && current.lineStatusByKey?.[item.key] === "unconfirmed") throw Error(windowStockReview);
      const choice = current.status === "ready" && current.lineStatusByKey?.[item.key] === "unavailable" && !current.coverageByKey?.[item.key] ? current.results[item.key]?.find(c => c.listingId === listingId) : undefined;
      if (!choice) return showLatest(current.status === "refresh_required" ? "Stock needs a fresh check." : "That alternative is no longer available. Review the current options.");
      const shown = choices?.find(candidate => candidate.listingId === listingId);
      if (!shown || !sameVisibleReplacementOffers([shown], [choice])) return showLatest("The price or included equipment changed. Review the updated alternative before switching.");
      await cart.switchItemAsync(item.key, { ...choice, start: item.start, end: item.end, pickupTime:item.pickupTime,returnTime:item.returnTime }, expected, isCurrent);
      recordReplacement(track,item,[choice]);
    } catch (e) {
      if (isCurrent()) setError(e instanceof Error ? e.message : "Could not switch gear. Please try again.");
    } finally {
      switching.current = false;
      if (active.current.mounted) setBusy(false);
    }
  }
  if (sourceAvailable) return <p role="status" className="text-sm text-emerald-300">Your original item is available again.</p>;
  return <div data-testid="cart-replacements" className="rounded-2xl border border-accent-400/20 bg-accent-500/[0.04] p-4" aria-busy={busy}>
    <p className="text-sm font-medium text-white/85">Available alternatives for your dates</p>
    <p className="mt-1 text-xs text-white/50">{item.start}{item.pickupTime?` at ${item.pickupTime}`:""} → {item.end}{item.returnTime?` at ${item.returnTime}`:""} · {item.days}d · dates stay selected</p>
    {pickupExpired ? <p role="status" className="mt-3 text-sm text-white/70">Choose new dates to see alternatives.</p> : lookupFailed || replacementData?.status === "refresh_required" ? <div className="mt-3 flex flex-wrap items-center gap-2">
      <p role="status" className="text-sm text-white/70">Couldn’t check alternatives for these dates.</p>
      <button type="button" data-testid="cart-replacement-retry" className="btn-secondary px-3 py-2 text-sm" disabled={refreshing} onClick={() => void retryAvailability()}>{refreshing ? "Checking stock…" : "Retry availability"}</button>
    </div> : needsStockReview ? <p role="status" className="mt-3 text-sm text-white/60">{windowStockReview} <Link href="/contact" className="underline underline-offset-4">Contact the team</Link>.</p> : needsKitCheck ? <p className="mt-3 text-sm text-white/65">A complete replacement kit needs a team check.</p> : choices === undefined ? <p role="status" className="mt-3 text-sm text-white/50">Checking alternatives…</p> : choices.length === 0 ? <p className="mt-3 text-sm text-white/60">No checked alternative is available. Change dates or ask our team.</p> : <div className="mt-3 flex flex-col gap-3">{choices.slice(0, visible).map((choice, index) => <div key={choice.listingId} data-testid="replacement-card" className="grid grid-cols-[56px_minmax(0,1fr)] gap-3 rounded-xl border border-white/10 bg-charcoal-900 p-3 sm:grid-cols-[64px_minmax(0,1fr)_auto]">
      <Link href={`/gear/${choice.slug}`} className="h-14 w-14 overflow-hidden rounded-lg bg-charcoal-800 sm:h-16 sm:w-16"><SmartImage fit="contain" src={choice.heroImage} fallbackSources={choice.imageSources} alt={rentalTitle(choice.title)} className="h-full w-full" /></Link>
      <div className="min-w-0"><p className="text-[11px] text-accent-300">{index === 0 ? "Closest available match" : "Another available option"}</p><Link href={`/gear/${choice.slug}`} className="mt-1 block text-sm text-white/90">{rentalTitle(choice.title)}</Link><p className="mt-1 text-xs text-emerald-300">Available · {formatGbp(choice.total)} for {choice.days} days</p>{Number.isSafeInteger(choice.priceDeltaPence) && <p data-testid="replacement-price-delta" className="mt-1 text-[11px] leading-4 text-white/70">{choice.priceDeltaPence === 0 ? "Same equipment price as current" : `${formatGbp(Math.abs(choice.priceDeltaPence) / 100)} ${choice.priceDeltaPence > 0 ? "more" : "less"} than current`} <span className="text-[10px] text-white/45">· before member savings</span></p>}{[...new Set([...(choice.included??[]),...(choice.verifiedComponentContents??[])])].length>0&&<p className="mt-1 line-clamp-2 text-[10px] leading-4 text-white/45">Includes: {[...new Set([...(choice.included??[]),...(choice.verifiedComponentContents??[])])].slice(0,3).join(" · ")}</p>}</div>
      <button type="button" disabled={busy} onClick={() => switchTo(choice.listingId)} className="btn-primary col-span-2 px-4 py-2 text-sm disabled:opacity-50 sm:col-span-1 sm:self-center" aria-label={`Switch ${rentalTitle(item.title)} to ${rentalTitle(choice.title)}`}>Switch to this</button>
    </div>)}</div>}
    {!needsStockReview && !needsKitCheck && choices && choices.length > visible && <button type="button" className="btn-secondary mt-3 w-full py-2 text-sm" onClick={() => setVisible(n => Math.min(100, n + 2))}>Show more replacements</button>}
    {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}{error === windowStockReview && <> <Link href="/contact" className="underline underline-offset-4">Contact the team</Link>.</>}</p>}
  </div>;
}
