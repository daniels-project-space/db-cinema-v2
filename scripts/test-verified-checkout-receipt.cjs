const assert=require('node:assert/strict');
const {load,db,put}=require('./lib/rentalTestHarness.cjs');
const checkout=load('convex/checkout.ts');
  assert.deepEqual(checkout.checkoutMailTransportReadiness({gmailReady:false,resendReady:true,privateVerificationEnabled:false}),{confirmation:true,paidVerification:true},'a verified Resend sender keeps checkout available when Gmail is not ready');
  assert.deepEqual(checkout.checkoutMailTransportReadiness({gmailReady:true,resendReady:false,privateVerificationEnabled:false}),{confirmation:true,paidVerification:true},'a verified Gmail sender can send ordinary paid-verification email when private Gmail-only mode is off');
  assert.deepEqual(checkout.checkoutMailTransportReadiness({gmailReady:true,resendReady:false,privateVerificationEnabled:true}),{confirmation:true,paidVerification:true},'a ready Gmail business sender can support private verification mail');
  assert.deepEqual(checkout.checkoutMailTransportReadiness({gmailReady:false,resendReady:true,privateVerificationEnabled:true}),{confirmation:true,paidVerification:false},'private verification mail cannot fall back to Resend when Gmail is unavailable');
  assert.deepEqual(checkout.checkoutMailTransportReadiness({gmailReady:false,resendReady:false,privateVerificationEnabled:true}),{confirmation:false,paidVerification:false},'checkout fails closed when neither authorized sender is ready');
const bookings=load('convex/bookings.ts');

(async()=>{
  const session={id:'cs-receipt',status:'complete',payment_status:'paid',amount_total:10000,currency:'gbp',
    payment_intent:'pi-receipt',metadata:{bookingId:'booking-receipt'}};
  const sb={paymentIntents:{retrieve:async id=>({id,status:'succeeded',amount_received:10000,currency:'gbp'})},
    invoicePayments:{list:async()=>({data:[]})}};
  const receipt=await checkout.verifiedCheckoutReceipt(sb,session);
  assert.deepEqual(receipt,{paymentIntentId:'pi-receipt',amountTotalPence:10000,currency:'gbp',paymentStatus:'paid'});
  const stripeCustomer=(customer)=>({...sb,paymentIntents:{retrieve:async id=>({...await sb.paymentIntents.retrieve(id),customer})}});
  const ownedSession={...session,customer:{id:'cus_owner'}};
  assert.deepEqual(await checkout.verifiedCheckoutReceipt(stripeCustomer('cus_owner'),ownedSession),receipt);
  await assert.rejects(()=>checkout.verifiedCheckoutReceipt(stripeCustomer({id:'cus_other'}),ownedSession),/payment customer does not match/);
  const {payment_intent:directIntent,...invoiceSession}={...session,invoice:'in_receipt'};
  const paymentRow={invoice:'in_receipt',status:'paid',amount_paid:10000,currency:'gbp',payment:{type:'payment_intent',payment_intent:directIntent}};
  let invoiceHasMore=true;
  let invoiceRows=[paymentRow];
  let verifiedIntents=0;
  const invoiceStripe={
    invoicePayments:{list:async args=>{
      assert.deepEqual(args,{invoice:'in_receipt',status:'paid',limit:100});
      return {data:invoiceRows,has_more:invoiceHasMore};
    }},
    paymentIntents:{retrieve:async id=>{verifiedIntents++;return sb.paymentIntents.retrieve(id)}},
  };
  await assert.rejects(()=>checkout.verifiedCheckoutReceipt(invoiceStripe,invoiceSession),/payment history is incomplete/);
  assert.equal(verifiedIntents,0,'A partial history cannot attest the first payment as the only one');
  invoiceHasMore=false;
  assert.deepEqual(await checkout.verifiedCheckoutReceipt(invoiceStripe,invoiceSession),receipt);
  paymentRow.invoice='in_other';
  await assert.rejects(()=>checkout.verifiedCheckoutReceipt(invoiceStripe,invoiceSession),/does not match the checkout invoice/);
  paymentRow.invoice={id:'in_receipt'};
  paymentRow.status='open';
  await assert.rejects(()=>checkout.verifiedCheckoutReceipt(invoiceStripe,invoiceSession),/does not match the checkout invoice/);
  paymentRow.status='paid';
  assert.deepEqual(await checkout.verifiedCheckoutReceipt(invoiceStripe,invoiceSession),receipt);
  paymentRow.amount_paid=9999;
  await assert.rejects(()=>checkout.verifiedCheckoutReceipt(invoiceStripe,invoiceSession),/amount, currency or source/);
  paymentRow.amount_paid=10000;
  paymentRow.currency='eur';
  await assert.rejects(()=>checkout.verifiedCheckoutReceipt(invoiceStripe,invoiceSession),/amount, currency or source/);
  paymentRow.currency='gbp';
  const externalPayment={...paymentRow,payment:{type:'payment_record',payment_record:'pr_external'}};
  invoiceRows=[paymentRow,externalPayment];
  await assert.rejects(()=>checkout.verifiedCheckoutReceipt(invoiceStripe,invoiceSession),/multiple payments/);
  invoiceRows=[externalPayment];
  await assert.rejects(()=>checkout.verifiedCheckoutReceipt(invoiceStripe,invoiceSession),/amount, currency or source/);
  for(const status of ['open','expired',null]) await assert.rejects(()=>checkout.verifiedCheckoutReceipt(sb,{...session,status}),/complete checkout/);
  await assert.rejects(()=>checkout.verifiedCheckoutReceipt({...sb,paymentIntents:{retrieve:async()=>({status:'succeeded',amount_received:9999,currency:'gbp'})}},session),/amount or currency/);
  await assert.rejects(()=>checkout.verifiedCheckoutReceipt({...sb,paymentIntents:{retrieve:async()=>({status:'requires_capture',amount_received:10000,currency:'gbp'})}},session),/amount or currency/);
  await assert.rejects(()=>checkout.verifiedCheckoutReceipt({...sb,paymentIntents:{retrieve:async()=>({id:'pi-other',status:'succeeded',amount_received:10000,currency:'gbp'})}},session),/amount or currency/, 'a different payment cannot attest this checkout');
  await assert.rejects(()=>checkout.verifiedCheckoutReceipt({...sb,paymentIntents:{retrieve:async()=>null}},session),/amount or currency/, 'a missing provider receipt fails closed');

  const setup={id:'cs-setup-receipt',mode:'setup',status:'complete',payment_status:'no_payment_required',
    amount_total:null,currency:'gbp',payment_intent:null};
  assert.deepEqual(await checkout.verifiedCheckoutReceipt(sb,setup),{
    paymentIntentId:undefined,amountTotalPence:0,currency:'gbp',paymentStatus:'no_payment_required',
  });
  await assert.rejects(()=>checkout.verifiedCheckoutReceipt(sb,{...setup,mode:'payment'}),/complete checkout amount/);
  await assert.rejects(()=>checkout.verifiedCheckoutReceipt(sb,{...setup,amount_total:0,payment_intent:'pi-unexpected'}),/marked a charged checkout as unpaid/);

  const booking=put('bookings',{status:'pending_payment',stripeCheckoutSessionId:session.id,total:100,currency:'GBP',checkoutExpectedAmountPence:10000,
    verificationProvider:'didit',idVerifyStatus:'required',lineItems:[]});
  const receiptScheduled=[];
  const ctx={db,scheduler:{runAfter:async(delay,ref,args)=>receiptScheduled.push({delay,ref,args})}};
  await assert.rejects(()=>bookings.recordPaidCheckoutReceipt.handler(ctx,{bookingId:booking._id,sessionId:session.id,
    paymentIntentId:'pi-receipt',amountTotalPence:9999,currency:'gbp',paymentStatus:'paid'}),/amount or currency/);
  await assert.rejects(()=>bookings.recordPaidCheckoutReceipt.handler(ctx,{bookingId:booking._id,sessionId:session.id,
    paymentIntentId:'pi-receipt',amountTotalPence:10000,currency:'usd',paymentStatus:'paid'}),/amount or currency/);
  await assert.rejects(()=>bookings.recordPaidCheckoutReceipt.handler(ctx,{bookingId:booking._id,sessionId:session.id,
    paymentIntentId:'pi-receipt',amountTotalPence:10001,currency:'gbp',paymentStatus:'paid'}),/amount or currency/);
  assert.equal(booking.checkoutPaidAt,undefined,'invalid provider receipts never mark a booking paid');
  await bookings.recordPaidCheckoutReceipt.handler(ctx,{bookingId:booking._id,sessionId:session.id,
    paymentIntentId:'pi-receipt',amountTotalPence:10000,currency:'gbp',paymentStatus:'paid'});
  assert.equal(booking.checkoutPaymentAmountPence,10000);assert.equal(booking.checkoutPaymentCurrency,'GBP');
  assert.equal(booking.checkoutPaymentStatus,'paid');assert.equal(booking.checkoutPaidAt>0,true);
  const closedArgs={sessionId:session.id,paymentIntentId:'pi-receipt',amountTotalPence:10000,currency:'gbp',paymentStatus:'paid'};
  for(const [status,noHandover] of [['returned',false],['cancelled',false],['returned',true]]){
    const closed=put('bookings',{...booking,status,...(noHandover?{noHandoverClosureFence:{}}:{})});
    const result=await bookings.recordPaidCheckoutReceipt.handler(ctx,{...closedArgs,bookingId:closed._id});
    assert.equal(result.closed,true);
    assert.equal(result.rentalReturned??false,status==='returned'&&!noHandover);
    const confirmClosed=await bookings.confirm.handler(ctx,{bookingId:closed._id,paymentIntentId:'pi-receipt'});
    assert.equal(confirmClosed.rentalReturned,status==='returned'&&!noHandover);
  }
  const approved=put('bookings',{status:'pending_verification',stripeCheckoutSessionId:'cs-verified-retry',stripePaymentIntentId:'pi-verified-retry',
    total:100,currency:'GBP',checkoutExpectedAmountPence:10000,checkoutPaidAt:Date.now()-1000,checkoutPaymentAmountPence:10000,
    checkoutPaymentCurrency:'GBP',checkoutPaymentStatus:'paid',checkoutLocalStockStatus:'allocated_local',
    verificationProvider:'didit',idVerifyStatus:'verified',idVerificationSource:'didit',idVerifiedAt:Date.now()-2000,
    diditDecisionAt:Date.now()-2000,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},lineItems:[]});
  receiptScheduled.length=0;
  const approvedReceipt=await bookings.recordPaidCheckoutReceipt.handler(ctx,{bookingId:approved._id,sessionId:'cs-verified-retry',
    paymentIntentId:'pi-verified-retry',amountTotalPence:10000,currency:'gbp',paymentStatus:'paid'});
  assert.equal(approvedReceipt.awaitingVerification,false,'Didit approval must let the guarded confirmation action continue');
  const scheduledConfirmations=()=>receiptScheduled.filter(job=>job.ref==='checkout.confirmAfterVerification');
  assert.deepEqual(scheduledConfirmations(),[],'An unchanged receipt replay preserves the existing confirmation worker backoff');

  const approvedBeforeTransition=put('bookings',{...approved,status:'pending_payment'});
  const transitionArgs={bookingId:approvedBeforeTransition._id,sessionId:'cs-verified-retry',paymentIntentId:'pi-verified-retry',
    amountTotalPence:10000,currency:'gbp',paymentStatus:'paid'};
  const transitionedReceipt=await bookings.recordPaidCheckoutReceipt.handler(ctx,transitionArgs);
  assert.equal(transitionedReceipt.awaitingVerification,false);
  assert.equal(approvedBeforeTransition.status,'pending_verification','Processing existing payment evidence advances the pending booking');
  assert.deepEqual(scheduledConfirmations(),[{delay:0,ref:'checkout.confirmAfterVerification',args:{bookingId:approvedBeforeTransition._id,attempt:1}}],
    'An approved booking that advances schedules the guarded confirmation once');
  await bookings.recordPaidCheckoutReceipt.handler(ctx,transitionArgs);
  assert.equal(scheduledConfirmations().length,1,'A second receipt with the same evidence never schedules another confirmation worker');

  const partial=put('bookings',{status:'pending_payment',stripeCheckoutSessionId:'cs-partial-credit',total:0,currency:'GBP',subtotal:100,discount:0,creditApplied:0.01,
    verificationProvider:'didit',idVerifyStatus:'required',lineItems:[]});
  await assert.rejects(()=>bookings.recordPaidCheckoutReceipt.handler(ctx,{bookingId:partial._id,sessionId:'cs-partial-credit',amountTotalPence:0,currency:'gbp',paymentStatus:'no_payment_required'}),/zero-payment checkout/);
  const zero=put('bookings',{status:'pending_payment',stripeCheckoutSessionId:'cs-credit',total:0,currency:'GBP',subtotal:100,discount:0,creditApplied:100,
    verificationProvider:'didit',idVerifyStatus:'required',lineItems:[]});
  await bookings.recordPaidCheckoutReceipt.handler(ctx,{bookingId:zero._id,sessionId:'cs-credit',amountTotalPence:0,currency:'gbp',paymentStatus:'no_payment_required'});
  assert.equal(zero.checkoutPaymentStatus,'no_payment_required');
  const incompleteFee=put('bookings',{status:'pending_payment',stripeCheckoutSessionId:'cs-fee-underfunded',total:0,currency:'GBP',subtotal:100,discount:0,creditApplied:100,sameDayFee:10,
    verificationProvider:'didit',idVerifyStatus:'required',lineItems:[]});
  await assert.rejects(()=>bookings.recordPaidCheckoutReceipt.handler(ctx,{bookingId:incompleteFee._id,sessionId:'cs-fee-underfunded',amountTotalPence:0,currency:'gbp',paymentStatus:'no_payment_required'}),/zero-payment checkout/,'credit must cover the same-day fee too');
  assert.equal(incompleteFee.checkoutPaidAt,undefined,'an underfunded zero-payment receipt is never recorded');
  const coveredFee=put('bookings',{status:'pending_payment',stripeCheckoutSessionId:'cs-fee-covered',total:0,currency:'GBP',subtotal:100,discount:0,creditApplied:110,sameDayFee:10,verificationProvider:'didit',idVerifyStatus:'required',lineItems:[]});
  await bookings.recordPaidCheckoutReceipt.handler(ctx,{bookingId:coveredFee._id,sessionId:'cs-fee-covered',amountTotalPence:0,currency:'gbp',paymentStatus:'no_payment_required'});
  assert.equal(coveredFee.checkoutPaymentStatus,'no_payment_required','credit may cover the same-day fee in full');
  const coverage=load('convex/lib/cleanCompletedRental.ts').checkoutCreditFullyCoversDue;
  const discounted={subtotal:100,discount:10,deliveryFee:5,sameDayFee:9,creditApplied:104};
  assert.equal(coverage(discounted),true,'credit covers the post-discount equipment, delivery and same-day amounts');
  assert.equal(coverage({...discounted,creditApplied:103.99}),false,'one penny of the fee may not be omitted');
  for(const sameDayFee of [-1,NaN,Infinity]) assert.equal(coverage({...discounted,sameDayFee}),false,'invalid same-day fee evidence fails closed');
  assert.equal(coverage({subtotal:100,discount:10,creditApplied:90}),true,'historical bookings without a same-day fee keep their recorded calculation');

  const setupSession={id:'cs-setup',status:'complete',mode:'setup',payment_status:'no_payment_required',amount_total:0,currency:'gbp',
    customer:'cus-rental',setup_intent:'seti-rental',metadata:{bookingId:'booking-setup'}};
  const setupClient={setupIntents:{retrieve:async id=>({id,status:'succeeded',customer:'cus-rental',payment_method:'pm-rental',usage:'off_session'})},
    paymentMethods:{retrieve:async id=>({id,type:'card',customer:'cus-rental'})},invoicePayments:{list:async()=>({data:[]})}};
  assert.deepEqual(await checkout.checkoutSavedCard(setupSession,setupClient),{customerId:'cus-rental',paymentMethodId:'pm-rental'});
  await assert.rejects(()=>checkout.checkoutSavedCard({...setupSession,setup_intent:null},setupClient),/reusable card could not be saved/);
  await assert.rejects(()=>checkout.checkoutSavedCard(setupSession,{...setupClient,setupIntents:{retrieve:async id=>({id,status:'requires_action',customer:'cus-rental',payment_method:'pm-rental'})}}),/SetupIntent has not successfully saved/);
  await assert.rejects(()=>checkout.checkoutSavedCard(setupSession,{...setupClient,setupIntents:{retrieve:async id=>({id,status:'succeeded',customer:'cus-other',payment_method:'pm-rental'})}}),/SetupIntent has not successfully saved/);
  await assert.rejects(()=>checkout.checkoutSavedCard(setupSession,{...setupClient,setupIntents:{retrieve:async id=>({id,status:'succeeded',customer:'cus-rental',payment_method:'pm-rental',usage:'on_session'})}}),/SetupIntent has not successfully saved/);
  await assert.rejects(()=>checkout.checkoutSavedCard(setupSession,{...setupClient,paymentMethods:{retrieve:async id=>({id,type:'card',customer:'cus-other'})}}),/not attached to this rental customer/);
  await assert.rejects(()=>checkout.checkoutSavedCard(setupSession,{...setupClient,setupIntents:{retrieve:async()=>({id:'seti-other',status:'succeeded',customer:'cus-rental',payment_method:'pm-rental',usage:'off_session'})}}),/SetupIntent has not successfully saved/);
  await assert.rejects(()=>checkout.checkoutSavedCard(setupSession,{...setupClient,paymentMethods:{retrieve:async()=>({id:'pm-other',type:'card',customer:'cus-rental'})}}),/not attached to this rental customer/);
  const subscriptionSession={...setupSession,setup_intent:null,subscription:'sub-rental'};
  const subscriptionClient={...setupClient,subscriptions:{retrieve:async id=>({id,customer:'cus-rental',pending_setup_intent:'seti-rental'})}};
  assert.deepEqual(await checkout.checkoutSavedCard(subscriptionSession,subscriptionClient),{customerId:'cus-rental',paymentMethodId:'pm-rental'});
  await assert.rejects(()=>checkout.checkoutSavedCard(subscriptionSession,{...subscriptionClient,subscriptions:{retrieve:async()=>({id:'sub-other',customer:'cus-rental',default_payment_method:'pm-rental'})}}),/subscription does not belong/);
  await assert.rejects(()=>checkout.checkoutSavedCard(subscriptionSession,{...subscriptionClient,setupIntents:{retrieve:async()=>({id:'seti-other',status:'succeeded',customer:'cus-rental',payment_method:'pm-rental',usage:'off_session'})}}),/reusable card could not be saved/);

  const paidCardSession={id:'cs-paid-card',status:'complete',mode:'payment',payment_status:'paid',amount_total:10000,currency:'gbp',
    customer:'cus-rental',payment_intent:'pi-saved-card',metadata:{bookingId:'booking-paid-card'}};
  const paidCardClient={paymentIntents:{retrieve:async id=>({id,status:'succeeded',customer:'cus-rental',setup_future_usage:'off_session',payment_method:'pm-rental'})},
    paymentMethods:{retrieve:async id=>({id,type:'card',customer:'cus-rental'})},invoicePayments:{list:async()=>({data:[]})}};
  assert.deepEqual(await checkout.checkoutSavedCard(paidCardSession,paidCardClient),{customerId:'cus-rental',paymentMethodId:'pm-rental'});
  await assert.rejects(()=>checkout.checkoutSavedCard(paidCardSession,{...paidCardClient,paymentIntents:{retrieve:async()=>({id:'pi-other',status:'succeeded',customer:'cus-rental',setup_future_usage:'off_session',payment_method:'pm-rental'})}}),/reusable card could not be saved/);
  await assert.rejects(()=>checkout.checkoutSavedCard(paidCardSession,{...paidCardClient,paymentIntents:{retrieve:async id=>({id,status:'succeeded',customer:'cus-rental',setup_future_usage:null,payment_method:'pm-rental'})}}),/reusable card could not be saved/);

  const security=load('shared/rentalSecurity.ts');
  const unready=put('bookings',{status:'pending_verification',securityPolicyVersion:security.IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION,
    savedCardStatus:'needs_setup',lineItems:[],guestEmail:'unready@example.invalid'});
  await assert.rejects(()=>bookings.confirm.handler({db,scheduler:{runAfter:async()=>{}}},{bookingId:unready._id}),/successful reusable-card setup/);
  unready.checkoutPaidAt=Date.now();unready.stripeCheckoutSessionId='cs-unready';const scheduled=[],alerts=[];let attempts=0;
  const recoveryCtx={runQuery:async()=>unready,runAction:async()=>{attempts++;throw Object.assign(Error('provider unavailable'),{type:'StripeConnectionError'})},runMutation:async(ref,a)=>alerts.push({ref,a}),scheduler:{runAfter:async(ms,ref,args)=>scheduled.push({ms,ref,args})}};
  await checkout.recoverPendingSavedCard.handler(recoveryCtx,{bookingId:unready._id,attempt:1});
  assert.deepEqual(scheduled[0].args,{bookingId:unready._id,sessionId:unready.stripeCheckoutSessionId,attempt:2});assert.equal(alerts.length,0);
  await checkout.recoverPendingSavedCard.handler(recoveryCtx,{bookingId:unready._id,attempt:3});
  assert.equal(alerts[0].ref,'savedCardState.alertRecoveryFailure');
  unready.savedCardStatus='saved';await checkout.recoverPendingSavedCard.handler(recoveryCtx,{bookingId:unready._id,attempt:1});assert.equal(attempts,2,'saved receipts are not retried');
  unready.savedCardStatus='needs_setup';recoveryCtx.runAction=async()=>{throw Error('card receipt does not match')};
  await checkout.recoverPendingSavedCard.handler(recoveryCtx,{bookingId:unready._id,attempt:1});assert.equal(scheduled.length,1,'permanent errors are not retried');assert.equal(alerts.length,2);
  console.log('PASS Stripe checkout receipts: payment and credit coverage are verified; reusable cards require a successful, customer-bound SetupIntent or payment method before confirmation.');
})().catch(error=>{console.error(error);process.exitCode=1;});
