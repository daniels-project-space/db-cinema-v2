export async function legacyInvoiceCanUseCurrentBooking(ctx: any, booking: any) {
  if (booking.invoiceSnapshot) return true;
  if (booking.deliveryQuoteId || booking.extensionCharges?.length || booking.priceAdjustmentCharges?.length || booking.removedItems?.length) return false;
  const tables = ["rental_additions", "rental_item_swaps", "rental_delivery_quotes", "booking_change_requests"];
  for (const table of tables) {
    const rows = await ctx.db.query(table).withIndex("by_booking", (index: any) => index.eq("bookingId", booking._id)).take(101);
    if (rows.length > 100) return false;
    if (rows.some((row: any) => table === "rental_additions" ? ["applied", "applied_draft"].includes(row.status) : table === "rental_item_swaps" ? row.status === "applied" || !!row.stockAppliedAt : table === "rental_delivery_quotes" ? row.status === "paid" : ["approved", "applied"].includes(row.status))) return false;
  }
  return true;
}
