"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { SmartImage } from "@/components/SmartImage";
import { useCart } from "@/components/cart/CartProvider";
import { formatGbp } from "@/lib/pricing";
import { detectBodies, acceptedMedia } from "../../../shared/gearCompatibility";
import { initialKitSelection, kitLinesToAdd, kitSelectionSummary, toggleKitSelection, type KitAddOn } from "../../../shared/completeKit";

type AddOn = KitAddOn & { role: string; reason: string };
const ROLE_LABEL: Record<string, string> = { lens: "Lens", media: "Media", battery: "Power", audio: "Audio" };

/** "Complete your kit": bookable add-ons checked against this camera's mount, media and audio input, pre-ticked and added in one click. */
export function CompatibleAddOns({ slug, title, start, end, onChooseDates }: { slug: string; title: string; start: string | null; end: string | null; onChooseDates?: () => void }) {
  const cart = useCart();
  const body = detectBodies(title)[0];
  const first = cart.items[0];
  const window = start && end ? { start, end } : first ? { start: first.start, end: first.end } : null;
  const [addOns, setAddOns] = useState<AddOn[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const pending = useRef(false);
  const query = window ? `slug=${encodeURIComponent(slug)}&start=${window.start}&end=${window.end}` : `slug=${encodeURIComponent(slug)}`;
  const basketIds = cart.items.map((item) => item.listingId).join("|");
  const inBasket = useMemo(() => new Set(basketIds ? basketIds.split("|") : []), [basketIds]);

  useEffect(() => {
    if (!body) return;
    let cancelled = false;
    setAddOns(null);
    fetch(`/api/kit-check?${query}`).then((r) => r.ok ? r.json() : null).then((d) => { if (!cancelled) setAddOns(Array.isArray(d?.addOns) ? d.addOns : []); }).catch(() => { if (!cancelled) setAddOns([]); });
    return () => { cancelled = true; };
  }, [query, body]);
  // A fresh add-on list starts fully ticked; items already in the basket never are.
  useEffect(() => { if (addOns) setSelected(initialKitSelection(addOns, inBasket)); }, [addOns]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!body || !addOns?.length) return null;
  const summary = kitSelectionSummary(addOns, selected, inBasket);
  const lines = kitLinesToAdd(addOns, selected, inBasket, window);

  async function addSelected() {
    if (!window || !lines.length) { onChooseDates?.(); return; }
    if (pending.current) return;
    pending.current = true; setAdding(true); setMessage(null);
    try {
      const ok = await cart.addManyAsync(lines);
      setMessage(ok ? `Added ${lines.length} ${lines.length === 1 ? "item" : "items"} to your basket.` : "Couldn’t add these items. Check your basket.");
    } catch { setMessage("Couldn’t confirm the update. Check your basket before trying again."); }
    finally { pending.current = false; setAdding(false); }
  }

  return (
    <section data-testid="compatible-addons" aria-labelledby="compatible-addons-heading" className="mt-5 rounded-2xl border border-white/10 bg-white/[.02] p-5">
      <h2 id="compatible-addons-heading" className="text-base font-medium text-white">Complete your kit</h2>
      <p className="mt-1 text-xs leading-5 text-white/50">Checked for the {body.label}: {body.mount} mount, {acceptedMedia(body.media).join(" / ")} media, 3.5mm mic input. Untick anything you don’t need.</p>
      <ul className="mt-4 grid gap-2">
        {addOns.map((a) => {
          const added = inBasket.has(a.listingId);
          const checked = added || selected.has(a.listingId);
          const name = a.title.split("|")[0].trim();
          return (
            <li key={a.listingId}>
              <label className={`flex min-w-0 items-center gap-3 rounded-xl border p-2.5 transition ${checked && !added ? "border-accent-400/35 bg-accent-400/[0.04]" : "border-white/10 bg-white/[0.02]"} ${added ? "cursor-default" : "cursor-pointer"}`}>
                <input type="checkbox" data-testid="complete-kit-checkbox" checked={checked} disabled={added || adding} onChange={() => setSelected((current) => toggleKitSelection(current, a.listingId))}
                  aria-label={added ? `${name} is in your basket` : `Include ${name}`} className="h-4 w-4 shrink-0 accent-accent-400" />
                <SmartImage fit="contain" src={a.heroImage} fallbackSources={a.imageSources} alt="" className="h-12 w-12 shrink-0 rounded-lg bg-white/[0.04]" />
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 text-xs font-medium leading-4 text-white/85">{name}</span>
                  <span className="mt-0.5 block truncate text-[10px] text-white/45"><span className="text-accent-300">{ROLE_LABEL[a.role] ?? "Add-on"}</span> · {a.reason}</span>
                </span>
                <span className="shrink-0 text-right font-mono text-[11px] text-white/65">{added ? <span className="text-emerald-300">In basket ✓</span> : <>{formatGbp(a.perDay ?? a.fromPerDay)}/day</>}</span>
              </label>
            </li>
          );
        })}
      </ul>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4">
        <div data-testid="complete-kit-total" aria-live="polite" className="text-xs text-white/60">
          {summary.count ? <><span className="font-display text-base text-accent-300">{formatGbp(summary.perDay)}</span>/day for {summary.count} {summary.count === 1 ? "add-on" : "add-ons"}{summary.total !== null && window ? <> · {formatGbp(summary.total)} for your dates</> : null}</> : "Nothing selected"}
        </div>
        <button type="button" data-testid="complete-kit-add" onClick={() => void addSelected()} disabled={adding || (!!window && !lines.length)}
          className="press min-h-10 rounded-full bg-accent-400 px-4 text-xs font-medium text-black transition hover:bg-accent-300 disabled:cursor-not-allowed disabled:opacity-50">
          {adding ? "Adding…" : window ? `Add selected to basket${lines.length ? ` (${lines.length})` : ""}` : "Pick dates to add"}
        </button>
      </div>
      {message && <p role="status" className="mt-3 text-xs text-white/60">{message}</p>}
    </section>
  );
}
