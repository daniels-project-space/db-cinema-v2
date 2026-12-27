"use client";
import { SmartImage } from "@/components/SmartImage";

import { useEffect, useRef, useState } from "react";
import { useCart } from "@/components/cart/CartProvider";
import { IconSpark } from "@/components/icons";
import { detectBodies, gearRole, lensMountOf } from "../../../shared/gearCompatibility";

export function KitCompatibility() {
  const cart = useCart();
  const [data, setData] = useState<any>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [addError, setAddError] = useState<string | null>(null);
  const addPending = useRef(false);
  const key = JSON.stringify(cart.items.map(({ key, listingId, start, end, pickupTime, returnTime, total }) => ({ key, listingId, start, end, pickupTime, returnTime, total })));

  useEffect(() => {
    if (cart.items.length < 1) { setData(null); return; }
    setData(null);
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const r = await fetch("/api/compat", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            items: cart.items.map((i) => ({ listingId: i.listingId, title: i.title, total: i.total, start: i.start, end: i.end, pickupTime: i.pickupTime, returnTime: i.returnTime })),
          }),
        });
        const d = await r.json();
        if (!cancelled) {
          const valid = r.ok && !d?.unknown && !d?.error && Array.isArray(d?.warnings) && Array.isArray(d?.upgrades);
          setData(valid ? { ...d, queryKey: key } : { unknown: true, queryKey: key });
        }
      } catch {
        if (!cancelled) setData({ unknown: true, queryKey: key });
      }
    }, 400);
    return () => { cancelled = true; clearTimeout(t); };
  }, [key]);

  if (!data || data.queryKey !== key) return null;
  if (data.unknown) return (
    <p role="status" className="mb-6 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-xs text-white/55">
      Kit compatibility couldn’t be checked just now. Please retry before booking.
    </p>
  );
  // Lens-to-body mount pairs are covered by the instant kit check above checkout (adapter-aware).
  const localMount = cart.items.some((i) => gearRole(i.title) === "lens" && !!lensMountOf(i.title)) && cart.items.some((i) => detectBodies(i.title).length > 0);
  const warnings = (data.warnings ?? []).filter((w: any) => !(localMount && w.dimension === "mount"));
  if (!warnings.length && !data.upgrades?.length) return null;
  const tone = (l: string) =>
    l === "error" ? "border-red-400/40 bg-red-500/[0.08] text-red-200"
    : l === "warn" ? "border-amber-400/40 bg-amber-500/[0.07] text-amber-200"
    : "border-accent-400/30 bg-accent-500/[0.06] text-accent-200";

  return (
    <section className="spot mb-6 rounded-2xl p-4">
      <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-white/80">
        <IconSpark className="h-4 w-4 text-accent-400" /> Kit compatibility
      </h3>
      <div className="mt-3 space-y-2">
        {warnings.map((w: any, i: number) => (
          <div key={i} className={`flex gap-2 rounded-xl border px-3 py-2 text-xs ${tone(w.level)}`}>
            <span>{w.level === "error" ? "✕" : w.level === "warn" ? "!" : "ℹ"}</span>
            <span>{w.text}</span>
          </div>
        ))}
      </div>
      {data.upgrades?.length > 0 && (
        <div className="mt-3">
          <div className="mb-2 text-[11px] uppercase tracking-wide text-white/40">Suggested upgrades</div>
          <div className="flex gap-3 overflow-x-auto pb-1">
            {data.upgrades.map((u: any) => {
              const add = async () => {
                if (addPending.current) return;
                addPending.current = true;
                setAdding(u.listingId);
                setAddError(null);
                try {
                  if (!await cart.addAsync({ listingId: u.listingId, slug: u.slug, title: u.title, heroImage: u.image ?? null, start: u.start, end: u.end, pickupTime: u.pickupTime, returnTime: u.returnTime, days: u.days, perDay: u.perDay, total: u.total, deposit: u.deposit ?? 0 })) setAddError("Couldn’t add this upgrade. Check your basket.");
                } catch {
                  setAddError("Couldn’t confirm the update. Check your basket before trying again.");
                } finally {
                  addPending.current = false;
                  setAdding(null);
                }
              };
              const isSwap = !!u.replaceListingId;
              const swap = async () => {
                const hit = cart.items.find((i) => i.listingId === u.replaceListingId);
                if (!hit || addPending.current) return;
                addPending.current = true; setAdding(u.listingId); setAddError(null);
                try { await cart.switchItemAsync(hit.key, { listingId: u.listingId, slug: u.slug, title: u.title, heroImage: u.image ?? null, imageSources: u.imageSources, start: u.start, end: u.end, pickupTime: u.pickupTime, returnTime: u.returnTime, days: u.days, perDay: u.perDay, total: u.total, deposit: u.deposit ?? 0 }); }
                catch { setAddError("Couldn’t confirm the swap. Check your basket before trying again."); }
                finally { addPending.current = false; setAdding(null); }
              };
              return (
                <div key={u.listingId} className="flex w-64 shrink-0 gap-3 rounded-xl border border-amber-400/30 bg-amber-500/[0.05] p-2">
                  <SmartImage fit="contain" src={u.image} fallbackSources={u.imageSources} alt={u.title} className="h-14 w-14 shrink-0 rounded" />
                  <div className="min-w-0 flex-1">
                    <div className="line-clamp-2 text-xs font-medium text-white/85">{u.title}</div>
                    <div className="text-[11px] font-medium text-amber-300">{isSwap ? `${u.diffPerDay < 0 ? "−" : "+"}£${Math.abs(u.diffPerDay)}/day vs your lens` : `£${u.total} · ${u.days}d`}</div>
                    <div className="line-clamp-1 text-[10px] text-white/35">{u.reason}</div>
                    <button onClick={isSwap ? swap : add} disabled={adding !== null} className="press mt-1 rounded-full bg-amber-400 px-3 py-1 text-[11px] font-medium text-black hover:bg-amber-300 disabled:opacity-50">
                      {adding === u.listingId ? "Adding…" : isSwap ? "Swap to this" : "Add upgrade"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          {addError && <p role="alert" className="mt-2 text-xs text-amber-200">{addError}</p>}
        </div>
      )}
    </section>
  );
}
