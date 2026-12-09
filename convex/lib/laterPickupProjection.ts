import { laterPickupBlocked, returnHandoverAddress, type LaterPickupStatus } from "../../shared/rentalHandover";
import { LEO_SUPPORT_PHONE, TRAFALGAR_PICKUP_ADDRESS, TRAFALGAR_PICKUP_INSTRUCTIONS } from "../../shared/pickupLocation";
import { handoverReceiptTotals } from "../../shared/handoverReceipts";
import { verificationPickupInstants } from "../../shared/rentalWindow";
import { verificationValidUntil } from "../../shared/verificationPickupValidity";
import { bookingVerificationProvenance } from "../../shared/renterRentalActionGate";
import { rentalVerificationSourceAllowed } from "./renterRentalActionGate";
import { assertVerificationArchive } from "../verificationArchive";
import { SOURCE_LEVEL_FENCE_READY } from "../../shared/verificationSourceRollout";

export async function laterPickupProjection(ctx: any, booking: any): Promise<LaterPickupStatus> {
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

/** A previous handover can still need return guidance while later collection is gated. */
export function renterHandoverDetails(
  booking: { fulfilment: "pickup" | "delivery"; address?: unknown; deliveryLegs?: unknown },
  authorized: boolean,
  laterPickupStatus: LaterPickupStatus,
) {
  if (!authorized) return null;
  const deliveryAddress = typeof booking.address === "string" ? booking.address : null;
  const pickupBlocked = laterPickupBlocked(laterPickupStatus);
  const usesMeetingPoint = booking.fulfilment === "pickup" || booking.deliveryLegs === "one_way";
  return {
    phone: LEO_SUPPORT_PHONE,
    pickupAddress: pickupBlocked ? null : booking.fulfilment === "delivery" ? deliveryAddress : TRAFALGAR_PICKUP_ADDRESS,
    returnAddress: returnHandoverAddress(booking.fulfilment, booking.deliveryLegs, deliveryAddress, TRAFALGAR_PICKUP_ADDRESS),
    pickupInstructions: !pickupBlocked && usesMeetingPoint ? TRAFALGAR_PICKUP_INSTRUCTIONS : null,
    ...(pickupBlocked && usesMeetingPoint ? { returnInstructions: TRAFALGAR_PICKUP_INSTRUCTIONS } : {}),
    fulfilment: booking.fulfilment,
  };
}
