const assert = require('node:assert/strict');
const {load,db,put} = require('./lib/rentalTestHarness.cjs');
process.env.ADMIN_TOKEN = 'fixture-owner';
const analytics = load('convex/analytics.ts');
const now = Date.UTC(2031, 4, 15, 12), paidAt = now - 86400000;
const account = put('accounts',{email:'credit-revenue@example.invalid'});
const original = put('bookings',{
  _creationTime:paidAt-1,checkoutPaidAt:paidAt,accountId:account._id,status:'cancelled',currency:'GBP',
  total:100,depositAmount:0,stripePaymentIntentId:'pi_original_bonus',checkoutPaymentStatus:'paid',
  checkoutPaymentCurrency:'GBP',checkoutPaymentAmountPence:10000,
  cancellationDecision:{quote:{mode:'credit',refundAmount:0,creditAmount:130,bonusCreditAmount:30}},
});
const credit=put('credits',{accountId:account._id,kind:'refund',amount:130,remaining:0,currency:'GBP'});
put('rental_cancellations',{bookingId:original._id,accountId:account._id,status:'succeeded',receipts:[]});
put('credit_issues',{requestId:`rental-cancellation-${original._id}`,bookingId:original._id,accountId:account._id,creditId:credit._id,amountPence:13000});
const replacement=put('bookings',{
  _creationTime:paidAt,checkoutPaidAt:paidAt+1,accountId:account._id,status:'returned',currency:'GBP',total:150,depositAmount:0,
  stripePaymentIntentId:'pi_replacement_cash',checkoutPaymentStatus:'paid',checkoutPaymentCurrency:'GBP',checkoutPaymentAmountPence:2000,
  checkoutCreditState:'spent',creditApplied:130,creditAllocations:[{creditId:credit._id,amount:130,kind:'refund'}],
});
const ctx={db},panels=()=>analytics.dashboardPanels.handler(ctx,{token:'fixture-owner',now});
(async()=>{
  const result=await panels();
  assert.equal(result.receiptsAvailable,true);
  assert.equal(result.totalPence,12000,'£100 originally received plus £20 new cash is counted once; issuing and spending £130 credit adds no cash');
  assert.equal(result.cashTotalPence,12000);
  assert.equal(result.creditTotalPence,13000,'Redeemed credit remains visible separately from cash');
  replacement.checkoutCreditState='reserved';
  const incomplete=await panels();
  assert.equal(incomplete.receiptsAvailable,false,'Unproven consumption prevents a complete total');
  assert.equal(incomplete.verifiedCashTotalPence,10000,'The settled original rental still contributes its original cash exactly once');
  assert.equal(incomplete.verifiedCreditTotalPence,0,'Unproven credit usage is omitted from verified totals');
  assert.equal(incomplete.months[5].receiptIssueCount,1);
  console.log('PASS 130% cancellation credit and mixed-cash redemption revenue');
})().catch(error=>{console.error(error);process.exitCode=1});
