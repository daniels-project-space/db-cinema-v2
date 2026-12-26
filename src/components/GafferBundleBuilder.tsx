"use client";
import { useReducer, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useCart } from "@/components/cart/CartProvider";
import { SmartImage } from "@/components/SmartImage";
import { londonDateIso, addDaysIso } from "@/lib/dates";
import { SHOOT_KIT_NOTICE_KEY } from "@/lib/shootKitNotice";
import { displayListingTitle } from "../../shared/verifiedRentalCopy";
import { activeLines, basketPayload, bundleReducer, bundleTotals, type BundleLine, type BundleState } from "../../shared/gafferBundleBuilder";
import { checkKit, suggestAddOns } from "../../shared/kitCompatibility";

type PoolLine = BundleLine & { demandScore?: number };
type BuildResponse = { bundle: { id: string; name: string }; lines: BundleLine[]; skipped: string[]; pool?: PoolLine[]; window: { start: string; end: string; days: number }; parsed: { reasons: string[]; cameras: number } };

export const BUNDLE_PROMPT_EXAMPLES = ["2-camera London documentary interview tomorrow", "Run-and-gun music video with FX3 + anamorphics", "Wedding this weekend, two cameras"];
const gbp = (n: number) => "£" + (Number.isInteger(n) ? n.toLocaleString("en-GB") : n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const cleanTitle = (title: string) => String(displayListingTitle(title) || title).split(/\s+\|\s+/)[0].trim() || title;
const EMPTY: BundleState = { lines: [], removed: [], start: "", end: "", days: 1 };
const asKit = (lines: BundleLine[]) => lines.map((l) => ({ _id: l.listingId, title: l.title, contents: l.contents ?? [] }));

/** One sentence in, a live, compatibility-checked horizontal kit out, then 1 tap to the basket. */
export function GafferBundleBuilder({ className = "" }: { className?: string }) {
  const cart = useCart();
  const router = useRouter();
  const [prompt, setPrompt] = useState("");
  const [state, dispatch] = useReducer(bundleReducer, EMPTY);
  const [meta, setMeta] = useState<{ name: string; reasons: string[]; skipped: string[]; pool: PoolLine[] } | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "adding" | "error">("idle");
  const [error, setError] = useState("");
  const asked = useRef("");

  async function build(text: string, dates?: { start: string; end: string }) {
    const q = text.trim();
    if (!q || status === "loading") return;
    asked.current = q; setStatus("loading"); setError("");
    try {
      const params = new URLSearchParams({ prompt: q, ...(dates ? dates : {}) });
      const res = await fetch("/api/kit-check?" + params.toString());
      const data = (await res.json().catch(() => null)) as BuildResponse | null;
      if (!res.ok || !data || !Array.isArray(data.lines)) throw new Error((data as any)?.error || "Couldn’t build that kit right now.");
      dispatch({ type: "load", lines: data.lines, start: data.window.start, end: data.window.end, days: data.window.days });
      setMeta({ name: data.bundle.name, reasons: data.parsed?.reasons ?? [], skipped: data.skipped ?? [], pool: data.pool ?? [] });
      setStatus("idle");
    } catch (e) { setStatus("error"); setError(e instanceof Error ? e.message : "Couldn’t build that kit right now."); }
  }
  function changeDates(start: string, end: string) {
    if (!start) return;
    build(asked.current || prompt, { start, end: end && end >= start ? end : start });
  }
  async function addAll() {
    const payload = basketPayload(state, cart.items.map((i) => i.listingId));
    if (!payload.length || status === "adding") return;
    setStatus("adding"); setError("");
    if (!await cart.addManyAsync(payload)) { setStatus("error"); setError("Couldn’t add this kit. Check your basket."); return; }
    try { sessionStorage.setItem(SHOOT_KIT_NOTICE_KEY, JSON.stringify({ name: meta?.name ?? "Gaffer kit", added: payload.map((l) => l.title), skipped: meta?.skipped ?? [], already: activeLines(state).length - payload.length, start: state.start, end: state.end })); } catch {}
    router.push("/cart");
  }

  const lines = activeLines(state);
  const totals = bundleTotals(state);
  const issues = lines.length ? checkKit(asKit(lines)) : [];
  const pool = (meta?.pool ?? []).map((l) => ({ ...l, _id: l.listingId, bookable: true, pricing: { daily: l.perDay } }));
  const suggestions = lines.length ? suggestAddOns(asKit(lines), pool, 1, 4) : [];
  const removed = state.lines.filter((l) => state.removed.includes(l.listingId));
  const today = londonDateIso();

  return (
    <section aria-labelledby="gaffer-bundle-builder-heading" data-testid="gaffer-bundle-builder" className={"rounded-2xl border border-white/[0.08] bg-[#0b0b0d] p-4 sm:p-5 " + className}>
      <form className="flex flex-col gap-2.5 sm:flex-row sm:items-center" onSubmit={(e) => { e.preventDefault(); build(prompt); }}>
        <h2 id="gaffer-bundle-builder-heading" className="shrink-0 font-mono text-[10px] uppercase tracking-[0.18em] text-accent-400/90">Gaffer · 1-prompt kit</h2>
        <label className="sr-only" htmlFor="gaffer-bundle-prompt">Describe your shoot</label>
        <input id="gaffer-bundle-prompt" value={prompt} onChange={(e) => setPrompt(e.target.value)} maxLength={300} placeholder={BUNDLE_PROMPT_EXAMPLES[0]}
          className="min-h-11 min-w-0 flex-1 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 text-sm text-white placeholder:text-white/35 focus:border-accent-400/60 focus:outline-none" />
        <button type="submit" disabled={!prompt.trim() || status === "loading"} className="btn-primary min-h-11 shrink-0 px-4 text-sm disabled:opacity-50">{status === "loading" ? "Building…" : "Build kit"}</button>
      </form>
      {!state.lines.length && (
        <div className="mt-2.5 flex flex-wrap gap-1.5" aria-label="Example prompts">
          {BUNDLE_PROMPT_EXAMPLES.map((ex) => <button key={ex} type="button" onClick={() => { setPrompt(ex); build(ex); }} className="min-h-9 rounded-full border border-white/10 px-3 text-xs text-white/60 hover:border-accent-400/50 hover:text-white">{ex}</button>)}
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-rose-300">{error}</p>}

      {state.lines.length > 0 && <>
        <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="font-display text-base font-semibold text-white">{meta?.name}</p>
            {meta?.reasons.length ? <p className="text-xs text-white/45">{meta.reasons.join(" · ")}</p> : null}
          </div>
          <div className="flex items-center gap-2 text-xs text-white/60">
            <label className="flex flex-col gap-0.5">Pickup<input type="date" aria-label="Pickup date" min={today} max={addDaysIso(today, 730)} value={state.start} onChange={(e) => changeDates(e.target.value, state.end)} className="min-h-10 rounded-lg border border-white/10 bg-white/[0.03] px-2 text-white [color-scheme:dark]" /></label>
            <label className="flex flex-col gap-0.5">Return<input type="date" aria-label="Return date" min={state.start || today} value={state.end} onChange={(e) => changeDates(state.start, e.target.value)} className="min-h-10 rounded-lg border border-white/10 bg-white/[0.03] px-2 text-white [color-scheme:dark]" /></label>
          </div>
        </div>

        <ul role="list" aria-label="Recommended kit" data-testid="bundle-carousel" className="-mx-1 mt-3 flex snap-x snap-mandatory gap-3 overflow-x-auto px-1 pb-2 [scrollbar-width:thin]">
          {lines.map((l) => (
            <li key={l.listingId} data-testid="bundle-card" className="relative w-[200px] shrink-0 snap-start overflow-hidden rounded-xl border border-white/[0.08] bg-white/[0.025]">
              <div className="aspect-[4/3] bg-black/40"><SmartImage src={l.heroImage} fallbackSources={l.imageSources} alt={cleanTitle(l.title)} fit="cover" className="h-full w-full" /></div>
              <button type="button" aria-label={"Remove " + cleanTitle(l.title)} onClick={() => dispatch({ type: "remove", listingId: l.listingId })}
                className="absolute right-2 top-2 grid h-8 w-8 place-items-center rounded-full bg-black/70 text-white/80 ring-1 ring-white/15 backdrop-blur hover:text-white">×</button>
              <div className="p-3">
                <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-accent-400/80">{l.slot}</p>
                <p className="mt-0.5 line-clamp-2 text-[13px] font-medium leading-5 text-white" title={l.title}>{cleanTitle(l.title)}</p>
                <p className="mt-1.5 text-xs text-white/55" data-testid="bundle-card-price"><span className="font-semibold text-accent-300">{gbp(l.perDay)}</span>/day{state.days > 1 ? " · " + gbp(l.total) + " total" : ""}</p>
              </div>
            </li>
          ))}
        </ul>

        {(issues.length > 0 || suggestions.length > 0) && (
          <div className="mt-2 space-y-1.5" aria-live="polite" data-testid="bundle-compat">
            {issues.filter((i) => i.level !== "missing" || !suggestions.some((s) => JSON.stringify(s.need) === JSON.stringify(i.need))).slice(0, 4).map((i) => (
              <p key={i.text} className={"text-xs " + (i.level === "mismatch" ? "text-rose-300" : i.level === "redundant" ? "text-white/50" : "text-amber-200/90")}>{i.level === "mismatch" ? "⚠ " : i.level === "redundant" ? "↺ " : "• "}{i.text}</p>
            ))}
            {suggestions.length > 0 && <div className="flex flex-wrap gap-1.5">
              {suggestions.map((s) => (
                <button key={s.card._id} type="button" onClick={() => dispatch({ type: "add", line: { ...s.card, slot: "Add-on" } })}
                  className="min-h-9 rounded-full border border-accent-400/30 bg-accent-400/[0.06] px-3 text-xs text-accent-200 hover:border-accent-400/70" title={s.reason}>
                  + {cleanTitle(s.card.title)} · {gbp(s.card.perDay)}/day
                </button>
              ))}
            </div>}
          </div>
        )}
        {removed.length > 0 && <p className="mt-2 text-xs text-white/40">Removed: {removed.map((l, i) => <span key={l.listingId}>{i ? ", " : ""}<button type="button" className="underline hover:text-white" onClick={() => dispatch({ type: "restore", listingId: l.listingId })}>{cleanTitle(l.title)}</button></span>)}</p>}

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.07] pt-3">
          <p className="text-sm text-white/60" data-testid="bundle-total" aria-live="polite">
            <span className="font-display text-lg font-semibold text-white">{gbp(totals.total)}</span> for {state.days} {state.days === 1 ? "day" : "days"} · {totals.count} {totals.count === 1 ? "item" : "items"} · {gbp(totals.perDay)}/day
          </p>
          <button type="button" onClick={addAll} disabled={!totals.count || status === "adding" || status === "loading"} className="btn-primary min-h-11 px-5 text-sm disabled:opacity-50">
            {status === "adding" ? "Adding…" : "Add " + totals.count + " to basket"}
          </button>
        </div>
      </>}
    </section>
  );
}
