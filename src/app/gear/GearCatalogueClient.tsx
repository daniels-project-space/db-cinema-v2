"use client";

import { Suspense, useState, useEffect, useRef, useMemo } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useGafferFocus } from "@/components/gaffer/GafferFocus";
import { AssemblyShowcase, assemblyShowcaseListingTypes } from "@/components/AssemblyShowcase";
import { CategoryIcon } from "@/components/CategoryIcon";
import { GearLoopBanner } from "@/components/GearLoopBanner";
import { useMutation } from "convex/react";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import { catalogueRevealReady } from "../../../shared/gearCatalogueReadiness";
import { api } from "@cvx/_generated/api";
import { GearCard, type GearListing } from "@/components/GearCard";
import { GearLiveSearch } from "@/components/GearLiveSearch";
import { HireProfessionals } from "@/components/HireProfessionals";
import { SiteHeader } from "@/components/SiteHeader";
import { ShootBundles } from "@/components/ShootBundles";
import { GafferBundleBuilder } from "@/components/GafferBundleBuilder";
import { Reveal } from "@/components/Reveal";
import { firstPartySessionId, trackFirstPartyEvent } from "@/lib/firstPartyAnalytics";
import { COMPLETE_SEARCH_FILTERED, COMPLETE_SEARCH_HIT, COMPLETE_SEARCH_MISS } from "../../../shared/analyticsTraffic";
import { gearSearchIntent } from "@/lib/gearSearchIntent";
import { useCart } from "@/components/cart/CartProvider";
import { ShootDatesBar } from "@/components/gear/ShootDatesBar";
import { useShootDateStock } from "@/components/gear/useShootDateStock";
import { useShootDates } from "@/lib/useShootDates";
import { filterAvailableOnly } from "@/lib/shootDates";
import { categoryPills, dailyPriceRange, withinDailyPrice } from "../../../shared/gearCatalogueFilters";

/** Both spellings are in the wild: links use ?cat / ?q, Gaffer's navigate_to
 *  pushes ?category / ?search. Accept either rather than silently ignoring one. */
const catParam = (p: URLSearchParams) => p.get("cat") ?? p.get("category");
const qParam = (p: URLSearchParams) => p.get("q") ?? p.get("search");

const BRAND_MATCHERS = [
  ["ARRI", ["arri"]],
  ["Aputure", ["aputure"]],
  ["Atomos", ["atomos"]],
  ["BeamZ", ["beamz"]],
  ["Blackmagic", ["blackmagic"]],
  ["Blazar", ["blazar"]],
  ["Canon", ["canon"]],
  ["DJI", ["dji"]],
  ["DZOFILM", ["dzofilm"]],
  ["Fxlion", ["fxlion"]],
  ["Godox", ["godox"]],
  ["GoPro", ["gopro", "go pro"]],
  ["Hollyland", ["hollyland"]],
  ["JBL", ["jbl"]],
  ["K&F Concept", ["k&f", "k and f"]],
  ["Lexar", ["lexar"]],
  ["Nanlite", ["nanlite"]],
  ["Nanlux", ["nanlux"]],
  ["Nikon", ["nikon"]],
  ["Panasonic", ["panasonic"]],
  ["Pioneer", ["pioneer"]],
  ["RØDE", ["rode"]],
  ["Sennheiser", ["sennheiser"]],
  ["Shure", ["shure"]],
  ["Sigma", ["sigma"]],
  ["SmallHD", ["smallhd"]],
  ["SmallRig", ["smallrig"]],
  ["Sony", ["sony"]],
  ["Tascam", ["tascam"]],
  ["Tilta", ["tilta"]],
  ["Vaxis", ["vaxis"]],
  ["Zoom", ["zoom"]],
  ["Other", []],
] as const;

const normalizeBrandText = (value: string) =>
  value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[øØ]/g, "o").toLowerCase();

function brandForTitle(title: string) {
  const searchable = normalizeBrandText(title).replace(
    /^(?:(?:\d+\s*[x×]\s*)|(?:one|two|three|four|five|six|seven|eight|nine|ten)\s+)/i,
    "",
  );
  const match = BRAND_MATCHERS.find(([, aliases]) => aliases.some((alias) => searchable.startsWith(normalizeBrandText(alias))));
  return match?.[0] ?? "Other";
}

const isPackageListing = (listing: GearListing) =>
  listing.isPackage ?? listing.category.toLowerCase() === "packages";

function GearPageInner() {
  const params = useSearchParams();
  const router = useRouter();
  const { suggestedIds } = useGafferFocus();
  const [cat, setCat] = useState(() => catParam(params) ?? "All");
  const [search, setSearch] = useState(() => qParam(params) ?? "");
  const [brandFilter, setBrandFilter] = useState("all");
  const [minDailyPrice, setMinDailyPrice] = useState("");
  const [maxDailyPrice, setMaxDailyPrice] = useState("");
  const [packageFilter, setPackageFilter] = useState("all");
  const [showMobileFilters, setShowMobileFilters] = useState(false);
  const { dates: shootDates, setDates: setShootDates } = useShootDates();
  const [availableOnly, setAvailableOnly] = useState(false);
  const cart = useCart();
  const [catalogReadAttempt, setCatalogReadAttempt] = useState(0);
  const [assemblyReadAttempt, setAssemblyReadAttempt] = useState(0);
  const assemblySection = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const filterToggle = useRef<HTMLButtonElement>(null);
  const firstRefinement = useRef<HTMLSelectElement>(null);
  const focusMobileFilters = useRef(false);

  // Gaffer filters this page by pushing a new URL. Without this the page is
  // already mounted, so the initialisers above never run again and the grid
  // ignores it — which is why voice-driven filtering did nothing before.
  //
  // When either param is present the URL owns BOTH: a push of "?q=sigma" with no
  // category has to clear a category left over from the last push, or the search
  // is silently narrowed to whatever was on screen before and comes back empty.
  const urlCat = catParam(params);
  const urlQ = qParam(params);
  useEffect(() => {
    setCat(urlCat || "All");
    setSearch(urlQ ?? "");
    setBrandFilter("all");
    setMinDailyPrice("");
    setMaxDailyPrice("");
    setPackageFilter("all");
  }, [urlCat, urlQ]);

  const { data: categories } = useOptionalConvexQuery(api.catalog.categories, {});
  const cats = categories ?? [];
  const catalogueSearch = useMemo(() => gearSearchIntent(search, cats), [search, cats]);
  const { data: bestResults } = useOptionalConvexQuery(api.catalog.bestSellers, { limit: 6 });
  const best = bestResults ?? [];
  const normalizedSearch = search.trim().replace(/\s+/g, " ").toLowerCase();
  const hasDepartmentWords = catalogueSearch.search !== normalizedSearch;
  const queryCategory = cat !== "All"
    ? cat
    : hasDepartmentWords && catalogueSearch.categories.length === 1 ? catalogueSearch.categories[0] : undefined;
  const readAttempt = catalogReadAttempt ? { readAttempt: catalogReadAttempt } : {};
  const { data: filteredListings, failed: filteredReadFailed } =
    useOptionalConvexQuery(api.catalog.listListingCards, {
      category: queryCategory,
      search: catalogueSearch.search || undefined,
      ...readAttempt,
    });
  const catalogueIsNarrowed = !!(queryCategory || catalogueSearch.search);
  // Whole catalogue for the typo-tolerant dropdown; same subscription as the unfiltered grid.
  const { data: liveSearchListings } = useOptionalConvexQuery(api.catalog.listListingCards, search.trim() ? {} : "skip");
  const { data: crossDepartmentListings, failed: assemblyReadFailed } = useOptionalConvexQuery(
    api.catalog.byItemType, catalogueIsNarrowed ? { types: assemblyShowcaseListingTypes, ...(assemblyReadAttempt ? { readAttempt: assemblyReadAttempt } : {}) } : "skip",
  );
  const assemblyReadTimedOut = useChatReadTimeout(catalogueIsNarrowed && crossDepartmentListings === undefined && !assemblyReadFailed
    ? String(assemblyReadAttempt) : null);
  const assemblyInventory = catalogueIsNarrowed ? crossDepartmentListings : filteredListings;
  const assemblyUnavailable = catalogueIsNarrowed ? assemblyReadFailed || assemblyReadTimedOut : filteredReadFailed;
  // Voice matching understands model aliases and spoken requests; literal title
  // search does not. Render the actual returned picks on the voice shortlist.
  const shortlist = params.get("gaffer") === "1" && cat === (urlCat || "All") && search === (urlQ ?? "");
  const showingShortlist = shortlist && suggestedIds.length > 0;
  const { data: pickedListings, failed: pickedReadFailed } = useOptionalConvexQuery(api.catalog.listingsByIds,
    showingShortlist ? { ids: suggestedIds, ...readAttempt } : "skip");
  const shortlistExpired = showingShortlist && pickedListings?.length === 0;
  const listings = showingShortlist ? pickedListings : filteredListings;
  const readFailed = showingShortlist ? pickedReadFailed : filteredReadFailed;
  const readTimedOut = useChatReadTimeout(listings === undefined && !readFailed
    ? JSON.stringify([queryCategory, catalogueSearch.search, showingShortlist ? suggestedIds : null, catalogReadAttempt])
    : null);
  const listingsUnavailable = readFailed || readTimedOut;
  const route = "/gear" + (params.toString() ? `?${params.toString()}` : "");

  const { pills: tabs, more: moreCategories } = categoryPills(cats, cat);
  const categoryRailRef = useRef<HTMLDivElement>(null);
  const [categoryRailEdges, setCategoryRailEdges] = useState({ overflow: false, moreLeft: false, moreRight: false });
  const scrollCategories = (direction: -1 | 1) => {
    const rail = categoryRailRef.current;
    if (!rail) return;
    rail.scrollBy({
      left: direction * Math.max(100, rail.clientWidth * 0.75),
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  };
  useEffect(() => {
    const rail = categoryRailRef.current;
    if (!rail) return;
    const updateEdges = () => {
      const maxScroll = Math.max(0, rail.scrollWidth - rail.clientWidth);
      // Safari and Chromium can settle a snapping rail a couple of CSS pixels
      // away from zero/end. Treat that as the boundary so the fade does not
      // flicker while a user taps the first or last pill.
      const edgeTolerance = 4;
      const next = { overflow: maxScroll > edgeTolerance, moreLeft: rail.scrollLeft > edgeTolerance, moreRight: rail.scrollLeft < maxScroll - edgeTolerance };
      setCategoryRailEdges((current) => current.overflow === next.overflow && current.moreLeft === next.moreLeft && current.moreRight === next.moreRight ? current : next);
    };
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(updateEdges);
    observer?.observe(rail);
    rail.querySelectorAll("button").forEach((button) => observer?.observe(button));
    rail.addEventListener("scroll", updateEdges, { passive: true });
    window.addEventListener("resize", updateEdges, { passive: true });
    updateEdges();
    return () => {
      observer?.disconnect();
      rail.removeEventListener("scroll", updateEdges);
      window.removeEventListener("resize", updateEdges);
    };
  }, [tabs.length]);
  const brandOptions = useMemo(() => {
    const brands = new Set<string>((listings ?? []).map((listing) => brandForTitle(listing.title)));
    if (brandFilter !== "all") brands.add(brandFilter);
    return [...brands].sort((a, b) => a.localeCompare(b));
  }, [listings, brandFilter]);
  const priceRange = useMemo(() => dailyPriceRange(minDailyPrice, maxDailyPrice), [minDailyPrice, maxDailyPrice]);
  const refinedListings = useMemo(() => (listings ?? []).filter((listing) => {
    if (brandFilter !== "all" && brandForTitle(listing.title) !== brandFilter) return false;
    if (!withinDailyPrice(listing.pricing.daily, priceRange)) return false;
    if (packageFilter === "packages" && !isPackageListing(listing)) return false;
    if (packageFilter === "individual" && isPackageListing(listing)) return false;
    return true;
  }), [listings, brandFilter, priceRange, packageFilter]);
  const shootStock = useShootDateStock(refinedListings, shootDates);
  const visibleListings = useMemo(
    () => shootDates ? filterAvailableOnly(refinedListings, shootStock, availableOnly) : refinedListings,
    [refinedListings, shootStock, shootDates, availableOnly],
  );
  const shootAvailableCount = refinedListings.filter((listing) => shootStock[listing._id] === "available").length;
  const hasPriceRange = priceRange.min !== null || priceRange.max !== null;
  const hasRefinements = brandFilter !== "all" || hasPriceRange || packageFilter !== "all" || (availableOnly && !!shootDates);
  const hasActiveSelection = hasRefinements || !!search.trim() || cat !== "All";
  const activeRefinementCount = Number(brandFilter !== "all") + Number(hasPriceRange) + Number(packageFilter !== "all");

  useEffect(() => {
    if (!showMobileFilters || !focusMobileFilters.current) return;
    focusMobileFilters.current = false;
    firstRefinement.current?.focus();
  }, [showMobileFilters]);

  function clearFilters() {
    setSearch("");
    setCat("All");
    setBrandFilter("all");
    setMinDailyPrice("");
    setMaxDailyPrice("");
    setPackageFilter("all");
    setAvailableOnly(false);
    setShowMobileFilters(false);
    router.replace("/gear", { scroll: false });
  }

  function browseShortlistCategory() {
    const browseParams = new URLSearchParams();
    if (queryCategory) browseParams.set("cat", queryCategory);
    router.push(queryCategory ? `/gear?${browseParams}` : "/gear", { scroll: false });
  }

  // log searches that return nothing (demand signal for the owner dashboard)
  const track = useMutation(api.analytics.track);
  const recordedSearch = useRef<string | null>(null);
  useEffect(()=>{if(cat==="All")return;const timer=setTimeout(()=>{void trackFirstPartyEvent(track, {type:"search_tag",path:cat}).catch(()=>{})},700);return()=>clearTimeout(timer)},[cat,track]);
  useEffect(() => {
    const q = search.trim();
    if (!q) { recordedSearch.current = null; return; }
    if (showingShortlist || listings === undefined) return;
    const outcome = visibleListings.length ? COMPLETE_SEARCH_HIT : listings.length ? COMPLETE_SEARCH_FILTERED : COMPLETE_SEARCH_MISS;
    const key = JSON.stringify([cat, q.toLowerCase(), outcome]);
    if (recordedSearch.current === key) return;
    const timer = setTimeout(() => {
      if (!firstPartySessionId()) return;
      recordedSearch.current = key;
      void trackFirstPartyEvent(track, { type: outcome, path: q })
        .catch(() => { if (recordedSearch.current === key) recordedSearch.current = null; });
    }, 700);
    return () => clearTimeout(timer);
  }, [cat, search, showingShortlist, listings, visibleListings.length, track]);

  return (
    <>
      <SiteHeader />
      <GearLoopBanner
        motion
        compact
        mobileTight
        browseCompact
        sub="Cameras, lenses, lighting and audio for hire across London."
      />
      <main data-gaffer-route={route} data-gaffer-ready={listings !== undefined && cat === (urlCat || "All") && search === (urlQ ?? "")} className="section-window mx-auto flex min-h-screen min-w-0 max-w-7xl flex-col px-4 pb-12 pt-3 sm:px-6 sm:pt-8">
        <div id="ai-item-assembly" ref={assemblySection} tabIndex={-1} className="order-5 scroll-mt-24 px-2 lg:order-1 sm:px-4 xl:px-6">
          {assemblyUnavailable ? <section aria-label="Gaffer kit preview" className="rounded-2xl border border-white/10 bg-white/[.025] p-5 text-sm text-white/75">
            <p role="status">Couldn’t load the kit preview.</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button type="button" className="btn-ghost min-h-11 px-4" onClick={()=>{
                assemblySection.current?.focus({preventScroll:true});
                if (catalogueIsNarrowed) setAssemblyReadAttempt(attempt=>attempt+1);
                else setCatalogReadAttempt(attempt=>attempt+1);
              }}>Retry kit preview</button>
              <Link href="/assemble" className="inline-flex min-h-11 items-center px-4 text-accent-400 hover:text-white">Open kit builder</Link>
            </div>
          </section> : <AssemblyShowcase
            listings={assemblyInventory ?? []}
            loading={assemblyInventory === undefined}
          />}
        </div>

        <div className="order-5 mt-4 min-w-0 px-2 lg:order-2 sm:px-4 xl:px-6"><GafferBundleBuilder /></div>

        <div className="order-5 mt-8 min-w-0 px-2 lg:order-2 lg:mb-10 lg:mt-6 sm:px-4 xl:px-6"><ShootBundles onAdded={cart.open} /></div>

        {/* hire professionals — crew for hire, booked through us (shows on every
            category so it's there when a category is clicked from the home page; hidden only on search) */}
        {!search && (
          <div className="order-6 lg:order-2">
          <>
            <HireProfessionals />
            <div className="mt-12 border-t border-white/5" />
          </>
          </div>
        )}

        {/* sticky toolbar: search + category tabs.
            id="gear-toolbar" is Gaffer's scroll target for a category browse
            with no single item to focus — see GafferFocus.scrollToId. Without
            it, filtering to a category and finding several matches left the
            customer still looking at the hero/assembly card up top, with the
            actual results a full screen below the fold. */}
        <div id="gear-toolbar" data-catalogue-ready={catalogueRevealReady(listings, listingsUnavailable) ? "true" : undefined} className="order-1 scroll-mt-24 -mx-4 mt-2 rounded-2xl border border-white/10 border-b border-white/[0.06] bg-white/[0.035] px-3 py-2 backdrop-blur-xl lg:order-3 sm:-mx-6 sm:mt-8 sm:px-6 sm:py-4">
          <div className="flex min-w-0 flex-col gap-2.5 lg:flex-row lg:items-center lg:gap-3">
            <div className="flex min-w-0 gap-2 sm:block sm:w-full sm:max-w-md">
            <div className="relative min-w-0 flex-1 sm:w-full sm:max-w-md sm:flex-none">
              <GearLiveSearch value={search} onChange={setSearch} inputRef={searchInput} listings={liveSearchListings} />
            </div>
            <button
              ref={filterToggle}
              type="button"
              onClick={event => {
                focusMobileFilters.current = !showMobileFilters && event.detail === 0;
                setShowMobileFilters(!showMobileFilters);
              }}
              aria-expanded={showMobileFilters}
              aria-controls="gear-refinements"
              className="glass inline-flex h-11 shrink-0 items-center gap-2 rounded-full px-3 text-xs font-semibold text-white/80 transition hover:border-accent-300/40 hover:text-white sm:hidden"
            >
              <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-none stroke-current" strokeWidth="1.5" strokeLinecap="round">
                <path d="M3 5h14M3 10h14M3 15h14" />
                <circle cx="7" cy="5" r="1.5" className="fill-charcoal-950" />
                <circle cx="13" cy="10" r="1.5" className="fill-charcoal-950" />
                <circle cx="8" cy="15" r="1.5" className="fill-charcoal-950" />
              </svg>
              Filters
              {activeRefinementCount > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-accent-400 px-1 text-[10px] font-bold text-black">{activeRefinementCount}</span>}
            </button>
            </div>
            <div
              id="gear-category-rail"
              role="group"
              aria-label="Gear categories"
              aria-describedby="gear-category-scroll-hint"
              ref={categoryRailRef}
              onKeyDown={(event) => {
                if (!(["ArrowLeft", "ArrowRight", "Home", "End"] as const).includes(event.key as "ArrowLeft" | "ArrowRight" | "Home" | "End")) return;
                const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
                const currentIndex = buttons.indexOf(event.target as HTMLButtonElement);
                if (currentIndex < 0) return;
                const nextIndex = event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? buttons.length - 1
                    : Math.max(0, Math.min(buttons.length - 1, currentIndex + (event.key === "ArrowRight" ? 1 : -1)));
                const next = buttons[nextIndex];
                if (!next || next === event.target) return;
                event.preventDefault();
                next.focus({ preventScroll: true });
                next.scrollIntoView({
                  block: "nearest",
                  inline: "nearest",
                  behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
                });
              }}
              className={`rail gear-category-rail snap-x snap-proximity flex min-w-0 flex-1 flex-nowrap touch-pan-x gap-1.5 overflow-x-auto overscroll-x-contain scroll-px-3 px-1 pr-4 py-1 sm:flex-wrap sm:gap-2 sm:overflow-visible sm:scroll-px-0 sm:px-0 sm:py-0 ${categoryRailEdges.moreLeft ? "gear-category-rail--more-left" : ""} ${categoryRailEdges.moreRight ? "gear-category-rail--more-right" : ""}`}
            >
              <span id="gear-category-scroll-hint" className="sr-only sm:hidden">Swipe horizontally or use the arrow keys to reach every category.</span>
              {tabs.map((t) => (
                <button
                  key={t.name}
                  onClick={() => setCat(t.name)}
                  aria-pressed={cat === t.name}
                  aria-label={`Browse ${t.name}, ${t.count} ${t.count === 1 ? "item" : "items"}`}
                  title={`${t.name} · ${t.count}`}
                  className={`ci-host snap-start flex min-h-11 shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300/80 focus-visible:ring-offset-2 focus-visible:ring-offset-black sm:snap-align-none sm:gap-1.5 sm:px-4 sm:py-1.5 sm:text-sm ${
                    cat === t.name
                      ? "accent-glow bg-accent-500 text-white"
                      : "glass text-white/50 hover:text-white"
                  }`}
                >
                  {t.name !== "All" && <CategoryIcon name={t.name} className="h-4 w-4" />}
                  <span className="sm:hidden">{{ Cameras: "Camera", Lenses: "Lens", Lighting: "Light", Packages: "Kits" }[t.name] ?? t.name}</span>
                  <span className="hidden sm:inline">{t.name}</span>{" "}
                  <span className="font-mono text-xs opacity-60">{t.count}</span>
                </button>
              ))}
              {moreCategories.length > 0 && (
                <label className="glass snap-start flex min-h-11 shrink-0 items-center rounded-full px-2.5 text-xs text-white/50 sm:px-4 sm:text-sm">
                  <span className="sr-only">More categories</span>
                  <select value="" onChange={(e) => { if (e.target.value) setCat(e.target.value); }} aria-label="More gear categories" className="bg-transparent text-white/60 outline-none">
                    <option value="">More…</option>
                    {moreCategories.map((c) => <option key={c.name} value={c.name}>{c.name} ({c.count})</option>)}
                  </select>
                </label>
              )}
            </div>
          </div>
          <div className="mt-2 grid min-w-0 grid-cols-2 gap-x-3 gap-y-2 sm:mt-4 sm:flex sm:flex-wrap sm:gap-3">
          <div id="gear-refinements" onKeyDown={event => {
            if (event.key !== "Escape" || !showMobileFilters || !filterToggle.current?.getClientRects().length) return;
            event.preventDefault();
            setShowMobileFilters(false);
            filterToggle.current.focus();
          }} className={`${showMobileFilters ? "grid" : "hidden"} col-span-2 min-w-0 grid-cols-2 items-end gap-x-3 gap-y-2 [&_select]:!py-1 [&_select]:!pl-2.5 sm:col-span-1 sm:flex sm:flex-wrap sm:gap-3 sm:[&_select]:!pl-4`}>
            <label className="grid min-w-0 gap-1.5 text-[10px] uppercase tracking-[0.12em] text-white/40">
              Brand
              <select
                ref={firstRefinement}
                value={brandFilter}
                onChange={(e) => setBrandFilter(e.target.value)}
                aria-label="Filter gear by brand"
                className="input h-11 w-full min-w-0 rounded-full !bg-white/[0.04] text-sm normal-case tracking-normal text-white/80 sm:w-auto sm:min-w-[145px]"
              >
                <option value="all">All brands</option>
                {brandOptions.map((brand) => <option key={brand} value={brand}>{brand}</option>)}
              </select>
            </label>
            <fieldset className="col-span-2 grid min-w-0 gap-1.5 text-[10px] uppercase tracking-[0.12em] text-white/40 sm:col-span-1">
              <legend className="mb-1.5">Daily price (£/day)</legend>
              <div className="flex min-w-0 items-center gap-1.5">
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={5}
                  value={minDailyPrice}
                  onChange={(e) => setMinDailyPrice(e.target.value)}
                  placeholder="Min"
                  aria-label="Minimum daily rental price in pounds"
                  data-testid="gear-price-min"
                  className="input h-11 w-full min-w-0 rounded-full !bg-white/[0.04] !px-3 text-sm normal-case tracking-normal text-white/80 sm:w-[92px]"
                />
                <span aria-hidden="true" className="text-white/30">–</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={5}
                  value={maxDailyPrice}
                  onChange={(e) => setMaxDailyPrice(e.target.value)}
                  placeholder="Max"
                  aria-label="Maximum daily rental price in pounds"
                  data-testid="gear-price-max"
                  className="input h-11 w-full min-w-0 rounded-full !bg-white/[0.04] !px-3 text-sm normal-case tracking-normal text-white/80 sm:w-[92px]"
                />
              </div>
            </fieldset>
            <label className="grid min-w-0 gap-1.5 text-[10px] uppercase tracking-[0.12em] text-white/40">
              Kit type
              <select
                value={packageFilter}
                onChange={(e) => setPackageFilter(e.target.value)}
                aria-label="Filter by kit type"
                className="input h-11 w-full min-w-0 rounded-full !bg-white/[0.04] text-sm normal-case tracking-normal text-white/80 sm:w-auto sm:min-w-[155px]"
              >
                <option value="all">All gear</option>
                <option value="packages">Complete kits</option>
                <option value="individual">Individual items</option>
              </select>
            </label>
          </div>
          <div className="col-span-2 flex min-w-0 items-center justify-between gap-3 border-t border-white/[0.06] pt-2 text-[11px] text-white/45 sm:col-span-1 sm:ml-auto sm:border-0 sm:pt-0 sm:pb-2 sm:text-xs">
            <div role="status" aria-live="polite" className="min-w-0">
              {listingsUnavailable ? "Results unavailable" : listings === undefined
                ? "Loading gear…"
                : shortlistExpired ? ""
                : `${visibleListings.length} ${visibleListings.length === 1 ? "item" : "items"} ${hasRefinements ? `${visibleListings.length === 1 ? "matches" : "match"} these filters` : search.trim() ? `${visibleListings.length === 1 ? "matches" : "match"} your search` : cat !== "All" ? "in this category" : "in the catalogue"}`}
            </div>
            {categoryRailEdges.overflow && <div className="ml-auto flex shrink-0 items-center gap-1 sm:hidden" aria-label="Scroll gear categories">
              {([-1, 1] as const).map(direction => <button
                key={direction}
                type="button"
                aria-controls="gear-category-rail"
                aria-label={direction === -1 ? "Previous gear categories" : "More gear categories"}
                disabled={direction === -1 ? !categoryRailEdges.moreLeft : !categoryRailEdges.moreRight}
                onClick={() => scrollCategories(direction)}
                className="grid h-11 w-11 place-items-center rounded-lg border border-white/10 text-white/75 transition hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-accent-300 disabled:opacity-25"
              ><svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-none stroke-current" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={direction === -1 ? "m12 5-5 5 5 5" : "m8 5 5 5-5 5"} /></svg></button>)}
            </div>}
            {hasActiveSelection && (
              <button type="button" onClick={clearFilters} aria-label="Reset gear search and filters" className="min-h-11 shrink-0 rounded-full border border-white/10 px-3 py-1.5 text-[11px] text-white/65 transition hover:border-accent-300/40 hover:text-white sm:text-xs">
                Reset
              </button>
            )}
          </div>
          </div>
        </div>

        {/* best sellers (data-driven) — only on All, no search */}
        {cat === "All" && !search && !hasRefinements && best.length > 0 && (
        <section className="order-3 mt-10 hidden lg:order-4 lg:block">
            <h2 className="flex items-center gap-3 font-display text-lg font-semibold text-white/85">
              <span className="hud-label !text-accent-400/90">Best sellers</span>
              <span className="h-px flex-1 bg-white/[0.07]" aria-hidden />
            </h2>
            <div className="dim-grid mt-4 grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 sm:gap-4 md:grid-cols-3 lg:grid-cols-6">
              {best.map((l, i) => (
                <Reveal key={l._id} delay={i * 40}>
                  <GearCard listing={l} mobileCompact catalogClean />
                </Reveal>
              ))}
            </div>
            <div className="mt-8 border-t border-white/5" />
          </section>
        )}

        {/* grid */}
        <div className="order-4 lg:order-5">
        <ShootDatesBar
          dates={shootDates}
          onChange={setShootDates}
          availableOnly={availableOnly}
          onAvailableOnlyChange={setAvailableOnly}
          availableCount={shootAvailableCount}
          checkedCount={refinedListings.length}
        />
        {listingsUnavailable ? (
          <div className="mt-4 rounded-2xl border border-white/10 bg-white/[.025] p-5 text-sm text-white/75 sm:mt-8" role="status">
            <p>Couldn’t load the gear results.</p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" className="btn-ghost min-h-11 px-4" onClick={() => {
                searchInput.current?.focus({ preventScroll: true });
                setCatalogReadAttempt(attempt => attempt + 1);
              }}>Retry gear results</button>
              <Link href="/contact" className="inline-flex min-h-11 items-center px-4 text-accent-400 hover:text-white">Ask about your kit</Link>
            </div>
          </div>
        ) : listings === undefined ? (
          <div className="gear-listing-grid mt-4 sm:mt-8">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="glass overflow-hidden rounded-2xl">
                <div className="aspect-[16/10] animate-pulse bg-charcoal-800" />
                <div className="space-y-2 p-2.5 sm:p-3">
                  <div className="h-3 w-1/3 animate-pulse rounded bg-charcoal-800" />
                  <div className="h-3 w-2/3 animate-pulse rounded bg-charcoal-800" />
                  <div className="h-5 w-1/4 animate-pulse rounded bg-charcoal-800" />
                </div>
              </div>
            ))}
          </div>
        ) : shortlistExpired ? (
          <div className="mt-4 rounded-2xl border border-white/10 bg-white/[.025] p-5 text-sm text-white/75 sm:mt-8">
            <p role="status">Gaffer’s picks are no longer listed.</p>
            <button type="button" className="btn-ghost mt-3 min-h-11 px-4" onClick={browseShortlistCategory}>
              {queryCategory ? `Browse ${queryCategory}` : "Browse all gear"}
            </button>
          </div>
        ) : visibleListings.length === 0 ? (
          <div className="mt-20 text-center">
            <div className="hud-label">No matches</div>
            <p className="mt-3 text-white/55">{hasRefinements ? "No gear matches these filters." : "Nothing matches that search."}</p>
            <button
              type="button"
              onClick={clearFilters}
              className="btn-ghost mt-5 min-h-11 px-6 py-2.5 text-sm"
            >
              Reset search and filters
            </button>
          </div>
        ) : (
          <div className={`dim-grid gear-listing-grid mt-4 sm:mt-8 ${visibleListings.length === 1 ? "gear-listing-grid--single" : ""}`}>
            {visibleListings.map((l, i) => (
              <Reveal key={l._id} delay={Math.min(i, 8) * 50} className="min-w-0">
                <GearCard listing={l} mobileCompact catalogClean priorityImage={i < 2} shootDates={shootDates ? { ...shootDates, stock: shootStock[l._id] ?? "checking" } : undefined} />
              </Reveal>
            ))}
          </div>
        )}
        </div>
      </main>
    </>
  );
}

export default function GearPage() {
  return (
    <Suspense fallback={null}>
      <GearPageInner />
    </Suspense>
  );
}
