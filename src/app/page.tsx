export const metadata = { alternates: { canonical: "/" } };
export const dynamic = "force-dynamic";
import { Suspense } from "react";
import Image from "next/image";
import { ConvexHttpClient } from "convex/browser";
import { api } from "@cvx/_generated/api";
import { SiteHeader } from "@/components/SiteHeader";
import { ReviewCarousel } from "@/components/ReviewCarousel";
import { HyggloReviewRows, HyggloTrustTile, type VerifiedHyggloHighlight } from "@/components/HyggloReviewShowcase";
import { HomeStats } from "@/components/HomeStats";
import { HeroCinematic } from "@/components/HeroCinematic";
import { HeroCategoryCounts } from "@/components/HeroCategoryCounts";
import { FilmFundInvite } from "@/components/FilmFundInvite";
import { CameraDeconstruct } from "@/components/CameraDeconstruct";
import { Reveal } from "@/components/Reveal";
import { Marquee } from "@/components/Marquee";
import { ViewfinderHUD } from "@/components/ViewfinderHUD";
import type { GearListing } from "@/components/GearCard";
import { HomeGearSearch } from "@/components/HomeGearSearch";
import { HomeCategoryGrid } from "@/components/HomeCategoryGrid";
import { BadgeTruck, BadgeSquare, BadgeShield, BadgeClock } from "@/components/AnimatedIcons";
import { HowItWorksSteps } from "@/components/HowItWorksSteps";
import { DeliveryProtectionTile } from "@/components/DeliveryProtectionTile";
import { CONTACT_EMAIL, SITE_URL, SITE_NAME, BRANDS, HOURS_WINDOWS } from "@/lib/site";
import { unstable_cache } from "next/cache";
import { HomeClosingAperture } from "@/components/HomeClosingAperture";
import { legalVersionForPolicy } from "../../shared/legalVersioning";

const homeHyggloReviews = unstable_cache(async (_revision: string) => new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL!).query(api.reviews.listVerifiedHyggloHighlights, { limit: 100 }), ["public-home-reviews-v4", process.env.NEXT_PUBLIC_CONVEX_URL!], { revalidate: 300 });
const homeBest = unstable_cache(async (_revision: string) => new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL!).query(api.catalog.bestSellers, { limit: 8, homeShowcase: true }), ["public-home-best-v3", process.env.NEXT_PUBLIC_CONVEX_URL!], { revalidate: 86400 });
const homeCategories = unstable_cache(async (_revision: string) => new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL!).query(api.catalog.categories, {}), ["public-home-categories-v1", process.env.NEXT_PUBLIC_CONVEX_URL!], { revalidate: 86400 });

const trustTiles = [
  {
    eyebrow: "Location",
    icon: BadgeSquare,
    title: "Based at Trafalgar Square",
    copy: "Pick up from the heart of central London.",
    image: "/images/home/trafalgar-square-location-20261028.webp",
    alt: "Cinema cases in Trafalgar Square, beside Nelson’s Column and the National Gallery",
  },
  {
    eyebrow: "Pro maintained",
    icon: BadgeShield,
    title: "Pro kit, meticulously maintained",
    copy: "Every item checked and cleaned before it leaves us.",
    image: "/images/home/maintained-cinema-gear-20261028.webp",
    alt: "A technician checks a cinema lens beside a professional camera kit",
  },
  {
    eyebrow: "Delivery",
    icon: BadgeTruck,
    title: "Delivered across London",
    copy: "Reliable delivery and collection, straight to your set.",
    image: "/images/home/london-delivery-20261028.webp",
    alt: "Cinema cases being delivered through central London",
  },
  {
    eyebrow: "Verification",
    icon: BadgeClock,
    title: "Verification: 3 min average",
    copy: "Get booked in minutes",
    image: "/images/home/ready-to-shoot-kit-20261028.webp",
    alt: "A complete cinema kit prepared for a film shoot",
  },
];

const rating = { ratingValue: 4.73, reviewCount: 1300, reviewCountLabel: "1,300+" };

function loadHomeData() {
  const url = process.env.NEXT_PUBLIC_CONVEX_URL;
  const client = url ? new ConvexHttpClient(url) : null;
  const revision = client?.query(api.catalog.publicRevision, {}).catch(() => null) ?? Promise.resolve(null);
  return {
    revision,
    policy: client?.query(api.settings.get, {}).catch(() => null) ?? Promise.resolve(null),
    featured: revision.then((version) => version === null ? [] : homeBest(version)).catch(() => []),
    categories: revision.then((version) => version === null ? [] : homeCategories(version))
      .then((categories) => categories.filter((category) => category.count > 0))
      .catch(() => []),
    reviews: revision.then((version) => version === null ? [] : homeHyggloReviews(version)).catch(() => []),
  };
}

async function HomeHeroCallouts({ categories }: { categories: ReturnType<typeof loadHomeData>["categories"] }) {
  return <HeroCategoryCounts categories={await categories} />;
}

export default function Home() {
  const data = loadHomeData();

  const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "LocalBusiness",
    "@id": `${SITE_URL}/#business`,
    name: SITE_NAME,
    url: SITE_URL,
    email: CONTACT_EMAIL,
    image: `${SITE_URL}/opengraph-image`,
    description:
      "Camera hire in London — professional cinema cameras, lenses, lighting, audio and drone rental. Daily, 3-day and weekly rates, delivered across London or collect in central London.",
    priceRange: "££",
    areaServed: { "@type": "City", name: "London" },
    address: { "@type": "PostalAddress", addressLocality: "London", addressCountry: "GB" },
    knowsAbout: ["Camera hire London", "Cinema camera rental", "Lens hire London", "Lighting hire London", "Video camera hire", "Drone hire London", "Audio equipment hire", "Film equipment hire London", "RED ARRI Sony FX hire"],
    openingHoursSpecification: HOURS_WINDOWS.map((w) => ({
      "@type": "OpeningHoursSpecification",
      dayOfWeek: DAYS,
      opens: w.opens,
      closes: w.closes,
    })),
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <SiteHeader />

      {/* ───────────────── hero — the viewfinder ───────────────── */}
      <section data-testid="home-hero" className="section-window relative isolate min-h-[clamp(24rem,68svh,38rem)] overflow-hidden sm:min-h-[54svh] lg:min-h-[calc(100vh-93px)]">

        {/* cinematic film (Veo 3.1) + timed gear callouts + catchphrase/CTA */}
        <HeroCinematic rating={rating} categoryCallouts={
          <Suspense fallback={null}><HomeHeroCallouts categories={data.categories} /></Suspense>
        } />
        <ViewfinderHUD />

        <div className="absolute inset-x-0 bottom-0 z-10 hidden pb-2 sm:block">
          <Marquee
            items={BRANDS}
            speed={34}
            className="w-full py-1.5"
            itemClassName="font-mono text-xs tracking-[0.35em] text-white/30"
          />
        </div>
      </section>

      <Suspense fallback={<div className="min-h-72 sm:min-h-96" aria-hidden="true" />}>
        <HomeContent data={data} />
      </Suspense>
    </>
  );
}

async function HomeContent({ data }: { data: ReturnType<typeof loadHomeData> }) {
  const [catalogVersion, policy, featured, categories, hyggloReviews] = await Promise.all([
    data.revision,
    data.policy,
    data.featured as Promise<GearListing[]>,
    data.categories,
    data.reviews as Promise<VerifiedHyggloHighlight[]>,
  ]);
  const cancellationPolicyVersion = policy ? legalVersionForPolicy(policy) : "2026-11-v18";
  const itemCount = categories.reduce((sum, category) => sum + category.count, 0);

  return (
    <>
      {/* ───────────────── London, on the label ───────────────── */}
      <section className="section-window border-y border-white/5 px-4 py-6 sm:px-6 sm:py-12">
        {/* Four visual proof cards make the London base and rental service clear at a glance. */}
        <div className="mx-auto grid max-w-7xl grid-cols-2 gap-2 sm:gap-4 lg:grid-cols-4">
          {trustTiles.map((tile, i) => (
            <Reveal key={tile.title} delay={i * 70} className="h-full">
              {tile.title === "Pro kit, meticulously maintained" && hyggloReviews[0] ? (
                <HyggloTrustTile reviews={hyggloReviews} />
              ) : tile.title === "Delivered across London" ? <DeliveryProtectionTile version={cancellationPolicyVersion} /> : <article className="trust-card group relative isolate h-[148px] overflow-hidden rounded-2xl border border-white/10 bg-[#101013] shadow-[0_20px_60px_-32px_rgba(0,0,0,.9)] max-[359px]:h-[140px] min-[420px]:h-[188px] sm:h-[304px]">
                <Image
                  src={tile.image}
                  alt={tile.alt}
                  fill
                  sizes="(min-width: 1024px) 25vw, 50vw"
                  className="trust-card-image object-cover transition-transform duration-700 ease-out group-hover:scale-[1.045]"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#070709] via-[#070709]/55 to-black/5" aria-hidden />
                <div className="absolute inset-0 bg-gradient-to-r from-black/25 via-transparent to-transparent" aria-hidden />
                <div className="absolute inset-x-0 top-0 flex items-center justify-between gap-1 p-2 min-[360px]:p-3 sm:p-6">
                  <span className="inline-flex min-w-0 rounded-full border border-white/20 bg-black/65 px-2 py-1 font-mono text-[8px] uppercase tracking-[0.12em] text-white/85 shadow-lg backdrop-blur-sm min-[360px]:px-3 min-[360px]:text-[9px] min-[360px]:tracking-[0.17em]">
                    {tile.eyebrow}
                  </span>
                  <span className="trust-symbol ci-host shrink-0 rounded-xl border border-accent-300/25 bg-[#160d11]/85 p-1 text-accent-300 min-[360px]:p-1.5 sm:p-2"><tile.icon className="h-5 w-5 min-[360px]:h-6 min-[360px]:w-6 sm:h-8 sm:w-8" /></span>
                </div>
                <div className="absolute inset-x-0 bottom-0 p-2 min-[360px]:p-3 sm:p-6">
                  <h2 className="mt-1 max-w-[17rem] font-display text-[12px] font-semibold leading-tight text-white min-[360px]:text-sm sm:mt-4 sm:text-2xl">
                    {tile.title}
                  </h2>
                  <p className="mt-1 line-clamp-2 max-w-[18rem] text-[9px] leading-[1.25] text-white/75 min-[360px]:text-[10px] sm:mt-2 sm:line-clamp-3 sm:text-sm sm:leading-relaxed">
                    {tile.copy}
                  </p>
                </div>
              </article>}
            </Reveal>
          ))}
        </div>
      </section>

      <section className="section-window px-4 py-5 sm:px-6 sm:py-8" aria-label="Find and book rental gear">
        <div className="mx-auto max-w-7xl">
          <HomeGearSearch categories={categories} />
        </div>
      </section>

      {/* ──────────── the instrument — scroll-scrubbed deconstruction ──────────── */}
      <div className="h-8 lg:h-0" aria-hidden />
      <CameraDeconstruct />

      <div className="h-8 lg:h-0" aria-hidden />
      <div className="film-strip" aria-hidden />

      {/* ───────────────── featured gear ───────────────── */}
      <HomeGearSearch categories={categories} featured={featured} initialRevision={catalogVersion} />

      {/* ───────────────── categories ───────────────── */}
      {categories.length > 0 && <HomeCategoryGrid categories={categories} />}

      <section id="reviews" className="section-glass scroll-mt-24 px-4 py-12 sm:px-6 sm:py-20">
        <Reveal className="mx-auto max-w-6xl">
          <div className="text-center">
            <div className="hud-label !text-accent-400/90">What crews say</div>
            <h2 className="mt-2 font-display text-3xl font-bold text-white sm:text-4xl">
              Loved by London&apos;s <span className="serif-accent gradient-text text-[1.06em]">filmmakers</span>
            </h2>
          </div>
          {hyggloReviews.length > 0 && <HyggloReviewRows reviews={hyggloReviews} />}
          <div className={hyggloReviews.length >= 3 ? "mt-8" : "mt-10"}><ReviewCarousel /></div>
          <HomeStats ratingValue={rating.ratingValue} reviewCount={rating.reviewCount} itemCount={itemCount} />
        </Reveal>
      </section>

      <HowItWorksSteps />

      <div className="film-strip" aria-hidden />

      <FilmFundInvite />

      <section aria-labelledby="hygglo-profile-title" className="section-window px-6 pb-20">
        <div className="mx-auto max-w-6xl">
          <div className="group relative isolate grid overflow-hidden rounded-[2rem] border border-accent-300/25 bg-[#0d0f12] shadow-[0_28px_90px_-48px_rgba(212,172,107,.45)] sm:grid-cols-[1.2fr_.8fr]">
            <Image
              src="/images/home/maintained-cinema-gear-20261028.webp"
              alt=""
              fill
              sizes="(max-width: 640px) 100vw, 1152px"
              className="pointer-events-none object-cover opacity-30 transition duration-700 group-hover:scale-[1.025] group-hover:opacity-40"
            />
            <div aria-hidden="true" className="absolute inset-0 bg-[linear-gradient(100deg,rgba(8,10,12,.97)_0%,rgba(8,10,12,.9)_48%,rgba(8,10,12,.45)_100%)]" />
            <div className="relative z-10 px-7 py-9 sm:px-11 sm:py-12">
              <div className="inline-flex items-center gap-2 rounded-full border border-accent-300/25 bg-black/35 px-3 py-1.5 font-mono text-[9px] uppercase tracking-[.2em] text-accent-200/80">
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-accent-300 shadow-[0_0_12px_rgba(212,172,107,.9)]" />
                DB Cinema Rentals × Hygglo
              </div>
              <h2 id="hygglo-profile-title" className="mt-5 max-w-xl font-display text-3xl font-semibold leading-tight text-white sm:text-4xl">
                Another way to find your <span className="serif-accent gradient-text">next-shot kit.</span>
              </h2>
              <p className="mt-4 max-w-xl text-sm leading-6 text-white/65">
                Browse our London camera, lens, lighting and sound rentals on Hygglo, and read the feedback from crews who have rented with us.
              </p>
              <a href="https://hygglo.com/uk/users/dbcinemarentals" target="_blank" rel="noopener noreferrer" className="mt-7 inline-flex min-h-12 items-center gap-3 rounded-xl border border-accent-300/35 bg-accent-300/10 px-5 text-sm font-medium text-accent-100 transition hover:border-accent-200/70 hover:bg-accent-300/20 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent-300">
                Explore our Hygglo profile
                <span aria-hidden="true" className="text-lg transition-transform group-hover:translate-x-1">↗</span>
              </a>
            </div>
            <div className="relative z-10 grid grid-cols-2 gap-3 self-end p-6 pt-0 sm:gap-4 sm:p-8">
              <div className="rounded-2xl border border-white/15 bg-black/45 p-4 backdrop-blur-xl sm:p-5">
                <p className="font-poster text-3xl tabular-nums text-white sm:text-4xl">{rating.ratingValue.toFixed(2)}<span className="ml-1 text-base text-white/45">/5</span></p>
                <p className="mt-2 font-mono text-[9px] uppercase tracking-[.18em] text-white/50">Profile rating</p>
              </div>
              <div className="rounded-2xl border border-accent-200/20 bg-black/45 p-4 backdrop-blur-xl sm:p-5">
                <p className="font-poster text-3xl tabular-nums text-accent-200 sm:text-4xl">1,300+</p>
                <p className="mt-2 font-mono text-[9px] uppercase tracking-[.18em] text-white/50">Renter reviews</p>
              </div>
              <p className="col-span-2 text-right font-mono text-[9px] uppercase tracking-[.17em] text-white/40">A well-reviewed profile. Your next rental starts here.</p>
            </div>
          </div>
        </div>
      </section>

      <HomeClosingAperture />

    </>
  );
}
