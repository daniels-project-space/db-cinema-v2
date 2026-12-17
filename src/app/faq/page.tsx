import type { Metadata } from "next";
import { PageHero } from "@/components/PageHero";
import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";
import { Accordion } from "@/components/Accordion";
import { AskGaffer } from "@/components/gaffer/AskGaffer";
import { getCurrentFaqs } from "@/lib/currentFaqs";
export const dynamic = "force-static";

export const metadata: Metadata = {
  title: "FAQ — camera & film gear hire in London",
  description:
    "Answers on renting cinema cameras and lighting in London: delivery, deposits, insurance, rates, opening hours and booking changes.",
  alternates: { canonical: "/faq" },
};

export default async function FAQPage() {
  const faqs=await getCurrentFaqs();
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqs.map((f) => ({
      "@type": "Question",
      name: f.q,
      acceptedAnswer: { "@type": "Answer", text: f.a },
    })),
  };
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <SiteHeader />
      <main className="section-window mx-auto max-w-2xl px-4 py-10 sm:px-6 sm:py-14">
        <PageHero
          eyebrow="FAQ"
          lead="Questions,"
          accent="answered"
          sub="Renting, delivery, deposits and dates, all explained in plain English."
        />
        <div className="mt-10">
          <Accordion items={faqs} />
        </div>
        <AskGaffer
          className="mt-10"
          title="Not answered here?"
          blurb="Talk it through with Gaffer. Say what's gone wrong and it'll work out whether it's a settings issue, a fault, or something we need to sort at our end."
        />
        <div className="mt-6 text-center">
          <Link href="/account" className="inline-flex min-h-11 items-center gap-2 rounded-full border border-white/15 px-4 text-sm text-accent-300 transition hover:border-accent-300/40 hover:text-white">
            Message us in your account <span aria-hidden="true">→</span>
          </Link>
        </div>
      </main>
    </>
  );
}
