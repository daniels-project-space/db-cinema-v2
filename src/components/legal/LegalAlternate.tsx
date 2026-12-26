"use client";

import { useEffect, useState } from "react";
import { LEGAL_VERSION } from "@/lib/legal";
import { LEGAL_ARCHIVE, LEGAL_DOCS } from "../../../shared/legalDocuments";
import { CURRENT_PRIVACY_NOTICE, CURRENT_PRIVACY_NOTICE_VERSION, PREVIOUS_PRIVACY_NOTICE_VERSION, PRIVACY_NOTICE_2026_12_13, PRIVACY_NOTICE_2026_11_28 } from "../../../shared/currentPrivacyNotice";
import { DELIVERY_ACCEPTANCE_TEXT, DELIVERY_TERMS_VERSION } from "../../../shared/rentalAgreement";
import { DELIVERY_SCOPE_NOTE } from "../../../shared/deliveryScope";
import { resolveCheckoutAgreementBundle } from "@/lib/checkoutAgreementBundles";
import { resolveVersionedCheckoutDocument } from "@/lib/legalDocumentResolve";

function documentFor(slug: string, version: string) {
  if (slug === "referrals" && version === "2026-10-referrals-v2") return LEGAL_DOCS.referrals ?? null;
  if (slug === "privacy" && version === CURRENT_PRIVACY_NOTICE_VERSION) return CURRENT_PRIVACY_NOTICE;
  if (slug === "privacy" && version === "2026-11-28") return PRIVACY_NOTICE_2026_11_28;
  if (slug === "privacy" && version === PREVIOUS_PRIVACY_NOTICE_VERSION) return PRIVACY_NOTICE_2026_12_13;
  if (slug === "delivery-disclaimer" && version === DELIVERY_TERMS_VERSION) {
    return { title: "Delivery arrangements", updated: "October 2026", sections: [{ h: "Delivery", p: `${DELIVERY_ACCEPTANCE_TEXT} ${DELIVERY_SCOPE_NOTE}` }] };
  }
  if (version === LEGAL_VERSION) return LEGAL_DOCS[slug] ?? null;
  return LEGAL_ARCHIVE[version]?.[slug] ?? null;
}

export function LegalAlternate({ slug, bakedVersion }: { slug: string; bakedVersion: string }) {
  const [requested, setRequested] = useState<string | null>(null);
  useEffect(() => {
    const version = new URLSearchParams(window.location.search).get("version");
    setRequested(version && version !== bakedVersion ? version : null);
  }, [bakedVersion]);
  if (!requested) return null;
  const doc = documentFor(slug, requested);
  if (!doc) return <p className="mt-8 text-sm text-white/60" role="status">That agreement version is not available.</p>;
  return (
    <article data-legal-requested>
      <h1 className="mt-3 font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">{doc.title}</h1>
      <p className="mt-2 font-mono text-xs text-white/30">Agreement version {requested}</p>
      <div className="mt-10 flex flex-col gap-7">
        {doc.sections.map((section) => (
          <section key={section.h} className="border-l border-white/[0.07] pl-5">
            <h2 className="font-display text-lg font-semibold text-white/80">{section.h}</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-white/50">{section.p}</p>
          </section>
        ))}
      </div>
    </article>
  );
}

const EQUIPMENT_AGREEMENT_KINDS = ["rental-terms", "insurance", "deposit-agreement"] as const;

function equipmentAgreementCorpus() {
  const documents = EQUIPMENT_AGREEMENT_KINDS.flatMap((kind) => LEGAL_DOCS[kind] ? [LEGAL_DOCS[kind]] : []);
  for (const version of Object.values(LEGAL_ARCHIVE)) {
    for (const kind of EQUIPMENT_AGREEMENT_KINDS) {
      const document = version?.[kind];
      if (document) documents.push(document);
    }
  }
  return documents;
}

export function CheckoutAgreementClient() {
  const [markup, setMarkup] = useState<"pending" | "missing" | "ready">("pending");
  const [bundle, setBundle] = useState<ReturnType<typeof resolveCheckoutAgreementBundle<NonNullable<ReturnType<typeof resolveVersionedCheckoutDocument>>>> | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const resolved = resolveCheckoutAgreementBundle(params.get("group") ?? "", params.get("documents") ?? "", resolveVersionedCheckoutDocument);
    setBundle(resolved);
    setMarkup(resolved ? "ready" : "missing");
  }, []);
  if (markup !== "ready" || !bundle) {
    return <main className="mx-auto max-w-3xl px-6 py-16">
      <p role="status" className="text-white/60">{markup === "pending" ? "Loading the agreement…" : "That checkout agreement link is not available."}</p>
      {markup === "pending" ? <div hidden>{equipmentAgreementCorpus().map((document, index) => document.sections.map((section) => <p key={`${index}:${section.h}`}>{section.p}</p>))}</div> : null}
    </main>;
  }
  return (
    <main data-testid="checkout-agreement-bundle" data-agreement-group={bundle.group.id} className="section-window mx-auto max-w-3xl px-6 py-12">
      <h1 className="font-display text-3xl font-bold text-white">{bundle.group.title}</h1>
      <div className="mt-8 flex flex-col gap-8">
        {bundle.documents.map(({ kind, version, document }) => (
          <article key={`${kind}:${version}`} data-testid="checkout-agreement-bundle-document" data-agreement-kind={kind} data-version={version} className="border-t border-white/[.1] pt-6">
            <h2 className="font-display text-xl font-semibold text-white">{document.title}</h2>
            <p className="mt-1 font-mono text-xs text-white/40">Agreement version {version}</p>
            <div className="mt-6 flex flex-col gap-6">
              {document.sections.map((section) => (
                <section key={section.h}>
                  <h3 className="font-display text-lg text-white/80">{section.h}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-white/55">{section.p}</p>
                </section>
              ))}
            </div>
          </article>
        ))}
      </div>
    </main>
  );
}

export function DataProcessingRedirect() {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get("version");
    if (!requested) window.location.replace("/legal/privacy");
    else setVersion(requested);
  }, []);
  if (!version) return <p role="status" className="px-6 py-16 text-white/60">Opening the privacy notice…</p>;
  return <LegalAlternate slug="data-processing" bakedVersion="" />;
}
