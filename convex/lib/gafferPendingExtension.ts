import { confirmedPaidExtensionReceipt } from "./extensionSettlementReceipt";

// Only an exact, uniquely matched form-submission message establishes that a
// pending clock was actually proposed by this renter. Admin offers and legacy
// records without this provenance stay redacted.
async function renterProposal(ctx: any, row: any, bookingId: any, accountId: any) {
  if (!row || row.status !== "pending" || row.adminLateTerms || row.ambiguous ||
      row.bookingId !== bookingId || row.accountId !== accountId ||
      typeof row.requestedReturnTime !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(row.requestedReturnTime)) return null;
  const messages = await ctx.db.query("messages").withIndex("by_booking_sender_kind_request", (q: any) =>
    q.eq("bookingId", bookingId).eq("sender", "renter").eq("meta.kind", "extension_request").eq("meta.requestId", row._id)).take(2);
  if (messages.length !== 1) return null;
  const [message] = messages;
  if (message.accountId !== accountId || message.bookingId !== bookingId || message.sender !== "renter" ||
      message.meta?.kind !== "extension_request" || message.meta?.requestId !== row._id ||
      message.meta?.returnTime !== row.requestedReturnTime) return null;
  return { messageId: message._id, time: row.requestedReturnTime };
}

export async function gafferPendingExtension(ctx: any, bookingId: any, accountId: any) {
  const rows = (await Promise.all(["pending", "approved", "awaiting_payment", "refund_pending"].map(status =>
    ctx.db.query("booking_change_requests").withIndex("by_booking_type_status", (query: any) => query.eq("bookingId", bookingId).eq("type", "extend").eq("status", status)).take(2),
  ))).flat();
  if (rows.length > 1 || rows.some((row: any) => row.accountId !== accountId)) return { _id: "ambiguous", status: "unknown", ambiguous: true };
  const [lastApplied, booking] = await Promise.all([
    ctx.db.query("booking_change_requests").withIndex("by_booking_type_status", (query: any) =>
      query.eq("bookingId", bookingId).eq("type", "extend").eq("status", "applied")).order("desc").first(),
    ctx.db.get(bookingId),
  ]);
  if (booking && lastApplied?.accountId === accountId && lastApplied.settlementKind === "stripe") {
    if (!await confirmedPaidExtensionReceipt(ctx, booking, lastApplied)) {
      return { ...lastApplied, status: "settlement_review", paymentReviewRequired: true };
    }
    if (!rows.length) return { ...lastApplied, paymentReviewRequired: false };
  }
  const row = rows[0] ?? null;
  if (!row) return null;
  return { ...row, renterProposal: await renterProposal(ctx, row, bookingId, accountId) };
}
