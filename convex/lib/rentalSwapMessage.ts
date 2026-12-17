import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { listingRentalImages } from "./catalogImages";
import { rentalItemDateFingerprint } from "./rentalEmailQueue";
import { rentalVerificationSourceAllowed } from "./renterRentalActionGate";

export async function confirmedRentalSwapMessage(ctx: QueryCtx, booking: Doc<"bookings"> | null, message: Doc<"messages">) {
  if (message.sender !== "system" || message.meta?.kind !== "rental_item_swap_confirmed") return null;
  if (!booking || message.bookingId !== booking._id || !["confirmed", "active"].includes(booking.status) ||
      booking.cancellationDecision || booking.returnDecision || booking.returnedAt || booking.activeDateStockTransferId ||
      message.meta.kitFingerprint !== rentalItemDateFingerprint(booking)) return { current: false as const };
  const id = typeof message.meta.swapId === "string" ? ctx.db.normalizeId("rental_item_swaps", message.meta.swapId) : null;
  const swap = id ? await ctx.db.get(id) : null;
  if (!swap || swap.bookingId !== booking._id || swap.accountId !== message.accountId ||
      !["applied", "refund_pending"].includes(swap.status) ||
      (booking.activeItemSwapId && (swap.status === "applied" || booking.activeItemSwapId !== swap._id)) ||
      !await rentalVerificationSourceAllowed(ctx, booking)) return { current: false as const };
  const receipt = await ctx.db.query("swap_stock_applied_receipts").withIndex("by_swap", q => q.eq("swapId", swap._id)).unique();
  if (!receipt || receipt.bookingId !== booking._id || receipt.deliveryState !== "acknowledged" || receipt.stockRisk === true ||
      typeof receipt.confirmationSentAt !== "number" || !Number.isSafeInteger(receipt.confirmationSentAt) ||
      receipt.confirmationSentAt <= 0 || receipt.confirmationSentAt > Date.now() ||
      receipt.confirmationSentAt !== message.meta.confirmationSentAt) return { current: false as const };

  const changes = swap.changes?.length ? swap.changes : [{
    oldListingId: swap.oldListingId, newListingId: swap.newListingId, oldLine: swap.oldLine, newLine: swap.newLine, action: "replace",
  }];
  const items = await Promise.all(changes.slice(0, 6).map(async change => {
    const removed = change.action === "remove";
    const listing = await ctx.db.get(removed ? change.oldListingId : change.newListingId);
    return {
      oldTitle: String(change.oldLine?.title ?? "Original equipment"),
      title: listing?.title ?? String((removed ? change.oldLine : change.newLine)?.title ?? "Rental equipment"),
      qty: Number.isSafeInteger(change.oldLine?.qty) && change.oldLine.qty > 0 ? Number(change.oldLine.qty) : null,
      removed,
      imageSources: listingRentalImages(listing).slice(0, 3),
    };
  }));
  return { current: true as const, refundPending: swap.status === "refund_pending", count: changes.length, items };
}
