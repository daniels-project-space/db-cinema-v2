import type { ReactNode } from "react";
import { ChatAperture } from "./ChatAperture";
import styles from "./RentalChangeMessageCard.module.css";

const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const money = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });

const refundCopy = {
  processing: { title: "Refund processing", badge: "With payment provider", description: "We’ll update you when the payment provider confirms the refund." },
  provider_confirmed: { title: "Refund confirmed", badge: "Confirmed by provider", description: "Your bank may take time to show the refund." },
  failed: { title: "Refund failed", badge: "Team checking", description: "The team is checking what happened with this refund." },
  needs_review: { title: "Refund needs review", badge: "Team checking", description: "The team is checking the payment provider’s latest update." },
} as const;

type RefundStatus = keyof typeof refundCopy;
type HandoverChange = { title: string; qty: number; date: string; fromTime?: string; toTime: string };
type Outcome =
  | { kind: "handover"; leg: "pickup" | "return"; changes: HandoverChange[]; changeCount: number }
  | { kind: "refund"; status: RefundStatus; amountPence: number; settledAmountPence?: number };
type Decision = { kind: "decision"; request: "handover" | "refund"; status: "approved" | "declined" | "closed" };

export function rentalChangeMessageOutcome(metadata: unknown): Outcome | null {
  if (!metadata || typeof metadata !== "object") return null;
  const meta = metadata as Record<string, unknown>;
  if (meta.kind === "rental_refund_status" && typeof meta.status === "string" && Object.hasOwn(refundCopy, meta.status) &&
      typeof meta.amountPence === "number" && Number.isSafeInteger(meta.amountPence) && meta.amountPence > 0) {
    const settledAmountPence = typeof meta.settledAmountPence === "number" && Number.isSafeInteger(meta.settledAmountPence) &&
      meta.settledAmountPence > 0 && meta.settledAmountPence < meta.amountPence ? meta.settledAmountPence : undefined;
    return { kind: "refund", status: meta.status as RefundStatus, amountPence: meta.amountPence, settledAmountPence };
  }
  if (meta.kind !== "rental_handover_applied" || (meta.leg !== "pickup" && meta.leg !== "return") ||
      !Array.isArray(meta.changes) || meta.changes.length < 1 || meta.changes.length > 12) return null;
  const changes = [];
  for (const item of meta.changes) {
    if (!item || typeof item !== "object" || typeof item.title !== "string" || !item.title.trim() ||
        !Number.isSafeInteger(item.qty) || item.qty <= 0 ||
        typeof item.date !== "string" || !isoDate.test(item.date) ||
        typeof item.toTime !== "string" || !clock.test(item.toTime)) return null;
    const date = new Date(`${item.date}T00:00:00.000Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== item.date) return null;
    const fromTime = typeof item.fromTime === "string" && clock.test(item.fromTime) ? item.fromTime : undefined;
    changes.push({ title: item.title, qty: item.qty, date: item.date, fromTime, toTime: item.toTime });
  }
  const changeCount = typeof meta.changeCount === "number" && Number.isSafeInteger(meta.changeCount) &&
    meta.changeCount >= changes.length ? meta.changeCount : changes.length;
  return { kind: "handover", leg: meta.leg, changes, changeCount };
}

function decisionCopy(message: Decision) {
  const refund = message.request === "refund";
  if (message.status === "closed") return { title: refund ? "Refund request closed" : "Time change request closed", badge: "Closed", description: refund ? "The team closed this request. No refund was issued from it." : "The team closed this request. Your rental times are unchanged." };
  if (message.status === "declined") return { title: refund ? "Refund request declined" : "Time change request declined", badge: "Declined", description: refund ? "No refund was issued from this request." : "Your rental times are unchanged." };
  return refund ? { title: "Refund review", badge: "Follow-up only", description: "The team approved a follow-up. Any refund will be confirmed separately." }
    : { title: "Time change request", badge: "Approved for arrangement", description: "Keep your original time until the team confirms the update." };
}

export function RentalChangeMessageCard({ message, detail }: { message: Outcome | Decision; detail: ReactNode }) {
  const applied = message.kind === "handover";
  const refund = message.kind === "refund";
  const positive = applied || (refund && message.status === "provider_confirmed");
  const needsAttention = (message.kind === "decision" && message.status !== "approved") ||
    (refund && (message.status === "failed" || message.status === "needs_review"));
  const copy = applied
    ? { title: message.leg === "pickup" ? "Pickup time changed" : "Return time changed", badge: "Applied", description: "Times are shown in London time." }
    : refund ? refundCopy[message.status] : decisionCopy(message);
  const eyebrow = refund ? "Rental refund" : applied ? "Rental change" : "Request update";

  return <section data-testid="rental-change-message-card" data-outcome={applied ? "applied-handover" : message.status} data-tone={positive ? "success" : needsAttention ? "attention" : "neutral"} aria-label={copy.title} className={styles.card}>
    <header className={styles.header}>
      <div className={styles.heading}>
        <p>{eyebrow}</p>
        <h4>{copy.title}</h4>
        <span className={styles.status}>{copy.badge}</span>
      </div>
      <div className={styles.aperture} aria-hidden="true"><ChatAperture /></div>
    </header>
    {applied && <>
      <ul className={styles.changes} aria-label="Updated rental items">
        {message.changes.map((change, index) => <li key={index}>
          <div className={styles.item}><strong>{change.qty}× {change.title}</strong><time dateTime={change.date}>{dateFormat.format(new Date(`${change.date}T00:00:00.000Z`))}</time></div>
          <div className={styles.times}>
            <span className={styles.original}>Original <strong>{change.fromTime ?? "To be confirmed"}</strong></span>
            <span aria-hidden="true" className={styles.arrow}>→</span>
            <span className={styles.updated}>Updated <strong>{change.toTime}</strong></span>
          </div>
        </li>)}
      </ul>
      {message.changeCount > message.changes.length && <p className={styles.description}>View the full update for all {message.changeCount} items.</p>}
    </>}
    {refund && <div className={styles.amounts}>
      <p className={styles.amount}><span>{message.status === "provider_confirmed" ? "Refund amount" : "Refund total"}</span><strong>{money.format(message.amountPence / 100)}</strong></p>
      {message.settledAmountPence != null && message.status !== "provider_confirmed" && <p className={styles.amount}><span>Confirmed so far</span><strong>{money.format(message.settledAmountPence / 100)}</strong></p>}
    </div>}
    <p className={styles.description}>{copy.description}</p>
    {detail && <details className={styles.details}><summary>Read full update</summary><div>{detail}</div></details>}
  </section>;
}
