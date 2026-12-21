import Link from "next/link";
import { notFound } from "next/navigation";
import { SiteHeader } from "@/components/SiteHeader";
import { LegalAlternate } from "@/components/legal/LegalAlternate";
import { publicPageMetadata } from "@/lib/pageMetadata";
import { LEGAL_ARCHIVE } from "../../../../shared/legalDocuments";

const BAKED_VERSION = "2026-11-referrals-v3";
export const metadata = publicPageMetadata("/legal/referrals", "Price benefits and referral terms", "Read how DB Cinema Rentals referral offers, Encore savings and other price benefits apply to a booking.");
export const dynamic = "force-static";

export default function ReferralTerms() {
  const doc = LEGAL_ARCHIVE[BAKED_VERSION]?.referrals;
  if (!doc) notFound();
  return <><style>{`html[data-legal-mismatch] [data-legal-current]{display:none !important}`}</style><script dangerouslySetInnerHTML={{ __html: `(()=>{var v=new URLSearchParams(location.search).get("version");if(v&&v!==${JSON.stringify(BAKED_VERSION)})document.documentElement.setAttribute("data-legal-mismatch","");})()` }} /><SiteHeader/><main className="mx-auto max-w-3xl px-6 py-16"><div data-legal-current><Link href="/account" className="text-sm text-accent-300">← Your account</Link><h1 className="mt-6 font-display text-4xl text-white">{doc.title}</h1><p className="mt-3 text-xs text-white/40">Referral terms · {BAKED_VERSION} · effective on acceptance</p><div className="mt-10 space-y-8">{doc.sections.map(({h,p})=><section key={h}><h2 className="text-lg text-white">{h}</h2><p className="mt-2 text-sm leading-7 text-white/60">{p}</p></section>)}</div></div><LegalAlternate slug="referrals" bakedVersion={BAKED_VERSION} /></main></>;
}
