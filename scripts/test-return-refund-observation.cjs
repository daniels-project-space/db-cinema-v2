// Fixture-only read observation; no provider/network or financial write.
const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { observeReturnRefunds, returnRefundObservationSnapshot } = load('convex/lib/returnRefundObservation.ts');
const bookingId = 'booking-fixture';
const cash = { paymentIntentId:'pi_cash', amountPence:1000, stripeRefundId:'re_cash', status:'succeeded' };
const hold = { paymentIntentId:'pi_hold', amountPence:500, stripeRefundId:'re_hold', status:'succeeded' };
const booking = () => ({ controlsSnapshot:'fixture', depositAmount:10, depositKept:0, paymentSources:[{paymentIntentId:'pi_cash',securityPence:1000}], returnDecision:{legacyRefundTracked:true,legacyRefundPence:1000,capturedHoldRefunds:[{paymentIntentId:'pi_hold',amountPence:500}]}, depositReturnReceipts:[{...cash}], depositReturnReceiptHistory:[],depositHoldReturnReceipts:[{...hold}],depositHoldReturnReceiptHistory:[] });
const receipt = (id, pi, amount, status, captured=false, attempt) => ({id,payment_intent:pi,amount,currency:'gbp',status,metadata:{dbc_deposit_return_booking:bookingId,dbc_deposit_return_source:pi,dbc_deposit_return_pence:String(amount),...(captured?{dbc_deposit_return_type:'captured_hold'}:{}),...(attempt?{dbc_deposit_return_attempt:attempt}:{})}});
const base = () => new Map([['re_cash',receipt('re_cash','pi_cash',1000,'succeeded')],['re_hold',receipt('re_hold','pi_hold',500,'succeeded',true)]]);
function provider(rows, options={}) {
 const calls=[];
 return {calls, refunds:{retrieve:async id=>{calls.push(['retrieve',id]);if(options.fail)throw Error('fixture provider failure');return rows.get(id)},list:async({payment_intent})=>{calls.push(['list']);return {data:options.list??[...rows.values()].filter(row=>row.payment_intent===payment_intent),has_more:options.hasMore??false}},create:async()=>{throw Error('A read-only observation must never create a refund');}}, balanceTransactions:{retrieve:async id=>{calls.push(['balance',id]);return options.balance}}, rawRequest:async()=>{calls.push(['approval']);return options.approval}};
}
(async()=>{
 let rows=base(),client=provider(rows),b=booking(),result=await observeReturnRefunds(client,bookingId,b);
 assert.equal(result.cash.state,'succeeded');assert.equal(result.cash.confirmedPence,1000);assert.equal(result.capturedHold.state,'succeeded');
 assert.deepEqual(client.calls.map(c=>c[0]),['retrieve','list','retrieve','list']);
 rows=base();client=provider(rows,{list:[rows.get('re_cash'),{...rows.get('re_cash'),id:'re_duplicate'}]});result=await observeReturnRefunds(client,bookingId,booking());assert.equal(result.cash.state,'unavailable','A stored receipt ID does not rule out a second matching provider refund');
 result=await observeReturnRefunds(provider(rows,{list:[{...rows.get('re_cash'),amount:999}]}),bookingId,booking());assert.equal(result.cash.state,'unavailable','Matching metadata with the wrong amount needs review');
 result=await observeReturnRefunds(provider(rows,{list:[{...rows.get('re_cash'),status:'pending'}]}),bookingId,booking());assert.equal(result.cash.state,'unavailable','Conflicting provider read and list statuses cannot confirm a refund');
 rows=base();rows.get('re_cash').status='failed';client=provider(rows);result=await observeReturnRefunds(client,bookingId,booking());assert.equal(result.cash.state,'failed');assert.equal(result.capturedHold.state,'succeeded');
 rows=base();rows.get('re_cash').status='pending';result=await observeReturnRefunds(provider(rows),bookingId,booking());assert.equal(result.cash.state,'pending');
 for(const change of [{currency:'usd'},{amount:999},{payment_intent:'pi_other'},{metadata:{dbc_deposit_return_booking:'other'}},{status:'mystery'}]){rows=base();Object.assign(rows.get('re_cash'),change);result=await observeReturnRefunds(provider(rows),bookingId,booking());assert.equal(result.cash.state,'unavailable','Mismatched or unknown receipts never confirm');}
 b=booking();b.depositReturnReceipts=[];result=await observeReturnRefunds(provider(base()),bookingId,b);assert.equal(result.cash.state,'unobserved');
 b=booking();delete b.depositReturnReceipts[0].stripeRefundId;rows=base();result=await observeReturnRefunds(provider(rows,{list:[rows.get('re_cash')]}),bookingId,b);assert.equal(result.cash.state,'succeeded','A unique exact provider receipt can be read without a saved ID');
 result=await observeReturnRefunds(provider(rows,{list:[rows.get('re_cash'),{...rows.get('re_cash'),id:'re_second'}]}),bookingId,b);assert.equal(result.cash.state,'unavailable','Duplicate matches require review');
 result=await observeReturnRefunds(provider(rows,{list:Array.from({length:101},()=>({id:'re_unrelated'}))}),bookingId,b);assert.equal(result.cash.state,'unavailable','Provider listing is bounded');
 result=await observeReturnRefunds(provider(rows,{list:[rows.get('re_cash')],hasMore:true}),bookingId,b);assert.equal(result.cash.state,'unavailable','An incomplete provider page cannot prove uniqueness');
 b=booking();b.depositReturnReceipts[0].approvalRequestId='apreq_fixture';delete b.depositReturnReceipts[0].stripeRefundId;
 result=await observeReturnRefunds(provider(base(),{approval:{id:'apreq_fixture',object:'v2.core.approval_request',action:'refund.create',status:'pending'}}),bookingId,b);assert.equal(result.cash.state,'pending');
 result=await observeReturnRefunds(provider(base(),{approval:{id:'apreq_fixture',object:'v2.core.approval_request',action:'refund.create',status:'unexpected'}}),bookingId,b);assert.equal(result.cash.state,'unavailable','Unknown approval statuses are not pending confirmation');
 for(const [field,refundId] of [['depositReturnReceipts','re_cash'],['depositHoldReturnReceipts','re_hold']]){
  b=booking();const group=field==='depositReturnReceipts'?'cash':'capturedHold';b[field][0].approvalRequestId='apreq_fixture';delete b[field][0].stripeRefundId;
  const approval={id:'apreq_fixture',object:'v2.core.approval_request',action:'refund.create',status:'succeeded',status_details:{succeeded:{result:{object:'refund',id:refundId}}}};
  client=provider(base(),{approval});result=await observeReturnRefunds(client,bookingId,b);assert.equal(result[group].state,'succeeded',`${group} approved refund is confirmed only after reading its exact receipt`);assert(client.calls.some(call=>call[0]==='retrieve'&&call[1]===refundId));
  result=await observeReturnRefunds(provider(base(),{approval:{...approval,status_details:{succeeded:{result:{object:'refund',id:'re_wrong'}}}}}),bookingId,b);assert.equal(result[group].state,'unavailable',`${group} approval pointing at an unknown receipt is not confirmed`);
  result=await observeReturnRefunds(provider(base(),{approval:{...approval,action:'other'}}),bookingId,b);assert.equal(result[group].state,'unavailable',`${group} wrong approval action is not accepted`);
  result=await observeReturnRefunds(provider(base(),{approval:{...approval,status:'rejected'}}),bookingId,b);assert.equal(result[group].state,'failed',`${group} rejected approval is shown as failed`);
 }
 b=booking();delete b.returnDecision.legacyRefundTracked;delete b.depositAmount;delete b.depositKept;result=await observeReturnRefunds(provider(base()),bookingId,b);assert.equal(result.cash.state,'unavailable','Incomplete historical amounts do not become a zero refund');
 b=booking();delete b.returnDecision.legacyRefundTracked;b.depositAmount=10;b.depositKept=0;delete b.returnDecision.depositKept;result=await observeReturnRefunds(provider(base()),bookingId,b);assert.equal(result.cash.state,'unavailable','A projected default is not a frozen retained amount');
 b.returnDecision.depositKept=11;result=await observeReturnRefunds(provider(base()),bookingId,b);assert.equal(result.cash.state,'unavailable','A retained amount exceeding the deposit is invalid');
 b=booking();delete b.returnDecision.capturedHoldRefunds;result=await observeReturnRefunds(provider(base()),bookingId,b);assert.equal(result.capturedHold.state,'unavailable','Missing historical hold allocations do not prove no refund is due');
 b=booking();b.depositReturnReceipts[0].attemptKey='retry_1';b.depositReturnReceiptHistory=[{...cash,stripeRefundId:'re_old',failureBalanceTransactionId:'txn_old'}];rows=base();rows.set('re_cash',receipt('re_cash','pi_cash',1000,'succeeded',false,'retry_1'));rows.set('re_old',{...receipt('re_old','pi_cash',1000,'failed'),failure_balance_transaction:'txn_old'});
 const balance={id:'txn_old',source:'re_old',type:'refund_failure',currency:'gbp',amount:1000,status:'available'};
 result=await observeReturnRefunds(provider(rows,{balance}),bookingId,b);assert.equal(result.cash.state,'succeeded','A verified returned prior attempt does not hide the current receipt');
 rows.get('re_old').status='succeeded';result=await observeReturnRefunds(provider(rows,{balance}),bookingId,b);assert.equal(result.cash.state,'unavailable','A previous successful attempt makes the result ambiguous');
 b=booking();b.depositReturnReceipts.push({...cash});client=provider(base());result=await observeReturnRefunds(client,bookingId,b);assert.equal(result.cash.state,'unavailable');assert.equal(client.calls.filter(c=>c[1]==='re_cash').length,0,'Duplicate stored receipts fail before lookup');
 result=await observeReturnRefunds(provider(base(),{fail:true}),bookingId,booking());assert.equal(result.cash.state,'unavailable','Provider failure is not presented as confirmation');
 b=booking();b.returnDecision.capturedHoldRefunds=Array.from({length:13},(_,i)=>({paymentIntentId:`pi_h${i}`,amountPence:100}));b.depositHoldReturnReceipts=b.returnDecision.capturedHoldRefunds.map((row,i)=>({...row,stripeRefundId:`re_h${i}`}));rows=base();for(let i=0;i<13;i++)rows.set(`re_h${i}`,receipt(`re_h${i}`,`pi_h${i}`,100,'succeeded',true));client=provider(rows);result=await observeReturnRefunds(client,bookingId,b);assert.equal(result.capturedHold.state,'unavailable','Request budget exhaustion is unconfirmed');assert.equal(client.calls.length,12,'Provider request count stays bounded across both groups');
 b=booking();const snap=returnRefundObservationSnapshot(b);b.depositReturnReceipts[0].status='failed';assert.notEqual(returnRefundObservationSnapshot(b),snap,'Concurrent receipt changes invalidate the observation');
 console.log('PASS synthetic read-only return refund observations: identities, prior attempts, ambiguity, bounds and errors');
})().catch(error=>{console.error(error);process.exitCode=1});
