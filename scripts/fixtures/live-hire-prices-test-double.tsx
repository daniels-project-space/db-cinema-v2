import type { ReactNode } from "react";
import { CameraHirePage } from "@/components/CameraHirePage";
import { HireOfferGrid } from "@/components/HireOfferGrid";
import { HirePriceRetry } from "@/components/HirePriceRetry";

type Offer = {
  slug: string;
  title: string;
  category: string;
  daily: number;
  image: null;
  minimumRentalDays: number;
  included?: string[];
  optionalAvailable?: boolean;
  lensMount?: string;
};

const offers: Offer[] = [
  { slug: "sony-fx3-body", title: "Sony FX3 Body", category: "Cameras", daily: 47, image: null, minimumRentalDays: 1, included: ["FX3 body", "Battery"], optionalAvailable: true, lensMount: "E" },
  { slug: "fx3-kit", title: "Sony FX3 Lens Kit", category: "Cameras", daily: 70, image: null, minimumRentalDays: 2 },
  { slug: "lens-fixture", title: "Fixture E Lens", category: "Lenses", daily: 25, image: null, minimumRentalDays: 1, included: ["Lens", "Cap"], lensMount: "E" },
];

function cameraPage(after: string | null) {
  if (after === "empty-end") return { page: [] as { slug: string; title: string; category: string }[], nextAfter: null as string | null };
  if (after === "empty-middle") return { page: [], nextAfter: "next-camera" };
  if (after) return { page: [{ slug: "second-camera", title: "Second camera", category: "Cameras" }], nextAfter: null };
  return { page: [{ slug: "sony-fx3-body", title: "Sony FX3 Body", category: "Cameras" }], nextAfter: "sony-fx3-body" };
}

export function LiveOfferGrid({
  slugs,
  showContents = false,
  retryHref,
  sortByDaily = false,
}: {
  slugs: string[];
  showContents?: boolean;
  retryHref?: string;
  sortByDaily?: boolean;
}) {
  const matched = offers.filter((offer) => slugs.includes(offer.slug));
  if (globalThis.fixtureHireReadFails) {
    if (String(retryHref).includes("sony-fx3")) {
      return <div><p>We couldn’t load FX3 prices. Try again or ask us about your kit.</p><a href={retryHref} className="btn-primary">Retry catalogue</a></div>;
    }
    return <>
      <HirePriceRetry href={retryHref ?? "/"} />
      <ul>{matched.map((offer) => <li key={offer.slug}><a href={`/gear/${offer.slug}`}>{offer.title}</a></li>)}</ul>
    </>;
  }
  const rows = sortByDaily ? [...matched].sort((a, b) => a.daily - b.daily) : matched;
  return <HireOfferGrid offers={rows} showContents={showContents} />;
}

export function HireCamerasLive({
  description,
  tips,
  guide,
  cinemaCollection,
  retryHref,
}: {
  description: string;
  tips: readonly string[];
  guide: string;
  cinemaCollection?: ReactNode;
  retryHref: string;
}) {
  const after = globalThis.fixtureHireAfter ?? null;
  if (typeof after === "string" && !/^[a-z0-9-]{1,200}$/.test(after)) {
    return <main className="mx-auto max-w-3xl px-6 py-16"><h1 className="font-display text-3xl text-white">That camera page does not exist.</h1></main>;
  }
  const page = cameraPage(after);
  const failed = Boolean(globalThis.fixtureHireReadFails);
  const retry = after ? `${retryHref}?after=${encodeURIComponent(after)}` : retryHref;
  return <CameraHirePage
    description={description}
    tips={tips}
    guide={guide}
    rows={page.page}
    offers={failed ? [] : offers.filter((offer) => offer.category === "Cameras")}
    priceRetryHref={failed ? retry : undefined}
    cinemaCollection={after ? null : cinemaCollection}
    nextAfter={page.nextAfter}
    atEnd={!!after && page.page.length === 0 && !page.nextAfter}
  />;
}

declare global {
  var fixtureHireReadFails: boolean | undefined;
  var fixtureHireAfter: string | null | undefined;
}
