export async function gafferPendingExtension(ctx: any, bookingId: any, accountId: any) {
  const rows = (await Promise.all(["pending", "approved", "awaiting_payment", "refund_pending"].map(status =>
    ctx.db.query("booking_change_requests").withIndex("by_booking_type_status", (query: any) => query.eq("bookingId", bookingId).eq("type", "extend").eq("status", status)).take(2),
  ))).flat();
  if (rows.length > 1 || rows.some((row: any) => row.accountId !== accountId)) return { _id: "ambiguous", status: "unknown", ambiguous: true };
  return rows[0] ?? null;
}
