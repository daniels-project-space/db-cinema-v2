import Link from "next/link";
import { DEFAULT_OG_IMAGE } from "@/lib/pageMetadata";
import { Suspense } from "react";
import type { Metadata } from "next";
import {HIRE_CATEGORIES} from "@/lib/hireCategories";
import {discoveryListings,publicCatalogRevision} from "@/lib/discovery";
import {CatalogRevisionGuard} from "@/components/CatalogRevisionGuard";
import GearCatalogueClient from "./GearCatalogueClient";
export const dynamic = "force-static";
export const metadata: Metadata = {
  title: "Camera & Film Equipment Hire London",
  description:
    "Browse cinema cameras, lenses, lighting, audio and drones for hire in London. Sony, RED, ARRI, Blackmagic and more — daily, 3-day & weekly rates, delivered or collect in central London.",
  alternates: { canonical: "/gear" },
  openGraph: {
    title: "Camera & Film Equipment Hire London — Db Cinema Rentals",
    description:
      "Cinema cameras, lenses, lighting, audio and drones for hire across London. Daily rates, delivered.",
    images: [DEFAULT_OG_IMAGE],
  },
};

export default function GearPage() {
  return <>
    <GearCatalogueClient />
    <section className="mx-auto max-w-7xl border-t border-white/10 px-6 py-10" aria-label="Equipment hire directory">
      <h2 className="font-display text-2xl">Find your equipment</h2>
      <nav aria-label="Hire departments" className="mt-4 flex flex-wrap gap-3">
        {HIRE_CATEGORIES.map(c => <Link key={c.slug} href={`/hire/${c.slug}`} className="rounded-full border border-white/15 px-4 py-2 text-sm text-white/65 hover:text-white">{c.name} London</Link>)}
      </nav>
      <Suspense fallback={null}><GearDiscoveryDirectory /></Suspense>
    </section>
  </>;
}

async function GearDiscoveryDirectory() {
 // The directory improves discovery, but a failed index read must not replace the live catalogue shell.
 const directory = await Promise.all([publicCatalogRevision(), discoveryListings()]).catch(() => null);
 if (!directory) return null;
 const [revision, rows] = directory;
 return <CatalogRevisionGuard revision={revision} staleFallback={<p role="status" className="mt-7 rounded-xl border border-white/10 p-5 text-sm text-white/70">The listing directory is updating. <a href="#gear-toolbar" className="text-accent-300 underline underline-offset-2">Browse the current catalogue above</a>.</p>}>
    <details className="mt-7 rounded-xl border border-white/10 p-5"><summary className="cursor-pointer font-medium text-white/75">Browse the hire listing directory</summary><ul className="mt-5 grid gap-x-8 gap-y-3 text-sm text-white/60 sm:grid-cols-2 lg:grid-cols-3">{rows.map(r=><li key={r.slug}><Link className="hover:text-accent-400" href={`/gear/${r.slug}`}>{r.title}</Link></li>)}</ul></details>
  </CatalogRevisionGuard>;
}
