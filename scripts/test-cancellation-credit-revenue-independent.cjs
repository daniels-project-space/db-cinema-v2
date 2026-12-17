const assert = require('node:assert/strict');
const {load,db,put} = require('./lib/rentalTestHarness.cjs');
process.env.ADMIN_TOKEN = 'fixture-owner';
const analytics = load('convex/analytics.ts');
const now = Math.floor(Date.now() / 1000) * 1000, paidAt = now - 35 * 86400000;
const account = put('accounts',{email:'credit-revenue@example.invalid'});
const original = put('bookings',{
  _creationTime:paidAt-1,checkoutPaidAt:paidAt,accountId:account._id,status:'cancelled',currency:'GBP',
  total:100,depositAmount:0,stripePaymentIntentId:'pi_original_bonus',checkoutPaymentStatus:'paid',
  stripeCheckoutSessionId:'cs_original_bonus',checkoutPaymentCurrency:'GBP',checkoutPaymentAmountPence:10000,
  cancellationDecision:{quote:{mode:'credit',refundAmount:0,creditAmount:130,bonusCreditAmount:30}},
});
const credit=put('credits',{accountId:account._id,kind:'refund',amount:130,remaining:0,currency:'GBP'});
put('rental_cancellations',{bookingId:original._id,accountId:account._id,status:'succeeded',receipts:[]});
put('credit_issues',{requestId:`rental-cancellation-${original._id}`,bookingId:original._id,accountId:account._id,creditId:credit._id,amountPence:13000});
const replacement=put('bookings',{
  _creationTime:paidAt,checkoutPaidAt:paidAt+1000,accountId:account._id,status:'returned',currency:'GBP',total:150,depositAmount:0,
  stripePaymentIntentId:'pi_replacement_cash',stripeCheckoutSessionId:'cs_replacement_cash',checkoutPaymentStatus:'paid',checkoutPaymentCurrency:'GBP',checkoutPaymentAmountPence:2000,
  checkoutCreditState:'spent',creditApplied:130,creditAllocations:[{creditId:credit._id,amount:130,kind:'refund'}],
});
const receipt = (bookingId, paymentIntentId, sessionId, amountPence, eventId, succeededAt) => put('rental_checkout_payment_receipts', {
  bookingId,paymentIntentId,sessionId,amountPence,currency:'GBP',livemode:false,eventId,succeededAt,
});
receipt(original._id,'pi_original_bonus','cs_original_bonus',10000,'evt_original_bonus',paidAt);
receipt(replacement._id,'pi_replacement_cash','cs_replacement_cash',2000,'evt_replacement_cash',paidAt+1000);
put('rental_refunds', {
  bookingId: replacement._id, status: 'succeeded', amountPence: 500,
  allocations: [{ paymentIntentId: 'pi_replacement_cash', amountPence: 500 }],
  parts: [{ paymentIntentId: 'pi_replacement_cash', stripeRefundId: 're_replacement_partial', status: 'succeeded', amountPence: 500 }],
});
put('rental_refund_success_receipts', {
  bookingId: replacement._id, paymentIntentId: 'pi_replacement_cash', refundId: 're_replacement_partial',
  amountPence: 500, currency: 'GBP', livemode: false, eventId: 'evt_replacement_refund', succeededAt: now,
});
const ctx={db},panels=()=>analytics.dashboardPanels.handler(ctx,{token:'fixture-owner',now});
(async()=>{
  const result=await panels();
  assert.equal(result.receiptsAvailable,true);
  assert.equal(result.totalPence,11500,'£100 originally received plus £20 new cash less the £5 card refund; issuing and spending £130 credit adds no cash');
  assert.equal(result.cashTotalPence,11500);
  assert.equal(result.creditTotalPence,13000,'Redeemed credit remains visible separately from cash');
  const signedCash=await analytics.verifiedCashByMonth.handler(ctx,{token:'fixture-owner',now});
  const monthOf=(date)=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit'}).format(date);
  const paymentMonth=signedCash.months.find(month=>new Date(month.at).toISOString().slice(0,7)===monthOf(new Date(paidAt)));
  const refundMonth=signedCash.months.find(month=>new Date(month.at).toISOString().slice(0,7)===monthOf(new Date(now)));
  assert.notEqual(paymentMonth,refundMonth,'The fixture places the successful refund after the original payment month');
  assert.equal(paymentMonth.receivedPence,12000,'The payment month records the original £100 and new £20 card receipts');
  assert.equal(paymentMonth.refundedPence,0,'A later partial refund is not backdated into the payment month');
  assert.equal(paymentMonth.cashPence,12000);
  assert.equal(refundMonth.receivedPence,0);
  assert.equal(refundMonth.refundedPence,500,'The signed Stripe refund is recorded once in its success month');
  assert.equal(refundMonth.cashPence,-500,'The later refund is a negative cash movement in its own month');
  replacement.checkoutCreditState='reserved';
  const incomplete=await panels();
  assert.equal(incomplete.receiptsAvailable,false,'Unproven consumption prevents a complete total');
  assert.equal(incomplete.verifiedCashTotalPence,10000,'The settled original rental still contributes its original cash exactly once');
  assert.equal(incomplete.verifiedCreditTotalPence,0,'Unproven credit usage is omitted from verified totals');
  assert.equal(incomplete.months.find(month=>new Date(month.at).toISOString().slice(0,7)===monthOf(new Date(paidAt))).receiptIssueCount,1);
  replacement.checkoutCreditState = 'spent';
  const noHandover = put('bookings', {
    _creationTime: now - 1, checkoutPaidAt: now, status: 'pending_verification', currency: 'GBP',
    total: 180, depositAmount: 0, checkoutPaymentStatus: 'paid', checkoutPaymentCurrency: 'GBP',
    checkoutPaymentAmountPence: 18000, stripePaymentIntentId: 'pi_no_handover', stripeCheckoutSessionId: 'cs_no_handover',
  });
  receipt(noHandover._id, 'pi_no_handover', 'cs_no_handover', 18000, 'evt_no_handover', now);
  const pending = await panels();
  assert.equal(pending.cashTotalPence, 29500);
  noHandover.status = 'no_handover_closed';
  const closed = await panels();
  assert.equal(closed.receiptsAvailable, true);
  assert.equal(closed.cashTotalPence, pending.cashTotalPence, 'Closing a paid no-handover rental does not remove its retained cash');
  assert.equal(closed.creditTotalPence, pending.creditTotalPence);
  assert.equal(closed.months.find(month => month.at === refundMonth.at).cashPence, 18000, 'Booking-attributed cash stays in the first payment month');
  assert.deepEqual(await analytics.verifiedCashByMonth.handler(ctx, { token:'fixture-owner', now }), {
    ...signedCash,
    checkedBookings: signedCash.checkedBookings + 1,
    months: signedCash.months.map(month => month.at === refundMonth.at ? {
      ...month, receivedPence: 18000, cashPence: 17500, count: month.count + 1,
    } : month),
  });
  put('bookings', {
    _creationTime: now - 1, checkoutPaidAt: now, status: 'no_handover_closed', currency: 'GBP', total: 25, depositAmount: 0,
  });
  const partial = await panels();
  assert.equal(partial.receiptsAvailable, false, 'A closed rental with missing payment evidence is flagged');
  assert.equal(partial.verifiedCashTotalPence, closed.cashTotalPence, 'Missing evidence never adds estimated cash');
  assert.equal(partial.receiptIssueCount, 1);
  console.log('PASS cancellation credit, mixed-cash redemption, and retained no-handover cash');
})().catch(error=>{console.error(error);process.exitCode=1});
