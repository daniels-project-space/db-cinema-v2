import { handoverReceiptTotals } from "../../shared/handoverReceipts";
import { verificationPickupInstants } from "../../shared/rentalWindow";
import { verificationValidUntil } from "../../shared/verificationPickupValidity";
import { bookingVerificationProvenance } from "../../shared/renterRentalActionGate";
import { rentalVerificationSourceAllowed } from "./renterRentalActionGate";
import { assertVerificationArchive } from "../verificationArchive";
import { SOURCE_LEVEL_FENCE_READY } from "../../shared/verificationSourceRollout";

export async function laterPickupProjection(ctx: any, booking: any): Promise<"ready" | "needs_verification" | "unknown" | null> {
  if (booking.status !== "active") return null;
  if (!Array.isArray(booking.lineItems) || !booking.lineItems.length || !Number.isSafeInteger(booking.pickedUpAt) || booking.pickedUpAt <= 0 || booking.pickedUpAt > Date.now()) return "unknown";
  const pickups = verificationPickupInstants(booking);
  if (!pickups || pickups.length !== booking.lineItems.length) return "unknown";
  const receipts = await ctx.db.query("rental_handover_receipts").withIndex("by_booking", (query: any) => query.eq("bookingId", booking._id)).take(501);
  if (receipts.length > 500 || receipts.some((receipt: any) => !Array.isArray(receipt.items))) return "unknown";
  let totals: Record<string, number>;
  try { totals = handoverReceiptTotals(booking.lineItems, receipts, booking); } catch { return "unknown"; }
  if (!Object.values(totals).some(quantity => quantity > 0)) return "unknown";
  const outstanding = booking.lineItems.flatMap((line: any, index: number) => line.qty > (totals[line.lineInstanceId] ?? 0) ? [pickups[index]] : []);
  if (!outstanding.length) return null;
  const expiresAt = verificationValidUntil(booking);
  if (expiresAt == null || !bookingVerificationProvenance(booking) || !SOURCE_LEVEL_FENCE_READY) return "unknown";
  try {
    if (!await rentalVerificationSourceAllowed(ctx, booking)) return "unknown";
    await assertVerificationArchive(ctx, booking);
  } catch { return "unknown"; }
  return expiresAt <= Date.now() || outstanding.some((pickup: number) => pickup >= expiresAt) ? "needs_verification" : "ready";
}
