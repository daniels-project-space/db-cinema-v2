import { rentalVerificationSourceAllowed } from "./renterRentalActionGate";
import { verificationSourceReady } from "./verificationSourceFence";

export async function verificationDocumentProjection(ctx: any, booking: any) {
  const sourceAllowed = await rentalVerificationSourceAllowed(ctx, booking);
  const reuseSourceVerified = booking.idVerificationSource === "reused_didit" && !!booking.verificationReusedFrom && await verificationSourceReady(ctx, booking);
  const checksCurrent = sourceAllowed && booking.diditProviderPendingRevision == null &&
    (!(booking.idVerificationSource === "reused_didit" || booking.verificationReusedFrom) || reuseSourceVerified);
  return { sourceAllowed, reuseSourceVerified, checksCurrent,
    pendingRevision: booking.diditProviderPendingRevision ?? (sourceAllowed && checksCurrent ? null : 0),
    checks: checksCurrent ? booking.verificationChecks ?? null : null };
}
