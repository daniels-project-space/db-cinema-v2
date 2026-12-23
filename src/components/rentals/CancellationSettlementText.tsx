import { formatGbp } from "@/lib/pricing";
import { ChatAperture } from "./ChatAperture";
import styles from "./CancellationSettlementText.module.css";

type SettlementAmounts = {
  refundPence: number;
  refundBreakdown?: { rentalRefundPence: number; securityRefundPence: number };
  creditPence: number | null;
  creditOffsetPence?: number;
  creditNeedsChecking?: boolean;
};

type CancellationProgress = {
  status: string;
  settlement?: SettlementAmounts & { unpaid: boolean };
  settledBooking?: SettlementAmounts & {
    refundState: "none" | "sent" | "approval" | "review" | "processing";
    holdState: "released" | "review" | "processing";
  };
};

const refundDescriptions = {
  none: "",
  sent: "refunded to your original payment method.",
  approval: "card refund awaiting approval.",
  review: "card refund needs review.",
  processing: "card refund processing.",
};

export function CancellationSettlementText({ progress }: { progress: CancellationProgress }) {
  const settlement = progress.settlement ?? progress.settledBooking;
  if (!settlement) return progress.status === "attention"
    ? "The team is reviewing your cancellation."
    : "Your cancellation is processing. We’ll confirm when it’s complete.";
  if (progress.settlement?.unpaid) return "Unpaid checkout cancelled.";
  const pending = progress.settledBooking;
  const breakdown = settlement.refundBreakdown;
  return <section className={styles.card} aria-label="Cancellation settlement">
    <div className={styles.header}>
      <span className={styles.art} aria-hidden="true"><ChatAperture small /></span>
      <div><div className={styles.eyebrow}>Cancellation receipt</div>
        <h3 className={styles.title}>{pending ? "Rental cancelled." : "Cancellation complete."}</h3>
      </div>
    </div>
    <div className={styles.details} data-testid="cancellation-receipt-breakdown">
      {settlement.refundPence > 0 && <div className={`${styles.row} ${styles.primary}`}><span><strong className={styles.amount}>{formatGbp(settlement.refundPence / 100)}</strong> {refundDescriptions[pending?.refundState ?? "sent"]}</span></div>}
      {breakdown && <div className={styles.split}>
        <div className={styles.splitCell}>Rental refund <strong>{formatGbp(breakdown.rentalRefundPence / 100)}</strong></div>
        <div className={styles.splitCell}>Refundable security <strong>{formatGbp(breakdown.securityRefundPence / 100)}</strong></div>
      </div>}
      {!!settlement.creditPence && <div className={styles.row}><span><strong className={styles.amount}>{formatGbp(settlement.creditPence / 100)}</strong> account credit issued.</span></div>}
      {!!settlement.creditOffsetPence && <div className={styles.row}><span><strong className={styles.amount}>{formatGbp(settlement.creditOffsetPence / 100)}</strong> applied to a previous membership credit reversal.</span></div>}
      {(settlement.creditPence === null || settlement.creditNeedsChecking) && <div className={styles.row}>Some account credit details need checking.</div>}
      {!settlement.refundPence && settlement.creditPence === 0 && !settlement.creditOffsetPence && <div className={styles.row}>No refund or account credit was issued.</div>}
      {pending?.holdState === "processing" && <div className={styles.row}>Card hold release is processing.</div>}
      {pending?.holdState === "review" && <div className={styles.row}>Card hold release needs review.</div>}
    </div>
  </section>;
}
