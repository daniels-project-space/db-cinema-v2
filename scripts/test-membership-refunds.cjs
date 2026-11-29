const assert=require('node:assert/strict'),{load,db,put,tables}=require('./lib/rentalTestHarness.cjs');
const membership=load('convex/membershipBenefits.ts'),{creditDebit,usableCredit}=load('convex/lib/creditLedger.ts'),{rentalRefundBalance}=load('convex/lib/rentalRefundBalance.ts');
(async()=>{
 const r=(id,amount,status='succeeded')=>({id,amount,status});
 assert.equal(rentalRefundBalance(7200,5300,[r('fee',1900)],new Map([['fee',1900]])),5300,'membership refund preserves rental balance');
 assert.equal(rentalRefundBalance(7200,5300,[r('fee',1900),r('rental',1000)],new Map([['fee',1900]])),4300);
 assert.equal(rentalRefundBalance(7200,5300,[r('unknown',1900)],new Map()),3400,'unclassified provider refund cannot manufacture rental cash');
 assert.equal(rentalRefundBalance(7200,5300,[r('full',7200)],new Map([['full',1900]])),0);
 assert.equal(rentalRefundBalance(7200,5300,[r('pending',5300,'pending')],new Map()),0,'pending provider refund reserves cash');
 assert.equal(rentalRefundBalance(7200,5300,[r('failed',5300,'failed')],new Map()),5300);
 for(const invalid of [-1,0.5,NaN,Number.MAX_SAFE_INTEGER+1]){
  assert.throws(()=>rentalRefundBalance(invalid,5300,[],new Map()),/reconciliation/);
  assert.throws(()=>rentalRefundBalance(7200,invalid,[],new Map()),/reconciliation/);
  assert.throws(()=>rentalRefundBalance(7200,5300,[r('bad',invalid)],new Map()),/reconciliation/);
  assert.throws(()=>rentalRefundBalance(7200,5300,[r('bad',1900)],new Map([['bad',invalid]])),/reconciliation/);
 }
 assert.throws(()=>rentalRefundBalance(7200,5300,[r('fee',1900)],new Map([['fee',1901]])),/reconciliation/,'membership attribution cannot exceed the refund');
 assert.throws(()=>rentalRefundBalance(7200,5300,[r('duplicate',1),r('duplicate',1)],new Map()),/reconciliation/,'duplicate receipts need review');
 assert.throws(()=>rentalRefundBalance(Number.MAX_SAFE_INTEGER,undefined,[r('one',Number.MAX_SAFE_INTEGER),r('two',1)],new Map()),/reconciliation/,'refund sums cannot overflow');
 const {remainingRentalPayment}=load('convex/lib/rentalStripeBalance.ts');
 const iterable=rows=>({async *[Symbol.asyncIterator](){yield* rows;}});
 const stripeFixture={
  refunds:{list:()=>iterable([r('fee',1900)])},
  invoicePayments:{list:async()=>({data:[{invoice:'in_one'}]})},
  invoices:{retrieve:async()=>({parent:{subscription_details:{subscription:'sub_one'}}}),listLineItems:()=>iterable([{id:'line_one',parent:{type:'subscription_item_details',subscription_item_details:{subscription_item:'item_one'}}}])},
  subscriptions:{retrieve:async()=>({items:{data:[{id:'item_one'}]}})},
  creditNotes:{list:()=>iterable([{id:'note_one',status:'issued',refunds:[{refund:'fee',amount_refunded:1901}]}]),listLineItems:()=>iterable([{invoice_line_item:'line_one'}])},
 };
 await assert.rejects(remainingRentalPayment(stripeFixture,{id:'pi_one',amount_received:7200},5300),/reconciliation/,'provider allocation is validated through the real swap refund balance path');
 stripeFixture.creditNotes.list=()=>iterable([{id:'note_one',status:'issued',refunds:[{refund:'fee',amount_refunded:-1},{refund:'fee',amount_refunded:1901}]}]);
 await assert.rejects(remainingRentalPayment(stripeFixture,{id:'pi_one',amount_received:7200},5300),/reconciliation/,'negative allocations cannot be concealed by a later allocation');
 const ctx={db,scheduler:{runAfter:async()=>{}}},account=put('accounts',{email:'refund@example.invalid',stripeSubscriptionId:'sub_refund',membershipIntroChoice:'credit'});
 const args={accountId:account._id,subscriptionId:'sub_refund',invoiceId:'in_refund',paidMembershipPence:1900,periodEnd:Date.now()+30*86400000};
 for(const [index,debt] of [-1,0.5,Number.MAX_SAFE_INTEGER+1,NaN].entries()){
  const invalid=put('accounts',{email:`invalid-debt-${index}@example.invalid`,stripeSubscriptionId:`sub_invalid_${index}`,membershipCreditDebtPence:debt});
  await assert.rejects(membership.grantPaidInvoice.handler(ctx,{...args,accountId:invalid._id,subscriptionId:invalid.stripeSubscriptionId,invoiceId:`in_invalid_${index}`}),/debt needs reconciliation/i,'a corrupt debt cannot manufacture membership credit');
  assert.equal((tables.get('credits')??[]).filter(row=>row.accountId===invalid._id).length,0);
 }
 const {membershipCreditDebt}=load('convex/lib/creditLedger.ts');
 assert.throws(()=>membershipCreditDebt({membershipCreditDebtPence:Number.MAX_SAFE_INTEGER},1),/debt needs reconciliation/i,'debt increases cannot overflow');
 assert.throws(()=>membershipCreditDebt({membershipCreditDebtPence:1},-2),/debt needs reconciliation/i,'debt cannot become negative');
 const id=await membership.grantPaidInvoice.handler(ctx,args),grant=await db.get(id),credit=await db.get(grant.creditId);
 await db.patch(credit._id,creditDebit(credit,20).patch);
 await membership.revokeRefundedInvoice.handler(ctx,{invoiceId:args.invoiceId,membershipRefundedPence:1900});
 assert.equal(account.membershipCreditDebtPence,2000,'already used credit becomes future-credit offset');
 const balance=()=>tables.get('credits').filter(c=>c.accountId===account._id).reduce((n,c)=>n+usableCredit(c),0);assert.equal(balance(),0);
 await membership.revokeRefundedInvoice.handler(ctx,{invoiceId:args.invoiceId,membershipRefundedPence:1900});assert.equal(account.membershipCreditDebtPence,2000,'duplicate refund does not duplicate offset');
 await membership.grantPaidInvoice.handler(ctx,{...args,invoiceId:'in_next'});assert.equal(balance(),4.7);assert.equal(account.membershipCreditDebtPence,0);
 const reserved=put('accounts',{email:'reserved@example.invalid',stripeSubscriptionId:'sub_reserved'}),rid=await membership.grantPaidInvoice.handler(ctx,{...args,accountId:reserved._id,subscriptionId:'sub_reserved',invoiceId:'in_reserved'}),rg=await db.get(rid),rc=await db.get(rg.creditId);
 put('bookings',{guestEmail:reserved.email,status:'pending_payment',creditApplied:10});
 await membership.revokeRefundedInvoice.handler(ctx,{invoiceId:'in_reserved',membershipRefundedPence:1900});
 assert.equal(usableCredit(rc),0,'reserved refunded credit is unavailable to a second checkout');assert.equal(rc.remaining,10);assert.equal(rc.revokedPendingPence,1000);assert.equal(reserved.membershipCreditDebtPence,0);
 const debit=creditDebit(rc,10);assert.equal(debit.debtPence,1000,'only spending the reserved credit creates an offset');assert.equal(debit.patch.remaining,0);
 const waiting=put('accounts',{email:'waiting@example.invalid',stripeSubscriptionId:'sub_waiting'}),wid=await membership.grantPaidInvoice.handler(ctx,{...args,accountId:waiting._id,subscriptionId:'sub_waiting',invoiceId:'in_waiting'}),wg=await db.get(wid),wc=await db.get(wg.creditId);
 put('bookings',{accountId:waiting._id,guestEmail:'old@example.invalid',status:'pending_verification',checkoutCreditState:'unspent',creditApplied:10,creditAllocations:[{creditId:wc._id,amount:10,kind:'earned'}]});
 await membership.revokeRefundedInvoice.handler(ctx,{invoiceId:'in_waiting',membershipRefundedPence:1900});
 assert.equal(wc.remaining,10);assert.equal(wc.revokedPendingPence,1000);assert.equal(waiting.membershipCreditDebtPence,0,'pending verification preserves the reserved credit before it is spent');
 assert.equal(creditDebit(wc,10).debtPence,1000,'only later spending creates the offset');
 const {reconcileReleasedCredit}=load('convex/lib/checkoutCredit.ts');
 const waitingBooking=await db.query('bookings').withIndex('by_account_status',q=>q.eq('accountId',waiting._id).eq('status','pending_verification')).first();
 const other=put('bookings',{accountId:waiting._id,guestEmail:waiting.email,status:'pending_payment',creditApplied:5,creditAllocations:[{creditId:wc._id,amount:5,kind:'earned'}]});
 await db.patch(waitingBooking._id,{status:'cancelled'});await reconcileReleasedCredit(ctx,waitingBooking);
 assert.equal(wc.remaining,5);assert.equal(wc.revokedPendingPence,500,'the other checkout retains its reserved reversed credit');
 await reconcileReleasedCredit(ctx,waitingBooking);assert.equal(wc.remaining,5,'retries do not deduct twice');
 const unknown=put('bookings',{accountId:waiting._id,guestEmail:waiting.email,status:'pending_payment',creditApplied:5});
 await db.patch(other._id,{status:'cancelled'});await reconcileReleasedCredit(ctx,other);assert.equal(wc.remaining,5,'unallocated legacy reservation remains protected');
 await db.patch(unknown._id,{status:'cancelled'});await reconcileReleasedCredit(ctx,other);assert.equal(wc.remaining,0);assert.equal(wc.revokedPendingPence,0);assert.equal(wc.status,'spent');
 const funding=load('convex/lib/rentalCreditFunding.ts');
 for(const type of ['addition','extension','delivery','swap']){
  const customer=put('accounts',{email:`overlap-${type}@example.invalid`,stripeSubscriptionId:`sub_${type}`});
  const grantId=await membership.grantPaidInvoice.handler(ctx,{...args,accountId:customer._id,subscriptionId:`sub_${type}`,invoiceId:`in_${type}`});
  const source=await db.get((await db.get(grantId)).creditId),rental=put('bookings',{accountId:customer._id,status:'confirmed'});
  const table={addition:'rental_additions',extension:'booking_change_requests',delivery:'rental_delivery_quotes',swap:'rental_item_swaps'}[type];
  const activeField={addition:'activeAdditionId',extension:'activeExtensionId',delivery:'activeDeliveryQuoteId',swap:'activeItemSwapId'}[type];
  const request=put(table,{bookingId:rental._id,...(type==='addition'?{customerAccountId:customer._id,lineTotal:5}:{accountId:customer._id}),...(type==='extension'?{type:'extend',priceDelta:5,useAccountCredit:true}:{creditOptIn:true}),...(type==='delivery'?{amountPence:500}:{}),...(type==='swap'?{quote:{deltaPence:500}}:{})});
  rental[activeField]=request._id;
  const operation=await funding.reserveRentalCredit(ctx,{accountId:customer._id,bookingId:rental._id,operationType:type,operationId:request._id,requestedPence:500});
  Object.assign(request,{creditReservationId:operation._id,creditAppliedPence:500});
  const checkout=put('bookings',{accountId:customer._id,status:'pending_payment',creditApplied:5,creditAllocations:[{creditId:source._id,amount:5,kind:'earned'}]});
  await membership.revokeRefundedInvoice.handler(ctx,{invoiceId:`in_${type}`,membershipRefundedPence:1900});
  assert.equal(source.revokedPendingPence,1000,`${type} and checkout reservations remain protected`);
  assert.equal((await load('convex/lib/checkoutCredit.ts').availableCreditRows(ctx,customer._id))[0].availablePence,0);
  await db.patch(checkout._id,{status:'cancelled'});await reconcileReleasedCredit(ctx,checkout);
  assert.equal(source.revokedPendingPence,500,`${type} remains protected after checkout release`);
  await funding.consumeRentalCredit(ctx,type,request._id);assert.equal(customer.membershipCreditDebtPence,500);
  await funding.consumeRentalCredit(ctx,type,request._id);assert.equal(customer.membershipCreditDebtPence,500,'settlement replay cannot add debt twice');
  assert.equal(operation.state,'consumed');
 }
 const releaseCustomer=put('accounts',{email:'release-operation@example.invalid',stripeSubscriptionId:'sub_release_operation'});
 const releaseGrant=await membership.grantPaidInvoice.handler(ctx,{...args,accountId:releaseCustomer._id,subscriptionId:'sub_release_operation',invoiceId:'in_release_operation'});
 const releaseSource=await db.get((await db.get(releaseGrant)).creditId),releaseRental=put('bookings',{accountId:releaseCustomer._id,status:'confirmed'});
 const releaseQuote=put('rental_delivery_quotes',{bookingId:releaseRental._id,accountId:releaseCustomer._id,creditOptIn:true,amountPence:500});
 const releaseReservation=await funding.reserveRentalCredit(ctx,{accountId:releaseCustomer._id,bookingId:releaseRental._id,operationType:'delivery',operationId:releaseQuote._id,requestedPence:500});
 Object.assign(releaseQuote,{creditReservationId:releaseReservation._id,creditAppliedPence:500});
 await membership.revokeRefundedInvoice.handler(ctx,{invoiceId:'in_release_operation',membershipRefundedPence:1900});assert.equal(releaseSource.revokedPendingPence,500);
 await funding.releaseRentalCredit(ctx,'delivery',releaseQuote._id);assert.equal(releaseSource.revokedPendingPence,0);assert.equal(releaseSource.remaining,0);
 await funding.releaseRentalCredit(ctx,'delivery',releaseQuote._id);assert.equal(releaseCustomer.membershipCreditDebtPence,0,'release replay never spends credit or creates debt');
 const corruptCustomer=put('accounts',{email:'corrupt-reservation@example.invalid'}),corruptSource=put('credits',{accountId:corruptCustomer._id,kind:'earned',amount:5,remaining:5,revokedPendingPence:500,status:'active',expiresAt:Date.now()+86400000}),corruptBooking=put('bookings',{accountId:corruptCustomer._id,status:'cancelled',creditAllocations:[{creditId:corruptSource._id,amount:5}]});
 const corruptOperation=put('rental_credit_reservations',{accountId:corruptCustomer._id,bookingId:corruptBooking._id,operationType:'delivery',operationId:'corrupt-reconcile',state:'reserved',amountPence:600,allocations:[{creditId:corruptSource._id,amountPence:500,kind:'earned'}],createdAt:Date.now(),updatedAt:Date.now()});
 await reconcileReleasedCredit(ctx,corruptBooking);assert.equal(corruptSource.remaining,5,'malformed open reservation must not release frozen credit');assert.equal(corruptSource.revokedPendingPence,500);
 await db.patch(corruptOperation._id,{state:'released'});await reconcileReleasedCredit(ctx,corruptBooking);assert.equal(corruptSource.remaining,0,'normal reconciliation resumes once the corrupt reservation is resolved');
 const newStarter=put('accounts',{email:'new-rate@example.invalid',stripeSubscriptionId:'sub_new_rate',membershipTier:'plus'});
 const newGrantId=await membership.grantPaidInvoice.handler(ctx,{...args,accountId:newStarter._id,subscriptionId:'sub_new_rate',invoiceId:'in_new_rate'}),newGrant=await db.get(newGrantId);
 assert.equal(newGrant.earnedCreditPence,2090);
 await db.patch(newStarter._id,{membershipTier:'studio'});
 await membership.revokeRefundedInvoice.handler(ctx,{invoiceId:'in_new_rate',membershipRefundedPence:950});assert.equal(newGrant.revokedPence,1045,'refund uses recorded grant rate even after a tier change');
 await membership.revokeRefundedInvoice.handler(ctx,{invoiceId:'in_new_rate',membershipRefundedPence:1900});assert.equal(newGrant.revokedPence,2090);
 const historical=put('accounts',{email:'historical@example.invalid',stripeSubscriptionId:'sub_historical',membershipTier:'studio'});
 const historicalArgs={...args,accountId:historical._id,subscriptionId:'sub_historical',invoiceId:'in_historical',historicalBonusPercent:10,historicalPriceId:'price_previous',historicalTermsVersion:'terms_previous'};
 const historicalId=await membership.grantPaidInvoice.handler(ctx,historicalArgs),historicalGrant=await db.get(historicalId);
 assert.equal(historicalGrant.earnedCreditPence,2090,'a previous Starter invoice does not use today’s Studio bonus');
 assert.equal(await membership.grantPaidInvoice.handler(ctx,historicalArgs),historicalId);
 await assert.rejects(membership.grantPaidInvoice.handler(ctx,{...historicalArgs,historicalBonusPercent:30}),/historical terms mismatch/);
 await membership.revokeRefundedInvoice.handler(ctx,{invoiceId:historicalArgs.invoiceId,membershipRefundedPence:950});assert.equal(historicalGrant.revokedPence,1045);
 console.log('Membership refunds: mixed payment scopes, cash caps, pending/failed refunds, revocation retries, reserved credits and future-credit offsets passed.');
})().catch(e=>{console.error(e);process.exitCode=1;});
