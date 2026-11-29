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
  return !SOURCE_LEVEL_FENCE_READY||await verificationSourceReady(ctx,booking);
}
export async function assertRenterRentalActionReadyWithSource(ctx:any,booking:any):Promise<void>{
  if(!await renterRentalActionReadyWithSource(ctx,booking))throw Error("Rental changes are available after payment and Didit verification are complete.");
}
