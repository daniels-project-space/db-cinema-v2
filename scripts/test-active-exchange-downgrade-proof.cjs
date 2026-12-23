const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { load } = require('./lib/rentalTestHarness.cjs');
const { signDowngradeProof, validDowngradeProofPayload, verifyDowngradeConversionReceipt } = load('convex/lib/activeExchangeDowngradeProof.ts');
const { verifyDowngradeStripeEvidence } = load('convex/activeExchangeDowngradeProof.ts');
const canonical = v => Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object'
  ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical(v[k])])) : v;
const secret = 'local-test-secret-only-32-bytes-long';
const mac = (domain, value) => createHmac('sha256', secret).update(domain + JSON.stringify(canonical(value))).digest('hex');
const now = Date.now();
const p = {version:1,kind:'active_exchange_downgrade_refund_proof',requestId:'exchange_abcdefghij',
  fingerprint:'fingerprint',bookingId:'booking',bookingRevision:2,stockRevision:3,decisionReceipt:'decision',
  executionReceipt:'execution',quoteFingerprint:'quote',handoverReceipt:'handover',operationId:'op',
  refundId:'re_123',paymentIntentId:'pi_123',amountPence:123,currency:'gbp',livemode:false,
  merchantAccountId:'acct_123',issuedAt:now,expiresAt:now+60000};
const windows = [{managerItemId:'item',start:now-1000,end:now+1000,quantity:1}];
const receipt = {version:1,kind:'active_exchange_downgrade_conversion',requestId:p.requestId,fingerprint:p.fingerprint,
  bookingId:p.bookingId,bookingRevision:3,stockRevision:3,decisionReceipt:p.decisionReceipt,executionReceipt:p.executionReceipt,
  quoteFingerprint:p.quoteFingerprint,handoverReceipt:p.handoverReceipt,operationId:p.operationId,refundId:p.refundId,
  paymentIntentId:p.paymentIntentId,amountPence:p.amountPence,currency:'gbp',livemode:false,merchantAccountId:p.merchantAccountId,
  windows,appliedAt:now-1000};
const response = r => ({receipt:JSON.stringify(r),signature:mac('dbc-active-exchange-downgrade-conversion-v1\0',r),replayed:true});
function provider(overrides={}) {
  const account={id:'acct_123'};
  const session={id:'cs_test_123',mode:'payment',status:'complete',payment_status:'paid',currency:'gbp',livemode:false,
    amount_total:1000,payment_intent:'pi_123',customer:'cus_123',metadata:{bookingId:'booking',rentalPaidPence:'1000'}};
  const intent={id:'pi_123',status:'succeeded',currency:'gbp',livemode:false,amount_received:1000,customer:'cus_123',
    metadata:{bookingId:'booking'},latest_charge:'ch_123'};
  const charge={id:'ch_123',payment_intent:'pi_123',livemode:false,currency:'gbp',payment_method_details:{type:'card'},
    paid:true,status:'succeeded',disputed:false,amount_captured:1000,amount_refunded:123};
  const refund={id:'re_123',status:'succeeded',currency:'gbp',amount:123,payment_intent:'pi_123',charge:'ch_123',
    metadata:{activeExchangeDowngrade:'op',sourceIndex:'0'}};
  Object.assign(account,overrides.account); Object.assign(session,overrides.session); Object.assign(intent,overrides.intent);
  Object.assign(charge,overrides.charge); Object.assign(refund,overrides.refund);
  let chargeReads=0;
  return {accounts:{retrieve:async()=>account},checkout:{sessions:{retrieve:async()=>session}},
    paymentIntents:{retrieve:async()=>intent},charges:{retrieve:async()=>({...charge,...(++chargeReads>1?overrides.refreshed:{})})},
    refunds:{list:async function*(){yield refund; if(overrides.duplicate) yield refund;}}};
}
const frozen={bookingId:'booking',sessionId:'cs_test_123',customerId:'cus_123',checkoutAmountPence:1000,
  rentalPaidPence:1000,refundId:'re_123',paymentIntentId:'pi_123',amountPence:123,operationId:'op'};
(async()=>{
  assert.equal(validDowngradeProofPayload(p,now),true);
  assert.equal(validDowngradeProofPayload(p,now+60000),false);
  assert.equal(validDowngradeProofPayload({...p,extra:true},now),false);
  const proof=await signDowngradeProof(p,secret);
  assert.equal(proof.signature,mac('dbc-active-exchange-downgrade-proof-v1\0',p));
  await assert.rejects(signDowngradeProof(p,'short'));
  assert.equal((await verifyDowngradeConversionReceipt(response(receipt),p,secret,windows)).replayed,true);
  await assert.rejects(verifyDowngradeConversionReceipt({...response(receipt),signature:'0'.repeat(64)},p,secret,windows));
  await assert.rejects(verifyDowngradeConversionReceipt(response({...receipt,amountPence:124}),p,secret,windows));
  await assert.rejects(verifyDowngradeConversionReceipt(response(receipt),p,secret,[{...windows[0],quantity:2}]));
  await assert.rejects(verifyDowngradeConversionReceipt(response({...receipt,appliedAt:Date.now()+60000}),p,secret,windows));
  assert.deepEqual(await verifyDowngradeStripeEvidence(provider(),frozen,'acct_123',false),{merchantAccountId:'acct_123',livemode:false});
  for(const override of [{account:{id:'acct_other'}},{session:{payment_status:'unpaid'}},{intent:{livemode:true}},
    {charge:{disputed:true}},{charge:{payment_method_details:{type:'link'}}},{refund:{status:'pending'}},
    {refund:{metadata:{}}},{duplicate:true},{refreshed:{disputed:true}},{refreshed:{amount_refunded:124}}]) {
    await assert.rejects(verifyDowngradeStripeEvidence(provider(override),frozen,'acct_123',false));
  }
  console.log('PASS downgrade proof, signed receipt, replay windows and Stripe evidence boundaries');
})().catch(error=>{console.error(error);process.exitCode=1;});
