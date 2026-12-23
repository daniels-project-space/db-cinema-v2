export { assertRenterRentalActionReady, bookingVerificationProvenance, hasBookingDiditApproval, renterHandoverDetailsReady, renterRentalActionReady } from "../../shared/renterRentalActionGate";
import { renterRentalActionReady } from "../../shared/renterRentalActionGate";
import { SOURCE_LEVEL_FENCE_READY } from "../../shared/verificationSourceRollout";
import { verificationSourceReady } from "./verificationSourceFence";

export async function renterRentalActionReadyWithSource(ctx:any,booking:any):Promise<boolean>{
  return renterRentalActionReady(booking)&&await rentalVerificationSourceAllowed(ctx,booking);
}
export function activeReturnTimeRequestReady(booking:any):boolean{
  return booking?.status === "active" && renterRentalActionReady(booking);
}
export async function rentalVerificationSourceAllowed(ctx:any,booking:any):Promise<boolean>{
  // The broader source rollout remains gated, but an explicitly reused
  // approval must never rely on a missing, changed or contradictory source.
  // Direct/legacy non-reuse paths retain their existing default behavior.
  if (!SOURCE_LEVEL_FENCE_READY && !booking?.verificationReusedFrom && booking?.idVerificationSource !== "reused_didit") return true;
  return await verificationSourceReady(ctx,booking);
}
export async function assertRenterRentalActionReadyWithSource(ctx:any,booking:any):Promise<void>{
  if(!await renterRentalActionReadyWithSource(ctx,booking))throw Error("Rental changes are available after payment and Didit verification are complete.");
}
