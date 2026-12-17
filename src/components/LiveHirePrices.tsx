"use client";

import { useEffect, useState, type ReactNode } from "react";
import { api } from "@cvx/_generated/api";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { discoveryOfferSlugs } from "@/lib/discoveryOfferSelection";
import { HireOfferGrid } from "@/components/HireOfferGrid";
import { HirePriceRetry } from "@/components/HirePriceRetry";
import { CameraHirePage } from "@/components/CameraHirePage";
import type { DiscoveryOffer } from "@/lib/discovery";

function useBrowserQuery() {
  const [search, setSearch] = useState<string | null>(null);
  useEffect(() => setSearch(window.location.search), []);
  return search;
}

export function LiveOfferGrid({
  slugs,
  showContents = false,
  retryHref,
  sortByDaily = false,
  initialOffers = [],
}: {
  slugs: string[];
  showContents?: boolean;
  retryHref?: string;
  sortByDaily?: boolean;
  initialOffers?: DiscoveryOffer[];
}) {
  const bounded = slugs.slice(0, 24);
  const { data, failed } = useOptionalConvexQuery(api.catalog.discoveryOffers, bounded.length ? { slugs: bounded } : "skip");
  if (!bounded.length) return <HireOfferGrid offers={[]} showContents={showContents} />;
  if (failed) return <HirePriceRetry href={retryHref ?? window.location.pathname} />;
  if (data === undefined) {
    if (initialOffers.length) return <HireOfferGrid offers={initialOffers} showContents={showContents} />;
    return <div data-testid="live-price" data-state="pending" className="mt-4 h-28 animate-pulse rounded-2xl bg-white/5" aria-hidden="true" />;
  }
  const offers = sortByDaily ? [...data].sort((a, b) => (a.daily ?? Infinity) - (b.daily ?? Infinity)) : data;
  return <HireOfferGrid offers={offers} showContents={showContents} />;
}

export function HireCamerasLive({
  description,
  tips,
  guide,
  cinemaCollection,
  retryHref,
  initialRows = [],
}: {
  description: string;
  tips: readonly string[];
  guide: string;
  cinemaCollection?: ReactNode;
  retryHref: string;
  initialRows?: { slug: string; title: string; category: string; image: string | null }[];
}) {
  const search = useBrowserQuery();
  const after = search === null ? undefined : new URLSearchParams(search).get("after");
  const invalid = typeof after === "string" && !/^[a-z0-9-]{1,200}$/.test(after);
  const page = useOptionalConvexQuery(
    api.catalog.discoveryCameraPage,
    search === null || invalid ? "skip" : after ? { after } : {},
  );
  const rows = page.data?.page ?? [];
  const slugs = discoveryOfferSlugs(rows);
  const offers = useOptionalConvexQuery(api.catalog.discoveryOffers, page.data && slugs.length ? { slugs } : "skip");
  if (search === null) {
    if (!initialRows.length) return <div data-testid="hire-page-pending" className="mx-auto max-w-6xl px-6 py-16"><div className="h-40 animate-pulse rounded-3xl bg-white/5" aria-hidden="true" /></div>;
    const unpriced: DiscoveryOffer[] = initialRows.map((row) => ({ slug: row.slug, title: row.title, category: row.category, image: row.image, daily: null, minimumRentalDays: 1 }));
    return <CameraHirePage description={description} tips={tips} guide={guide} rows={initialRows} offers={unpriced} cinemaCollection={cinemaCollection} />;
  }
  if (invalid) {
    return <main className="mx-auto max-w-3xl px-6 py-16"><h1 className="font-display text-3xl text-white">That camera page does not exist.</h1></main>;
  }
  if (page.failed || !page.data) {
    if (page.data === undefined && !page.failed) {
      return <div data-testid="hire-page-pending" className="mx-auto max-w-6xl px-6 py-16"><div className="h-40 animate-pulse rounded-3xl bg-white/5" aria-hidden="true" /></div>;
    }
    const liveRetry = after ? `${retryHref}?after=${encodeURIComponent(after)}` : retryHref;
    return <main className="mx-auto max-w-3xl px-6 py-16"><h1 className="font-display text-3xl text-white">Camera hire London</h1><HirePriceRetry href={liveRetry} /></main>;
  }
  const priced: DiscoveryOffer[] = offers.data
    ? offers.data.filter((offer) => offer.category === "Cameras")
    : rows.map((row) => ({ slug: row.slug, title: row.title, category: "Cameras", image: null, daily: null, minimumRentalDays: 1 }));
  const liveRetry = after ? `${retryHref}?after=${encodeURIComponent(after)}` : retryHref;
  return (
    <CameraHirePage
      description={description}
      tips={tips}
      guide={guide}
      rows={rows}
      offers={priced}
      priceRetryHref={offers.failed ? liveRetry : undefined}
      cinemaCollection={after ? null : cinemaCollection}
      nextAfter={page.data.nextAfter}
      atEnd={!!after && rows.length === 0 && !page.data.nextAfter}
    />
  );
}
