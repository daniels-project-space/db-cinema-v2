const assert=require('node:assert/strict');
const {load,db,put,tables}=require('./lib/rentalTestHarness.cjs');
const {availableCreditRows,creditPlan,checkoutCreditReadyForConfirmation,consumeCheckoutCredit}=load('convex/lib/checkoutCredit.ts');
const credits=load('convex/credits.ts');
assert.equal(credits.redeem,undefined,'Unkeyed direct debit must not be exposed; use booking/operation-scoped settlement');
const account=put('accounts',{email:'renter@example.invalid'});
const now=Date.now();
const credit=put('credits',{accountId:account._id,status:'active',kind:'refund',remaining:20,amount:20,createdAt:now-10000,expiresAt:now+120000});
const booking=put('bookings',{accountId:account._id,guestEmail:account.email,status:'pending_verification',creditApplied:20,checkoutCreditState:'unspent',creditAllocations:[{creditId:credit._id,amount:20,kind:'refund'}],_creationTime:now-5000});
const ctx={db,scheduler:{runAfter:async()=>{}}};
(async()=>{
 for(const invalid of [-0.01,0.001,NaN,Infinity]){
  await assert.rejects(creditPlan(ctx,account._id,invalid,0),/needs reconciliation/);
  await assert.rejects(creditPlan(ctx,account._id,0,invalid),/needs reconciliation/);
 }
 assert.equal((await availableCreditRows(ctx,account._id))[0].availablePence,0);
 await assert.rejects(creditPlan(ctx,account._id,20,0),/available credit changed/);
 booking.checkoutCreditState=undefined;
 assert.equal((await availableCreditRows(ctx,account._id))[0].availablePence,0,'legacy uncertainty stays reserved');
 booking.checkoutCreditState='spent';booking.paidConfirmedAt=now;
 assert.equal((await availableCreditRows(ctx,account._id))[0].availablePence,2000,'previously confirmed rental does not reserve twice');
 booking.checkoutCreditState='unspent';delete booking.paidConfirmedAt;
 credit.expiresAt=now-1000;booking._creationTime=now-5000;
 await credits.expire.handler(ctx,{});assert.equal(credit.status,'active','expiry waits for the paid verification');
 booking.status='cancelled';await credits.expire.handler(ctx,{});assert.equal(credit.status,'expired','expiry resumes after cancellation');
 assert.equal(credit.remaining,20,'cancellation did not mint or consume credit');
 const operationAccount=put('accounts',{email:'operation-expiry@example.invalid'}),operationBooking=put('bookings',{accountId:operationAccount._id,status:'confirmed'});
 const operationCredit=put('credits',{accountId:operationAccount._id,status:'active',kind:'refund',remaining:5,amount:5,createdAt:now-10000,expiresAt:now-1000});
 const quote=put('rental_delivery_quotes',{accountId:operationAccount._id,bookingId:operationBooking._id,creditOptIn:true,creditAppliedPence:500});
 const reservation=put('rental_credit_reservations',{accountId:operationAccount._id,bookingId:operationBooking._id,operationType:'delivery',operationId:String(quote._id),state:'reserved',amountPence:500,allocations:[{creditId:operationCredit._id,amountPence:500,kind:'refund'}],createdAt:now-2000,updatedAt:now-2000});quote.creditReservationId=reservation._id;
 await credits.expire.handler(ctx,{});assert.equal(operationCredit.status,'active','expiry preserves a pre-expiry operation reservation');
 const funding=load('convex/lib/rentalCreditFunding.ts');
 await funding.releaseRentalCredit(ctx,'delivery',String(quote._id));await credits.expire.handler(ctx,{});assert.equal(operationCredit.status,'expired','expiry resumes after operation release');
 await assert.rejects(funding.consumeRentalCredit(ctx,'delivery',String(quote._id)),/no longer available/,'a late settlement cannot spend an already released and expired allocation');
 assert.equal(operationCredit.remaining,5,'the late settlement does not debit or revive expired credit');
 const paidAccount=put('accounts',{email:'underdebit-paid@example.invalid',emailVerifiedAt:now}),source=put('credits',{accountId:paidAccount._id,status:'active',kind:'refund',remaining:5,amount:5,createdAt:now-10000,expiresAt:now+120000});
 const paidBooking=put('bookings',{accountId:paidAccount._id,guestEmail:paidAccount.email,status:'pending_payment',checkoutPaidAt:now,checkoutPaymentStatus:'paid',stripePaymentIntentId:'pi_underdebit',creditApplied:20,checkoutCreditState:'unspent',creditAllocations:[{creditId:source._id,amount:5,kind:'refund'}],lineItems:[],_creationTime:now-5000});
 const hold=put('reservations',{bookingId:paidBooking._id,status:'hold',source:'site'}),bookings=load('convex/bookings.ts');
 for(let attempt=0;attempt<2;attempt++){
  const result=await bookings.confirm.handler(ctx,{bookingId:paidBooking._id,paymentIntentId:'pi_underdebit'});
  assert.equal(result.awaitingCreditReview,true,'paid under-debit never becomes a confirmed booking');
  assert.equal(paidBooking.status,'pending_verification');assert.equal(paidBooking.verificationConfirmationIssue,'credit_reconciliation');
  assert.equal(paidBooking.checkoutPaidAt,now);assert.equal(hold.status,'hold');assert.equal(source.remaining,5);
 }
 assert.equal((tables.get('admin_notifications')??[]).filter(row=>row.eventKey===`checkout-credit-review:${paidBooking._id}`).length,1,'replays retain one owner notice');
 for(const fault of ['expired_status','spent_status','future_issue','expired_before_booking']){
  const owner=put('accounts',{email:`credit-${fault}@example.invalid`,emailVerifiedAt:now}),wallet=put('credits',{accountId:owner._id,status:'active',kind:'refund',remaining:5,amount:5,createdAt:now-10000,expiresAt:now+120000});
  const rental=put('bookings',{accountId:owner._id,guestEmail:owner.email,status:'pending_payment',checkoutPaidAt:now,checkoutPaymentStatus:'paid',stripePaymentIntentId:`pi_${fault}`,creditApplied:5,checkoutCreditState:'unspent',creditAllocations:[{creditId:wallet._id,amount:5,kind:'refund'}],lineItems:[],_creationTime:now-5000});
  if(fault==='expired_status')wallet.status='expired';if(fault==='spent_status')wallet.status='spent';if(fault==='future_issue')wallet.createdAt=now-4000;if(fault==='expired_before_booking')wallet.expiresAt=now-6000;
  assert.equal(await checkoutCreditReadyForConfirmation(ctx,rental),false,`${fault}: frozen source is not valid for confirmation`);
  const result=await bookings.confirm.handler(ctx,{bookingId:rental._id,paymentIntentId:`pi_${fault}`});assert.equal(result.awaitingCreditReview,true);assert.equal(rental.status,'pending_verification');assert.equal(wallet.remaining,5);
 }
 const validExpiredOwner=put('accounts',{email:'credit-expired-after-booking@example.invalid'}),validExpired=put('credits',{accountId:validExpiredOwner._id,status:'active',kind:'refund',remaining:5,amount:5,createdAt:now-10000,expiresAt:now-1000});
 const validExpiredBooking=put('bookings',{accountId:validExpiredOwner._id,guestEmail:validExpiredOwner.email,status:'pending_payment',creditApplied:5,creditAllocations:[{creditId:validExpired._id,amount:5,kind:'refund'}],_creationTime:now-5000});
 assert.equal(await checkoutCreditReadyForConfirmation(ctx,validExpiredBooking),true,'credit valid at booking remains eligible after its wall-clock expiry');
 const sharedOwner=put('accounts',{email:'credit-shared-reservation@example.invalid',emailVerifiedAt:now}),sharedCredit=put('credits',{accountId:sharedOwner._id,status:'active',kind:'refund',remaining:10,amount:10,createdAt:now-10000,expiresAt:now+120000});
 const sharedTarget=put('bookings',{accountId:sharedOwner._id,guestEmail:sharedOwner.email,status:'pending_payment',checkoutPaidAt:now,checkoutPaymentStatus:'paid',stripePaymentIntentId:'pi_shared_credit',creditApplied:5,checkoutCreditState:'unspent',creditAllocations:[{creditId:sharedCredit._id,amount:5,kind:'refund'}],lineItems:[],_creationTime:now-5000});
 const competingBooking=put('bookings',{accountId:sharedOwner._id,guestEmail:sharedOwner.email,status:'pending_payment',creditApplied:6,checkoutCreditState:'unspent',creditAllocations:[{creditId:sharedCredit._id,amount:6,kind:'refund'}],_creationTime:now-5000});
 assert.equal(await checkoutCreditReadyForConfirmation(ctx,sharedTarget),false,'a competing booking cannot over-reserve the same source');
 const sharedResult=await bookings.confirm.handler(ctx,{bookingId:sharedTarget._id,paymentIntentId:'pi_shared_credit'});assert.equal(sharedResult.awaitingCreditReview,true);assert.equal(sharedCredit.remaining,10);assert.equal(sharedTarget.status,'pending_verification');
 competingBooking.creditApplied=5;competingBooking.creditAllocations[0].amount=5;assert.equal(await checkoutCreditReadyForConfirmation(ctx,sharedTarget),true,'the current booking is counted exactly once and valid reservations can coexist');
 competingBooking.status='cancelled';assert.equal(await checkoutCreditReadyForConfirmation(ctx,sharedTarget),true,'terminal booking reservations do not block settlement');
 const otherReservation=put('rental_credit_reservations',{accountId:sharedOwner._id,bookingId:competingBooking._id,operationType:'addition',operationId:'other-operation',state:'reserved',amountPence:600,allocations:[{creditId:sharedCredit._id,amountPence:600,kind:'refund'}],createdAt:now,updatedAt:now});
 assert.equal(await checkoutCreditReadyForConfirmation(ctx,sharedTarget),false,'an active operation reservation also counts against the same source');
 otherReservation.amountPence=500;otherReservation.allocations[0].amountPence=500;assert.equal(await checkoutCreditReadyForConfirmation(ctx,sharedTarget),true,'separate operations can reserve the remainder');
 otherReservation.state='released';assert.equal(await checkoutCreditReadyForConfirmation(ctx,sharedTarget),true,'released operation credit no longer counts');
 const many=Array.from({length:100},()=>put('bookings',{accountId:sharedOwner._id,guestEmail:sharedOwner.email,status:'pending_payment',creditApplied:0,checkoutCreditState:'unspent',creditAllocations:[]}));
 assert.equal(await checkoutCreditReadyForConfirmation(ctx,sharedTarget),false,'bounded scans fail closed rather than overlook reservations');for(const row of many)row.status='cancelled';
 const legacyAccount=put('accounts',{email:'legacy-confirm@example.invalid'}),legacyCredit=put('credits',{accountId:legacyAccount._id,status:'active',kind:'refund',remaining:20,amount:20,createdAt:now-10000,expiresAt:now+120000});
 const legacyBooking=put('bookings',{accountId:legacyAccount._id,guestEmail:legacyAccount.email,status:'pending_payment',creditApplied:20,_creationTime:now-5000});
 assert.equal(await checkoutCreditReadyForConfirmation(ctx,legacyBooking),true,'an isolated legacy allocation with sufficient sources remains confirmable');
 const competing=put('rental_credit_reservations',{accountId:legacyAccount._id,bookingId:legacyBooking._id,operationType:'extension',operationId:'competing-credit',state:'reserved',amountPence:500,allocations:[{creditId:legacyCredit._id,amountPence:500,kind:'refund'}],createdAt:now,updatedAt:now});
 assert.equal(await checkoutCreditReadyForConfirmation(ctx,legacyBooking),false,'legacy debit cannot consume another operation’s reservation');
 competing.state='released';legacyCredit.remaining=5;
 assert.equal(await checkoutCreditReadyForConfirmation(ctx,legacyBooking),false,'an underfunded legacy checkout requires review');
 const mixedOwner=put('accounts',{email:'legacy-mixed@example.invalid'});
 const earned=put('credits',{accountId:mixedOwner._id,status:'active',kind:'earned',remaining:20,amount:20,createdAt:now-10000,expiresAt:now+120000});
 const refund=put('credits',{accountId:mixedOwner._id,status:'active',kind:'refund',remaining:20,amount:20,createdAt:now-10000,expiresAt:now+120000});
 const mixedBooking=put('bookings',{accountId:mixedOwner._id,guestEmail:mixedOwner.email,status:'pending_payment',creditApplied:20,_creationTime:now-5000});
 await assert.rejects(availableCreditRows(ctx,mixedOwner._id),/reservation needs reconciliation/,'unattributed mixed-kind credit is unavailable rather than misrepresented');
 await assert.rejects(creditPlan(ctx,mixedOwner._id,20,0),/reservation needs reconciliation/);
 assert.equal(await checkoutCreditReadyForConfirmation(ctx,mixedBooking),false,'a legacy booking cannot silently choose between refund and earned credit');
 await assert.rejects(consumeCheckoutCredit(ctx,mixedBooking,mixedOwner),/sources need reconciliation/,'direct settlement cannot bypass the mixed-kind guard');
 assert.equal(earned.remaining,20);assert.equal(refund.remaining,20,'ambiguous settlement leaves both sources untouched');
 earned.remaining=0;
 assert.equal(await checkoutCreditReadyForConfirmation(ctx,mixedBooking),true,'an empty competing credit source does not create ambiguity');
 earned.remaining=20;
 mixedBooking.status='cancelled';const mixedRows=await availableCreditRows(ctx,mixedOwner._id);
 assert.equal(mixedRows.find(row=>row._id===earned._id).availablePence,2000);
 assert.equal(mixedRows.find(row=>row._id===refund._id).availablePence,2000,'cancellation releases both conservative reservations');
 for(const operationType of ['addition','extension','delivery','swap']){
  const owner=put('accounts',{email:`direct-redeem-${operationType}@example.invalid`});
  const rental=put('bookings',{accountId:owner._id,status:'confirmed'});
  const wallet=put('credits',{accountId:owner._id,status:'active',kind:'refund',remaining:10,amount:10,createdAt:now-10000,expiresAt:now+120000});
  put('rental_credit_reservations',{accountId:owner._id,bookingId:rental._id,operationType,operationId:`direct-${operationType}`,state:'reserved',amountPence:700,allocations:[{creditId:wallet._id,amountPence:700,kind:'refund'}],createdAt:now,updatedAt:now});
  assert.equal(await credits._balance.handler(ctx,{accountId:owner._id}),3,`${operationType}: direct balance excludes reserved money`);
  assert.equal(await bookings.availableCheckoutCredit.handler(ctx,{accountId:owner._id}),3,`${operationType}: total checkout balance excludes reserved money`);
  assert.equal(await bookings.availableCheckoutCredit.handler(ctx,{accountId:owner._id,kind:'refund'}),3,`${operationType}: filtered checkout balance agrees`);
  put('sessions',{accountId:owner._id,token:`balance-${operationType}`,expiresAt:now+100000});
  const profile=await load('convex/accounts.ts').me.handler(ctx,{token:`balance-${operationType}`});
  assert.equal(profile.storeCredit,3,`${operationType}: account profile excludes reserved money`);
  assert.equal(profile.refundCredit,3);assert.equal(profile.earnedCredit,0);
  assert.deepEqual(await creditPlan(ctx,owner._id,3,0),[{creditId:wallet._id,amount:3,kind:'refund'}],`${operationType}: plan excludes reserved money`);
  await assert.rejects(creditPlan(ctx,owner._id,10,0),/available credit changed/);
  assert.equal(wallet.remaining,10,'planning does not debit');
 }
 const checkoutOwner=put('accounts',{email:'direct-checkout-reservation@example.invalid'});
 const checkoutWallet=put('credits',{accountId:checkoutOwner._id,status:'active',kind:'refund',remaining:10,amount:10,createdAt:now-10000,expiresAt:now+120000});
 put('bookings',{accountId:checkoutOwner._id,guestEmail:checkoutOwner.email,status:'pending_payment',creditApplied:8,creditAllocations:[{creditId:checkoutWallet._id,amount:8,kind:'refund'}]});
 assert.equal(await credits._balance.handler(ctx,{accountId:checkoutOwner._id}),2,'checkout reservations also reduce direct balance');
 assert.equal(await bookings.availableCheckoutCredit.handler(ctx,{accountId:checkoutOwner._id}),2,'checkout reservation reduces total checkout balance');
 assert.deepEqual(await creditPlan(ctx,checkoutOwner._id,2,0),[{creditId:checkoutWallet._id,amount:2,kind:'refund'}]);
 await assert.rejects(creditPlan(ctx,checkoutOwner._id,5,0),/available credit changed/,'checkout reservation cannot be spent by another plan');
 assert.equal(checkoutWallet.remaining,10);
 await assert.rejects(creditPlan(ctx,checkoutOwner._id,0.001,0),/needs reconciliation/);
 for(const [name,makeAllocations,applied] of [
  ['negative',id=>[{creditId:id,amount:-5,kind:'refund'}],5],
  ['underallocated',id=>[{creditId:id,amount:2,kind:'refund'}],5],
  ['duplicate',id=>[{creditId:id,amount:2,kind:'refund'},{creditId:id,amount:3,kind:'refund'}],5],
  ['wrong kind',id=>[{creditId:id,amount:5,kind:'earned'}],5],
  ['fractional penny',id=>[{creditId:id,amount:4.999,kind:'refund'}],5],
 ]){
  const owner=put('accounts',{email:`bad-checkout-${name}@example.invalid`});
  const wallet=put('credits',{accountId:owner._id,status:'active',kind:'refund',remaining:10,amount:10,createdAt:now-10000,expiresAt:now+120000});
  const badBooking=put('bookings',{accountId:owner._id,guestEmail:owner.email,status:'pending_payment',creditApplied:applied,creditAllocations:makeAllocations(wallet._id)});
  await assert.rejects(availableCreditRows(ctx,owner._id),/reservation needs reconciliation/,`${name}: malformed pending allocation fails closed`);
  await assert.rejects(bookings.availableCheckoutCredit.handler(ctx,{accountId:owner._id}),/reservation needs reconciliation/,`${name}: total checkout balance fails closed too`);
  put('sessions',{accountId:owner._id,token:`invalid-balance-${name}`,expiresAt:now+100000});
  const profile=await load('convex/accounts.ts').me.handler(ctx,{token:`invalid-balance-${name}`});
  assert.equal(profile.creditBalanceStatus,'unavailable');assert.equal(profile.storeCredit,null);assert.equal(profile.refundCredit,null);assert.equal(profile.earnedCredit,null);
  const displayed=await load('convex/accountCredits.ts').balance.handler(ctx,{token:`invalid-balance-${name}`});
  assert.equal(displayed.status,'unavailable');assert.equal(displayed.available,null);
  assert.equal(await checkoutCreditReadyForConfirmation(ctx,badBooking),false,`${name}: confirmation rejects the same malformed allocation`);
  await assert.rejects(creditPlan(ctx,owner._id,5,0),/reservation needs reconciliation/,`${name}: planning cannot bypass validation`);
  assert.equal(wallet.remaining,10);
 }
 const foreignOwner=put('accounts',{email:'foreign-checkout-credit@example.invalid'});
 const foreign=put('credits',{accountId:foreignOwner._id,status:'active',kind:'refund',remaining:5,amount:5,createdAt:now-10000,expiresAt:now+120000});
 const victim=put('accounts',{email:'foreign-checkout-victim@example.invalid'});
 const foreignBooking=put('bookings',{accountId:victim._id,guestEmail:victim.email,status:'pending_payment',creditApplied:5,creditAllocations:[{creditId:foreign._id,amount:5,kind:'refund'}]});
 await assert.rejects(availableCreditRows(ctx,victim._id),/reservation needs reconciliation/,'foreign checkout allocation fails closed');
 assert.equal(await checkoutCreditReadyForConfirmation(ctx,foreignBooking),false,'confirmation rejects a foreign credit source');
 assert.equal(await checkoutCreditReadyForConfirmation(ctx,{creditApplied:0,creditAllocations:[{creditId:foreign._id,amount:5,kind:'refund'}]}),false,'zero-credit checkout cannot hide allocations');
 const currencyOwner=put('accounts',{email:'currency@example.invalid'});
 const usd=put('credits',{accountId:currencyOwner._id,status:'active',kind:'refund',currency:'USD',remaining:50,amount:50,createdAt:now-10000,expiresAt:now+120000});
 const gbp=put('credits',{accountId:currencyOwner._id,status:'active',kind:'refund',currency:'gbp',remaining:5,amount:5,createdAt:now-10000,expiresAt:now+120000});
 assert.equal(await bookings.availableCheckoutCredit.handler(ctx,{accountId:currencyOwner._id}),5,'total checkout balance excludes non-GBP credit');
 assert.equal(await credits._balance.handler(ctx,{accountId:currencyOwner._id}),5,'foreign currency does not count as GBP wallet balance');
 assert.deepEqual(await creditPlan(ctx,currencyOwner._id,5,0),[{creditId:gbp._id,amount:5,kind:'refund'}]);
 await assert.rejects(creditPlan(ctx,currencyOwner._id,10,0),/available credit changed/,'foreign currency cannot fund a GBP plan');
 assert.equal(usd.remaining,50);gbp.remaining=5;
 const badCurrency=put('bookings',{accountId:currencyOwner._id,guestEmail:currencyOwner.email,status:'pending_payment',creditApplied:5,creditAllocations:[{creditId:usd._id,amount:5,kind:'refund'}],_creationTime:now-5000});
 assert.equal(await checkoutCreditReadyForConfirmation(ctx,badCurrency),false,'checkout cannot settle a foreign-currency allocation as GBP');
 await assert.rejects(availableCreditRows(ctx,currencyOwner._id),/reservation needs reconciliation/);
 badCurrency.status='cancelled';
 const legacyCurrency=put('bookings',{accountId:currencyOwner._id,guestEmail:currencyOwner.email,status:'pending_payment',creditApplied:10,_creationTime:now-5000});
 assert.equal(await checkoutCreditReadyForConfirmation(ctx,legacyCurrency),false,'legacy confirmation cannot count foreign currency');
 legacyCurrency.status='cancelled';
 const currencyRental=put('bookings',{accountId:currencyOwner._id,status:'confirmed'});
 const currencyRequest=put('booking_change_requests',{accountId:currencyOwner._id,bookingId:currencyRental._id,type:'extend',useAccountCredit:true,priceDelta:5,creditAppliedPence:500});
 currencyRental.activeExtensionId=currencyRequest._id;
 const currencyReservation=put('rental_credit_reservations',{accountId:currencyOwner._id,bookingId:currencyRental._id,operationType:'extension',operationId:String(currencyRequest._id),state:'reserved',amountPence:500,allocations:[{creditId:usd._id,amountPence:500,kind:'refund'}],createdAt:now,updatedAt:now});currencyRequest.creditReservationId=currencyReservation._id;
 await assert.rejects(funding.consumeRentalCredit(ctx,'extension',String(currencyRequest._id)),/available credit changed/,'operation settlement rejects a foreign source');
 await assert.rejects(availableCreditRows(ctx,currencyOwner._id),/reservation needs reconciliation/,'foreign operation reservation cannot distort wallet balance');
 assert.equal(usd.remaining,50,'rejected settlement leaves source unchanged');
 console.log('PASS pending-verification credit reservation, legacy conservative handling and expiry recovery; synthetic data only.');
})().catch(error=>{console.error(error);process.exitCode=1});
