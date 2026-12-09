import { isInclusiveSevenDayCancellationVersion, isLessThan48HoursCancellationVersion, isNoRefundWithin48HoursCancellationVersion } from "@/lib/cancellationPolicy";
import { ChatAperture } from "./ChatAperture";
import styles from "./RenterCancellationOptions.module.css";

type CancellationKind = "no_refund" | "store_credit" | "full_refund";
type Choice = "refund" | "credit";

const outcomes: Record<CancellationKind, string> = {
  full_refund: "Full refund or 100% account credit",
  store_credit: "100% account credit only",
  no_refund: "No refund or account credit",
};

function cancellationWindows(version: string) {
  const includesSeven = isInclusiveSevenDayCancellationVersion(version);
  const includes48 = isLessThan48HoursCancellationVersion(version);
  return [
    { kind: "full_refund", title: includesSeven ? "7+ days before first item" : "More than 7 days before first item" },
    { kind: "store_credit", title: includes48 ? "At least 48 hours before pickup" : "More than 48 hours before pickup", detail: includesSeven ? "Fewer than 7 days before first item" : "7 days or fewer before first item" },
    { kind: "no_refund", title: includes48 ? "Under 48 hours before pickup" : "48 hours or less before pickup" },
  ] as const;
}

export function RenterCancellationOptions({ bookingId, version, kind, unpaid, timing, choice, onChoice, headingId }: {
  bookingId: string;
  version: string;
  kind: CancellationKind | null;
  unpaid: boolean;
  timing?: string;
  choice: Choice | null;
  onChoice: (choice: Choice) => void;
  headingId?: string;
}) {
  const modernTerms = isNoRefundWithin48HoursCancellationVersion(version);
  const showTimeline = !unpaid && modernTerms && kind !== null;
  const policyLine = unpaid ? "Abandoning this checkout cancels the unpaid booking. Any captured payment is checked first."
    : !kind ? "We need to check your saved terms and pickup details before confirming your options. Please message the team."
    : modernTerms ? kind === "no_refund" ? "No rental refund or account credit." : kind === "store_credit" ? "100% account credit only · no cash refund." : "Full refund or 100% account credit."
    : kind === "full_refund" ? "Full refund under your accepted terms." : "Account credit only under your accepted terms.";

  return <section tabIndex={-1} aria-label="Cancellation terms" data-testid="renter-cancellation-summary" className={styles.card}>
    <header className={styles.header}>
      <div>
        <p>{unpaid ? "Unpaid checkout" : "Cancellation window"}</p>
        <h3 id={headingId}>If plans change</h3>
        <a href={`/legal/cancellation?version=${encodeURIComponent(version)}`} target="_blank" rel="noopener noreferrer">Read your cancellation terms ↗</a>
      </div>
      <div className={styles.aperture} aria-hidden="true"><ChatAperture /></div>
    </header>
    <div className={`${styles.current}${showTimeline ? ` ${styles.summaryHidden}` : ""}`} aria-hidden={showTimeline || undefined} data-has-timeline={showTimeline}>
      {timing && !unpaid && <p className={styles.basis}>{timing}.</p>}
      <p data-testid="renter-cancellation-policy-line" className={showTimeline ? styles.summaryHidden : undefined} aria-hidden={showTimeline || undefined}>{policyLine}</p>
    </div>
    {showTimeline && <ol className={styles.timeline} aria-label="Cancellation windows under your signed terms">
      {cancellationWindows(version).map((window, index) => <li key={window.kind} aria-current={window.kind === kind ? "step" : undefined}>
        <span className={styles.number} aria-hidden="true">{index + 1}</span>
        <div className={styles.window}>
          <div className={styles.range}>
            <strong>{window.title}</strong>
            {"detail" in window && <span>{window.detail}</span>}
            {window.kind === kind && <span className={styles.activeLabel}>Your window</span>}
          </div>
          <p>{outcomes[window.kind]}</p>
        </div>
      </li>)}
    </ol>}
    {!unpaid && modernTerms && kind === "full_refund" && <fieldset className={styles.options}>
      <legend>Choose how to receive the rental value</legend>
      <label data-selected={choice === "refund"}>
        <input type="radio" required name={`cancel-choice-${bookingId}`} checked={choice === "refund"} onChange={() => onChoice("refund")} />
        <span className={styles.optionGlyph} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><rect x="3.5" y="5" width="17" height="14" rx="2.6"/><path d="M4 9h16M7 15h4"/></svg></span>
        <span><strong>Original payment method</strong><small>Used account credit is restored.</small></span>
      </label>
      <label data-selected={choice === "credit"}>
        <input type="radio" required name={`cancel-choice-${bookingId}`} checked={choice === "credit"} onChange={() => onChoice("credit")} />
        <span className={styles.optionGlyph} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8.5"/><path d="M14.8 9.2c-.6-.7-1.6-1.1-2.8-1.1-1.4 0-2.4.7-2.4 1.8 0 2.8 5 .8 5 3.6 0 1.1-1 2-2.6 2-1.2 0-2.3-.4-3-1.2M12 6.5v11"/></svg></span>
        <span><strong>100% account credit</strong><small>Valid for 365 days.</small></span>
      </label>
    </fieldset>}
  </section>;
}
