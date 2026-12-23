import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SiteHeader } from "@/components/SiteHeader";
import {currentLegalVersion} from "@/lib/currentLegalVersion";
import { CancellationPolicyQuickGuide } from "@/components/CancellationPolicyQuickGuide";
import { CancellationExplainerPage } from "@/components/legal/CancellationExplainerPage";
import { CheckoutAgreementClient, DataProcessingRedirect, LegalAlternate } from "@/components/legal/LegalAlternate";
import { publicPageMetadata } from "@/lib/pageMetadata";
export const dynamic = "force-static";
export const dynamicParams = true;
import { LEGAL_VERSION,CANCELLATION_PROTECTION_LEGAL_VERSION,SETUP_INTENT_LEGAL_VERSION,IMMEDIATE_CLAIM_LEGAL_VERSIONS } from "@/lib/legal";

import { LEGAL_DOCS as DOCS, LEGAL_ARCHIVE } from "../../../../shared/legalDocuments";
import { CURRENT_PRIVACY_NOTICE, CURRENT_PRIVACY_NOTICE_VERSION, PRIVACY_NOTICE_2026_11_28 } from "../../../../shared/currentPrivacyNotice";
import { DELIVERY_ACCEPTANCE_TEXT, DELIVERY_TERMS_VERSION } from "../../../../shared/rentalAgreement";
import { DELIVERY_SCOPE_NOTE } from "../../../../shared/deliveryScope";

const LEGAL_PAGE_COPY: Record<string, { title: string; description: string }> = {
  terms: { title: "Terms & Conditions", description: "Read the DB Cinema Rentals terms and conditions for hiring film and photography equipment in London." },
  "rental-terms": { title: "Rental Terms", description: "Read the DB Cinema Rentals rental terms covering equipment use, handover, return and customer responsibility." },
  privacy: { title: CURRENT_PRIVACY_NOTICE.title, description: "Read how DB Cinema Rentals collects, uses and protects personal information for accounts, bookings and verification." },
  cancellation: { title: "Cancellation & Refund Policy", description: "Read the DB Cinema Rentals cancellation and refund policy, including credit options and London timing windows." },
  "rental-agreement": { title: "Rental Agreement", description: "Read the DB Cinema Rentals rental agreement that applies when you book, collect and return hired equipment." },
  "deposit-agreement": { title: "Saved Card & Future Security Payments Agreement", description: "Read how DB Cinema Rentals uses a saved card for evidenced damage, loss and late-return claims." },
  insurance: { title: "Equipment Protection & Liability Policy", description: "Read the DB Cinema Rentals equipment protection and liability policy for hired cameras, lenses and kit." },
  checkout: { title: "Checkout agreements", description: "Read the versioned DB Cinema Rentals agreements presented for a rental checkout." },
  "delivery-disclaimer": { title: "Delivery arrangements", description: "Read the DB Cinema Rentals delivery terms for quoted collection, delivery and related charges." },
  "credit-funding": { title: "Account Credit Terms", description: "Read how DB Cinema Rentals account credit can pay eligible rental or delivery balances after any price benefit." },
};

export function generateStaticParams() {
  return [...new Set([...Object.keys(DOCS), "checkout", "data-processing"])].map((slug) => ({ slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  if (slug === "data-processing") {
    return { title: "Privacy notice", robots: { index: false, follow: true } };
  }
  const copy = LEGAL_PAGE_COPY[slug] ?? (DOCS[slug] ? { title: DOCS[slug].title, description: `Read the ${DOCS[slug].title} for DB Cinema Rentals equipment hire in London.` } : null);
  if (!copy) return { title: "Legal page not found", robots: { index: false, follow: true } };
  return publicPageMetadata(`/legal/${slug}`, copy.title, copy.description);
}

function legalQueryScript(version: string) {
  return `(()=>{var v=new URLSearchParams(location.search).get("version");if(v&&v!==${JSON.stringify(version)})document.documentElement.setAttribute("data-legal-mismatch","");})()`;
}

export default async function LegalPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  if (slug === "data-processing") {
    return <><SiteHeader /><DataProcessingRedirect /></>;
  }
  const version: string = await currentLegalVersion();
  if (slug === "checkout") {
    return <><SiteHeader /><CheckoutAgreementClient /></>;
  }
  const isPrivacyPage = slug === "privacy";
  const currentPrivacy = slug === "privacy";
  const deliveryTerms = slug === "delivery-disclaimer" && version === DELIVERY_TERMS_VERSION;
  const doc = currentPrivacy ? CURRENT_PRIVACY_NOTICE : isPrivacyPage && version === "2026-11-28" ? PRIVACY_NOTICE_2026_11_28 : deliveryTerms
    ? { title: "Delivery arrangements", updated: "October 2026", sections: [{ h: "Delivery", p: `${DELIVERY_ACCEPTANCE_TEXT} ${DELIVERY_SCOPE_NOTE}` }] }
    : version === LEGAL_VERSION ? DOCS[slug] : LEGAL_ARCHIVE[version]?.[slug];
  if (!doc) notFound();
  const showCancellationGuide = ["cancellation", "terms"].includes(slug)
    && ["2026-10-v16", CANCELLATION_PROTECTION_LEGAL_VERSION, SETUP_INTENT_LEGAL_VERSION, ...IMMEDIATE_CLAIM_LEGAL_VERSIONS].includes(version);

  const queryGuard = <><style>{`html[data-legal-mismatch] [data-legal-current]{display:none !important}`}</style><script dangerouslySetInnerHTML={{ __html: legalQueryScript(version) }} /></>;

  if (slug === "cancellation") {
    return (
      <>
        {queryGuard}
        <SiteHeader />
        <div data-legal-current>
          <CancellationExplainerPage
            doc={doc}
            version={version}
            showQuickGuide={showCancellationGuide}
          />
        </div>
        <LegalAlternate slug={slug} bakedVersion={version} />
      </>
    );
  }

  return (
    <>
      {queryGuard}
      <SiteHeader />
      <main className="section-window mx-auto max-w-3xl px-6 py-12">
        <div data-legal-current>
        <div className="page-in">
          <div className="hud-label !text-accent-400/90">Legal</div>
          <h1 className="mt-3 font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">
            {doc.title}
          </h1>
          <p className="mt-2 font-mono text-xs text-white/30">Last updated {doc.updated} · {isPrivacyPage ? `Privacy notice ${currentPrivacy ? CURRENT_PRIVACY_NOTICE_VERSION : version}` : `Agreement version ${version}`}</p>
        </div>
{showCancellationGuide && <CancellationPolicyQuickGuide version={version} />}
        <div className="mt-10 flex flex-col gap-7">
          {doc.sections.map((s, i) => (
            <section key={i} id={isPrivacyPage && s.h === "Profile photos" ? "profile-photos" : undefined} className="relative scroll-mt-24 border-l border-white/[0.07] pl-5">
              <span className="absolute -left-px top-1 h-4 w-px bg-accent-400/70" aria-hidden />
              <h2 className="font-display text-lg font-semibold text-white/80">
                {s.h}
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-white/50">{s.p}</p>
            </section>
          ))}
        </div>
        </div>
        <LegalAlternate slug={slug} bakedVersion={version} />
      </main>
    </>
  );
}
