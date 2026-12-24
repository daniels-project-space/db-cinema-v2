import { accountForRental } from "./rentalAccount";
import { returnStatementDeliverySnapshot, returnStatementRecipient, suppressUncollectedReturnStatement } from "./returnStatementDelivery";
import { rentalReplyDomain } from "../../shared/businessEmail";

/** Private evidence for one exact Gmail return-statement attempt. */
export type ReturnStatementGmailEvidence = {
  bookingId: any; generation: number; statementSnapshot: string; recipientEmail?: string; replyTo?: string;
  replyDigest: string; textDigest: string; pdfDigest: string; pdfFilename: string; pdfSize: number;
};

/** Recheck the rental, recipient, statement and outbox atomically before a send or reconciliation. */
export async function currentReturnStatementGmail(ctx: any, evidence: ReturnStatementGmailEvidence, reconcile = false) {
  const booking = await ctx.db.get(evidence.bookingId);
  if (!booking?.returnStatement || booking.status !== "returned" || suppressUncollectedReturnStatement(booking, booking.returnStatement)) return null;
  if (reconcile) {
    // Booking retry generations may advance while the same Gmail attempt stays
    // uncertain. They cannot dispatch again: the outbox and Gmail ledger keep
    // the original delivery key fenced. Still require the exact snapshot and
    // outbox below; a sent booking is never rewritten by this path.
    if (!(booking.returnStatementEmailStatus === "sending" || ["failed", "delivery_unknown"].includes(booking.returnStatementEmailStatus ?? "") && booking.returnStatementEmailAmbiguous === true) ||
        !Number.isSafeInteger(booking.returnStatementEmailGeneration) || booking.returnStatementEmailGeneration < evidence.generation) return null;
  } else if (booking.returnStatementEmailStatus !== "sending" || booking.returnStatementEmailGeneration !== evidence.generation) return null;
  const outbound = await ctx.db.query("email_messages").withIndex("by_provider", (q: any) => q.eq("providerId", `return-statement:${booking._id}`)).unique();
  const recipient = (evidence.recipientEmail ?? outbound?.recipient)?.trim().toLowerCase();
  if (!recipient) return null;
  if (!outbound || outbound.bookingId !== booking._id || outbound.direction !== "out" || outbound.transport !== "gmail" ||
      (reconcile ? !["processing", "uncertain"].includes(outbound.state) : outbound.state !== "processing" || (outbound.leaseUntil ?? 0) <= Date.now()) ||
      outbound.recipient !== recipient || booking.returnStatement.customerEmail?.trim().toLowerCase() !== recipient) return null;
  const [thread, account, snapshot] = await Promise.all([ctx.db.get(outbound.threadId), accountForRental(ctx, booking), returnStatementDeliverySnapshot(ctx, booking)]);
  // A prior Gmail send may already have succeeded; blocking the account must
  // not prevent reconciling its receipt, but must fence a new dispatch.
  const currentRecipient = reconcile
    ? account?.email ?? (booking.accountId ? null : booking.guestEmail)
    : returnStatementRecipient(booking, account);
  const domain = rentalReplyDomain(process.env.INBOUND_REPLY_ADDRESS);
  const replyTo = domain && /^[a-f0-9]{24}$/i.test(thread?.replyKey ?? "") ? `gaffer+${thread.replyKey.toLowerCase()}@${domain}` : null;
  const replyBytes = replyTo ? new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(replyTo))) : null;
  const replyDigest = replyBytes && Array.from(replyBytes, byte => byte.toString(16).padStart(2,"0")).join("");
  if (!thread || thread.quarantineReason || thread.bookingId !== booking._id || thread.email !== recipient || !replyTo || (evidence.replyTo !== undefined && replyTo !== evidence.replyTo) || replyDigest !== evidence.replyDigest ||
      currentRecipient?.trim().toLowerCase() !== recipient || snapshot?.snapshot !== evidence.statementSnapshot) return null;
  return { booking, outbound, thread };
}
