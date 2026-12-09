"use client";
import { SmartImage } from "@/components/SmartImage";
import { useState } from "react";
import Link from "next/link";
import { useConvex, useQuery, useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import { recordReplacement } from "@/lib/demandTracking";
import { dayMs } from "@/lib/dates";
import { formatGbp } from "@/lib/pricing";
import { rentalTitle } from "@/lib/rentalPresentation";
import { useCart, type CartItem } from "./CartProvider";
import { cartReplacementSnapshot } from "../../../shared/cartReplacementSet";
import { sameVisibleReplacementOffers } from "../../../shared/cartReplacementOffer";

const windowStockReview = "Stock for this rental window needs a team check.";

export function CartReplacements({ item }: { item: CartItem }) {
  const cart = useCart(), convex = useConvex();
  const track = useMutation(api.analytics.track);
  const [visible, setVisible] = useState(2);
  const args = { items: cart.items.map(i => ({ key: i.key, listingId: i.listingId as any, start: dayMs(i.start), end: dayMs(i.end),pickupTime:i.pickupTime,returnTime:i.returnTime })), limit: visible + 1 };
  const replacementData = useQuery(api.cartReplacements.forCart, args);
  const choices = replacementData?.status === "ready" ? replacementData.results[item.key] : undefined;
  const needsStockReview = replacementData?.status === "ready" && replacementData.lineStatusByKey?.[item.key] === "unconfirmed";
  const needsKitCheck = replacementData?.status === "ready" && replacementData.coverageByKey?.[item.key] === "review_required";
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  async function switchTo(listingId: string) {
    setBusy(true); setError(null);
    const expected = cartReplacementSnapshot(cart.items);
    try {
      const current = await convex.query(api.cartReplacements.forCart, args);
      if (current.status === "ready" && current.lineStatusByKey?.[item.key] === "unconfirmed") throw Error(windowStockReview);
      const choice = current.status === "ready" && current.lineStatusByKey?.[item.key] === "unavailable" && !current.coverageByKey?.[item.key] ? current.results[item.key]?.find(c => c.listingId === listingId) : undefined;
      if (!choice) throw Error("That alternative is no longer available. Choose another option.");
      const shown = choices?.find(candidate => candidate.listingId === listingId);
      if (!shown || !sameVisibleReplacementOffers([shown], [choice])) throw Error("The price or included equipment changed. Review the updated alternative before switching.");
      await cart.switchItemAsync(item.key, { ...choice, start: item.start, end: item.end, pickupTime:item.pickupTime,returnTime:item.returnTime }, expected);
      recordReplacement(track,item,[choice]);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not switch gear. Please try again."); }
    finally { setBusy(false); }
  }
  return <div data-testid="cart-replacements" className="rounded-2xl border border-accent-400/20 bg-accent-500/[0.04] p-4" aria-busy={busy}>
    <p className="text-sm font-medium text-white/85">Available alternatives for your dates</p>
    <p className="mt-1 text-xs text-white/50">{item.start}{item.pickupTime?` at ${item.pickupTime}`:""} → {item.end}{item.returnTime?` at ${item.returnTime}`:""} · {item.days}d · dates stay selected</p>
    {replacementData?.status === "refresh_required" ? <p role="status" className="mt-3 text-sm text-white/50">Refreshing shared stock before showing alternatives…</p> : needsStockReview ? <p role="status" className="mt-3 text-sm text-white/60">{windowStockReview} <Link href="/contact" className="underline underline-offset-4">Contact the team</Link>.</p> : needsKitCheck ? <p className="mt-3 text-sm text-white/65">A complete replacement kit needs a team check.</p> : choices === undefined ? <p role="status" className="mt-3 text-sm text-white/50">Checking alternatives…</p> : choices.length === 0 ? <p className="mt-3 text-sm text-white/60">No checked alternative is available. Change dates or ask our team.</p> : <div className="mt-3 flex flex-col gap-3">{choices.slice(0, visible).map((choice, index) => <div key={choice.listingId} data-testid="replacement-card" className="grid grid-cols-[56px_minmax(0,1fr)] gap-3 rounded-xl border border-white/10 bg-charcoal-900 p-3 sm:grid-cols-[64px_minmax(0,1fr)_auto]">
      <Link href={`/gear/${choice.slug}`} className="h-14 w-14 overflow-hidden rounded-lg bg-charcoal-800 sm:h-16 sm:w-16"><SmartImage fit="contain" src={choice.heroImage} fallbackSources={choice.imageSources} alt={rentalTitle(choice.title)} className="h-full w-full" /></Link>
      <div className="min-w-0"><p className="text-[11px] text-accent-300">{index === 0 ? "Closest available match" : "Another available option"}</p><Link href={`/gear/${choice.slug}`} className="mt-1 block text-sm text-white/90">{rentalTitle(choice.title)}</Link><p className="mt-1 text-xs text-emerald-300">Available · {formatGbp(choice.total)} for {choice.days} days</p>{[...new Set([...(choice.included??[]),...(choice.verifiedComponentContents??[])])].length>0&&<p className="mt-1 line-clamp-2 text-[10px] leading-4 text-white/45">Includes: {[...new Set([...(choice.included??[]),...(choice.verifiedComponentContents??[])])].slice(0,3).join(" · ")}</p>}</div>
      <button type="button" disabled={busy} onClick={() => switchTo(choice.listingId)} className="btn-primary col-span-2 px-4 py-2 text-sm disabled:opacity-50 sm:col-span-1 sm:self-center" aria-label={`Switch ${rentalTitle(item.title)} to ${rentalTitle(choice.title)}`}>Switch to this</button>
    </div>)}</div>}
    {!needsStockReview && !needsKitCheck && choices && choices.length > visible && <button type="button" className="btn-secondary mt-3 w-full py-2 text-sm" onClick={() => setVisible(n => Math.min(100, n + 2))}>Show more replacements</button>}
    {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}{error === windowStockReview && <> <Link href="/contact" className="underline underline-offset-4">Contact the team</Link>.</>}</p>}
  </div>;
}
