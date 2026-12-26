"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useCart } from "@/components/cart/CartProvider";
import { addDaysIso, londonDateIso } from "@/lib/dates";
import { HOLIDAY_CLOSED_DATES } from "@/lib/holidayHours";
import { SHOOT_KIT_NOTICE_KEY } from "@/lib/shootKitNotice";
import { IconArrowRight } from "@/components/icons";
import { SHOOT_BUNDLES, type ShootBundleId } from "../../shared/gearCompatibility";


/** The basket's dates when it has items, otherwise the next open day as a 1-day rental. */
function defaultWindow(first?: { start: string; end: string }) {
  if (first) return { start: first.start, end: first.end };
  let start = addDaysIso(londonDateIso(), 1);
  for (let i = 0; i < 14 && HOLIDAY_CLOSED_DATES.includes(start); i++) start = addDaysIso(start, 1);
  return { start, end: start };
}
const dayLabel = (iso: string) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** 1-tap preset shoot kits resolved live against bookable catalogue listings. */
export function ShootBundles({ className = "" }: { className?: string }) {
  const cart = useCart();
  const router = useRouter();
  const [busy, setBusy] = useState<ShootBundleId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);
  const first = cart.items[0];
  const [dateNote, setDateNote] = useState<string | null>(null);
  useEffect(() => {
    if (!cart.hydrated) return;
    const w = defaultWindow(first);
    setDateNote(first ? "Added for the dates already in your basket." : "Added for " + dayLabel(w.start) + " as a 1-day hire. Change dates in your basket.");
  }, [cart.hydrated, first?.start, first?.end]); // eslint-disable-line react-hooks/exhaustive-deps

  async function addKit(id: ShootBundleId) {
    if (pending.current) return;
    pending.current = true; setBusy(id); setError(null);
    const window = defaultWindow(cart.items[0]);
    try {
      const res = await fetch(`/api/kit-check?bundle=${id}&start=${window.start}&end=${window.end}`);
      const data = await res.json().catch(() => null);
      if (!res.ok || !Array.isArray(data?.lines)) throw new Error(data?.error || "Couldn’t build this kit right now.");
      const inCart = new Set(cart.items.map((item) => item.listingId));
      const fresh = data.lines.filter((l: any) => !inCart.has(l.listingId));
      const already = data.lines.length - fresh.length;
      if (fresh.length && !await cart.addManyAsync(fresh.map(({ slot: _slot, ...item }: any) => item))) throw new Error("Couldn’t add this kit. Check your basket.");
      try { sessionStorage.setItem(SHOOT_KIT_NOTICE_KEY, JSON.stringify({ name: data.bundle.name, added: fresh.map((l: any) => l.slot), skipped: data.skipped ?? [], already, start: window.start, end: window.end })); } catch {}
      router.push("/cart");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t build this kit right now.");
    } finally {
      pending.current = false; setBusy(null);
    }
  }

  return (
    <section aria-labelledby="shoot-kits-heading" data-testid="shoot-bundles" className={`min-w-0 ${className}`}>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-accent-400">Pick your shoot</p>
          <h2 id="shoot-kits-heading" className="mt-1 font-display text-xl font-semibold text-white sm:text-2xl">Start with a shoot kit</h2>
        </div>
        <p className="min-h-4 text-xs text-white/45">{dateNote}</p>
      </div>
      <div className="-mx-4 mt-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-2 [scrollbar-width:none] sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 sm:pb-0 lg:grid-cols-4">
        {SHOOT_BUNDLES.map((bundle) => (
          <article key={bundle.id} className="flex w-[78%] min-w-0 shrink-0 snap-start flex-col rounded-2xl border sm:w-auto border-white/10 bg-white/[0.03] p-4 transition-colors hover:border-accent-400/40">
            <h3 className="font-display text-base font-semibold text-white">{bundle.name}</h3>
            <p className="mt-1 text-xs leading-5 text-white/55">{bundle.blurb}</p>
            <ul className="mt-3 flex flex-1 flex-wrap content-start gap-1.5" aria-label={`${bundle.name} contents`}>
              {bundle.slots.map((slot) => <li key={slot.label} className="rounded-full border border-white/10 px-2 py-0.5 text-[10px] text-white/60">{slot.label}</li>)}
            </ul>
            <button type="button" data-testid={`shoot-bundle-${bundle.id}`} onClick={() => void addKit(bundle.id)} disabled={busy !== null}
              className="press mt-4 inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full border border-accent-400/50 px-4 text-sm font-medium text-accent-300 transition hover:bg-accent-500/10 disabled:opacity-50">
              {busy === bundle.id ? "Checking stock…" : <>Add kit <IconArrowRight className="h-3.5 w-3.5" /></>}
            </button>
          </article>
        ))}
      </div>
      {error && <p role="alert" className="mt-3 text-xs text-amber-200">{error}</p>}
    </section>
  );
}
