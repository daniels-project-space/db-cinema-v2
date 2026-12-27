import type { Metadata } from "next";
import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";
import { CreatorSteps } from "@/components/creators/CreatorSteps";
import { CreatorApplyForm } from "@/components/creators/CreatorApplyForm";

export const metadata: Metadata = {
  title: "Creators Program | DB Cinema Rentals",
  description:
    "Join the DB Cinema Rentals Creators Program: post 5 times a month and unlock 20% off gear (30% for verified students), plus a 10% off affiliate link.",
  alternates: { canonical: "/creators" },
};

export default function CreatorsPage() {
  return (
    <>
      <SiteHeader />
      <main className="section-window mx-auto max-w-3xl px-6 py-14">
        <div className="page-in">
          <div className="hud-label !text-accent-400/90">Db Cinema Creators</div>
          <h1 className="mt-3 font-display text-4xl font-bold tracking-tight text-white sm:text-5xl">
            Create with us, <span className="serif-accent gradient-text text-[1.06em]">save on gear</span>
          </h1>
          <p className="serif-accent mt-5 max-w-2xl text-xl leading-relaxed text-white/60">
            Share your shoots with DB Cinema Rentals kit and unlock up to 30% off your own rentals.
          </p>
          <div className="mt-7 flex flex-wrap items-center gap-4">
            <a href="#apply" className="btn-primary px-7 py-3">Apply to the Creators Program</a>
            <Link href="/creators/hub" className="text-sm text-accent-400 underline-offset-2 hover:underline">Already a creator? Open your hub</Link>
          </div>

          <CreatorSteps />

          <p className="mt-6 text-sm text-white/45">
            Full rules are in the{" "}
            <Link href="/creators/terms" className="text-accent-300 underline-offset-2 hover:underline">Creator Program Terms</Link>.
            Follow us on{" "}
            <a href="https://www.instagram.com/dbcinemarentalslondon/" target="_blank" rel="noopener noreferrer" className="text-accent-300 underline-offset-2 hover:underline">Instagram @dbcinemarentalslondon</a>.
          </p>

          <section id="apply" className="mt-12 scroll-mt-24" aria-label="Creators Program application">
            <CreatorApplyForm />
          </section>
        </div>
      </main>
    </>
  );
}
