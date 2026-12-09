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
  return (
    <main className={`section-window ${styles.page}`} data-testid="cancellation-explainer-page">
      <div className={styles.content}>
        <header className={styles.hero}>
          <div className={styles.aperture} aria-hidden="true">
            <span /><span /><span /><span />
          </div>
          <div className={styles.heroCopy}>
            <h1 className="font-display">{doc.title}</h1>
            <p>See when you can cancel, what you may get back, and what happens if DB Cinema cancels.</p>
            <a href="#full-policy-wording" className={styles.termsLink}>
              Read the full terms
              <span aria-hidden="true">→</span>
            </a>
          </div>
          <aside aria-label="Policy version details" className={styles.version}>
            <span>Agreement version <strong>{version}</strong></span>
            <span>Last updated <strong>{doc.updated}</strong></span>
          </aside>
        </header>

        {showQuickGuide && <CancellationPolicyQuickGuide version={version} presentation="editorial" />}

        <section id="full-policy-wording" aria-labelledby="full-policy-heading" className={styles.wording}>
          <h2 id="full-policy-heading" className="font-display">Full policy wording</h2>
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
        </section>
      </div>
    </main>
  );
}
