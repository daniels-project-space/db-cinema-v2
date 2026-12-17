const assert=require('node:assert/strict'),h=require('./lib/rentalTestHarness.cjs');
process.env.STRIPE_SECRET_KEY='sk_test_fixture';
const bookingId='bookings-fixture',customer='cus_fixture',method='pm_fixture';
const session={id:'cs_fixture',status:'complete',payment_status:'paid',mode:'payment',amount_total:6500,currency:'gbp',customer,payment_intent:'pi_fixture',metadata:{bookingId}};
const payment={id:'pi_fixture',status:'succeeded',amount_received:6500,currency:'gbp',customer,payment_method:method,setup_future_usage:'off_session'};
const setup={id:'seti_fixture',status:'succeeded',customer,payment_method:method,usage:'off_session'};
const subscription={id:'sub_fixture',customer,default_payment_method:method};
class StripeFixture{constructor(){this.checkout={sessions:{retrieve:async()=>session}};this.paymentIntents={retrieve:async()=>payment};this.setupIntents={retrieve:async()=>setup};this.paymentMethods={retrieve:async()=>({id:method,type:'card',customer})};this.subscriptions={retrieve:async()=>subscription};this.invoicePayments={list:async()=>({data:[{invoice:session.invoice,status:'paid',amount_paid:payment.amount_received,currency:payment.currency,payment:{type:'payment_intent',payment_intent:payment.id}}]})}}}
h.setMock('stripe',{default:StripeFixture});
const checkout=h.load('convex/checkout.ts'),policy=h.load('shared/rentalSecurity.ts');
const booking={status:'pending_verification',checkoutPaidAt:Date.now(),stripeCheckoutSessionId:session.id,stripePaymentIntentId:payment.id,securityPolicyVersion:policy.SETUP_INTENT_SECURITY_POLICY_VERSION,total:65,currency:'GBP',savedCardLimit:50,savedCardStatus:'awaiting_payment'};
const calls=[];let apply=true;
const ctx={runQuery:async()=>booking,runMutation:async(ref,args)=>{calls.push({ref,args});return ref==='savedCardState.save'?apply:true}};
(async()=>{
 await checkout.prepareSavedCard.handler(ctx,{bookingId});assert.equal(calls[0].ref,'savedCardState.save');assert.equal(calls[0].args.customerId,customer);assert.equal(calls[0].args.paymentMethodId,method);
 calls.length=0;payment.setup_future_usage=null;await assert.rejects(checkout.prepareSavedCard.handler(ctx,{bookingId}),/future payments/);assert.deepEqual(calls,[{ref:'savedCardState.failed',args:{bookingId,sessionId:booking.stripeCheckoutSessionId}}]);
 payment.setup_future_usage='off_session';calls.length=0;payment.amount_received=6400;await assert.rejects(checkout.prepareSavedCard.handler(ctx,{bookingId}),/future payments/);assert.equal(calls.some(x=>x.ref==='savedCardState.save'),false);
 payment.amount_received=6500;calls.length=0;apply=false;await assert.rejects(checkout.prepareSavedCard.handler(ctx,{bookingId}),/could not be recorded/);
 apply=true;
 Object.assign(session,{mode:'subscription',subscription:subscription.id,amount_total:8400,invoice:'in_fixture'});
 delete session.payment_intent;
 Object.assign(payment,{amount_received:8400,setup_future_usage:null});
 Object.assign(booking,{checkoutExpectedAmountPence:8400,checkoutPaymentAmountPence:8400,checkoutPaymentStatus:'paid',checkoutPaymentCurrency:'GBP'});
 calls.length=0;await checkout.prepareSavedCard.handler(ctx,{bookingId});
 assert.equal(calls[0].args.paymentMethodId,method,'A paid membership checkout recovers its owned subscription card with the exact rental and membership total');
 for(const [object,key,value,error] of [
   [subscription,'customer','cus_other',/does not belong/],
   [booking,'checkoutPaymentAmountPence',6500,/recorded rental payment/],
   [session,'id','cs_other',/not confirmed/],
 ]) {
   const original=object[key];object[key]=value;calls.length=0;
   await assert.rejects(checkout.prepareSavedCard.handler(ctx,{bookingId}),error);
   assert.deepEqual(calls.map(x=>x.ref),['savedCardState.failed']);
   object[key]=original;
 }
 delete session.subscription;delete session.invoice;
 calls.length=0;apply=true;session.mode='setup';session.payment_status='no_payment_required';session.amount_total=0;session.setup_intent=setup.id;delete session.payment_intent;
 session.metadata={bookingId,securityPolicyVersion:booking.securityPolicyVersion,savedCardLimitPence:'5000'};
 Object.assign(booking,{checkoutPaymentStatus:'no_payment_required',checkoutPaymentAmountPence:0,checkoutPaymentCurrency:'GBP',checkoutExpectedAmountPence:0,rentalPaidPence:0});delete booking.stripePaymentIntentId;
 await checkout.prepareSavedCard.handler(ctx,{bookingId});assert.equal(calls[0].ref,'savedCardState.save','zero-due SetupIntent checkout recovers its saved-card receipt');assert.equal(calls[0].args.customerId,customer);assert.equal(calls[0].args.paymentMethodId,method);
 calls.length=0;session.amount_total=500;await assert.rejects(checkout.prepareSavedCard.handler(ctx,{bookingId}),/checkout mode does not match/);assert.deepEqual(calls.map(x=>x.ref),['savedCardState.failed'],'a setup session with a nonzero amount is rejected');
 session.amount_total=0;session.mode='payment';
 calls.length=0;delete booking.checkoutPaidAt;await checkout.prepareSavedCard.handler(ctx,{bookingId});assert.equal(calls.length,0,'unpaid booking cannot reach Stripe or save');
 booking.checkoutPaidAt=Date.now();const scheduled=[],alerts=[];let attempts=0;
 const retryCtx={runQuery:async()=>booking,runAction:async()=>{attempts++;throw Object.assign(Error('unavailable'),{type:'StripeConnectionError'})},runMutation:async(ref)=>alerts.push(ref),scheduler:{runAfter:async(ms,ref,args)=>scheduled.push({ms,ref,args})}};
 await checkout.recoverPendingSavedCard.handler(retryCtx,{bookingId,attempt:1});assert.equal(scheduled[0].args.attempt,2);
 await checkout.recoverPendingSavedCard.handler(retryCtx,{bookingId,attempt:3});assert.equal(alerts[0],'savedCardState.alertRecoveryFailure');
 booking.savedCardStatus='saved';await checkout.recoverPendingSavedCard.handler(retryCtx,{bookingId,attempt:1});assert.equal(attempts,2);
 booking.savedCardStatus='needs_setup';retryCtx.runAction=async()=>{throw Error('receipt mismatch')};await checkout.recoverPendingSavedCard.handler(retryCtx,{bookingId,attempt:1});assert.equal(scheduled.length,1,'permanent failures are not retried');assert.equal(alerts.length,2);
 await checkout.recoverPendingSavedCard.handler(retryCtx,{bookingId,sessionId:'cs_old',attempt:3});
 assert.equal(alerts.length,2,'A queued retry from a replaced checkout cannot alert about the current rental');
 await checkout.prepareSavedCard.handler(ctx,{bookingId,sessionId:'cs_old'});
 assert.equal(calls.length,0,'A replaced checkout is rejected before the card worker reads or updates payment');
 const failed=h.load('convex/savedCardState.ts').failed;
 const patches=[];
 const failedCtx={db:{get:async()=>booking,patch:async(id,change)=>patches.push({id,change})}};
 booking.savedCardStatus='awaiting_payment';
 await failed.handler(failedCtx,{bookingId,sessionId:'cs_old'});
 assert.deepEqual(patches,[],'A failed in-flight attempt cannot mark a newer checkout as needing a card');
 booking.cancellationDecision={};
 await failed.handler(failedCtx,{bookingId,sessionId:booking.stripeCheckoutSessionId});
 assert.deepEqual(patches,[],'A cancelled rental cannot be moved back to card setup');
 delete booking.cancellationDecision;
 booking.status='returned';
 await failed.handler(failedCtx,{bookingId,sessionId:booking.stripeCheckoutSessionId});
 assert.deepEqual(patches,[],'A returned rental cannot be moved back to card setup');
 booking.status='pending_verification';
 await failed.handler(failedCtx,{bookingId,sessionId:booking.stripeCheckoutSessionId});
 assert.deepEqual(patches,[{id:bookingId,change:{savedCardStatus:'needs_setup'}}]);
 console.log('PASS paid pending Stripe receipt: exact payment, off-session usage, owned card and accepted database write required; no live calls.');
})().catch(e=>{console.error(e);process.exitCode=1});
