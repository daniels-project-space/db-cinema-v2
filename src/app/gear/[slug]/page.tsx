import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { discoveryListings, publicListing } from "@/lib/discovery";
import GearDetailClient from "./GearDetailClient";
import { SITE_URL as BASE } from "@/lib/site";
import { rentalProductJsonLd } from "@/../shared/rentalProductJsonLd";
import { DEFAULT_OG_IMAGE } from "@/lib/pageMetadata";
import { absoluteTitle, gearSeo } from "@/lib/seoTitles";

export const dynamic = "force-static";
export const dynamicParams = true;
// Retry a temporarily unavailable catalogue after an on-demand render.
export const revalidate = 60;
export async function generateStaticParams() {
  try {
    const rows = await discoveryListings();
    return rows.map((row) => ({ slug: row.slug }));
  } catch {
    // Pre-rendering is optional. Unknown slugs remain available on demand.
    return [];
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  try {
    const l = await publicListing(slug);
    if (!l) return { title: "Gear not found",robots:{index:false,follow:true} };
    const { title, description } = gearSeo(slug, l.title);
    const images = l.heroImage ? [l.heroImage] : [DEFAULT_OG_IMAGE.url];
    return {
      title,
      description,
      robots:{index:process.env.NEXT_PUBLIC_SITE_LIVE === "true" && !!l.bookable,follow:process.env.NEXT_PUBLIC_SITE_LIVE === "true"},
      alternates: { canonical: `/gear/${slug}` },
      openGraph: {
        title: absoluteTitle(title),
        description,
        images,
        url: `${BASE}/gear/${slug}`,
        type: "website",
      },
      twitter: { card: "summary_large_image", title: absoluteTitle(title), description, images },
    };
  } catch {
    return { title: "Cinema gear rental in London", robots: { index: false, follow: false } };
  }
}

export default async function Page({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const l = await publicListing(slug).catch(() => undefined);
  if (l === null) notFound();
  if (l === undefined) return <GearDetailClient slug={slug} initialReadFailed />;
  const jsonLd = rentalProductJsonLd(l, BASE);
  return (
    <>
      {jsonLd && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g,"\\u003c") }}
        />
      )}
      <GearDetailClient slug={slug} initialListing={l} />
    </>
  );
}
