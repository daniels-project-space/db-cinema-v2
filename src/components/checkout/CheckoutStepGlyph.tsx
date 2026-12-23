import styles from "./CheckoutStepGlyph.module.css";

/** Decorative motion for the active checkout step. */
export function CheckoutStepGlyph({ step, active }: { step: string; active: boolean }) {
  return (
    <svg
      data-testid={`checkout-step-glyph-${step}`}
      className={`${styles.glyph} ${active ? styles.active : ""}`}
      viewBox="0 0 40 40"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.45"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <circle className={styles.frame} cx="20" cy="20" r="17" />
      <g className={styles.orbit}>
        <path d="M20 3a17 17 0 0 1 11.7 4.7M37 20a17 17 0 0 1-4.9 12M20 37a17 17 0 0 1-12-5M3 20A17 17 0 0 1 7.7 8.3" />
        <circle cx="20" cy="3" r="1.5" fill="currentColor" stroke="none" />
      </g>
      {step === "01" ? (
        <g>
          <circle cx="20" cy="15" r="4" />
          <path d="M11.5 28c.9-4.4 4.1-7 8.5-7s7.6 2.6 8.5 7" />
          <path className={styles.trace} d="M11.5 28c.9-4.4 4.1-7 8.5-7s7.6 2.6 8.5 7" />
        </g>
      ) : step === "02" ? (
        <g>
          <path d="M9 15h13v9H9zM22 18h4l4 4v2h-8" />
          <circle cx="14" cy="25" r="2" /><circle cx="26" cy="25" r="2" />
          <path className={styles.route} d="M10 12h10" strokeDasharray="2 3" />
        </g>
      ) : (
        <g>
          <path d="M13 9h11l5 5v17H13zM24 9v6h5M16 19h8" />
          <path d="m16 25 3 3 6-7" />
          <path className={styles.trace} d="m16 25 3 3 6-7" />
        </g>
      )}
    </svg>
  );
}
