const assert=require('node:assert/strict');
const {load,setMock}=require('./lib/rentalTestHarness.cjs');
let calls=[],loseResponse=false,paidSession,paidIntent,refunds=[],refundCreates=0,loseRefund=false,afterRefund;
class StripeMock {constructor(){this.checkout={sessions:{create:async(params,options)=>{calls.push({params,options});if(loseResponse){loseResponse=false;throw Error('response lost')}return {id:'cs_test_exchange',url:'https://checkout.stripe.com/c/pay/cs_test_exchange',mode:'payment',status:'open',payment_status:'unpaid',currency:'gbp',amount_total:1200,metadata:params.metadata}},retrieve:async()=>paidSession}};this.paymentIntents={retrieve:async()=>paidIntent};this.refunds={list:()=>({async *[Symbol.asyncIterator](){yield* refunds;}}),retrieve:async(id)=>refunds.find(item=>item.id===id),create:async(params,options)=>{refundCreates++;assert.equal(options.idempotencyKey,'dbc-active-exchange-compensation-attempt');const refund={id:'re_fixture',payment_intent:params.payment_intent,amount:params.amount,currency:'gbp',status:'succeeded',metadata:params.metadata};refunds.push(refund);if(afterRefund)afterRefund();if(loseRefund){loseRefund=false;throw Error('refund response lost');}return refund;}};}}
setMock('stripe',{default:StripeMock});
const checkout=load('convex/activeExchangeCheckout.ts');
const args={token:'renter',bookingId:'booking',id:'proposal'};
const attempt={_id:'attempt',managerRequestId:'exchange_proposal',managerFingerprint:'fingerprint',amountPence:1200,email:'renter@example.invalid',expiresAt:Date.now()+3600000};
let checkStatus='confirmed',bound=[];
const ctx={runMutation:async(ref,input)=>{if(ref.endsWith('.begin'))return attempt;if(ref.endsWith('.mark'))return {...attempt,state:'creating'};if(ref.endsWith('.bind')){bound.push(input);return;}throw Error('unexpected mutation '+ref)},runAction:async()=>({status:checkStatus,result:{}})};
(async()=>{
  process.env.STRIPE_SECRET_KEY='sk_test_fixture';delete process.env.ACTIVE_EXCHANGE_CHECKOUT_CREATOR_ENABLED;delete process.env.ACTIVE_EXCHANGE_SETTLEMENT_LIFECYCLE_QUALIFIED;
  await assert.rejects(checkout.create.handler(ctx,args),/unavailable/);assert.equal(calls.length,0);
  process.env.ACTIVE_EXCHANGE_CHECKOUT_CREATOR_ENABLED='enabled';process.env.ACTIVE_EXCHANGE_SETTLEMENT_LIFECYCLE_QUALIFIED='enabled';
  checkStatus='unknown';await assert.rejects(checkout.create.handler(ctx,args),/fresh check/);assert.equal(calls.length,0);
  checkStatus='confirmed';loseResponse=true;await assert.rejects(checkout.create.handler(ctx,args),/response lost/);assert.equal(bound.length,0);
  assert.deepEqual(await checkout.create.handler(ctx,args),{url:'https://checkout.stripe.com/c/pay/cs_test_exchange'});
  assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1],'lost provider response retries the exact idempotent request');assert.equal(calls[0].options.idempotencyKey,'dbc-active-exchange-attempt');assert.equal(calls[0].params.line_items[0].price_data.unit_amount,1200);assert.equal(calls[0].params.metadata.activeExchangeProposalId,'proposal');assert.equal(bound[0].sessionId,'cs_test_exchange');
  const metadata=calls[0].params.metadata;paidSession={id:'cs_test_exchange',mode:'payment',status:'complete',payment_status:'paid',currency:'gbp',amount_total:1200,payment_intent:'pi_fixture',metadata};paidIntent={id:'pi_fixture',status:'succeeded',currency:'gbp',amount:1200,amount_received:1200,metadata};
  const records=[],actions=[];const verifyCtx={runQuery:async ref=>ref.endsWith('.receiptStatus')?'exchange_pending':({...attempt,proposalId:'proposal',bookingId:'booking',sessionId:'cs_test_exchange'}),runMutation:async(ref,input)=>{records.push({ref,input});return {recorded:true}},runAction:async(ref,input)=>{actions.push({ref,input});return {paid:true}}};
  paidIntent.amount_received=1199;await assert.rejects(checkout.verifyPaid.handler(verifyCtx,{sessionId:'cs_test_exchange'}),/review/);assert.equal(records.length,0);paidIntent.amount_received=1200;
  assert.deepEqual(await checkout.verifyPaid.handler(verifyCtx,{sessionId:'cs_test_exchange'}),{bookingId:'booking',paid:true,swapStatus:'exchange_pending'});assert.equal(records[0].input.paymentIntentId,'pi_fixture');
  let status='applied';
  const settlementView={...verifyCtx,runQuery:(ref,args)=>ref.endsWith('.receiptStatus')?Promise.resolve(status):verifyCtx.runQuery(ref,args),runMutation:async()=>({recorded:true,replayed:true})};
  for(const ending of ['applied','refund_pending','refunded']){
    status=ending;
    assert.equal((await checkout.verifyPaid.handler(settlementView,{sessionId:'cs_test_exchange'})).swapStatus,ending);
  }

  paidSession.payment_status='unpaid';assert.deepEqual(await checkout.verifyPaid.handler(verifyCtx,{sessionId:'cs_test_exchange'}),{bookingId:'booking',paid:false});assert.equal(records.length,2,'a paid receipt records payment and queues revenue evidence once; unpaid does neither');
  paidSession.status='expired';paidSession.payment_intent=null;
  assert.deepEqual(await checkout.verifyTerminal.handler(verifyCtx,{sessionId:'cs_test_exchange',reason:'expired'}),{recorded:true,paid:false});assert.equal(records[2].input.reason,'expired');
  const rentalCheckout=load('convex/checkout.ts');
  const returning={...verifyCtx,runAction:async(ref,input)=>{
    if(ref==='activeExchangeCheckout.verifyTerminal')return checkout.verifyTerminal.handler(returning,input);
    throw Error('Unexpected return action '+ref);
  }};
  assert.deepEqual(await rentalCheckout.finalize.handler(returning,{sessionId:'cs_test_exchange'}),{bookingId:'booking',paid:false,expired:true,originalRentalCheckout:false});
  assert.equal(records.length,4,'An expired exchange return runs the same terminal reconciliation as its webhook');
  assert.equal(records.pop().input.reason,'expired');
  const paymentAlreadyRecorded={...verifyCtx,runMutation:async()=>({recorded:false,paid:true})};
  await assert.rejects(checkout.verifyTerminal.handler(paymentAlreadyRecorded,{sessionId:'cs_test_exchange',reason:'expired'}),/needs review/,'An existing paid receipt cannot be reported as expired');
  const providerRace={...verifyCtx,runAction:async(ref,input)=>{
    if(ref==='activeExchangeCheckout.verifyTerminal'){
      paidSession={...paidSession,status:'complete',payment_status:'paid',payment_intent:'pi_fixture'};
      return checkout.verifyTerminal.handler(providerRace,input);
    }
    if(ref==='activeExchangeCheckout.verifyPaid')return checkout.verifyPaid.handler(settlementView,input);
    throw Error('Unexpected race action '+ref);
  }};
  status='applied';
  assert.deepEqual(await rentalCheckout.finalize.handler(providerRace,{sessionId:'cs_test_exchange'}),{bookingId:'booking',paid:true,swapStatus:'applied'},'A newer paid receipt takes precedence over the earlier expiry read');
  for (const ending of ['exchange_pending', 'applied', 'refund_pending', 'refunded']) {
    status=ending;
    paidSession={...paidSession,status:'expired',payment_status:'unpaid',payment_intent:null};
    assert.deepEqual(await checkout.verifyPaid.handler({
      ...providerRace,runQuery:settlementView.runQuery,
    },{sessionId:'cs_test_exchange'}),{bookingId:'booking',paid:true,swapStatus:ending},
    'The active exchange verifier returns the fresh paid outcome and its exact settlement state');
  }
  paidSession.payment_status='unpaid';
  paidSession.status='complete';paidSession.payment_intent='pi_fixture';paidIntent.status='processing';paidIntent.amount_received=0;
  await assert.rejects(checkout.verifyTerminal.handler(verifyCtx,{sessionId:'cs_test_exchange',reason:'failed'}),/not final/);assert.equal(records.length,3);
  paidIntent.status='requires_payment_method';assert.deepEqual(await checkout.verifyTerminal.handler(verifyCtx,{sessionId:'cs_test_exchange',reason:'failed'}),{recorded:true,paid:false});assert.equal(records[3].input.reason,'failed');
  paidSession.payment_status='paid';assert.deepEqual(await checkout.verifyTerminal.handler(verifyCtx,{sessionId:'cs_test_exchange',reason:'failed'}),{recorded:false,paid:true});assert.equal(actions[0].ref,'activeExchangeCheckout.verifyPaid');assert.equal(records.length,4,'late paid status cannot be recorded as a failure');
  let receipt={paymentIntentId:'pi_fixture',amountPence:1200,attemptedAt:Date.now(),status:'unknown'};let fenceAllowed=true;
  let reviewFlagged=false;const refundCtx={runQuery:async()=>({...attempt,bookingId:'booking',sessionId:'cs_test_exchange',settlementDecision:'compensate'}),runAction:async(ref)=>{if(ref.endsWith('.verifyPaid'))return {paid:true,bookingId:'booking'};if(ref.endsWith('.fenceCompensation')){if(!fenceAllowed)throw Error('handover conflict');return {fenced:true};}throw Error('unexpected action '+ref)},runMutation:async(ref,input)=>{if(ref.endsWith('.prepareCompensationRefund'))return receipt;if(ref.endsWith('.recordCompensationRefund')){receipt=input.refund;return;}if(ref.endsWith('.flagCompensationHandoverReview')){reviewFlagged=true;return;}throw Error('unexpected mutation '+ref)}};
  delete process.env.ACTIVE_EXCHANGE_COMPENSATION_EXECUTION_QUALIFIED;await assert.rejects(checkout.reconcileCompensationRefund.handler(refundCtx,{id:'attempt'}),/unavailable/);
  process.env.ACTIVE_EXCHANGE_COMPENSATION_EXECUTION_QUALIFIED='enabled';fenceAllowed=false;await assert.rejects(checkout.reconcileCompensationRefund.handler(refundCtx,{id:'attempt'}),/handover conflict/);assert.equal(refundCreates,0);
  fenceAllowed=true;loseRefund=true;await assert.rejects(checkout.reconcileCompensationRefund.handler(refundCtx,{id:'attempt'}),/refund response lost/);assert.equal(refundCreates,1);
  assert.deepEqual(await checkout.reconcileCompensationRefund.handler(refundCtx,{id:'attempt'}),{status:'succeeded'});assert.equal(refundCreates,1,'ambiguous provider response recovers the exact refund rather than creating another');
  refunds=[];receipt={paymentIntentId:'pi_fixture',amountPence:1200,attemptedAt:Date.now(),status:'unknown'};afterRefund=()=>{fenceAllowed=false};
  assert.deepEqual(await checkout.reconcileCompensationRefund.handler(refundCtx,{id:'attempt'}),{status:'succeeded',handoverReview:true},'a handover conflict after Stripe succeeds requires review');
  assert.equal(receipt.status,'succeeded','a real refund receipt must be recorded even when a later handover conflicts');
  assert.equal(reviewFlagged,true,'the handover conflict is durably flagged after refund');
  refunds=[];receipt={paymentIntentId:'pi_fixture',amountPence:1200,attemptedAt:Date.now(),status:'unknown'};reviewFlagged=false;fenceAllowed=true;loseRefund=true;
  await assert.rejects(checkout.reconcileCompensationRefund.handler(refundCtx,{id:'attempt'}),/refund response lost/);
  assert.equal(reviewFlagged,true,'a handover conflict must be flagged even when the provider response is lost');
  const { put, db } = require('./lib/rentalTestHarness.cjs');
  const checkoutState=load('convex/activeExchangeCheckoutState.ts');
  const observed=put('active_exchange_checkout_attempts',{...attempt,state:'paid',bookingId:'booking',proposalId:'proposal',sessionId:'cs_test_exchange',paymentIntentId:'pi_fixture'});
  const readStatus=()=>checkoutState.receiptStatus.handler({db},{id:observed._id});
  assert.equal(await readStatus(),'exchange_pending');
  const operation=put('active_exchange_settlement_operations',{checkoutAttemptId:observed._id,bookingId:'booking',proposalId:'proposal',paymentSessionId:'cs_test_other',paymentIntentId:'pi_fixture',state:'applied'});
  assert.equal(await readStatus(),'exchange_pending','Applied settlement from another payment cannot confirm this exchange');
  await db.patch(operation._id,{paymentSessionId:'cs_test_exchange'});
  assert.equal(await readStatus(),'applied');
  await db.patch(observed._id,{settlementDecision:'compensate',compensationRefund:{status:'pending'}});
  assert.equal(await readStatus(),'refund_pending');
  await db.patch(observed._id,{compensationRefund:{status:'succeeded'}});
  assert.equal(await readStatus(),'refunded');
  console.log('PASS active exchange checkout orchestration: gated, stock-checked, idempotent provider request (mock Stripe)');
})().catch(error=>{console.error(error);process.exitCode=1});
