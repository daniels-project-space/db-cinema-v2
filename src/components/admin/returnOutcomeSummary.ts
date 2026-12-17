type ReturnOutcome = { released: number; refundState?: string; claims?: { status: string }[] };

export function returnInspectionCountLabel(items: number, selected: number) {
  return `${items} individual ${items === 1 ? "item" : "items"} · ${selected} ${selected === 1 ? "condition" : "conditions"} selected`;
}

export function returnClaimLabel(kind: "damage" | "late", lateAmount: number) {
  if (kind === "late") return "Late return claim";
  return lateAmount > 0 ? "Combined damage / loss and late claim" : "Damage / loss claim";
}

export function returnClaimStatusMessage(status: string) {
  if (status === "paid") return "Payment confirmed. Check email history for the assessment and receipt delivery status.";
  if (status === "requires_action") return "The renter’s bank requires an extra approval. No payment is confirmed yet.";
  if (status === "processing" || status === "uncertain") return "Payment status is being checked. No second attempt will be made automatically.";
  if (status === "failed") return "The bank did not complete payment; nothing was taken.";
  if (status === "notice_pending") return "Itemised notice prepared under this rental’s agreed notice period.";
  if (status === "notice_failed") return "The itemised notice failed, so no card attempt was made.";
  return "The return is saved; this claim needs attention before it can proceed.";
}

/** Short return-email state for the admin. Unknown delivery remains actionable
 * without implying that the message reached the renter's inbox. */
export function returnEmailDeliveryStatus(delivery: { status: string; ambiguous?: boolean } | null | undefined): { label: string; state: string } | null {
  if (!delivery) return null;
  if (delivery.status === "sent") return { label: "Email sent", state: "sent" };
  if (delivery.status === "delivery_unknown") return { label: "Email status unknown · check before retrying", state: "delivery_unknown" };
  if (delivery.status === "sending") return { label: "Sending email", state: "sending" };
  if (delivery.status === "suppressed") return { label: "Email not sent · no equipment collected", state: "suppressed" };
  if (delivery.status === "failed" && delivery.ambiguous) return { label: "Email status unclear · check before retrying", state: "ambiguous" };
  if (delivery.status === "failed") return { label: "Email failed · retry queued", state: "failed" };
  return { label: "Email queued", state: "pending" };
}

export function capturedHoldRefundStatus(state: string | undefined) {
  if (state === "awaiting_approval") return "A separate captured hold refund is awaiting Stripe approval. Check the existing refund before taking another action.";
  if (state === "pending") return "A separate captured hold refund is still processing. Check its status before confirming it to the renter.";
  if (state === "failed" || state === "processing" || state === "not_started") {
    return "A separate captured hold refund needs attention. Check its status before taking another action.";
  }
  return null;
}

export function returnOutcomeSummary(outcome: ReturnOutcome, policy: "cash" | "hold" | "saved-card" | "other", format: (amount: number) => string) {
  if (policy === "cash") {
    if (outcome.refundState === "pending") return "The deposit refund is processing. Check its status before promising a payment date.";
    if (outcome.released > 0 && outcome.refundState === "succeeded") return `Stripe confirmed a refund of ${format(outcome.released)} to the original payment method. The bank may take several business days to show it.`;
    if (outcome.released > 0) return `A refund of ${format(outcome.released)} was recorded. Check its provider status before confirming it has reached the renter.`;
    return "No deposit refund is due.";
  }
  if (policy === "hold") return "Return recorded. Check the settlement details for any card authorisation or claim.";
  if (policy === "saved-card") return outcome.claims?.length
    ? "The saved-card claim status is shown below."
    : "No saved-card claim was made.";
  return "Return recorded. Check the settlement details for any security or claim.";
}
