import { assertRentalCreditReservationIntegrity } from "./rentalCreditReservationIntegrity";
import { assertRentalCreditReservationOwner } from "./rentalCreditFunding";

/** Consume a draft replacement's operation reservation after the booking's
 * combined frozen checkout allocation has been debited exactly once. */
export async function settleDraftCheckoutCreditReservation(ctx:any,booking:any,now=Date.now()){
  const marker=booking?.draftCreditSettlement;
  if(!marker)return;
  if(marker.version!==1||!marker.additionId||!marker.reservationId||!Number.isSafeInteger(marker.amountTotalPence)||marker.amountTotalPence<0||!Number.isSafeInteger(marker.creditAppliedPence)||marker.creditAppliedPence<=0||!marker.sessionId||booking.stripeCheckoutSessionId!==marker.sessionId||booking.checkoutExpectedAmountPence!==marker.amountTotalPence||booking.checkoutPaymentAmountPence!==marker.amountTotalPence||booking.checkoutPaymentStatus!=="paid"&&booking.checkoutPaymentStatus!=="no_payment_required"||booking.checkoutPaymentStatus==="paid"&&booking.stripePaymentIntentId!==marker.paymentIntentId||booking.checkoutPaymentStatus==="no_payment_required"&&(booking.stripePaymentIntentId||marker.paymentIntentId))throw Error("The replacement checkout credit receipt needs reconciliation.");
  const reservation=await ctx.db.get(marker.reservationId),addition=await ctx.db.get(marker.additionId);
  if(!reservation||!addition||String(addition.bookingId)!==String(booking._id)||addition.status!=="applied_draft"||!addition.draftReplacement||addition.creditOptIn!==true||addition.creditReservationId!==reservation._id||addition.creditAppliedPence!==marker.creditAppliedPence||addition.sessionId!==marker.sessionId||addition.paymentIntentId!==marker.paymentIntentId||addition.draftPaymentReceipt?.sessionId!==marker.sessionId||addition.draftPaymentReceipt?.amountTotalPence!==marker.amountTotalPence||addition.draftPaymentReceipt?.paymentIntentId!==marker.paymentIntentId||reservation.operationType!=="addition"||reservation.operationId!==String(addition._id)||reservation.bookingId!==booking._id||reservation.accountId!==booking.accountId||reservation.amountPence!==marker.creditAppliedPence||reservation.checkoutFundingBookingId!==booking._id)throw Error("The replacement credit reservation no longer matches the paid checkout.");
  assertRentalCreditReservationIntegrity(reservation);
  await assertRentalCreditReservationOwner(ctx,reservation);
  if(!Array.isArray(booking.lineItems)||!booking.lineItems.length||!Array.isArray(booking.checkoutLineFunding)||booking.checkoutLineFunding.length!==booking.lineItems.length)throw Error("The replacement line credit allocation needs reconciliation.");
  const lineIndex=booking.lineItems.length-1,line=booking.lineItems[lineIndex],funding=booking.checkoutLineFunding[lineIndex];
  if(!line||!funding||String(line.listingId)!==String(addition.listingId)||line.start!==addition.start||line.end!==addition.end||line.qty!==addition.qty||String(funding.listingId)!==String(addition.listingId)||funding.start!==addition.start||funding.end!==addition.end||funding.qty!==addition.qty||Math.round((funding.accountCredit??0)*100)!==reservation.amountPence)throw Error("The replacement line credit allocation needs reconciliation.");
  const actual=new Map<string,number>(),expected=new Map<string,number>();
  for(const row of booking.checkoutLineCreditSources??[])if(row.lineIndex===lineIndex){const key=`${String(row.creditId)}:${row.kind}`,amount=Math.round(row.amount*100);if(!Number.isSafeInteger(amount)||amount<=0)throw Error("The replacement credit source needs reconciliation.");actual.set(key,(actual.get(key)??0)+amount);}
  for(const row of reservation.allocations){const key=`${String(row.creditId)}:${row.kind}`;expected.set(key,(expected.get(key)??0)+row.amountPence);}
  if(JSON.stringify([...actual].sort(([a],[b])=>a.localeCompare(b)))!==JSON.stringify([...expected].sort(([a],[b])=>a.localeCompare(b))))throw Error("The replacement credit sources do not match the added item.");
  if(marker.state==="spent"){
    if(reservation.state!=="consumed"||booking.status!=="confirmed"||!booking.paidConfirmedAt||booking.checkoutCreditState!=="spent"||!Number.isSafeInteger(marker.settledAt)||marker.settledAt<=0)throw Error("The settled replacement credit is missing its consumed marker.");
    return;
  }
  if(marker.state!=="reserved"||booking.checkoutCreditState!=null&&booking.checkoutCreditState!=="unspent"||booking.paidConfirmedAt||booking.status!=="pending_payment"&&booking.status!=="pending_verification"||reservation.state!=="reserved")throw Error("The replacement credit is not in its expected confirmation state.");
  await ctx.db.patch(reservation._id,{state:"consumed",consumedAt:now,updatedAt:now});
  await ctx.db.patch(booking._id,{draftCreditSettlement:{...marker,state:"spent",settledAt:now}});
}
