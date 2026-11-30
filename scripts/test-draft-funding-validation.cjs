const assert=require('node:assert/strict'),h=require('./lib/rentalTestHarness.cjs');
const {validateDraftFunding,buildDraftFundingPlan}=h.load('convex/lib/draftFundingValidation.ts');
const {draftReplacementNeedsCreditReview,assertDraftReplacementCreditReady}=h.load('convex/lib/rentalDraftCredit.ts');
const {validateFrozenCreditProvenanceV1}=h.load('shared/frozenCreditProvenance.ts');
for(const field of ['creditAllocations','checkoutLineCreditSources','refundCreditApplied','earnedCreditApplied']){
 const booking={[field]:field.endsWith('Applied')?1:[{amount:1}]},addition={draftReplacement:true};
 assert.equal(draftReplacementNeedsCreditReview(booking,addition),true,`${field} alone requires reconciliation`);
 assert.throws(()=>assertDraftReplacementCreditReady(booking,addition),/account-credit review/);
 assert.equal(draftReplacementNeedsCreditReview(booking,{draftReplacement:false}),false);
}
assert.equal(draftReplacementNeedsCreditReview({creditAllocations:[],checkoutLineCreditSources:[]},{draftReplacement:true}),false);
function fixture(){
 const credits=[{_id:'credit-1',accountId:'account-1',kind:'earned',currency:'GBP',remaining:25,status:'active',createdAt:1,expiresAt:100},{_id:'credit-2',accountId:'account-1',kind:'refund',currency:'GBP',remaining:10,status:'active',createdAt:1,expiresAt:100}];
 const booking={_id:'booking-1',_creationTime:10,accountId:'account-1',total:70,depositAmount:10,deliveryFee:10,creditApplied:30,refundCreditApplied:0,earnedCreditApplied:25,membershipCreditApplied:5,membershipCreditGrantId:'grant-1',lineItems:[{listingId:'listing-1',start:1,end:2,qty:1,lineTotal:80}],checkoutLineFunding:[{listingId:'listing-1',start:1,end:2,qty:1,gross:80,discount:0,membershipCredit:5,accountCredit:20,card:55}],creditAllocations:[{creditId:'credit-1',kind:'earned',amount:25}],checkoutLineCreditSources:[{lineIndex:0,creditId:'credit-1',kind:'earned',amount:20},{lineIndex:-1,creditId:'credit-1',kind:'earned',amount:5}]};
 const addition={_id:'addition-1',bookingId:booking._id,draftReplacement:true,listingId:'listing-2',start:1,end:2,qty:1,baseTotal:70,baseSecurity:10,lineTotal:20,securityCharge:0,membershipFee:0,sessionId:'cs_1',creditOptIn:true,creditReservationId:'reservation-1',creditAppliedPence:1000,customerAccountId:booking.accountId};
 const reservation={_id:'reservation-1',operationType:'addition',operationId:addition._id,bookingId:booking._id,accountId:booking.accountId,state:'reserved',createdAt:20,amountPence:1000,allocations:[{creditId:'credit-2',kind:'refund',amountPence:1000}]};
 const membershipGrant={_id:'grant-1',accountId:booking.accountId,invoiceId:'in_1',initialCreditAppliedPence:500};
 const receipt={sessionId:'cs_1',amountTotalPence:8000,currency:'gbp',paymentStatus:'paid',paymentIntentId:'pi_1'};
 booking.stripeCheckoutSessionId=receipt.sessionId;Object.assign(addition,{cardDuePence:8000,cardPaidPence:8000,paymentIntentId:'pi_1',draftPaymentReceipt:{sessionId:'cs_1',amountTotalPence:8000,paymentStatus:'paid',paymentIntentId:'pi_1'}});
 return {booking,addition,reservation,credits,membershipGrant,receipt};
}
const valid=fixture();assert.deepEqual(validateDraftFunding(valid),{duePence:8000,nonItemCreditPence:500,additionCreditPence:1000,additionCardPence:1000});
const plan=buildDraftFundingPlan(valid);
assert.equal(plan.canonicalSourceCompatible,false,'non-item credit and a new item can reorder original sources');
const frozen={lineCredit:plan.lineFunding.map(row=>row.accountCredit),nonItemCredit:plan.nonItemCreditPence/100,allocations:plan.allocations,sources:plan.creditSources};
assert.doesNotThrow(()=>validateFrozenCreditProvenanceV1(frozen),'frozen provenance accepts original fee and newly added item sources without reordering');
for(const mutate of [
 value=>value.sources[0].amount+=1,
 value=>value.sources[0].lineIndex=99,
 value=>value.sources[0].creditId='other',
 value=>value.sources[0].kind='refund',
 value=>value.sources[1].lineIndex=1,
 value=>value.allocations.push({...value.allocations[0]}),
 value=>value.lineCredit[1]+=1,
 value=>value.nonItemCredit+=1,
 value=>value.sources[0].amount=NaN,
]){const changed=structuredClone(frozen);mutate(changed);assert.throws(()=>validateFrozenCreditProvenanceV1(changed));}
const compatible=fixture();compatible.booking.checkoutLineFunding[0].accountCredit=25;compatible.booking.checkoutLineFunding[0].card=50;compatible.booking.checkoutLineCreditSources=[{lineIndex:0,creditId:'credit-1',kind:'earned',amount:25}];
assert.equal(buildDraftFundingPlan(compatible).canonicalSourceCompatible,true);
assert.equal(buildDraftFundingPlan(compatible).canonicalLineCompatible,false,'additional credit may be reassigned to an earlier item');
const preservedSourcesButReorderedLines=fixture();
Object.assign(preservedSourcesButReorderedLines.addition,{creditOptIn:false,creditReservationId:undefined,creditAppliedPence:0,cardDuePence:9000,cardPaidPence:9000,draftPaymentReceipt:{sessionId:'cs_1',amountTotalPence:9000,paymentStatus:'paid',paymentIntentId:'pi_1'}});
preservedSourcesButReorderedLines.reservation=null;preservedSourcesButReorderedLines.receipt.amountTotalPence=9000;
const reorderedPlan=buildDraftFundingPlan(preservedSourcesButReorderedLines);
assert.equal(reorderedPlan.canonicalSourceCompatible,true,'the explicit saved sources may still balance');
assert.equal(reorderedPlan.canonicalLineCompatible,false,'reconstructing the basket would move delivery credit to the new item');
const compatibleLines=fixture();
Object.assign(compatibleLines.booking.checkoutLineFunding[0],{accountCredit:25,card:50});compatibleLines.booking.checkoutLineCreditSources=[{lineIndex:0,creditId:'credit-1',kind:'earned',amount:25}];
Object.assign(compatibleLines.addition,{creditOptIn:false,creditReservationId:undefined,creditAppliedPence:0,cardDuePence:9000,cardPaidPence:9000,draftPaymentReceipt:{sessionId:'cs_1',amountTotalPence:9000,paymentStatus:'paid',paymentIntentId:'pi_1'}});
compatibleLines.reservation=null;compatibleLines.receipt.amountTotalPence=9000;
assert.equal(buildDraftFundingPlan(compatibleLines).canonicalLineCompatible,true);
const mismatchedProvenance=fixture();mismatchedProvenance.booking.creditAllocations=[{creditId:'credit-1',kind:'earned',amount:15},{creditId:'credit-2',kind:'refund',amount:10}];mismatchedProvenance.booking.earnedCreditApplied=15;mismatchedProvenance.booking.refundCreditApplied=10;mismatchedProvenance.booking.checkoutLineCreditSources=[{lineIndex:0,creditId:'credit-1',kind:'earned',amount:10},{lineIndex:0,creditId:'credit-2',kind:'refund',amount:10},{lineIndex:-1,creditId:'credit-1',kind:'earned',amount:5}];mismatchedProvenance.credits[1].remaining=20;
assert.throws(()=>buildDraftFundingPlan(mismatchedProvenance),/Credit source provenance changed/);
mismatchedProvenance.booking.checkoutLineCreditSources=[{lineIndex:0,creditId:'credit-1',kind:'earned',amount:15},{lineIndex:0,creditId:'credit-2',kind:'refund',amount:5},{lineIndex:-1,creditId:'credit-2',kind:'refund',amount:5}];assert.equal(buildDraftFundingPlan(mismatchedProvenance).additionCreditPence,1000);
const wrongKinds=fixture();wrongKinds.booking.refundCreditApplied=25;wrongKinds.booking.earnedCreditApplied=0;assert.throws(()=>buildDraftFundingPlan(wrongKinds),/Credit kinds do not balance/);
const duplicateLine=fixture();duplicateLine.booking.checkoutLineCreditSources.push({...duplicateLine.booking.checkoutLineCreditSources[0],amount:0});assert.throws(()=>buildDraftFundingPlan(duplicateLine),/Invalid credit source amount/);
const legacyRefund=fixture();delete legacyRefund.credits[1].kind;legacyRefund.credits[1].reason='rental_refund:booking-1';assert.equal(buildDraftFundingPlan(legacyRefund).additionCreditPence,1000);
assert.deepEqual(plan.lineFunding[1],{listingId:'listing-2',start:1,end:2,qty:1,gross:20,discount:0,membershipCredit:0,accountCredit:10,card:10});
assert.deepEqual(plan.creditSources.at(-1),{lineIndex:1,creditId:'credit-2',kind:'refund',amount:10});
assert.deepEqual(plan.allocations,[{creditId:'credit-1',kind:'earned',amount:25},{creditId:'credit-2',kind:'refund',amount:10}]);
assert.equal(plan.creditApplied,40);assert.equal(plan.earnedCreditApplied,25);assert.equal(plan.refundCreditApplied,10);
assert.deepEqual(plan.itemPaymentLedger,[{listingId:'listing-1',qty:1,sources:[{paymentIntentId:'pi_1',amountPence:5500}]},{listingId:'listing-2',qty:1,sources:[{paymentIntentId:'pi_1',amountPence:1000}]}]);
const malformedLine=fixture();malformedLine.addition.qty=0;assert.throws(()=>buildDraftFundingPlan(malformedLine),/Invalid addition funding line/);
const shared=fixture();shared.reservation.allocations[0].creditId='credit-1';shared.reservation.allocations[0].kind='earned';shared.credits[0].remaining=34;assert.throws(()=>validateDraftFunding(shared),/exceed the source balance/);shared.credits[0].remaining=35;assert.equal(validateDraftFunding(shared).duePence,8000);
const sharedPlan=buildDraftFundingPlan(shared);assert.deepEqual(sharedPlan.allocations,[{creditId:'credit-1',kind:'earned',amount:35}]);assert.equal(sharedPlan.creditApplied,40);assert.equal(sharedPlan.earnedCreditApplied,35);assert.equal(sharedPlan.refundCreditApplied,0);
for(const mutate of [
 x=>x.receipt.amountTotalPence++,x=>x.receipt.currency='usd',x=>x.receipt.sessionId='cs_wrong',x=>x.receipt.paymentIntentId=undefined,x=>x.receipt.paymentIntentId='pi_other',x=>x.booking.stripeCheckoutSessionId='cs_other',x=>x.addition.cardDuePence=7999,x=>x.addition.cardPaidPence=7999,x=>delete x.addition.draftPaymentReceipt,x=>x.addition.draftPaymentReceipt.paymentIntentId='pi_other',
 x=>x.booking.checkoutLineCreditSources[1].amount=4,x=>x.booking.checkoutLineCreditSources[1].lineIndex=3,
 x=>x.booking.deliveryFee=4,
 x=>x.booking.checkoutCreditState='spent',x=>x.booking.checkoutCreditState='released',x=>x.booking.paidConfirmedAt=30,x=>x.booking.paidConfirmedAt=0,
 x=>{x.booking.total=100;x.addition.baseTotal=100},
 x=>x.booking.checkoutLineFunding[0].accountCredit=19,x=>x.booking.checkoutLineFunding[0].listingId='other',x=>{x.booking.checkoutLineFunding[0].discount=5;x.booking.checkoutLineFunding[0].card=50},
 x=>x.membershipGrant.accountId='other',x=>x.membershipGrant.initialCreditAppliedPence=499,x=>x.credits[0].accountId='other',
 x=>x.membershipGrant.revokedPence=1,x=>x.membershipGrant.revokedPence=-1,x=>x.membershipGrant.revokedPence=NaN,x=>x.credits[0].revokedPendingPence=1,x=>x.credits[1].revokedPendingPence=1,x=>x.credits[0].revokedPendingPence=NaN,
 x=>x.credits[0].status='spent',x=>x.credits[0].createdAt=11,x=>x.credits[0].expiresAt=10,x=>x.credits[1].createdAt=21,x=>x.credits[1].expiresAt=20,x=>delete x.reservation.createdAt,
 x=>x.reservation.amountPence=999,x=>x.reservation.accountId='other',x=>x.reservation.state='consumed',x=>{x.reservation.state='consumed';x.reservation.restoredPence=100;x.reservation.restoredAllocations=[{creditId:'credit-2',amountPence:100}]},x=>x.reservation.allocations[0].membershipGrantId='grant-1',x=>x.addition.lineTotal=5,
]){const input=fixture();mutate(input);assert.throws(()=>validateDraftFunding(input));}
const zero=fixture();zero.booking.total=0;zero.booking.depositAmount=0;zero.booking.lineItems[0].lineTotal=20;Object.assign(zero.booking.checkoutLineFunding[0],{gross:20,accountCredit:15,card:0});zero.booking.checkoutLineCreditSources[0].amount=15;zero.booking.checkoutLineCreditSources[1].amount=10;zero.addition.baseTotal=0;zero.addition.baseSecurity=0;zero.addition.lineTotal=10;zero.receipt.amountTotalPence=0;zero.receipt.paymentStatus='no_payment_required';delete zero.receipt.paymentIntentId;delete zero.addition.paymentIntentId;zero.addition.cardDuePence=0;zero.addition.draftPaymentReceipt={sessionId:'cs_1',amountTotalPence:0,paymentStatus:'no_payment_required'};
assert.equal(validateDraftFunding(zero).duePence,0);
(async()=>{
 const input=fixture(),account=h.put('accounts',{email:'renter@example.invalid'}),grant=h.put('membership_credit_grants',{accountId:account._id,invoiceId:'in_1',initialCreditAppliedPence:500});
 const original=h.put('credits',{accountId:account._id,kind:'earned',currency:'GBP',remaining:25,status:'active',createdAt:1,expiresAt:100}),added=h.put('credits',{accountId:account._id,kind:'refund',currency:'GBP',remaining:10,status:'active',createdAt:1,expiresAt:100});
 Object.assign(input.booking,{accountId:account._id,membershipCreditGrantId:grant._id});input.booking.creditAllocations[0].creditId=original._id;for(const row of input.booking.checkoutLineCreditSources)row.creditId=original._id;
 const {_id:oldBookingId,...bookingData}=input.booking;const booking=h.put('bookings',{...bookingData,status:'pending_payment',stripeCheckoutSessionId:'cs_1'});
 Object.assign(input.addition,{bookingId:booking._id,customerAccountId:account._id,sessionId:'cs_1',cardDuePence:8000,cardPaidPence:8000,paymentIntentId:'pi_1',status:'paid'});
 const {_id:oldAdditionId,...additionData}=input.addition;const addition=h.put('rental_additions',additionData);booking.activeAdditionId=addition._id;
 Object.assign(input.reservation,{bookingId:booking._id,accountId:account._id,operationId:addition._id});input.reservation.allocations[0].creditId=added._id;
 const {_id:oldReservationId,...reservationData}=input.reservation;const reservation=h.put('rental_credit_reservations',reservationData);addition.creditReservationId=reservation._id;
 const state=h.load('convex/rentalAdditionState.ts'),ctx={db:h.db,scheduler:{runAfter:async()=>{}}};
 assert.equal(await state.markPaidDraftCreditReview.handler(ctx,{id:addition._id,sessionId:'cs_1',amountTotalPence:8000,paymentStatus:'paid',paymentIntentId:'pi_1'}),true);
 const notice=h.tables.get('admin_notifications').find(row=>row.eventKey===`paid-draft-credit-review:${addition._id}`);assert.match(notice.body,/funding or payment needs reconciliation/);assert.doesNotMatch(notice.body,/credit-1|credit-2|pi_1|in_1/);
 assert.equal(original.remaining,25);assert.equal(added.remaining,10);assert.equal(reservation.state,'reserved');assert.equal(booking.checkoutPaidAt,undefined);assert.equal(addition.status,'paid');
 const secondBooking=h.put('bookings',{...bookingData,status:'pending_payment',stripeCheckoutSessionId:'cs_2'});original.remaining=35;
 const secondAddition=h.put('rental_additions',{...additionData,bookingId:secondBooking._id,sessionId:'cs_2',paymentIntentId:'pi_2',draftPaymentReceipt:{sessionId:'cs_2',amountTotalPence:8000,paymentStatus:'paid',paymentIntentId:'pi_2'}});secondBooking.activeAdditionId=secondAddition._id;
 const secondReservation=h.put('rental_credit_reservations',{...reservationData,bookingId:secondBooking._id,operationId:secondAddition._id,allocations:[{creditId:original._id,kind:'earned',amountPence:1000}]});secondAddition.creditReservationId=secondReservation._id;
 assert.equal(await state.markPaidDraftCreditReview.handler(ctx,{id:secondAddition._id,sessionId:'cs_2',amountTotalPence:8000,paymentStatus:'paid',paymentIntentId:'pi_2'}),true);
 const secondNotice=h.tables.get('admin_notifications').find(row=>row.eventKey===`paid-draft-credit-review:${secondAddition._id}`);assert.match(secondNotice.body,/funding or payment needs reconciliation/);assert.equal(original.remaining,35);assert.equal(secondReservation.state,'reserved');assert.equal(secondBooking.checkoutPaidAt,undefined);
 const thirdBooking=h.put('bookings',{...bookingData,status:'pending_payment',stripeCheckoutSessionId:'cs_3'});
 const thirdAddition=h.put('rental_additions',{...additionData,bookingId:thirdBooking._id,sessionId:'cs_3',paymentIntentId:'pi_3'});thirdBooking.activeAdditionId=thirdAddition._id;
 const thirdReservation=h.put('rental_credit_reservations',{...reservationData,bookingId:thirdBooking._id,operationId:thirdAddition._id,state:'consumed',restoredPence:100,restoredAllocations:[{creditId:added._id,amountPence:100}]});thirdAddition.creditReservationId=thirdReservation._id;
 assert.equal(await state.markPaidDraftCreditReview.handler(ctx,{id:thirdAddition._id,sessionId:'cs_3',amountTotalPence:8000,paymentStatus:'paid',paymentIntentId:'pi_3'}),true);
 const thirdNotice=h.tables.get('admin_notifications').find(row=>row.eventKey===`paid-draft-credit-review:${thirdAddition._id}`);assert.match(thirdNotice.body,/funding or payment needs reconciliation/);assert.equal(thirdReservation.state,'consumed');assert.equal(thirdReservation.restoredPence,100);assert.equal(thirdBooking.checkoutPaidAt,undefined);
 const fourthBooking=h.put('bookings',{status:'pending_payment',stripeCheckoutSessionId:'cs_4',creditApplied:0,membershipCreditApplied:0,creditAllocations:[{creditId:original._id,kind:'earned',amount:1}]});
 const fourthAddition=h.put('rental_additions',{bookingId:fourthBooking._id,draftReplacement:true,sessionId:'cs_4',paymentIntentId:'pi_4',cardDuePence:8000,cardPaidPence:8000,status:'paid',lineTotal:80,securityCharge:0});fourthBooking.activeAdditionId=fourthAddition._id;
 assert.equal(await state.markPaidDraftCreditReview.handler(ctx,{id:fourthAddition._id,sessionId:'cs_4',amountTotalPence:8000,paymentStatus:'paid',paymentIntentId:'pi_4'}),true);
 const fourthNotice=h.tables.get('admin_notifications').find(row=>row.eventKey===`paid-draft-credit-review:${fourthAddition._id}`);assert.match(fourthNotice.body,/funding or payment needs reconciliation/);assert.equal(fourthAddition.creditReviewReceipt.sessionId,'cs_4');assert.equal(fourthBooking.checkoutPaidAt,undefined);
 console.log('PASS draft funding validation: frozen item and non-item sources, membership grant, operation reservation, receipt balance, mismatch rejection and actual review handler; synthetic only.');
})().catch(error=>{console.error(error);process.exitCode=1});
