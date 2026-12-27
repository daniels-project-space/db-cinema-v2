import type { Metadata } from "next";
import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";
import { CreatorHub } from "@/components/creators/CreatorHub";

export const metadata: Metadata = {
  title: "Creator Hub | DB Cinema Rentals",
  description: "Track your DB Cinema Rentals Creators Program progress, upload monthly post proof and manage your affiliate link.",
  robots: { index: false, follow: false },
};

export default function CreatorHubPage() {
  return (
    <>
      <SiteHeader />
      <main className="section-window mx-auto max-w-3xl px-6 py-14">
        <div className="page-in">
          <div className="hud-label !text-accent-400/90">Db Cinema Creators</div>
          <h1 className="mt-3 font-display text-4xl font-bold tracking-tight text-white">Creator hub</h1>
          <p className="mt-4 text-sm text-white/50">
            <Link href="/creators" className="text-accent-300 underline-offset-2 hover:underline">Creators Program</Link>
            {" · "}
            <Link href="/creators/terms" className="text-accent-300 underline-offset-2 hover:underline">Terms</Link>
          </p>
          <div className="mt-8">
            <CreatorHub />
          </div>
        </div>
      </main>
    </>
  );
}
