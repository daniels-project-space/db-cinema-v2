import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { api } from "@cvx/_generated/api";
import { HIRE_CATEGORIES } from "@/lib/hireCategories";
import { discoveryCameraPage, discoveryListings, publicCatalogRevision } from "@/lib/discovery";
import { CatalogRevisionGuard } from "@/components/CatalogRevisionGuard";
import { discoveryOfferSlugs } from "@/lib/discoveryOfferSelection";
import { SITE_URL } from "@/lib/site";
import { DEFAULT_OG_IMAGE } from "@/lib/pageMetadata";
import { SiteHeader } from "@/components/SiteHeader";
import { CinemaCollection } from "@/components/CameraHirePage";
import { HireCamerasLive, LiveOfferGrid } from "@/components/LiveHirePrices";
import { publicContentQuery } from "@/lib/publicContentClient";

export const dynamic = "force-static";
export const dynamicParams = false;
export const generateStaticParams = () => HIRE_CATEGORIES.map((c) => ({ category: c.slug }));
type Props = { params: Promise<{ category: string }> };

async function CameraHireCinemaCollection() {
  const items = await publicContentQuery(api.catalog.cinemaSpotlight, {}).catch(() => []);
  return <CinemaCollection items={items} />;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { category } = await params;
  const c = HIRE_CATEGORIES.find((item) => item.slug === category);
  if (!c) return { title: "Hire category not found", robots: { index: false } };
  const canonical = `/hire/${c.slug}`;
  const title = "metaTitle" in c ? c.metaTitle : `${c.name} London`;
  const description = "metaDescription" in c ? c.metaDescription : c.description;
  return { title, description, alternates: { canonical }, openGraph: { title: `${title} | DB Cinema`, description, url: `${SITE_URL}${canonical}`, images: [DEFAULT_OG_IMAGE] }, twitter: { card: "summary_large_image", title, description, images: [DEFAULT_OG_IMAGE.url] } };
}

export default async function HireCategory({ params }: Props) {
  const { category } = await params;
  const c = HIRE_CATEGORIES.find((item) => item.slug === category);
  if (!c) notFound();
  const retry = `/hire/${c.slug}`;
  if (c.category === "Cameras") {
    const [revision, firstPage] = await Promise.all([
      publicCatalogRevision().catch(() => null),
      discoveryCameraPage().catch(() => null),
    ]);
    const page = (
      <HireCamerasLive
        description={c.description}
        tips={c.tips}
        guide={c.guide}
        retryHref={retry}
        initialRows={(firstPage?.page ?? []).map((row) => ({ slug: row.slug, title: row.title, category: row.category, image: null }))}
        cinemaCollection={<Suspense fallback={null}><CameraHireCinemaCollection /></Suspense>}
      />
    );
    return <><SiteHeader />{revision ? <CatalogRevisionGuard revision={revision}>{page}</CatalogRevisionGuard> : page}<script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify({ "@context": "https://schema.org", "@type": "CollectionPage", name: `${c.name} London`, url: `${SITE_URL}/hire/${c.slug}`, description: c.description }).replace(/</g, "\\u003c") }} /></>;
  }
  const catalogue = await Promise.all([publicCatalogRevision(), discoveryListings()]).catch(() => null);
  if (!catalogue) {
    return <><SiteHeader /><main className="mx-auto max-w-3xl px-5 py-16">
      <section className="rounded-3xl border border-white/15 bg-white/[0.035] p-6 sm:p-9" aria-labelledby="hire-catalogue-unavailable">
        <h1 id="hire-catalogue-unavailable" className="font-display text-3xl text-white">{c.name} London</h1>
        <p className="mt-3 text-white/70">We couldn’t load the catalogue. Try again or ask us about your kit.</p>
        <div className="mt-6 flex flex-wrap gap-3">
          <a href={retry} className="btn-primary">Retry catalogue</a>
          <Link href="/contact" className="rounded-full border border-white/20 px-5 py-3">Contact the team</Link>
        </div>
      </section>
    </main></>;
  }
  const [revision, listings] = catalogue;
  const rows = listings.filter((row) => row.category === c.category);
  const schema = { "@context": "https://schema.org", "@type": "CollectionPage", name: `${c.name} London`, url: `${SITE_URL}/hire/${c.slug}`, description: c.description, mainEntity: { "@type": "ItemList", itemListElement: rows.map((row, index) => ({ "@type": "ListItem", position: index + 1, name: row.title, url: `${SITE_URL}/gear/${row.slug}` })) } };
  return <><SiteHeader /><CatalogRevisionGuard revision={revision}><main className="mx-auto max-w-6xl px-6 py-12">
    <nav aria-label="Breadcrumb" className="mb-8 text-sm text-white/50"><Link href="/">Home</Link> / <Link href="/gear">Gear</Link> / {c.name}</nav>
    <p className="hud-label text-accent-400">London equipment rental</p>
    <h1 className="mt-3 font-display text-4xl font-bold sm:text-5xl">{c.name} London</h1>
    <p className="mt-5 max-w-3xl text-lg leading-relaxed text-white/65">{c.description}</p>
    <div className="mt-7 flex flex-wrap gap-3"><Link href={`/gear?cat=${encodeURIComponent(c.category)}`} className="rounded-full bg-accent-500 px-5 py-3 font-semibold text-black">Choose dates &amp; compare</Link><Link href="/contact" className="rounded-full border border-white/15 px-5 py-3">Ask about your shoot</Link></div>
    {c.category === "Lenses" && <section className="mt-12" aria-labelledby="lens-options"><h2 id="lens-options" className="font-display text-2xl">Compare lens rental options</h2><p className="mt-2 text-sm text-white/50">A selection from our catalogue. Day rates and up to four listed kit items are shown below; open each listing for the full kit, rental price and date-specific availability.</p><LiveOfferGrid slugs={discoveryOfferSlugs(rows.slice(0, 6))} showContents retryHref={retry} /><div className="mt-5 flex flex-wrap gap-5 text-accent-400"><Link href="/gear?cat=Lenses">Browse all lenses →</Link><Link href="/hire/camera-hire-london">Compare camera hire →</Link></div></section>}
    {c.category === "Lenses" && <section className="mt-12 rounded-2xl border border-white/10 p-6" aria-labelledby="lens-rental-guide">
      <h2 id="lens-rental-guide" className="font-display text-2xl">Choosing a lens for your shoot</h2>
      <div className="mt-4 grid gap-5 text-sm leading-relaxed text-white/65 sm:grid-cols-2">
        <div><h3 className="font-semibold text-white/85">Focal length and coverage</h3><p className="mt-2">Choose the field of view for your location and subject. Check that the lens covers your camera sensor; the same focal length can frame differently on different sensor sizes.</p></div>
        <div><h3 className="font-semibold text-white/85">Mounts and adapters</h3><p className="mt-2">Match the lens and camera mounts before booking. If an adapter is needed, check that it supports the functions you require and whether it is included or rented separately.</p></div>
        <div><h3 className="font-semibold text-white/85">Prime, zoom or anamorphic</h3><p className="mt-2">Compare a fixed focal length with the flexibility of a zoom. For anamorphic lenses, check sensor coverage, squeeze ratio and your monitoring and post-production workflow.</p></div>
        <div><h3 className="font-semibold text-white/85">Kit and rental dates</h3><p className="mt-2">Check the exact listing for caps, filters, cases and other supplied items. Choose your dates to see the rental total and whether the equipment is available.</p></div>
      </div>
      <div className="mt-5 flex flex-wrap gap-5 text-accent-400"><Link href="/guides/choosing-camera-lenses">Read the lens guide →</Link><Link href="/hire/camera-hire-london">Find a camera →</Link><Link href="/how-it-works">Collection and delivery →</Link></div>
    </section>}
    <section className="mt-12" aria-labelledby="hire-products"><h2 id="hire-products" className="font-display text-2xl">Explore {c.name.toLowerCase()}</h2><p className="mt-2 text-sm text-white/50">Open a listing for its packing list, rates and availability for your dates.</p><ul className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{rows.map((row) => <li key={row.slug}><Link href={`/gear/${row.slug}`} className="block h-full rounded-2xl border border-white/10 bg-white/[0.025] p-5 transition-colors hover:border-accent-400/50"><span className="font-medium text-white/90">{row.title}</span><span className="mt-3 block text-sm text-accent-400">View kit &amp; dates →</span></Link></li>)}</ul></section>
    <section className="mt-12 rounded-2xl border border-white/10 p-6"><h2 className="font-display text-2xl">Before you book</h2><ul className="mt-4 space-y-3 text-white/65">{c.tips.map((tip) => <li key={tip}>✓ {tip}</li>)}</ul><div className="mt-5 flex flex-wrap gap-5 text-accent-400"><Link href={`/guides/${c.guide}`}>Read the hire guide →</Link><Link href="/how-it-works">Collection &amp; delivery →</Link><Link href="/faq">Rental questions →</Link></div></section>
    <nav aria-label="Other hire departments" className="mt-10 flex flex-wrap gap-3">{HIRE_CATEGORIES.filter((item) => item.slug !== c.slug).map((item) => <Link key={item.slug} className="rounded-full border border-white/10 px-4 py-2 text-sm text-white/60" href={`/hire/${item.slug}`}>{item.name}</Link>)}</nav>
  </main></CatalogRevisionGuard><script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema).replace(/</g, "\\u003c") }} /></>;
}
