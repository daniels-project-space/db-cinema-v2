import type { Metadata } from "next";
import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";
import { CREATOR_TERMS_VERSION } from "../../../../shared/creatorProgram";

export const metadata: Metadata = {
  title: "Creator Program Terms | DB Cinema Rentals",
  description: "Terms for the DB Cinema Rentals Creators Program: monthly posts, post persistence checks, creator discounts and affiliate code limits.",
  alternates: { canonical: "/creators/terms" },
};

const SECTIONS: { title: string; body: string[] }[] = [
  {
    title: "1. Who can join",
    body: [
      "The Creators Program is open to filmmakers and content creators with a DB Cinema Rentals account. Apply with your Instagram handle. Every application is reviewed by our team, and approval is at our discretion.",
    ],
  },
  {
    title: "2. Monthly posts",
    body: [
      "Each calendar month (UK time), approved creators post 5 genuine, public posts, reels or videos that feature or credit DB Cinema Rentals and tag @dbcinemarentals.",
      "Upload proof for each post in your creator hub: the post link, a screenshot, or both. Each post is checked automatically, and our team may review it by hand.",
    ],
  },
  {
    title: "3. Advertising disclosure",
    body: [
      "Follow the UK ASA/CAP rules on ad disclosure. Where a post is incentivised by this program, label it clearly, for example with #ad, #gifted or #DBCinemaPartner as applicable.",
    ],
  },
  {
    title: "4. Posts must stay live",
    body: [
      "Verified posts must remain public. We run automated checks 24 hours and 72 hours after a post is verified.",
      "If a verified post is taken down, the creator benefit for the month that post unlocked does not apply, and your progress resets on the 1st of the next month.",
    ],
  },
  {
    title: "5. Creator discount",
    body: [
      "Completing 5 verified posts in a month unlocks 20% off gear, or 30% off if your Student ID is verified.",
      "The discount activates only in the calendar month after the qualifying month and applies automatically to the creator's own bookings when signed in. It is for the creator's own bookings only, cannot be transferred, and does not stack with other discounts — the single best benefit applies.",
      "To keep the discount, maintain 5 verified posts each month.",
    ],
  },
  {
    title: "6. Affiliate code",
    body: [
      "Approved creators receive a personal affiliate code and link giving 10% off. Each creator account's code is capped at 10 total redemptions, allocated first come, first served, and the code ends automatically after its 10th use.",
      "Creators cannot use their own affiliate code.",
    ],
  },
  {
    title: "7. Content usage",
    body: [
      "By submitting content to the program, you grant DB Cinema Rentals permission to repost and use it in our marketing, with credit to you.",
    ],
  },
  {
    title: "8. Suspension and removal",
    body: [
      "We may revoke creator status and benefits for fake or bought engagement, breach of these terms, or a fraudulent Student ID.",
    ],
  },
];

export default function CreatorTermsPage() {
  return (
    <>
      <SiteHeader />
      <main className="section-window mx-auto max-w-3xl px-6 py-14">
        <div className="page-in">
          <div className="hud-label !text-accent-400/90">Db Cinema Creators</div>
          <h1 className="mt-3 font-display text-4xl font-bold tracking-tight text-white">Creator Program Terms</h1>
          <p className="mt-3 text-sm text-white/40">Version {CREATOR_TERMS_VERSION}</p>
          <div className="mt-8 space-y-7">
            {SECTIONS.map((section) => (
              <section key={section.title}>
                <h2 className="font-display text-xl font-semibold text-white/90">{section.title}</h2>
                {section.body.map((paragraph) => (
                  <p key={paragraph} className="mt-2 text-sm leading-relaxed text-white/60">{paragraph}</p>
                ))}
              </section>
            ))}
            <section>
              <h2 className="font-display text-xl font-semibold text-white/90">9. Contact</h2>
              <p className="mt-2 text-sm leading-relaxed text-white/60">
                Questions about the program? Reach us via the{" "}
                <Link href="/contact" className="text-accent-300 underline-offset-2 hover:underline">contact page</Link> or on Instagram{" "}
                <a href="https://www.instagram.com/dbcinemarentalslondon/" target="_blank" rel="noopener noreferrer" className="text-accent-300 underline-offset-2 hover:underline">@dbcinemarentalslondon</a>.
              </p>
            </section>
          </div>
          <Link href="/creators" className="btn-primary mt-10 inline-flex px-6 py-2.5">Back to the Creators Program</Link>
        </div>
      </main>
    </>
  );
}
