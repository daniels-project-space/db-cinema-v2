"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useCart } from "@/components/cart/CartProvider";
import { SmartImage } from "@/components/SmartImage";
import { addDaysIso, londonDateIso } from "@/lib/dates";
import { HOLIDAY_CLOSED_DATES } from "@/lib/holidayHours";
import { useHolidayHours } from "@/lib/useHolidayHours";
import { SHOOT_KIT_NOTICE_KEY } from "@/lib/shootKitNotice";
import { IconArrowRight, IconCheck } from "@/components/icons";
import { SHOOT_BUNDLES, type ShootBundleId } from "../../shared/gearCompatibility";
import { displayListingTitle } from "../../shared/verifiedRentalCopy";

type KitLine = { slot: string; listingId: string; slug: string; title: string; heroImage: string | null; imageSources?: string[]; perDay: number; total: number; days: number };
type KitPreview = { bundle: { id: ShootBundleId }; lines: KitLine[]; skipped: string[]; stockChecked: boolean };

const KIT_COPY: Record<ShootBundleId, { tag: string; pitch: string }> = {
  "wedding-2cam": { tag: "Weddings & events", pitch: "Matched A/B cameras, a ceremony zoom, a telephoto for candids and lavs that catch every vow." },
  interview: { tag: "Interviews & docs", pitch: "A cinema body, a do-it-all zoom, clean wireless audio and a key light for polished sit-downs." },
  "run-and-gun-fx3": { tag: "Narrative & cinema", pitch: "A Blackmagic Pocket 6K cinema body paired with DZOFilm Vespid cine primes and the PL adapter that mounts them." },
  "audio-podcast": { tag: "Boom & lav audio", pitch: "A Sennheiser boom mic with boom pole and recorder, plus wireless lavs for dialogue you can rely on." },
  "ultimate-cinema": { tag: "Cinematography", pitch: "BMPCC 6K Pro with follow focus, a 24-105mm lens and cage, plus a shoulder rig and Atomos monitor for a built-out cinema setup." },
  "anamorphic-cinema": { tag: "Anamorphic widescreen", pitch: "BMPCC 6K Pro with Blazar Remus 1.5x anamorphic primes and the PL-to-EF adapter, for wide cinematic flares." },
};

/** The basket's dates when it has items, otherwise the next open day as a 1-day rental. */
function defaultWindow(first?: { start: string; end: string }, closedDates: readonly string[] = HOLIDAY_CLOSED_DATES) {
  if (first) return { start: first.start, end: first.end };
  let start = addDaysIso(londonDateIso(), 1);
  for (let i = 0; i < 14 && closedDates.includes(start); i++) start = addDaysIso(start, 1);
  return { start, end: start };
}
const dayLabel = (iso: string, weekday = false) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-GB", { ...(weekday ? { weekday: "short" as const } : {}), day: "numeric", month: "short", timeZone: "UTC" });
const gbp = (n: number) => "£" + (Number.isInteger(n) ? n.toLocaleString("en-GB") : n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
/** Short real model name, e.g. "Sony 24–70mm f/2.8 GM Zoom Lens", from a long marketplace title. */
const cleanTitle = (title: string) => String(displayListingTitle(title) || title).split(/\s+\|\s+/)[0].trim() || title;

function CalendarGlyph({ className = "" }: { className?: string }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" className={className} aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="3" /><path d="M3.5 10h17M8 3v4M16 3v4" /></svg>;
}
function Spinner() {
  return <svg viewBox="0 0 24 24" className="h-4 w-4 animate-spin" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeOpacity=".25" strokeWidth="3" /><path d="M21 12a9 9 0 0 0-9-9" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" /></svg>;
}

/** 1-tap preset shoot kits resolved live against bookable catalogue listings. */
export function ShootBundles({ className = "", onAdded }: { className?: string; onAdded?: () => void }) {
  const cart = useCart();
  const router = useRouter();
  const root = useRef<HTMLElement>(null);
  const [busy, setBusy] = useState<ShootBundleId | null>(null);
  const [added, setAdded] = useState<ShootBundleId | null>(null);
  const [error, setError] = useState<{ id: ShootBundleId; message: string } | null>(null);
  const [previews, setPreviews] = useState<Partial<Record<ShootBundleId, KitPreview>> | null>(null);
  const [visible, setVisible] = useState(false);
  const pending = useRef(false);
  const track = useRef<HTMLDivElement>(null);
  const [rail, setRail] = useState({ index: 0, atStart: true, atEnd: false });
  const syncRail = () => {
    const el = track.current;
    if (!el) return;
    const cards = [...el.querySelectorAll<HTMLElement>("article")];
    const left = el.scrollLeft;
    let index = 0;
    cards.forEach((card, i) => { if (card.offsetLeft - el.offsetLeft <= left + 8) index = i; });
    const atStart = left <= 4;
    const atEnd = left + el.clientWidth >= el.scrollWidth - 4;
    setRail((prev) => (prev.index === index && prev.atStart === atStart && prev.atEnd === atEnd ? prev : { index, atStart, atEnd }));
  };
  const scrollRail = (dir: -1 | 1) => {
    const el = track.current;
    const card = el?.querySelector<HTMLElement>("article");
    if (!el || !card) return;
    el.scrollBy({ left: dir * (card.offsetWidth + 16), behavior: "smooth" });
  };
  const goToCard = (i: number) => {
    const el = track.current;
    const card = el?.querySelectorAll<HTMLElement>("article")[i];
    if (!el || !card) return;
    el.scrollTo({ left: card.offsetLeft - el.offsetLeft, behavior: "smooth" });
  };
  const first = cart.items[0];
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  // Dates depend on the stored basket and today's London date, so they only render after mount (no hydration mismatch).
  const { closedDates } = useHolidayHours();
  const win = mounted && cart.hydrated ? defaultWindow(first, closedDates) : null;
  const windowKey = win ? win.start + "_" + win.end : "";

  useEffect(() => {
    const el = root.current;
    if (!el || typeof IntersectionObserver === "undefined") { setVisible(true); return; }
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) { setVisible(true); io.disconnect(); } }, { rootMargin: "600px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || !win) return;
    let live = true;
    fetch(`/api/kit-check?bundle=all&start=${win.start}&end=${win.end}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!live || !Array.isArray(data?.bundles)) return;
        setPreviews(Object.fromEntries(data.bundles.map((b: KitPreview) => [b.bundle.id, b])));
      })
      .catch(() => {});
    return () => { live = false; };
  }, [visible, windowKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { syncRail(); }, [previews]); // eslint-disable-line react-hooks/exhaustive-deps

  async function addKit(id: ShootBundleId) {
    if (pending.current) return;
    pending.current = true; setBusy(id); setError(null);
    const window = defaultWindow(cart.items[0], closedDates);
    try {
      const res = await fetch(`/api/kit-check?bundle=${id}&start=${window.start}&end=${window.end}`);
      const data = await res.json().catch(() => null);
      if (!res.ok || !Array.isArray(data?.lines)) throw new Error(data?.error || "Couldn’t build this kit right now.");
      const inCart = new Set(cart.items.map((item) => item.listingId));
      const fresh = data.lines.filter((l: any) => !inCart.has(l.listingId));
      const already = data.lines.length - fresh.length;
      if (fresh.length && !await cart.addManyAsync(fresh.map(({ slot: _slot, ...item }: any) => item))) throw new Error("Couldn’t add this kit. Check your basket.");
      try { sessionStorage.setItem(SHOOT_KIT_NOTICE_KEY, JSON.stringify({ name: data.bundle.name, added: fresh.map((l: any) => l.slot), skipped: data.skipped ?? [], already, start: window.start, end: window.end })); } catch {}
      setAdded(id);
      if (onAdded) onAdded();
      else router.push("/cart");
    } catch (e) {
      setError({ id, message: e instanceof Error ? e.message : "Couldn’t build this kit right now." });
    } finally {
      pending.current = false; setBusy(null);
    }
  }

    const dateText = !win ? "Checking dates…" : first
    ? `Priced for your basket · ${dayLabel(win.start)}${win.end !== win.start ? " – " + dayLabel(win.end) : ""}`
    : `Priced for ${dayLabel(win.start, true)} · 1-day hire`;

  return (
    <section ref={root} aria-labelledby="shoot-kits-heading" data-testid="shoot-bundles" className={`relative min-w-0 ${className}`}>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0 max-w-2xl">
          <p className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.24em] text-accent-400">
            <span className="h-px w-6 bg-gradient-to-r from-accent-400 to-transparent" aria-hidden="true" />Shoot kits
          </p>
          <h2 id="shoot-kits-heading" className="mt-2 font-display text-2xl font-semibold tracking-tight text-white sm:text-[2rem] sm:leading-tight">Ready-to-shoot cinema kits</h2>
          <p className="mt-2 text-sm leading-6 text-white/60">Pre-matched, compatible gear for the shoot you’re planning. Load a whole kit in one tap, then tweak dates or swap items in your basket.</p>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <p data-testid="shoot-kits-dates" className="inline-flex w-fit shrink-0 items-center gap-2 rounded-full border border-accent-400/25 bg-accent-500/[0.07] px-3.5 py-1.5 text-xs font-medium text-accent-300">
            <CalendarGlyph className="h-3.5 w-3.5 text-accent-400" />{dateText}
          </p>
          <div className="hidden items-center gap-2 lg:flex" data-testid="shoot-kits-arrows">
            <button type="button" aria-label="Previous shoot kits" onClick={() => scrollRail(-1)} disabled={rail.atStart}
              className="grid h-10 w-10 place-items-center rounded-full border border-white/10 bg-white/[0.04] text-white transition hover:border-accent-400/50 hover:bg-white/[0.08] disabled:cursor-default disabled:opacity-30 disabled:hover:border-white/10 disabled:hover:bg-white/[0.04]">
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
            </button>
            <button type="button" aria-label="Next shoot kits" onClick={() => scrollRail(1)} disabled={rail.atEnd}
              className="grid h-10 w-10 place-items-center rounded-full border border-white/10 bg-white/[0.04] text-white transition hover:border-accent-400/50 hover:bg-white/[0.08] disabled:cursor-default disabled:opacity-30 disabled:hover:border-white/10 disabled:hover:bg-white/[0.04]">
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
            </button>
          </div>
        </div>
      </div>

      <div ref={track} onScroll={syncRail} data-testid="shoot-kits-carousel" role="region" aria-roledescription="carousel" aria-label="Shoot kits"
        className="-mx-4 mt-6 flex snap-x snap-mandatory scroll-px-4 gap-4 overflow-x-auto overscroll-x-contain scroll-smooth px-4 pb-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {SHOOT_BUNDLES.map((bundle) => {
          const preview = previews?.[bundle.id];
          const kitLines = preview?.lines ?? [];
          const [hero, ...rest] = kitLines;
          const perDay = kitLines.reduce((sum, l) => sum + (l.perDay || 0), 0);
          const total = kitLines.reduce((sum, l) => sum + (l.total || 0), 0);
          const days = kitLines[0]?.days ?? 1;
          const allIn = !!preview && preview.skipped.length === 0;
          const copy = KIT_COPY[bundle.id];
          const isBusy = busy === bundle.id, isAdded = added === bundle.id;
          return (
            <article key={bundle.id} data-testid={`shoot-kit-card-${bundle.id}`}
              className="group relative flex w-[86%] min-w-0 shrink-0 snap-start flex-col overflow-hidden sm:w-[58%] lg:w-[38%] xl:w-[31.5%] rounded-[1.35rem] border border-white/[0.08] bg-gradient-to-b from-white/[0.055] to-white/[0.015] shadow-[0_24px_60px_-30px_rgba(0,0,0,0.9)] transition duration-300 hover:-translate-y-0.5 hover:border-accent-400/35 hover:shadow-[0_30px_70px_-30px_rgba(249,115,22,0.25)]">
              <div className="relative aspect-[4/3] overflow-hidden bg-[radial-gradient(120%_90%_at_50%_30%,rgba(249,115,22,0.16),rgba(10,10,12,0)_60%),linear-gradient(180deg,#141416,#0b0b0d)]">
                {hero ? (
                  <div className="absolute inset-0">
                    <SmartImage src={hero.heroImage} fallbackSources={hero.imageSources} alt={cleanTitle(hero.title)} fit="cover"
                      className="h-full w-full" imgClassName="transition duration-700 group-hover:scale-[1.04]" />
                  </div>
                ) : (
                  <div className="absolute inset-0 animate-pulse bg-white/[0.03]" aria-hidden="true" />
                )}
                <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,transparent_0%,transparent_55%,rgba(8,8,10,0.55)_75%,rgba(8,8,10,0.96)_100%)] ring-1 ring-inset ring-white/[0.06]" aria-hidden="true" />
                {rest.length > 0 && (
                  <div className="absolute bottom-3 left-3 flex -space-x-2" aria-hidden="true">
                    {rest.slice(0, 4).map((l) => (
                      <SmartImage key={l.listingId} src={l.heroImage} fallbackSources={l.imageSources} alt="" fit="cover" compactFallback
                        className="h-11 w-11 shrink-0 rounded-xl shadow-lg shadow-black/50 ring-2 ring-[#0b0b0d]" />
                    ))}
                  </div>
                )}
                {preview && (
                  <span className={`absolute bottom-3 right-3 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-semibold backdrop-blur ${allIn ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/30" : "bg-amber-500/15 text-amber-200 ring-1 ring-amber-400/30"}`}>
                    <span className={`h-1.5 w-1.5 rounded-full ${allIn ? "bg-emerald-400" : "bg-amber-300"}`} aria-hidden="true" />
                    {allIn ? `${kitLines.length} items · In stock` : `${kitLines.length} of ${kitLines.length + preview.skipped.length} in stock`}
                  </span>
                )}
              </div>

              <div className="flex flex-1 flex-col p-4 sm:p-5">
                <p className="mb-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-accent-400/90">{copy.tag}</p>
                <div className="flex items-start justify-between gap-3">
                  <h3 className="min-w-0 font-display text-lg font-semibold leading-tight text-white">{bundle.name}</h3>
                  <p className="shrink-0 text-right leading-none" data-testid={`shoot-kit-price-${bundle.id}`}>
                    {kitLines.length ? (
                      <><span className="font-display text-lg font-semibold text-accent-300">{gbp(Math.round(perDay))}</span><span className="text-xs text-white/50">/day</span>
                        {days > 1 && <span className="mt-1 block text-[10px] text-white/45">{gbp(Math.round(total))} for {days} days</span>}</>
                    ) : <span className="inline-block h-5 w-16 animate-pulse rounded bg-white/[0.06]" aria-hidden="true" />}
                  </p>
                </div>
                <p className="mt-1.5 text-[13px] leading-5 text-white/55">{copy.pitch}</p>

                <ul className="mt-4 flex-1 space-y-2 border-t border-white/[0.07] pt-4" aria-label={`What’s in the ${bundle.name} kit`}>
                  {(kitLines.length ? kitLines.map((l) => ({ key: l.listingId, label: cleanTitle(l.title), slug: l.slug as string | null })) : bundle.slots.map((s) => ({ key: s.label, label: s.label, slug: null as string | null }))).map((item) => (
                    <li key={item.key} className="flex min-w-0 items-center gap-2.5 text-[13px] text-white/80">
                      <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-accent-500/15 text-accent-300"><IconCheck className="h-2.5 w-2.5" /></span>
                      {item.slug ? <Link href={`/gear/${item.slug}`} title={item.label} className="min-w-0 truncate transition hover:text-white hover:underline hover:decoration-accent-400/60 hover:underline-offset-4">{item.label}</Link> : <span className="min-w-0 truncate">{item.label}</span>}
                    </li>
                  ))}
                </ul>

                <button type="button" data-testid={`shoot-bundle-${bundle.id}`} onClick={() => void addKit(bundle.id)} disabled={busy !== null || isAdded} aria-live="polite"
                  className={`press mt-5 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full px-5 text-sm font-semibold transition disabled:cursor-wait ${isAdded ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/40" : "bg-gradient-to-r from-accent-400 to-accent-500 text-black shadow-[0_10px_30px_-12px_rgba(249,115,22,0.7)] hover:brightness-110 disabled:opacity-70"}`}>
                  {isAdded ? <><IconCheck className="h-4 w-4" />Kit added · opening basket</> : isBusy ? <><Spinner />Checking live stock…</> : <>Load kit into basket <IconArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" /></>}
                </button>
                {error?.id === bundle.id && <p role="alert" className="mt-2 text-center text-xs text-amber-200">{error.message}</p>}
              </div>
            </article>
          );
        })}
      </div>
      <div className="mt-4 flex items-center justify-center gap-1.5" data-testid="shoot-kits-dots" aria-label="Shoot kit pages">
        {SHOOT_BUNDLES.map((bundle, i) => (
          <button key={bundle.id} type="button" aria-label={"Show " + bundle.name} aria-current={rail.index === i ? "true" : undefined} onClick={() => goToCard(i)}
            className={"h-1.5 rounded-full transition-all " + (rail.index === i ? "w-6 bg-accent-400" : "w-1.5 bg-white/20 hover:bg-white/40")} />
        ))}
      </div>
    </section>
  );
}
