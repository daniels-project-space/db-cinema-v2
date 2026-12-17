"use client";

import { useEffect, useRef } from "react";
import type { LegalDoc } from "../../../shared/legalDocuments";
import { CancellationPolicyQuickGuide } from "@/components/CancellationPolicyQuickGuide";
import styles from "./CancellationExplainerPage.module.css";

function sectionId(index: number) {
  return `cancellation-policy-section-${index + 1}`;
}

export function CancellationExplainerPage({
  doc,
  version,
  showQuickGuide,
}: {
  doc: LegalDoc;
  version: string;
  showQuickGuide: boolean;
}) {
  const policyDisclosure = useRef<HTMLDetailsElement>(null);
  const policySummary = useRef<HTMLElement>(null);
  useEffect(() => {
    function openLinkedWording() {
      const id = window.location.hash.slice(1);
      if (id !== "full-policy-wording" && !doc.sections.some((_, index) => sectionId(index) === id)) return;
      const details = policyDisclosure.current;
      if (!details || details.open) return;
      details.open = true;
      document.getElementById(id)?.scrollIntoView();
    }
    openLinkedWording();
    window.addEventListener("hashchange", openLinkedWording);
    return () => window.removeEventListener("hashchange", openLinkedWording);
  }, [doc]);

  const termsLink = <a
    href="#full-policy-wording"
    className={styles.termsLink}
    onClick={event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      const target = event.currentTarget.hash;
      if (policyDisclosure.current) policyDisclosure.current.open = true;
      if (window.location.hash !== target) window.history.pushState(null, "", target);
      policySummary.current?.focus({ preventScroll: true });
      document.getElementById(target.slice(1))?.scrollIntoView();
    }}
  >Read the full terms <span aria-hidden="true">↓</span></a>;

  return (
    <main className={`section-window ${styles.page}`} data-testid="cancellation-explainer-page">
      <div className={styles.content}>
        {!showQuickGuide && <header className={styles.hero}>
          <div className={styles.aperture} aria-hidden="true">
            <span /><span /><span /><span />
          </div>
          <div className={styles.heroMain}>
            <span className={styles.heroIcon} aria-hidden="true">
              <svg viewBox="0 0 48 48" fill="none" className="h-9 w-9" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14 7v6m20-6v6M9 17h30M13 11h22a4 4 0 0 1 4 4v21a4 4 0 0 1-4 4H13a4 4 0 0 1-4-4V15a4 4 0 0 1 4-4Z" />
                <path d="m17 27 4.5 4.5L31 22" />
              </svg>
            </span>
            <div className={styles.heroCopy}>
              <p className={styles.eyebrow}>Cancellation &amp; refunds</p>
              <h1 className="font-display">Plans change. Here’s what happens.</h1>
              <p>Your accepted rental terms set the outcome.</p>
              {termsLink}
            </div>
          </div>
          <aside aria-label="Policy version details" className={styles.version}>
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className={styles.versionIcon}>
              <path d="M6 8V6.5a4 4 0 0 1 8 0V8m-9 0h10v8H5V8Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
            </svg>
            <span>Accepted terms <strong>{version}</strong></span>
          </aside>
        </header>}

        {showQuickGuide && <CancellationPolicyQuickGuide version={version} presentation="editorial" termsLink={termsLink} />}

        <section id="full-policy-wording" aria-labelledby="full-policy-heading" className={styles.wording}>
          <details
            ref={policyDisclosure}
            open={!showQuickGuide}
            data-testid="full-policy-disclosure"
            className={styles.disclosure}
          >
            <summary ref={policySummary} className={styles.disclosureSummary}>
              <h2 id="full-policy-heading" className="font-display">Full policy wording</h2>
              <svg aria-hidden="true" viewBox="0 0 24 24" className={styles.disclosureIcon}>
                <path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </summary>
            {doc.sections.length > 1 && <nav aria-label="Policy sections" className={styles.sections}>
              <span>Jump to</span>
              {doc.sections.map((section, index) => (
                <a key={sectionId(index)} href={`#${sectionId(index)}`}>{section.h}</a>
              ))}
            </nav>}
            <div className={styles.articles}>
              {doc.sections.map((section, index) => (
                <article id={sectionId(index)} key={sectionId(index)} className={styles.article}>
                  <h3 className="font-display">{section.h}</h3>
                  <p>{section.p}</p>
                </article>
              ))}
            </div>
          </details>
        </section>
      </div>
    </main>
  );
}
