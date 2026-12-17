import { cancellationTimingBasis, isInclusiveSevenDayCancellationVersion, isLessThan48HoursCancellationVersion, isNoRefundWithin48HoursCancellationVersion } from "@/lib/cancellationPolicy";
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
    { kind: "store_credit", title: includes48 ? "At least 48 hours before pickup" : "More than 48 hours before pickup", detail: includesSeven ? "Fewer than 7 calendar days before first item" : "7 calendar days or fewer before first item" },
    { kind: "no_refund", title: includes48 ? "Under 48 hours before pickup" : "48 hours or less before pickup" },
  ] as const;
}

export function RenterCancellationOptions({ bookingId, version, kind, unpaid, choice, onChoice, headingId }: {
  bookingId: string;
  version: string;
  kind: CancellationKind | null;
  unpaid: boolean;
  choice: Choice | null;
  onChoice: (choice: Choice) => void;
  headingId?: string;
}) {
  const modernTerms = isNoRefundWithin48HoursCancellationVersion(version);
  const showTimeline = !unpaid && modernTerms && kind !== null;
  const timing = cancellationTimingBasis(kind ?? undefined, version)
    ?.replace(/before the earliest equipment start/g, "before the first item starts")
    .replace(/^Seven or more/, "7 or more")
    .replace(/^More than seven/, "More than 7")
    .replace(/fewer than seven/g, "fewer than 7")
    .replace(/seven or fewer/g, "7 or fewer");
  const policyLine = unpaid ? "We’ll check for payment before cancelling this checkout."
    : !kind ? "We need to check your saved terms and pickup details before confirming your options. Please message the team."
    : modernTerms ? kind === "no_refund" ? "No rental refund or account credit." : kind === "store_credit" ? "100% account credit only · no cash refund." : "Full refund or 100% account credit."
    : kind === "full_refund" ? "Full refund under your accepted terms." : "Account credit only under your accepted terms.";

  return <section tabIndex={-1} aria-label="Cancellation terms" data-testid="renter-cancellation-summary" data-selectable={!unpaid && modernTerms && kind === "full_refund"} className={styles.card}>
    <header className={styles.header}>
      <div className={styles.aperture} aria-hidden="true"><ChatAperture compact={!unpaid && modernTerms && kind === "full_refund"} small={unpaid || !modernTerms || kind !== "full_refund"} /></div>
      <div>
        <h3 id={headingId}>{unpaid ? "Cancel this checkout" : "Cancellation options"}</h3>
        {!unpaid && <p>Based on the terms you accepted for this rental.</p>}
      </div>
    </header>
    <div className={`${styles.current}${showTimeline ? ` ${styles.summaryHidden}` : ""}`} aria-hidden={showTimeline || undefined} data-has-timeline={showTimeline}>
      {timing && !unpaid && <p className={styles.basis}>{timing}.</p>}
      <p data-testid="renter-cancellation-policy-line" className={showTimeline ? styles.summaryHidden : undefined} aria-hidden={showTimeline || undefined}>{policyLine}</p>
    </div>
    {!unpaid && modernTerms && kind === "full_refund" && <fieldset className={styles.options}>
      <legend>Choose a refund or account credit</legend>
      <div className={styles.optionList}>
        <label data-selected={choice === "refund"}>
          <input type="radio" required name={`cancel-choice-${bookingId}`} checked={choice === "refund"} onChange={() => onChoice("refund")} />
          <span className={styles.optionGlyph} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="M4 5v6h6M4 11a8 8 0 1 1 1.8 6.5"/></svg></span>
          <span><strong>Full refund</strong><small>Original payment method. Used account credit is restored.</small></span>
        </label>
        <label data-selected={choice === "credit"}>
          <input type="radio" required name={`cancel-choice-${bookingId}`} checked={choice === "credit"} onChange={() => onChoice("credit")} />
          <span className={styles.optionGlyph} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="m12 3.5 8 4.5-8 4.5L4 8l8-4.5ZM4 12.5l8 4.5 8-4.5M4 17l8 4.5 8-4.5"/></svg></span>
          <span><strong>100% account credit</strong><small>Valid for 365 days.</small></span>
        </label>
      </div>
    </fieldset>}
    {showTimeline && <ol className={styles.timeline} aria-label="Cancellation windows under your signed terms">
      {cancellationWindows(version).map((window, index) => <li key={window.kind} data-window={window.kind} aria-current={window.kind === kind ? "step" : undefined}>
        <span className={styles.number} aria-hidden="true">{index + 1}</span>
        <div className={styles.window}>
          <div className={styles.range}>
            <span className={styles.windowGlyph} aria-hidden="true">{window.kind === "full_refund" ? <svg viewBox="0 0 24 24" fill="none"><rect x="3.5" y="5" width="17" height="16" rx="3"/><path d="M7.5 3.5v3M16.5 3.5v3M4 9.5h16M8 14l2.5 2.5L16 11"/></svg> : window.kind === "store_credit" ? <svg viewBox="0 0 24 24" fill="none"><path d="m12 3 8 4-8 4-8-4 8-4Z"/><path d="m4 12 8 4 8-4M4 17l8 4 8-4"/></svg> : <svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8.5"/><path d="m6 18 12-12"/></svg>}</span>
            <strong>{window.title}</strong>
            {"detail" in window && <span>{window.detail}</span>}
            {window.kind === kind && <span className={styles.activeLabel}>Your window</span>}
          </div>
          <span className={styles.flowArrow} aria-hidden="true">→</span>
          <p>{outcomes[window.kind]}</p>
        </div>
      </li>)}
    </ol>}
    {showTimeline && timing && <div className={styles.bookingWindow} data-testid="renter-cancellation-booking-window">
      <span className={styles.optionGlyph} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><rect x="3.5" y="5" width="17" height="16" rx="3"/><path d="M7.5 3.5v3M16.5 3.5v3M4 9.5h16M8 14l2.5 2.5L16 11"/></svg></span>
      <div><strong>Your booking</strong><p>{timing}</p></div>
    </div>}
    <a className={styles.terms} href={`/legal/cancellation?version=${encodeURIComponent(version)}`} target="_blank" rel="noopener noreferrer">Read full cancellation terms <span aria-hidden="true">↗</span></a>
  </section>;
}
