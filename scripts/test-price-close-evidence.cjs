const assert=require('node:assert/strict'),h=require('./lib/rentalTestHarness.cjs');
h.setMock('./lib/rentalRevenueSync',{rentalRevenueSnapshot:async()=>null,queueChangedRentalRevenue:async()=>{}});
let session,expireResult,expireThrows=false,afterExpireFailure,expireCalls=0,intent;
h.setMock('stripe',{default:class{constructor(){
 this.checkout={sessions:{retrieve:async()=>session,expire:async()=>{
  expireCalls++;
  if(expireThrows){
   if(afterExpireFailure)session=afterExpireFailure;
   throw Error('payment race');
  }
  return expireResult;
 }}};
 this.paymentIntents={retrieve:async id=>{assert.equal(id,'pi_original');return intent}};
}}});
process.env.STRIPE_SECRET_KEY='sk_test_fixture';process.env.ADMIN_TOKEN='price-close-owner';
const state=h.load('convex/rentalPriceState.ts'),payments=h.load('convex/rentalPricePayments.ts');
const booking=h.put('bookings',{status:'confirmed'}),now=Date.now();
const row=h.put('rental_price_adjustments',{bookingId:booking._id,status:'awaiting_payment',acceptedAt:now-1000,sessionId:'cs_fixture',delta:5});booking.activePriceAdjustmentId=row._id;
const dbctx={db:h.db,scheduler:{runAfter:async()=>{}}};
let currentRow=row;
const ctx={runQuery:async ref=>{if(ref==='rentalPriceState.context')return {request:currentRow,booking};throw Error(`unexpected query ${ref}`)},runMutation:async(ref,args)=>{if(ref==='rentalPriceState.close')return state.close.handler(dbctx,args);if(ref==='rentalPriceState.authorizeAdminWrite')return state.authorizeAdminWrite.handler(dbctx,args);if(ref==='rentalPriceState.applyPaid')return state.applyPaid.handler(dbctx,args);throw Error(`unexpected mutation ${ref}`)}};
const args={token:process.env.ADMIN_TOKEN,id:row._id};
const original={id:'cs_fixture',status:'open',payment_status:'unpaid',currency:'gbp',amount_total:500,metadata:{priceAdjustmentId:row._id}};
(async()=>{
 await assert.rejects(state.close.handler(dbctx,{id:row._id,status:'expired'}),/confirmed.*expired unpaid/);
 await assert.rejects(state.close.handler(dbctx,{id:row._id,status:'expired',expiredSessionEvidence:{sessionId:'cs_other',status:'expired',paymentStatus:'unpaid',currency:'gbp',amountPence:500,checkedAt:now}}),/confirmed.*expired unpaid/);
 session=original;expireThrows=true;await assert.rejects(payments.withdraw.handler(ctx,args),/payment race/);assert.equal(booking.activePriceAdjustmentId,row._id);assert.equal(row.status,'awaiting_payment');
 expireThrows=false;expireResult={...original,status:'expired',amount_total:501};await assert.rejects(payments.withdraw.handler(ctx,args),/receipt needs review/);assert.equal(booking.activePriceAdjustmentId,row._id);
 const originalIntent={id:'pi_original',status:'processing',amount:500,amount_received:0,currency:'gbp',metadata:{priceAdjustmentId:row._id}};
 session={...original,id:'cs_other'};
 const beforeInvalidExpiry=expireCalls;
 await assert.rejects(payments.withdraw.handler(ctx,args),/receipt needs review|not been confirmed/);
 assert.equal(expireCalls,beforeInvalidExpiry,'An unexpected provider session cannot be expired');
 session={...original,status:'expired',payment_intent:originalIntent.id};
 for(const changes of [{},{status:'canceled',amount_received:1},{status:'canceled',amount:501},{status:'canceled',metadata:{priceAdjustmentId:'different-proposal'}}]){
  intent={...originalIntent,...changes};
  await assert.rejects(payments.withdraw.handler(ctx,args),/still unresolved/);
  assert.equal(booking.activePriceAdjustmentId,row._id);
  assert.equal(row.status,'awaiting_payment');
 }
 session=original;
 expireResult={...original,status:'expired'};assert.deepEqual(await payments.withdraw.handler(ctx,args),{withdrawn:true});assert.equal(row.status,'withdrawn');assert.equal(booking.activePriceAdjustmentId,undefined);assert.equal(row.expiredSessionEvidence.sessionId,'cs_fixture');
 await state.close.handler(dbctx,{id:row._id,status:'withdrawn'});
 row.expiredSessionEvidence.checkedAt=now-500;const originalCheckedAt=row.expiredSessionEvidence.checkedAt;
 await state.close.handler(dbctx,{id:row._id,status:'withdrawn',expiredSessionEvidence:{...row.expiredSessionEvidence,checkedAt:now}});assert.equal(row.expiredSessionEvidence.checkedAt,originalCheckedAt,'a concurrent matching retry preserves the first evidence timestamp');
 await assert.rejects(state.close.handler(dbctx,{id:row._id,status:'withdrawn',expiredSessionEvidence:{...row.expiredSessionEvidence,amountPence:501}}),/confirmed.*expired unpaid/);
 const unknown=h.put('rental_price_adjustments',{bookingId:booking._id,status:'accepted',acceptedAt:now-1000,delta:5});booking.activePriceAdjustmentId=unknown._id;await assert.rejects(state.close.handler(dbctx,{id:unknown._id,status:'withdrawn'}),/confirmed.*expired unpaid/);assert.equal(booking.activePriceAdjustmentId,unknown._id);
 const paid=h.put('rental_price_adjustments',{bookingId:booking._id,status:'awaiting_payment',acceptedAt:now-1000,sessionId:'cs_fixture',paymentIntentId:'pi_paid',delta:5});booking.activePriceAdjustmentId=paid._id;await assert.rejects(state.close.handler(dbctx,{id:paid._id,status:'expired',expiredSessionEvidence:{sessionId:'cs_fixture',status:'expired',paymentStatus:'unpaid',amountPence:500,currency:'gbp',checkedAt:now}}),/paid or unresolved/);assert.equal(booking.activePriceAdjustmentId,paid._id);
 const proposal=h.put('rental_price_adjustments',{bookingId:booking._id,status:'awaiting_acceptance',delta:5});booking.activePriceAdjustmentId=proposal._id;await state.close.handler(dbctx,{id:proposal._id,status:'expired'});assert.equal(proposal.status,'expired');
 const scheduled=h.put('rental_price_adjustments',{bookingId:booking._id,status:'awaiting_payment',acceptedAt:now-1000,sessionId:'cs_fixture',delta:5});booking.activePriceAdjustmentId=scheduled._id;session={...original,status:'expired',metadata:{priceAdjustmentId:scheduled._id}};
 const cronErrors=[];
 const cronCtx={runQuery:async()=>[scheduled],runMutation:async(ref,input)=>{if(ref==='rentalPriceState.close')return state.close.handler(dbctx,input);if(ref==='rentalPriceState.reconciliationResult'){if(input.error)cronErrors.push(input.error);return}throw Error(`unexpected mutation ${ref}`)}};
 session.payment_intent='pi_original';
 intent={...originalIntent,metadata:{priceAdjustmentId:scheduled._id}};
 await payments.reconcile.handler(cronCtx,{});
 assert.equal(scheduled.status,'awaiting_payment','The worker preserves the proposal and lock while the intent is unresolved');
 assert.equal(booking.activePriceAdjustmentId,scheduled._id);
 assert.match(cronErrors[0],/still unresolved/);
 intent.status='canceled';
 await payments.reconcile.handler(cronCtx,{});assert.equal(scheduled.status,'expired','scheduled recovery also records verified expiry evidence');assert.equal(scheduled.expiredSessionEvidence.amountPence,500);
 const account=h.put('accounts',{email:'fixture@example.invalid'});
 Object.assign(booking,{accountId:account._id,total:10,subtotal:10,depositAmount:0,invoiceSnapshot:{number:'IN-ORIGINAL'},lineItems:[{title:'Camera',start:now-86400000,end:now+86400000,qty:1,lineTotal:10}]});
 const racing=h.put('rental_price_adjustments',{bookingId:booking._id,accountId:account._id,status:'awaiting_payment',acceptedAt:now-1000,acceptanceText:'Accepted £15',sessionId:'cs_fixture',currentTotal:10,newTotal:15,delta:5});
 booking.activePriceAdjustmentId=racing._id;currentRow=racing;
 const racingSession={...original,metadata:{priceAdjustmentId:racing._id}};
 const paidAtStripe={...racingSession,status:'complete',payment_status:'paid',payment_intent:'pi_original'};
 intent={...originalIntent,status:'succeeded',amount_received:500,metadata:{priceAdjustmentId:racing._id}};
 session=racingSession;expireThrows=true;afterExpireFailure=paidAtStripe;
 assert.deepEqual(await payments.withdraw.handler(ctx,{...args,id:racing._id}),{bookingId:booking._id,paid:true,closed:false});
 assert.equal(racing.status,'applied');
 assert.equal(booking.total,15);
 assert.equal(booking.priceAdjustmentCharges.length,1);
 assert.deepEqual(await payments.withdraw.handler(ctx,{...args,id:racing._id}),{bookingId:booking._id,paid:true,closed:false});
 assert.equal(booking.priceAdjustmentCharges.length,1,'A paid race retry does not apply the adjustment or invoice twice');
 console.log('PASS price closure requires bound expired-unpaid evidence and preserves locks during payment races.');
})().catch(error=>{console.error(error);process.exitCode=1});
