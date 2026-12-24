import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { confirmedRentalRefundPence } from "./rentalPaymentPlan";
import { hasBookingDiditApproval, hasValidPaidCheckoutTimestamp } from "../../shared/renterRentalActionGate";
import { diditApprovalWithinVerificationWindow, hasValidVerificationLateOverride, verificationDeadlinePassed } from "../../shared/verificationProgress";
import { capturedHoldRefundProjection, depositRefundProjection } from "../../shared/depositRefundStatus";

/** A blocked renter must not receive a newly dispatched automated statement. */
export function returnStatementRecipient(booking: any, account: any): string | null {
  if (account?.blockedAt != null) return null;
  return account?.email ?? (booking.accountId ? null : booking.guestEmail ?? null);
}

export async function returnStatementDeliverySnapshot(ctx: Pick<QueryCtx, "db">, booking: Doc<"bookings">) {
  const savedStatement = booking.returnStatement;
  if (!savedStatement) return null;
  const rentalRefunded = savedStatement.rentalRefunded ?? confirmedRentalRefundPence(
    await ctx.db.query("rental_refunds").withIndex("by_booking", q => q.eq("bookingId", booking._id)).collect(),
  ) / 100;
  const statement = { ...savedStatement, rentalRefunded };
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(statement))));
  const snapshot = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
  return { statement, snapshot };
}

/** Keep the return record available while suppressing routine email for a paid no-show. */
export function suppressUncollectedReturnStatement(booking: any, statement: any, now = Date.now()): boolean {
  return booking.status === "returned" && booking.verificationProvider === "didit" && booking.pickedUpAt == null &&
    hasValidPaidCheckoutTimestamp(booking, now) && verificationDeadlinePassed(booking, now) &&
    !hasValidVerificationLateOverride(booking, now) &&
    !(hasBookingDiditApproval(booking, now) && diditApprovalWithinVerificationWindow(booking, booking.idVerifiedAt, now)) &&
    [booking.depositAmount, booking.depositHoldAmount, booking.depositRefundAmount, booking.depositKept,
      booking.depositHoldCapturedForDamage, booking.returnDecision?.damageKept,
      statement.rentalRefunded, statement.securityRefunded, statement.damageTotal,
      statement.damageFromHold, statement.damageAssessed, statement.lateAssessed]
      .every(amount => amount == null || amount === 0) &&
    !booking.stripeDepositIntentId && !booking.depositHoldRenewalIntentId &&
    !(booking.depositHoldPreviousIntentIds ?? []).some(Boolean);
}

export function isCurrentReturnStatementMessage(booking: Doc<"bookings"> | null, message: Doc<"messages">, now: number) {
  const issuedAt = issuedRentalReturnStatement(booking, now)?.issuedAt;
  if (!booking || message.bookingId !== booking._id || issuedAt === undefined || message.meta?.issuedAt !== issuedAt) return false;
  return (message.sender === "bot" && message.meta.kind === "gaffer_return_statement") ||
    (message.sender === "system" && message.meta.kind === "return_statement_ready" && booking.returnStatementEmailStatus !== "suppressed");
}

export function issuedRentalReturnStatement(booking: Doc<"bookings"> | null, now = Date.now()) {
  const statement = booking?.returnStatement;
  return booking?.status === "returned" && statement && Number.isSafeInteger(statement.issuedAt) &&
    statement.issuedAt > 0 && statement.issuedAt <= now ? statement : null;
}

export function currentSecurityRefundMessage(booking: Doc<"bookings"> | null, message: Doc<"messages">, now: number) {
  if (booking?.status !== "returned" || booking._id !== message.bookingId || message.sender !== "system" || message.meta?.kind !== "security_refund_confirmed") return null;
  const { returnStatement: statement, returnDecision: decision } = booking;
  const { source, amountPence, returnStartedAt } = message.meta;
  if (!statement || !decision || !Number.isSafeInteger(decision.startedAt) || decision.startedAt <= 0 || decision.startedAt > now ||
      decision.startedAt !== returnStartedAt || !Number.isSafeInteger(amountPence) || amountPence <= 0 ||
      (source !== "captured_hold" && source !== "deposit")) return null;
  const captured = source === "captured_hold";
  const statementStatus = captured ? statement.holdRefundState : statement.depositRefundState;
  const statementAmount = captured ? statement.holdRefundAmount : statement.securityRefundedConfirmed;
  if (statementStatus !== "succeeded" || statementAmount !== amountPence / 100) return null;
  try {
    const projection = captured ? capturedHoldRefundProjection(booking) : depositRefundProjection(booking);
    if (projection.state !== "succeeded" || projection.amount !== amountPence / 100) return null;
  } catch {
    return null;
  }
  return { source: source as "deposit" | "captured_hold", amountPence: amountPence as number };
}
