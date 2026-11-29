import { swapTerminalStockReleased } from "./swapStockFence";

/** A timer cannot attest that a checkout, amendment payment or refund closed.
 * Unknown amendment bindings remain occupied for reconciliation. */
export async function reservationPaymentUnresolved(ctx: any, row: any) {
  const booking = row.bookingId ? await ctx.db.get(row.bookingId) : null;
  if (row.source === "site" && !booking) return true;
  if (booking?.status === "pending_payment" && !row.extensionRequestId && row.externalRef === undefined) return true;
  if (booking?.status === "pending_verification" &&
      booking.checkoutPaidAt != null && !row.extensionRequestId && row.externalRef === undefined) return true;
  if (row.extensionRequestId && row.externalRef !== undefined) return true;
  if (row.extensionRequestId) {
    const request = await ctx.db.get(row.extensionRequestId);
    if (!request || request.type !== "extend" || request.bookingId !== row.bookingId) return true;
    return !["applied", "refunded", "expired", "withdrawn", "declined"].includes(request.status);
  }
  if (typeof row.externalRef === "string" && row.externalRef.startsWith("swap:")) {
    let swap;
    try {
      const id = ctx.db.normalizeId("rental_item_swaps", row.externalRef.slice("swap:".length));
      if (!id) return true;
      swap = await ctx.db.get(id);
    }
    catch { return true; }
    if (!swap || swap.bookingId !== row.bookingId || booking?.activeItemSwapId === swap._id) return true;
    if (swap.status === "applied") return true;
    return !await swapTerminalStockReleased(ctx, swap);
  }
  if (typeof row.externalRef === "string" && row.externalRef.startsWith("addition:")) {
    let addition;
    try {
      const id = ctx.db.normalizeId("rental_additions", row.externalRef.slice("addition:".length));
      if (!id) return true;
      addition = await ctx.db.get(id);
    }
    catch { return true; } // Malformed/unknown bindings never attest payment closure.
    if (!addition || addition.bookingId !== row.bookingId) return true;
    return !["applied", "applied_draft", "refunded", "expired"].includes(addition.status);
  }
  return row.externalRef !== undefined;
}
