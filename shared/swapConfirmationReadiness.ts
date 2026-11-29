import { renterRentalActionReady } from "./renterRentalActionGate";
import { verificationExpired } from "./verificationProgress";

export function swapConfirmationReady(booking: any, now = Date.now()) {
  return booking?.status === "confirmed" && renterRentalActionReady(booking) && !verificationExpired(booking, now);
}
