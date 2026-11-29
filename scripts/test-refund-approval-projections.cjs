const assert=require('node:assert/strict');
const {load,db,put}=require('./lib/rentalTestHarness.cjs');
process.env.ADMIN_TOKEN='fixture-owner';
const swaps=load('convex/rentalSwapState.ts'),security=load('convex/securityChargeState.ts');
const deposit=load('shared/depositRefundStatus.ts'),cancellation=load('convex/cancellationRecovery.ts');
const booking=put('bookings',{securityPolicyVersion:'2026-10-refundable-assessment-v2',depositAmount:25});
const receipt={status:'awaiting_approval',amountPence:2500,approvalRequestId:'apreq_fixture',approvalUrl:'https://evil.invalid/approval'};
const refund=put('rental_refunds',{bookingId:booking._id,refundReceipts:[receipt]});
const swap=put('rental_item_swaps',{bookingId:booking._id,status:'review',quote:{deltaPence:-2500,restore:[]},refundJobId:refund._id});
const charge=put('rental_security_charges',{bookingId:booking._id,kind:'damage',amountPence:2500,state:'paid',refundReceipt:receipt});
const job=put('rental_cancellations',{bookingId:booking._id,status:'processing',receipts:[receipt]});
const ctx={db,scheduler:{runAfter:async()=>{}}},args={token:process.env.ADMIN_TOKEN,bookingId:booking._id,admin:true};
const valid='https://dashboard.stripe.com/acct_fixture/settings/approvals/requests/apreq_fixture';
(async()=>{
 const check=async expected=>{
  assert.equal((await swaps.list.handler(ctx,args))[0].approvalUrl,expected??undefined);
  assert.equal((await security.list.handler(ctx,args)).rows[0].refundApprovalUrl,expected??null);
  assert.equal(deposit.depositRefundProjection({depositAmount:25,depositReturnReceipts:[receipt]}).receipts[0].approvalUrl,expected??null);
  assert.equal((await cancellation.ownerStatus.handler(ctx,args)).refunds[0].approvalUrl,expected??null);
 };
 await check(null);
 receipt.approvalUrl='https://dashboard.stripe.com/settings/approvals/requests/apreq_other';await check(null);
 receipt.approvalUrl=valid+'?ignored=1';await check(valid);
 receipt.status='pending';await check(null);receipt.status='awaiting_approval';
 refund.refundReceipts=[{...receipt,approvalUrl:'https://evil.invalid'},receipt];assert.equal((await swaps.list.handler(ctx,args))[0].approvalUrl,valid,'an invalid historical receipt does not hide a later valid approval');
 await assert.rejects(swaps.list.handler(ctx,{...args,token:'outsider'}),/unauthorized/);assert.equal(await security.list.handler(ctx,{...args,token:'outsider'}),null);
 await assert.rejects(cancellation.ownerStatus.handler(ctx,{...args,token:'outsider'}),/unauthorized/);
 console.log('PASS refund approval projections reject untrusted or mismatched URLs and preserve valid exact links.');
})().catch(error=>{console.error(error);process.exitCode=1});
