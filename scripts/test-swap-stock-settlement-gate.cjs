const assert=require('node:assert/strict');
const {setMock}=require('./lib/rentalTestHarness.cjs');
process.env.STRIPE_SECRET_KEY='sk_test_fixture';
let creates=0,acquire='unknown',bookingAvailable=true,sourceAllowed=true,corrupt,retrieved;
setMock('stripe',{default:class{constructor(){this.checkout={sessions:{retrieve:async()=>retrieved,create:async args=>{creates++;const result={id:`cs_test_${creates}`,url:`https://checkout.stripe.com/c/pay/cs_test_${creates}`,status:'open',payment_status:'unpaid',mode:'payment',currency:'gbp',amount_total:args.line_items[0].price_data.unit_amount,expires_at:args.expires_at,metadata:args.metadata};if(corrupt)corrupt(result);return result;}}};this.paymentIntents={retrieve:async()=>{throw Error('paid replay reached intent attestation')}};}}});
const payments=require('./lib/rentalTestHarness.cjs').load('convex/rentalSwapPayments.ts');
let swap={_id:'swap-1',bookingId:'booking-1',status:'accepted',acceptedAt:Date.now(),acceptedEmail:'fixture@example.invalid',expiresAt:Date.now()+3600000,quote:{deltaPence:100},oldLine:{title:'old'},newLine:{title:'new'}};
const events=[];
const ctx={
  runQuery:async ref=>{if(ref==='diditShadow.bookingSourceAllowed')return sourceAllowed;if(ref==='rentalSwapState.context')return {swap,booking:{}};throw Error(`Unexpected query ${ref}`)},
  runMutation:async(ref,args)=>{
    events.push(ref);
    if(ref==='adminAuth.assertAdminInternal')return;
    if(ref==='rentalSwapState.resumeReview')return swap;
    if(ref==='rentalSwapState.accept')return swap;
    if(ref==='swapStockOperations.prepareSwapClaim'){
      if(!bookingAvailable)throw Error('The original equipment booking needs review.');
      return 'claim';
    }
    if(ref==='rentalSwapState.markSessionCreationStarted')return {started:true,replayed:false};
    if(ref==='rentalSwapState.bindSession')return;
    throw Error(`Unexpected mutation ${ref}`);
  },
  runAction:async(ref,args)=>{
    events.push(`${ref}:${args.id}`);
    if(ref==='swapStockOperations.recover')return {status:acquire};
    throw Error(`Unexpected action ${ref}`);
  },
};

(async()=>{
  const args={token:'fixture',id:swap._id,confirmed:true,expectedDeltaPence:100};
  await assert.rejects(payments.accept.handler(ctx,args),/reconciled/,'an uncertain prepared stock claim blocks link creation');
  assert.equal(creates,0,'Stripe is not called until Rental Manager confirms the reservation');

  acquire='confirmed';events.length=0;
  const result=await payments.accept.handler(ctx,args);
  assert.equal(result.url,'https://checkout.stripe.com/c/pay/cs_test_1');
  assert.equal(creates,1);
  assert.deepEqual(events,['rentalSwapState.accept','swapStockOperations.prepareSwapClaim','swapStockOperations.recover:claim','rentalSwapState.markSessionCreationStarted','rentalSwapState.bindSession']);
  assert(!events.some(event=>event.includes('beginExecution')),'a payment link is backed by a prepared reservation, not started execution');
  sourceAllowed=false;
  await assert.rejects(payments.accept.handler(ctx,args),/original payment remains locked/,'a pending source prevents the action from exposing the unpaid link');
  await assert.rejects(payments.resumeReview.handler(ctx,{token:'fixture',id:swap._id,confirmed:true}),/original payment remains locked/,'admin resume does not expose an unpaid link while the source is pending');
  sourceAllowed=true;

  for(const change of [session=>session.mode='subscription',session=>session.amount_total++,session=>session.currency='usd',session=>session.metadata.itemSwapId='foreign',session=>session.metadata.cardDuePence='999',session=>session.status='expired',session=>session.url='https://example.invalid/']) {
    corrupt=change;events.length=0;
    await assert.rejects(payments.accept.handler(ctx,args),/provider review/);
    assert(!events.includes('rentalSwapState.bindSession'),'a mismatched session must never be bound or exposed');
  }
  corrupt=undefined;

  swap.sessionId='cs_test_saved';retrieved={id:swap.sessionId,status:'open',payment_status:'unpaid',mode:'subscription',currency:'gbp',amount_total:100,metadata:{itemSwapId:swap._id}};
  await assert.rejects(payments.accept.handler(ctx,args),/session needs review/,'a saved wrong-mode session cannot be reused');
  delete swap.sessionId;
  corrupt=session=>{session.status='complete';session.payment_status='paid';session.url=null;session.payment_intent='pi_paid'};
  await assert.rejects(payments.accept.handler(ctx,args),/paid replay reached intent attestation/,'a paid idempotent replay reaches payment verification rather than being replaced');
  corrupt=undefined;

  swap={...swap,_id:'swap-stale'};bookingAvailable=false;events.length=0;
  await assert.rejects(payments.accept.handler(ctx,{...args,id:swap._id}),/booking needs review/,'a rental that changed before reservation cannot receive a payment link');
  assert.equal(creates,11,'a stale or cancelled rental cannot create another payment session');
  console.log('PASS synthetic swap stock gate: unknown stock blocks payment links; prepared stock allows a link; execution is deferred until payment; stale rentals stay blocked.');
})().catch(error=>{console.error(error);process.exitCode=1;});
