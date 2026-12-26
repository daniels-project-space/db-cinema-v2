"use client";
import { useEffect, useRef, useState } from "react";
import { SmartImage } from "@/components/SmartImage";
import { useCart } from "@/components/cart/CartProvider";
import { formatGbp } from "@/lib/pricing";
import { detectBodies, acceptedMedia } from "../../../shared/gearCompatibility";

type AddOn = { role: string; reason: string; listingId: string; slug: string; title: string; heroImage: string | null; imageSources?: string[]; fromPerDay: number; minimumRentalDays: number; start?: string; end?: string; days?: number; perDay?: number; total?: number; deposit?: number };
const ROLE_LABEL: Record<string, string> = { lens: "Lens", media: "Media", battery: "Power", audio: "Audio" };

/** Bookable add-ons checked against this camera's mount, media and audio input. */
export function CompatibleAddOns({ slug, title, start, end, onChooseDates }: { slug: string; title: string; start: string | null; end: string | null; onChooseDates?: () => void }) {
  const cart = useCart();
  const body = detectBodies(title)[0];
  const first = cart.items[0];
  const window = start && end ? { start, end } : first ? { start: first.start, end: first.end } : null;
  const [addOns, setAddOns] = useState<AddOn[] | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const pending = useRef(false);
  const query = window ? `slug=${encodeURIComponent(slug)}&start=${window.start}&end=${window.end}` : `slug=${encodeURIComponent(slug)}`;

  useEffect(() => {
    if (!body) return;
    let cancelled = false;
    setAddOns(null);
    fetch(`/api/kit-check?${query}`).then((r) => r.ok ? r.json() : null).then((d) => { if (!cancelled) setAddOns(Array.isArray(d?.addOns) ? d.addOns : []); }).catch(() => { if (!cancelled) setAddOns([]); });
    return () => { cancelled = true; };
  }, [query, body]);

  if (!body || !addOns?.length) return null;
  const inCart = new Set(cart.items.map((item) => item.listingId));

  async function add(a: AddOn) {
    if (!window || a.total === undefined || pending.current) { onChooseDates?.(); return; }
    pending.current = true; setAdding(a.listingId); setMessage(null);
    try {
      const ok = await cart.addAsync({ listingId: a.listingId, slug: a.slug, title: a.title, heroImage: a.heroImage, imageSources: a.imageSources, start: window.start, end: window.end, days: a.days!, perDay: a.perDay!, total: a.total, deposit: a.deposit ?? 0, minimumRentalDays: a.minimumRentalDays, marketingOnly: false });
      setMessage(ok ? `Added ${a.title.split("|")[0].trim()} to your basket.` : "Couldn’t add this item. Check your basket.");
    } catch { setMessage("Couldn’t confirm the update. Check your basket before trying again."); }
    finally { pending.current = false; setAdding(null); }
  }

  return (
    <section data-testid="compatible-addons" aria-labelledby="compatible-addons-heading" className="mt-5 rounded-2xl border border-white/10 bg-white/[.02] p-5">
      <h2 id="compatible-addons-heading" className="text-base font-medium text-white">Compatible add-ons</h2>
      <p className="mt-1 text-xs leading-5 text-white/50">Checked for the {body.label}: {body.mount} mount, {acceptedMedia(body.media).join(" / ")} media, 3.5mm mic input.{window ? "" : " Pick your dates to add them in one tap."}</p>
      <ul className="mt-4 grid gap-2">
        {addOns.map((a) => {
          const added = inCart.has(a.listingId);
          return (
            <li key={a.listingId} className="flex min-w-0 items-center gap-3 rounded-xl border border-white/10 bg-white/[0.02] p-2.5">
              <SmartImage fit="contain" src={a.heroImage} fallbackSources={a.imageSources} alt="" className="h-12 w-12 shrink-0 rounded-lg bg-white/[0.04]" />
              <div className="min-w-0 flex-1">
                <div className="line-clamp-2 text-xs font-medium leading-4 text-white/85">{a.title.split("|")[0].trim()}</div>
                <div className="mt-0.5 truncate text-[10px] text-white/45"><span className="text-accent-300">{ROLE_LABEL[a.role] ?? "Add-on"}</span> · {a.reason}</div>
                <div className="mt-0.5 font-mono text-[11px] text-white/65">{a.total !== undefined && a.days ? `${formatGbp(a.total)} · ${a.days}d` : `from ${formatGbp(a.fromPerDay)}/day`}</div>
              </div>
              <button type="button" onClick={() => void add(a)} disabled={added || adding !== null} aria-label={added ? `${a.title} is in your basket` : `Add ${a.title}`}
                className={`press min-h-9 shrink-0 rounded-full px-3 text-[11px] font-medium transition ${added ? "border border-emerald-400/40 text-emerald-300" : window ? "bg-accent-400 text-black hover:bg-accent-300" : "border border-white/15 text-white/70 hover:border-accent-400/50 hover:text-white"} disabled:cursor-default ${adding !== null && !added ? "disabled:opacity-50" : ""}`}>
                {added ? "Added ✓" : adding === a.listingId ? "Adding…" : window ? "Add" : "Pick dates"}
              </button>
            </li>
          );
        })}
      </ul>
      {message && <p role="status" className="mt-3 text-xs text-white/60">{message}</p>}
    </section>
  );
}
