"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "@cvx/_generated/api";
import { useCart } from "@/components/cart/CartProvider";
import { IconSearch, IconX } from "@/components/icons";
import { SmartImage } from "@/components/SmartImage";
import { formatGbp } from "@/lib/pricing";
import { rentalTitle } from "@/lib/rentalPresentation";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { categoryPills } from "../../shared/gearCatalogueFilters";
import { headerGearSearch, quickAddLine, type SearchableListing } from "../../shared/headerGearSearch";

/** Global gear search: category chips, set-aware matches and 1-tap add to the basket's dates. */
export function HeaderGearSearch() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [status, setStatus] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const router = useRouter();
  const cart = useCart();
  const panelId = useId();
  const { data: listings, failed } = useOptionalConvexQuery(api.catalog.listListings, open ? {} : "skip");
  const { data: categories } = useOptionalConvexQuery(api.catalog.categories, open ? {} : "skip");
  const chips = categoryPills(categories ?? [], category).pills.slice(0, 7);
  const hits = useMemo(() => headerGearSearch(query, (listings ?? []) as SearchableListing[], { category, limit: 8 }), [query, listings, category]);
  const first = cart.items[0];
  const basketWindow = first ? { start: first.start, end: first.end, days: first.days, pickupTime: first.pickupTime, returnTime: first.returnTime } : null;
  const inBasket = new Set(cart.items.map(item => item.listingId));

  useEffect(() => {
    if (!open) return;
    input.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  function close() {
    setOpen(false);
    setStatus(null);
    trigger.current?.focus();
  }

  const browseHref = () => {
    const params = new URLSearchParams();
    if (category !== "All") params.set("cat", category);
    if (query.trim()) params.set("q", query.trim());
    return params.size ? `/gear?${params}` : "/gear";
  };

  async function quickAdd(listing: SearchableListing) {
    const line = quickAddLine(listing, basketWindow);
    if (!line) { close(); router.push(`/gear/${listing.slug}`); return; }
    if (adding) return;
    setAdding(listing._id);
    setStatus(null);
    try {
      const ok = await cart.addAsync(line);
      setStatus(ok ? `Added ${rentalTitle(listing.title)} for your basket dates.` : "Couldn’t add this item. Check your basket.");
    } catch {
      setStatus("Couldn’t confirm the update. Check your basket before trying again.");
    } finally {
      setAdding(null);
    }
  }

  const panel = open ? (
    <div className="fixed inset-0 z-[80] flex items-start justify-center bg-black/70 px-3 pt-16 backdrop-blur-sm sm:pt-24" onMouseDown={event => { if (event.target === event.currentTarget) close(); }}>
      <div id={panelId} role="dialog" aria-modal="true" aria-label="Search gear" data-testid="header-gear-search" className="w-full max-w-xl overflow-hidden rounded-2xl border border-white/10 bg-[#0b0b0e] shadow-overlay">
        <form className="flex items-center gap-2 border-b border-white/10 px-4" onSubmit={event => { event.preventDefault(); close(); router.push(hits.length === 1 ? `/gear/${hits[0].listing.slug}` : browseHref()); }}>
          <IconSearch className="h-4 w-4 shrink-0 text-white/45" />
          <input ref={input} value={query} onChange={event => { setQuery(event.target.value); setStatus(null); }} type="search" enterKeyHint="search" placeholder="Search cameras, lenses, sets…" aria-label="Search all gear" className="min-h-14 min-w-0 flex-1 bg-transparent text-base text-white outline-none placeholder:text-white/35" />
          <button type="button" onClick={close} aria-label="Close search" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white/50 hover:bg-white/5 hover:text-white"><IconX className="h-4 w-4" /></button>
        </form>
        <div className="flex gap-1.5 overflow-x-auto px-4 py-3" role="group" aria-label="Search within a category">
          {chips.map(chip => (
            <button key={chip.name} type="button" aria-pressed={category === chip.name} onClick={() => setCategory(chip.name)}
              className={`min-h-9 shrink-0 rounded-full px-3 text-xs transition ${category === chip.name ? "bg-accent-500 text-white" : "border border-white/10 text-white/60 hover:text-white"}`}>
              {chip.name} <span className="font-mono opacity-60">{chip.count}</span>
            </button>
          ))}
        </div>
        <div className="max-h-[60vh] overflow-y-auto px-2 pb-2">
          {!query.trim() ? <p className="px-2 pb-3 text-xs text-white/45">Type a model, brand or lens — we also search inside every kit and set.</p>
            : failed ? <p className="px-2 pb-3 text-xs text-white/55">Search is unavailable right now. <Link href={browseHref()} onClick={close} className="underline">Browse all gear</Link></p>
            : listings === undefined ? <p className="px-2 pb-3 text-xs text-white/45" role="status">Searching the catalogue…</p>
            : !hits.length ? <p className="px-2 pb-3 text-xs text-white/55" role="status">No gear matches “{query.trim()}”. <Link href={browseHref()} onClick={close} className="underline">Browse {category === "All" ? "all gear" : category}</Link></p>
            : <ul className="grid gap-1" aria-label="Search results">
              {hits.map(hit => {
                const { listing } = hit;
                const added = inBasket.has(listing._id);
                const line = quickAddLine(listing, basketWindow);
                return (
                  <li key={listing._id} className="flex min-w-0 items-center gap-3 rounded-xl p-2 hover:bg-white/[0.04]">
                    <Link href={`/gear/${listing.slug}`} onClick={close} className="flex min-w-0 flex-1 items-center gap-3">
                      <SmartImage fit="contain" src={listing.heroImage ?? null} fallbackSources={listing.imageSources} alt="" className="h-11 w-11 shrink-0 rounded-lg bg-white/[0.04]" />
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-1 text-sm text-white/85">{rentalTitle(listing.title)}</span>
                        <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-white/45">
                          <span>{listing.category}</span>·<span className="font-mono">{formatGbp(listing.pricing.daily)}/day</span>
                          {hit.via === "set" && <span data-testid="search-set-match" title={hit.setItem ?? undefined} className="truncate rounded-full border border-accent-400/30 bg-accent-400/10 px-1.5 text-[10px] text-accent-200">Included in set{hit.setItem ? `: ${hit.setItem}` : ""}</span>}
                        </span>
                      </span>
                    </Link>
                    <button type="button" onClick={() => void quickAdd(listing)} disabled={added || adding !== null}
                      aria-label={added ? `${rentalTitle(listing.title)} is in your basket` : line ? `Quick add ${rentalTitle(listing.title)} for your basket dates` : `Choose dates for ${rentalTitle(listing.title)}`}
                      className={`press min-h-9 shrink-0 rounded-full px-3 text-[11px] font-medium transition ${added ? "border border-emerald-400/40 text-emerald-300" : line ? "bg-accent-400 text-black hover:bg-accent-300" : "border border-white/15 text-white/70 hover:text-white"} disabled:cursor-default`}>
                      {added ? "In basket ✓" : adding === listing._id ? "Adding…" : line ? "+ Add" : "Dates"}
                    </button>
                  </li>
                );
              })}
            </ul>}
          {status && <p role="status" className="px-2 pb-2 pt-1 text-xs text-white/60">{status}</p>}
          {query.trim() && hits.length > 0 && <Link href={browseHref()} onClick={close} className="mx-2 mb-1 mt-1 flex min-h-10 items-center justify-center rounded-xl border border-white/10 text-xs text-white/65 hover:text-white">See all results in {category === "All" ? "the catalogue" : category}</Link>}
        </div>
      </div>
    </div>
  ) : null;

  return (
    <>
      <div data-testid="header-search-pill" className="flex h-11 min-w-0 shrink-0 items-center gap-0.5 rounded-full border border-white/10 bg-white/[0.04] p-0.5 transition-colors sm:p-1 hover:border-accent-400/40">
        <button ref={trigger} type="button" onClick={() => setOpen(true)} aria-label="Search gear" aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? panelId : undefined}
          className="flex h-9 min-w-9 items-center justify-center gap-2 rounded-full px-2 text-white/70 max-[359px]:hidden transition-colors hover:text-white lg:w-40 lg:justify-start lg:px-3">
          <IconSearch className="h-4 w-4 shrink-0" />
          <span aria-hidden className="hidden text-sm text-white/45 lg:inline">Search gear…</span>
        </button>
        <Link href="/gear" data-testid="header-all-gear" className="flex h-9 shrink-0 items-center whitespace-nowrap rounded-full bg-white/[0.07] px-2.5 text-xs font-medium max-[359px]:h-10 text-white/85 transition-colors hover:bg-accent-400 hover:text-black sm:px-3 sm:text-[13px]">All gear</Link>
      </div>
      {panel && createPortal(panel, document.body)}
    </>
  );
}
