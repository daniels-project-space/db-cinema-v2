const assert=require('node:assert/strict');
const h=require('./lib/rentalTestHarness.cjs');
const {creditReservationsFit,availableCreditRows,isFoldedDraftCreditReservation,checkoutCreditReadyForConfirmation,consumeCheckoutCredit}=h.load('convex/lib/checkoutCredit.ts');
const {settleDraftCheckoutCreditReservation}=h.load('convex/lib/draftCheckoutCreditSettlement.ts');

function fixture(){
  const now=Date.now(),account=h.put('accounts',{email:'draft-credit-settlement@example.invalid'});
  const grant=h.put('membership_credit_grants',{accountId:account._id,invoiceId:'in_draft_credit',paidMembershipPence:1000,earnedCreditPence:1000,revokedPence:0,membershipRefundedPence:0,bonusPence:0});
  const credit=h.put('credits',{accountId:account._id,kind:'earned',currency:'GBP',remaining:10,status:'active',createdAt:now-1000,expiresAt:now+86400000,membershipGrantId:grant._id,membershipInvoiceId:grant.invoiceId});
  const booking=h.put('bookings',{
    _creationTime:now,
    accountId:account._id,guestEmail:account.email,status:'pending_payment',checkoutCreditState:'unspent',
    total:100,creditApplied:10,membershipCreditApplied:0,refundCreditApplied:0,earnedCreditApplied:10,
    creditAllocations:[{creditId:credit._id,kind:'earned',amount:10}],
    membershipCreditGrantId:grant._id,
    stripeCheckoutSessionId:'cs_draft_credit',stripePaymentIntentId:'pi_draft_credit',
    checkoutExpectedAmountPence:10000,checkoutPaymentAmountPence:10000,checkoutPaymentStatus:'paid',checkoutPaymentCurrency:'GBP',
    lineItems:[
      {listingId:'listing-original',start:100,end:200,qty:1,lineTotal:80},
      {listingId:'listing-addition',start:100,end:200,qty:1,lineTotal:20},
    ],
    checkoutLineFunding:[
      {listingId:'listing-original',start:100,end:200,qty:1,gross:80,discount:0,membershipCredit:0,accountCredit:0,card:80},
      {listingId:'listing-addition',start:100,end:200,qty:1,gross:20,discount:0,membershipCredit:0,accountCredit:10,card:10},
    ],
    checkoutLineCreditSources:[{lineIndex:1,creditId:credit._id,kind:'earned',amount:10}],
  });
  const addition=h.put('rental_additions',{
    bookingId:booking._id,customerAccountId:account._id,draftReplacement:true,status:'applied_draft',creditOptIn:true,
    listingId:'listing-addition',start:100,end:200,qty:1,creditAppliedPence:1000,sessionId:'cs_draft_credit',paymentIntentId:'pi_draft_credit',
    draftPaymentReceipt:{sessionId:'cs_draft_credit',amountTotalPence:10000,paymentStatus:'paid',paymentIntentId:'pi_draft_credit'},
  });
  const reservation=h.put('rental_credit_reservations',{
    accountId:account._id,bookingId:booking._id,operationType:'addition',operationId:String(addition._id),state:'reserved',amountPence:1000,
    allocations:[{creditId:credit._id,kind:'earned',amountPence:1000,membershipGrantId:grant._id,membershipInvoiceId:grant.invoiceId}],createdAt:now,updatedAt:now,
  });
  addition.creditReservationId=reservation._id;
  booking.activeAdditionId=addition._id;
  reservation.checkoutFundingBookingId=booking._id;
  booking.draftCreditSettlement={version:1,additionId:addition._id,reservationId:reservation._id,sessionId:'cs_draft_credit',paymentIntentId:'pi_draft_credit',amountTotalPence:10000,creditAppliedPence:1000,state:'reserved',createdAt:now};
  return {now,account,grant,credit,booking,addition,reservation};
}

(async()=>{
  const f=fixture(),ctx={db:h.db};
  assert.equal(await isFoldedDraftCreditReservation(ctx,f.reservation,f.account._id),true,'a paid, session-bound addition credit is recognized as folded into the booking');
  assert.equal(await creditReservationsFit(ctx,f.account,[f.credit._id],f.booking),true,'a folded reservation and its booking allocation count once');
  assert.equal(await checkoutCreditReadyForConfirmation(ctx,f.booking),true,'confirmation accepts the exact combined booking allocation');
  assert.equal((await availableCreditRows(ctx,f.account._id)).find(row=>row._id===f.credit._id).availablePence,0,'the folded credit remains reserved against a second checkout');

  const membership=h.load('convex/membershipBenefits.ts');
  await membership.revokeRefundedInvoice.handler(ctx,{invoiceId:f.grant.invoiceId,membershipRefundedPence:1000});
  assert.equal(f.credit.revokedPendingPence,1000,'membership-credit reversal protects the promised folded amount once');
  assert.equal(await creditReservationsFit(ctx,f.account,[f.credit._id],f.booking),true,'a membership reversal keeps the exact paid-draft reservation valid');

  const competing=h.put('bookings',{accountId:f.account._id,guestEmail:f.account.email,status:'pending_payment',_creationTime:f.booking._creationTime+1,creditApplied:0.01,membershipCreditApplied:0,creditAllocations:[{creditId:f.credit._id,kind:'earned',amount:0.01}]});
  assert.equal(await creditReservationsFit(ctx,f.account,[f.credit._id],competing),false,'a competing checkout cannot reuse credit already folded into the paid draft');
  await h.db.delete(competing._id);

  const wrongIntent={...f.booking,stripePaymentIntentId:'pi_wrong'};
  await assert.rejects(settleDraftCheckoutCreditReservation(ctx,wrongIntent,f.now+1),/receipt needs reconciliation/,'an uncertain or mismatched provider receipt cannot consume the reservation');
  assert.equal(f.credit.remaining,10);assert.equal(f.reservation.state,'reserved');assert.equal(f.booking.draftCreditSettlement.state,'reserved');

  const confirmationSnapshot=structuredClone(f.booking);
  await consumeCheckoutCredit(ctx,confirmationSnapshot,f.account);
  await h.db.patch(f.booking._id,{status:'confirmed',paidConfirmedAt:f.now+2,checkoutCreditState:'spent'});
  await settleDraftCheckoutCreditReservation(ctx,confirmationSnapshot,f.now+2);
  assert.equal(f.credit.remaining,0,'the aggregate checkout allocation debits each source once');
  assert.equal(f.reservation.state,'consumed');assert.equal(f.booking.draftCreditSettlement.state,'spent');
  const afterFirst=f.credit.remaining;
  await settleDraftCheckoutCreditReservation(ctx,await h.db.get(f.booking._id),f.now+3);
  assert.equal(f.credit.remaining,afterFirst,'a replay of the settlement marker is idempotent');
  assert.equal(f.reservation.consumedAt,f.now+2,'replay preserves the original settlement time');

  console.log('PASS draft replacement credit settlement: exact folded reservation, competing checkout exclusion, receipt mismatch safety, single debit and idempotent settlement replay. Synthetic only; Convex transaction concurrency and live provider behavior remain unverified.');
})().catch(error=>{console.error(error);process.exitCode=1;});
