"use client";
import { useEffect, useState, type ReactNode } from "react";
import { formatGbp } from "@/lib/pricing";
import { ASSESSMENT_SECURITY_POLICY_VERSION } from "../../../shared/rentalSecurity";
import styles from "./ReturnRentalForm.module.css";
import { returnEmailDeliveryStatus } from "./returnOutcomeSummary";

function currentRefundStatus(state: unknown): string {
  switch (state) {
    case "succeeded": return "Confirmed by Stripe";
    case "pending": return "Processing or awaiting approval";
    case "failed": return "Failed; requires review";
    case "unobserved": return "No matching receipt was found; requires review";
    case "not_due": return "No refund due";
    default: return "Could not confirm; requires review";
  }
}

export function ReturnSettlementReview({ data, busy, enabled, onReview, paymentSummary }: { data: any; busy: boolean; enabled: boolean; onReview: () => void; paymentSummary?: ReactNode }) {
  const [pdf, setPdf] = useState<{ source: string; url: string } | null>(null);
  const source = data?.pdf?.base64;
  const pdfUrl = pdf?.source === source ? pdf?.url ?? "" : "";
  const deliveryStatus = !data?.draft ? returnEmailDeliveryStatus(data?.emailDelivery) : null;
  const reviewInvitationText = data?.reviewInvitation === "disabled" ? "Disabled for this return" :
    data?.reviewInvitation === "already_requested" ? "An earlier request was recorded or attempted. No duplicate will be sent." :
    data?.reviewInvitation === "subject_to_eligibility" ? "Requested once the return and payment checks pass. Usually due 24 hours after return." : null;
  const refundState = data?.statement?.depositRefundState;
  const assessmentPolicy = data?.statement?.securityPolicyVersion === ASSESSMENT_SECURITY_POLICY_VERSION;
  const refundLabel = !data?.draft && data?.refundObservation ? "Cash refund on issued statement" : refundState === "succeeded" && data.financial.depositRefund > 0 ? "Cash refund confirmed by Stripe" : refundState === "pending" ? "Cash refund processing" : refundState === "awaiting_approval" ? "Cash refund awaiting approval" : refundState === "failed" ? "Cash refund needs attention" : data?.financial?.depositRefund === 0 && refundState === "succeeded" ? "No cash refund due" : "Expected cash deposit refund";
  const holdRefund = Number(data?.financial?.holdRefund ?? data?.statement?.holdRefundAmount ?? 0);
  const holdRefundState = data?.financial?.holdRefundState ?? data?.statement?.holdRefundState;
  const holdRefundLabel = data?.draft ? "Captured hold refund to request on confirmation" : data?.refundObservation ? "Captured hold refund on issued statement" : holdRefundState === "succeeded" ? "Captured hold refund confirmed by Stripe" : holdRefundState === "pending" || holdRefundState === "processing" ? "Captured hold refund processing" : holdRefundState === "awaiting_approval" ? "Captured hold refund awaiting Stripe approval" : holdRefundState === "failed" ? "Captured hold refund needs attention" : "Captured hold refund status unavailable";
  const holdRefundRow = holdRefund > 0 && <div data-testid="return-hold-refund"><dt>{holdRefundLabel}</dt><dd>{formatGbp(holdRefund)}</dd></div>;
  const returnTimeLabel = data?.statement?.returnTimeEstimate ? "Scheduled return time estimate" : "Actual return time";
  const returnTimeValue = data?.statement?.actualReturnedAt;
  const returnTimeDate = typeof returnTimeValue === "number" && Number.isSafeInteger(returnTimeValue) && returnTimeValue > 0 ? new Date(returnTimeValue) : null;
  const returnTimeText = returnTimeDate && Number.isFinite(returnTimeDate.getTime()) ? new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" }).format(returnTimeDate) : null;
  useEffect(() => {
    if (!source) { setPdf(null); return; }
    const bytes = Uint8Array.from(atob(source), c => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" })); setPdf({ source, url });
    return () => URL.revokeObjectURL(url);
  }, [source]);
  return <section className={styles.review}>
    <div className={styles.reviewHead}><div><h3>Settlement review</h3><p>Review the amounts, itemised statement and email before confirming.</p></div><button type="button" disabled={!enabled || busy} onClick={onReview}>{busy ? "Preparing statement…" : data ? "Refresh review" : "Review statement & email"}</button></div>
    <div className={styles.settlementColumns}>{paymentSummary}<section className={styles.settlementPreview}><h4>Settlement preview</h4>{data ? <>
      {data.statement && <p data-testid="return-time-provenance"><strong>{returnTimeLabel}:</strong> {returnTimeText ?? "unavailable"} London time</p>}
      {assessmentPolicy ? <>
        <dl className={styles.reviewAmounts}>
          <div><dt>{refundLabel}</dt><dd>{formatGbp(data.financial.depositRefund)}</dd></div>
          <div><dt>Damage/loss assessed</dt><dd>{formatGbp(data.financial.damageAssessed)}</dd></div>
          <div><dt>Deposit retained for this assessment</dt><dd>{formatGbp(data.financial.damageFromDeposit)}</dd></div>
          <div><dt>Remaining damage/loss assessment</dt><dd>{formatGbp(Math.max(0, data.financial.damageAssessed - data.financial.damageFromDeposit))}</dd></div>
          <div><dt>Late time assessed</dt><dd>{formatGbp(data.financial.lateAssessed)}</dd></div>
          {holdRefundRow}
        </dl>
        <p>Collecting any remaining damage, loss or late fee requires itemised notice and separate approval.</p>
      </> : data.financial.savedCardLimit!==undefined?<><dl className={styles.reviewAmounts}>{refundState && <div><dt>{refundLabel}</dt><dd>{formatGbp(data.financial.depositRefund)}</dd></div>}<div><dt>Damage/loss assessed</dt><dd>{formatGbp(data.financial.damageAssessed)}</dd></div><div><dt>Late time assessed</dt><dd>{formatGbp(data.financial.lateAssessed)}</dd></div><div><dt>Combined saved-card collection limit</dt><dd>{formatGbp(data.financial.savedCardLimit)}</dd></div>{holdRefundRow}</dl><p>{data.financial.immediateClaim ? "Only a claim you select is sent with its evidence and reason. We use the remaining saved-card allowance first. Any documented excess is invoiced separately, due 7 days after issue. If a card attempt is needed but fails or is uncertain, excess invoicing pauses until reconciliation. No unclaimed amount is charged." : "An itemised claim follows this rental’s agreed notice and dispute period. Amounts above the limit need separate payment agreement. No unclaimed amount is charged."}</p></>:<><dl className={styles.reviewAmounts}>
        <div><dt>{refundLabel}</dt><dd>{formatGbp(data.financial.depositRefund)}</dd></div>
        <div><dt>Authorisation release in this step · not a cash refund</dt><dd>{formatGbp(data.financial.holdRelease)}</dd></div>
        {holdRefundRow}
        <div><dt>Damage from card hold</dt><dd>{formatGbp(data.financial.damageFromHold)}</dd></div>
        <div><dt>Damage from cash deposit</dt><dd>{formatGbp(data.financial.damageFromDeposit)}</dd></div>
        <div><dt>Separate late rental assessed · not yet collected</dt><dd>{formatGbp(data.financial.lateAssessed)}</dd></div>
        {data.financial.lateWaived > 0 && <div><dt>Late rental waived</dt><dd>{formatGbp(data.financial.lateWaived)}</dd></div>}
      </dl></>}
      {data.financial.holdRetainedForLate > 0 && <p>{formatGbp(data.financial.holdRetainedForLate)} remains authorised for the separate late-rental notice and dispute process. It is not charged now.</p>}
      {!data.draft && data.refundObservation && <section aria-label="Current provider refund status" data-testid="return-current-refund-status"><h5>Current provider refund status</h5><p>The issued statement above is unchanged. This check reads provider records and does not issue a refund.</p>{data.refundObservation.stale ? <p role="status">The rental changed during the check. Refresh the review before relying on this status.</p> : <dl><div><dt>Cash deposit</dt><dd>{currentRefundStatus(data.refundObservation.cash?.state)}</dd></div><div><dt>Captured card hold</dt><dd>{currentRefundStatus(data.refundObservation.capturedHold?.state)}</dd></div></dl>}</section>}
      <p>{data.draft ? assessmentPolicy ? "Draft only. Previewing sends no email and moves no money." : "Draft only. Current card balances are checked again at confirmation; previewing sends no email and moves no money." : "This is the issued return statement. Check the refund and claim status for settlement updates."}</p>
    </> : <p>Complete the inspection to prepare the review. Editing any return decision requires a fresh review.</p>}</section></div>
    {data && <div className={styles.previewCards}><section><h4>Return statement</h4><p>{data.draft ? "Draft settlement statement" : "Issued settlement statement"}</p>{pdfUrl && <a href={pdfUrl} target="_blank" rel="noopener noreferrer">View {data.draft ? "draft " : ""}return statement PDF ↗</a>}</section><section><h4>Renter email</h4><p className={styles.emailRecipient}>To: {data.email.to || "email address unavailable"}</p><p>Subject: {data.email.subject}</p>{deliveryStatus && <p role="status" aria-live="polite" className={styles.emailDelivery} data-state={deliveryStatus.state}>{deliveryStatus.label}</p>}<details><summary>View renter email preview</summary><iframe title="Return statement email preview" sandbox="" srcDoc={`<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;padding:16px;background:#18191c;color:#f1efec;font:14px/1.6 Arial,sans-serif">${data.email.html}</body></html>`}/></details></section>{reviewInvitationText && <section><h4>Review invitation</h4><p>{reviewInvitationText}</p></section>}</div>}
  </section>;
}
