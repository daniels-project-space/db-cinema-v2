const assert=require('node:assert/strict');
const {createHmac}=require('node:crypto');
const h=require('./lib/rentalTestHarness.cjs');
const site=h.load('convex/activeExchangeDowngrade.ts');
const staging=h.load('convex/activeExchangeDowngradeStaging.ts');
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const secret='local-test-receipt-secret-32-bytes';
process.env.ACTIVE_EXCHANGE_DOWNGRADE_STAGING_ENABLED='enabled';
process.env.ACTIVE_EXCHANGE_DOWNGRADE_PROOF_PREPARATION_ENABLED='enabled';
process.env.ACTIVE_EXCHANGE_DOWNGRADE_RECEIPT_SECRET=secret;
process.env.ACTIVE_EXCHANGE_DOWNGRADE_STRIPE_ACCOUNT_ID='acct_123';
const account=h.put('accounts',{stripeCustomerId:'cus_Person1'});
const now=Date.now(),exchangeAt=now-10000,returnAt=now+100000;
const line={lineInstanceId:'old1',listingId:'listing1',qty:1};
const booking=h.put('bookings',{accountId:account._id,status:'active',rmv2Revision:3,lineItems:[line],
  checkoutLineFunding:[{card:40}],itemPaymentLedgerVersion:1,itemPaymentLedger:[{listingId:'listing1',qty:1,
  sources:[{paymentIntentId:'pi_Payment1',amountPence:4000}]}],stripePaymentIntentId:'pi_Payment1',
  stripeCheckoutSessionId:'cs_test_Session1',checkoutPaymentStatus:'paid',checkoutPaymentCurrency:'GBP',
  checkoutPaymentAmountPence:5000,rentalPaidPence:4000});
const plan={key:'plan'},quote='quote';
const proposal=h.put('active_exchange_proposals',{bookingId:booking._id,accountId:account._id,status:'accepted',lineIndex:0,
  quoteSnapshot:quote,settlementPlan:plan,replacementLineInstanceId:'new1',newLine:{qty:1},
  evidence:[{kind:'replacement_pickup',lineInstanceId:'new1',quantity:1,occurredAt:exchangeAt}]});
booking.activeExchangeProposalId=proposal._id;
const mapping=h.put('active_exchange_stock_mappings',{proposalId:proposal._id,bookingId:booking._id,bookingRevision:3,
  managerRequestId:'exchange_1234567890',exchangeAt,quoteSnapshot:quote,oldItems:[{itemId:'old'}],
  newItems:[{itemId:'old',start:exchangeAt-1000,returnAt:exchangeAt,quantity:1},{itemId:'new',start:exchangeAt,returnAt,quantity:1}],
  lineWindows:[{newItems:[{itemId:'new',start:exchangeAt,returnAt,quantity:1}]}]});
h.put('active_exchange_manager_operations',{proposalId:proposal._id,bookingId:booking._id,state:'confirmed',fingerprint:'manager',mappingId:mapping._id});
const consent=h.put('active_exchange_settlement_consents',{proposalId:proposal._id,bookingId:booking._id,accountId:account._id,
  quoteSnapshot:quote,deltaPence:-1000,restoredPence:0});
const handoverReceipt=JSON.stringify({requestId:mapping.managerRequestId,bookingId:String(booking._id),bookingRevision:3,
  quoteFingerprint:quote,replacementLineInstanceId:'new1',occurredAt:exchangeAt});
const op=h.put('active_exchange_downgrade_operations',{proposalId:proposal._id,bookingId:booking._id,accountId:account._id,
  bookingRevision:3,consentId:consent._id,quoteSnapshot:quote,planSnapshot:JSON.stringify(plan),refundPence:1000,
  refundSources:[{paymentIntentId:'pi_Payment1',amountPence:1000}],creditRestoredPence:0,state:'prepared',handoverReceipt,
  refundIntent:{key:'intent',amountPence:1000,sources:[{paymentIntentId:'pi_Payment1',amountPence:1000}]},
  refundAttempts:[{paymentIntentId:'pi_Payment1',amountPence:1000,stripeRefundId:'re_123',status:'succeeded'}]});
op.conversionGeneration=1;op.conversionLeaseUntil=now+180000;
const ctx={db:h.db};
(async()=>{
  op.managerDecision=JSON.stringify({requestId:mapping.managerRequestId,fingerprint:'manager',
    fundingCommitment:await site.fundingCommitment(op,booking,mapping)});
  const decision=JSON.parse(op.managerDecision);
  h.put('active_exchange_downgrade_manager_execution',{operationId:op._id,sourceIndex:0,needsReview:false,
    executionReceipt:JSON.stringify({version:2,fundingVersion:1,fundingCommitment:decision.fundingCommitment,
      requestId:mapping.managerRequestId,fingerprint:'manager',decisionReceipt:op.managerDecision,executionKey:'intent-0'})});
  await assert.rejects(staging.stage.handler(ctx,{id:op._id,generation:2,stockRevision:7}),/expired/);
  assert.deepEqual(await staging.stage.handler(ctx,{id:op._id,generation:1,stockRevision:7}),{stockRevision:7,replayed:false});
  assert.deepEqual(await staging.stage.handler(ctx,{id:op._id,generation:1,stockRevision:9}),{stockRevision:7,replayed:true});
  const read=await staging.read.handler(ctx,{id:op._id}),f=read.frozen;
  const proof={version:1,kind:'active_exchange_downgrade_refund_proof',requestId:f.requestId,fingerprint:f.fingerprint,
    bookingId:f.bookingId,bookingRevision:f.bookingRevision,stockRevision:read.stockRevision,decisionReceipt:f.decisionReceipt,
    executionReceipt:f.executionReceipt,quoteFingerprint:f.quoteFingerprint,handoverReceipt:f.handoverReceipt,
    operationId:f.operationId,refundId:f.refundId,paymentIntentId:f.paymentIntentId,amountPence:f.amountPence,
    currency:'gbp',livemode:false,merchantAccountId:'acct_123',issuedAt:now,expiresAt:now+60000};
  const receipt={version:1,kind:'active_exchange_downgrade_conversion',requestId:proof.requestId,fingerprint:proof.fingerprint,
    bookingId:proof.bookingId,bookingRevision:4,stockRevision:7,decisionReceipt:proof.decisionReceipt,
    executionReceipt:proof.executionReceipt,quoteFingerprint:proof.quoteFingerprint,handoverReceipt:proof.handoverReceipt,
    operationId:proof.operationId,refundId:proof.refundId,paymentIntentId:proof.paymentIntentId,amountPence:1000,
    currency:'gbp',livemode:false,merchantAccountId:'acct_123',windows:f.windows,appliedAt:now};
  const response={receipt:JSON.stringify(receipt),signature:createHmac('sha256',secret)
    .update('dbc-active-exchange-downgrade-conversion-v1\0'+JSON.stringify(canonical(receipt))).digest('hex'),replayed:true};
  await assert.rejects(staging.recordReceipt.handler(ctx,{id:op._id,generation:1,proof:{...proof,stockRevision:9},response}));
  await assert.rejects(staging.recordReceipt.handler(ctx,{id:op._id,generation:1,proof,response:{...response,signature:'0'.repeat(64)}}));
  assert.deepEqual(await staging.recordReceipt.handler(ctx,{id:op._id,generation:1,proof,response}),{replayed:false});
  assert.deepEqual(await staging.recordReceipt.handler(ctx,{id:op._id,generation:1,proof,response}),{replayed:true});
  assert.equal((await staging.read.handler(ctx,{id:op._id})).receipt,response.receipt);
  assert.equal(booking.rmv2Revision,3,'staging does not change booking');
  booking.rentalPaidPence=3999;
  await assert.rejects(staging.read.handler(ctx,{id:op._id}),/changed/);
  process.env.ACTIVE_EXCHANGE_DOWNGRADE_STAGING_ENABLED='disabled';
  await assert.rejects(staging.stage.handler(ctx,{id:op._id,generation:1,stockRevision:7}),/unavailable/);
  console.log('PASS durable downgrade staging, original revision replay, signed receipt, drift and closed gate');
})().catch(error=>{console.error(error);process.exitCode=1;});
