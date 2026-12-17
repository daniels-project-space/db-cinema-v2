import { notFound, redirect } from "next/navigation";
import { SiteHeader } from "@/components/SiteHeader";
import {currentLegalVersion} from "@/lib/currentLegalVersion";
import { CancellationPolicyQuickGuide } from "@/components/CancellationPolicyQuickGuide";
import { CancellationExplainerPage } from "@/components/legal/CancellationExplainerPage";
export const dynamic="force-dynamic";
import { LEGAL_VERSION,CANCELLATION_PROTECTION_LEGAL_VERSION,SETUP_INTENT_LEGAL_VERSION,IMMEDIATE_CLAIM_LEGAL_VERSIONS } from "@/lib/legal";

import { LEGAL_DOCS as DOCS, LEGAL_ARCHIVE } from "../../../../shared/legalDocuments";
import { CURRENT_PRIVACY_NOTICE, CURRENT_PRIVACY_NOTICE_VERSION, PRIVACY_NOTICE_2026_11_28 } from "../../../../shared/currentPrivacyNotice";
import { DELIVERY_ACCEPTANCE_TEXT, DELIVERY_TERMS_VERSION } from "../../../../shared/rentalAgreement";
import { loadCheckoutAgreementBundle } from "@/lib/checkoutAgreementBundle.server";

export function generateStaticParams() {
  return Object.keys(DOCS).map((slug) => ({ slug }));
}

export default async function LegalPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{version?:string;group?:string;documents?:string}>;
}) {
  const { slug } = await params;
  const selected=await searchParams;
  if (slug === "data-processing" && !selected.version) redirect("/legal/privacy");
  const version=selected.version??await currentLegalVersion();
  if (slug === "checkout") {
    const bundle = loadCheckoutAgreementBundle(selected.group ?? "", selected.documents ?? "");
    if (!bundle) notFound();
    const cancellationDocument = bundle.documents.find(item => item.kind === "cancellation");
    const showCancellationGuide = !!cancellationDocument
      && ["2026-10-v16", CANCELLATION_PROTECTION_LEGAL_VERSION, SETUP_INTENT_LEGAL_VERSION, ...IMMEDIATE_CLAIM_LEGAL_VERSIONS].includes(cancellationDocument.version);
    if (bundle.group.id === "cancellation" && cancellationDocument) {
      return (
        <>
          <SiteHeader />
          <CancellationExplainerPage doc={cancellationDocument.document} version={cancellationDocument.version} showQuickGuide={showCancellationGuide} />
        </>
      );
    }
    return (
      <>
        <SiteHeader />
        <main data-testid="checkout-agreement-bundle" data-agreement-group={bundle.group.id} className="section-window mx-auto max-w-3xl px-6 py-12">
          <div className="page-in">
            <div className="hud-label !text-accent-400/90">Checkout agreement</div>
            <h1 className="mt-3 font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">{bundle.group.title}</h1>
            <p className="mt-2 text-sm leading-relaxed text-white/55">Full document text and the exact versions included in this checkout.</p>
          </div>
          <div className="mt-8 flex flex-col gap-8">
            {bundle.documents.map(({ kind, version: documentVersion, document }) => (
              <article key={`${kind}:${documentVersion}`} data-testid="checkout-agreement-bundle-document" data-agreement-kind={kind} data-version={documentVersion} className="border-t border-white/[.1] pt-6">
                <h2 className="font-display text-xl font-semibold text-white">{document.title}</h2>
                <p className="mt-1 font-mono text-xs text-white/40">{kind === "privacy" ? "Privacy notice" : "Agreement"} version {documentVersion} · Updated {document.updated}</p>
                <div className="mt-6 flex flex-col gap-6">
                  {document.sections.map((section, index) => (
                    <section key={index} className="relative scroll-mt-24 border-l border-white/[0.07] pl-5">
                      <span className="absolute -left-px top-1 h-4 w-px bg-accent-400/70" aria-hidden />
                      <h3 className="font-display text-lg font-semibold text-white/80">{section.h}</h3>
                      <p className="mt-1.5 text-sm leading-relaxed text-white/55">{section.p}</p>
                    </section>
                  ))}
                </div>
              </article>
            ))}
          </div>
        </main>
      </>
    );
  }
  const isPrivacyPage = slug === "privacy";
  const currentPrivacy = slug === "privacy" && (!selected.version || selected.version === CURRENT_PRIVACY_NOTICE_VERSION);
  const deliveryTerms = slug === "delivery-disclaimer" && version === DELIVERY_TERMS_VERSION;
  const doc = currentPrivacy ? CURRENT_PRIVACY_NOTICE : isPrivacyPage && version === "2026-11-28" ? PRIVACY_NOTICE_2026_11_28 : deliveryTerms
    ? { title: "Delivery arrangements", updated: "October 2026", sections: [{ h: "Delivery", p: DELIVERY_ACCEPTANCE_TEXT }] }
    : version === LEGAL_VERSION ? DOCS[slug] : LEGAL_ARCHIVE[version]?.[slug];
  if (!doc) notFound();
  const showCancellationGuide = ["cancellation", "terms"].includes(slug)
    && ["2026-10-v16", CANCELLATION_PROTECTION_LEGAL_VERSION, SETUP_INTENT_LEGAL_VERSION, ...IMMEDIATE_CLAIM_LEGAL_VERSIONS].includes(version);

  if (slug === "cancellation") {
    return (
      <>
        <SiteHeader />
        <CancellationExplainerPage
          doc={doc}
          version={version}
          showQuickGuide={showCancellationGuide}
        />
      </>
    );
  }

  return (
    <>
      <SiteHeader />
      <main className="section-window mx-auto max-w-3xl px-6 py-12">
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
      </main>
    </>
  );
}
