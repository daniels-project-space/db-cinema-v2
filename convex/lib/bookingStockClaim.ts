import { bookingStockLines, rentalWindow } from "../../shared/rentalWindow";
import { stockTimePrecision } from "./stockWindows";
import { diditApprovalWithinVerificationWindow, verificationValidUntil } from "../../shared/verificationProgress";
import { checkoutLocalStockNeedsReview, hasBookingDiditApproval } from "../../shared/renterRentalActionGate";
import { authorizeCompleteAllocationLines, createBookingAllocationReader, storedBookingComponents } from "./bookingComponentAllocation";
import { checkoutCreditFullyCoversDue, expectedCheckoutPaymentPence, hasCheckoutPaymentProof } from "./cleanCompletedRental";
import { assertSignedSubstitutionEvidence, readAgreementSnapshot } from "../../shared/rentalAgreement";

export function hasStockCheckoutPaymentEvidence(booking:any,paymentIntentId?:string) {
  if(!booking || booking.stripePaymentIntentId && booking.stripePaymentIntentId!==paymentIntentId) return false;
  const expected=expectedCheckoutPaymentPence(booking);
  const zeroPayment=booking.checkoutPaymentStatus==="no_payment_required" && booking.checkoutPaymentAmountPence===0 && expected===0 && !booking.stripePaymentIntentId && !paymentIntentId && booking.checkoutPaymentCurrency?.toLowerCase()==="gbp" && booking.currency?.toLowerCase()==="gbp" && ["unspent","spent"].includes(booking.checkoutCreditState) && checkoutCreditFullyCoversDue(booking);
  return Number.isSafeInteger(expected) && expected>=0 && Number.isSafeInteger(booking.checkoutPaidAt) && booking.checkoutPaidAt>0 && booking.checkoutPaidAt<=Date.now() && (hasCheckoutPaymentProof(booking,expected)||zeroPayment);
}

export function bookingReadyForStockClaim(booking:any,sessionId:string,paymentIntentId?:string) {
  if(!booking || checkoutLocalStockNeedsReview(booking) || !["pending_payment","pending_verification"].includes(booking.status) || booking.cancellationDecision || booking.returnDecision || booking.activeDateStockTransferId || booking.stripeCheckoutSessionId!==sessionId || !hasStockCheckoutPaymentEvidence(booking,paymentIntentId)) return false;
  return booking.verificationProvider!=="didit" || hasBookingDiditApproval(booking) && (verificationValidUntil(booking)??0)>Date.now() &&
    diditApprovalWithinVerificationWindow(booking, booking.idVerificationSource === "reused_didit" ? booking.idVerifiedAt : booking.diditDecisionAt);
}

export async function bookingClaimItems(ctx:any,booking:any) {
  assertSignedSubstitutionEvidence(booking.lineItems, readAgreementSnapshot(booking.agreementSnapshot), booking.retiredLineInstanceIds);
  const precision=await stockTimePrecision(ctx),items:any[]=[],unitIds=new Map<string,string>();
  const allocationReader=createBookingAllocationReader(ctx,booking._id);
  const lines=bookingStockLines(booking) as any[];
  await authorizeCompleteAllocationLines(ctx,booking._id,allocationReader,lines);
  for(const line of lines){
    if(!Number.isSafeInteger(line.qty)||line.qty<1)throw Error("Booking stock quantity needs review.");
    const listing=await ctx.db.get(line.listingId);
    const components = await storedBookingComponents(ctx,line,booking._id,allocationReader) ?? listing?.components;
    if(!components?.length)throw Error("Booking equipment mapping needs review.");
    const window=rentalWindow(line,precision);
    for(const component of components){
      const unit=await ctx.db.get(component.inventoryUnitId),itemId=unit?.rmv2ItemId,quantity=component.qty*line.qty;
      if(typeof itemId!=="string"||!itemId||itemId.length>255||!Number.isSafeInteger(component.qty)||component.qty<1||!Number.isSafeInteger(quantity)||quantity<1||quantity>100||unitIds.has(itemId)&&unitIds.get(itemId)!==String(component.inventoryUnitId))throw Error("Booking manager stock mapping needs review.");
      const mappings=await ctx.db.query("inventory_units").withIndex("by_rmv2ItemId",(query:any)=>query.eq("rmv2ItemId",itemId)).take(2);
      if(mappings.length!==1||String(mappings[0]._id)!==String(component.inventoryUnitId))throw Error("Booking manager stock mapping needs review.");
      unitIds.set(itemId,String(component.inventoryUnitId));
      items.push({itemId,start:window.start,returnAt:window.end,quantity});
    }
  }
  if(!items.length||items.length>64)throw Error("Booking stock allocation needs review.");
  const sorted = items.sort((left,right)=>left.itemId.localeCompare(right.itemId)||left.start-right.start||left.returnAt-right.returnAt||left.quantity-right.quantity);
  if (booking.replacementManagerStockFingerprint !== undefined && booking.replacementManagerStockFingerprint !== JSON.stringify(sorted))
    throw Error("The replacement Manager stock mapping or time window changed. Review the original checkout before proceeding.");
  return sorted;
}
