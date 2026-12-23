const assert = require('node:assert/strict');
const { load, db, put, tables } = require('./lib/rentalTestHarness.cjs');
const state = load('convex/securityChargeState.ts');
const { currentAdminNotification } = load('convex/adminNotifications.ts');

(async () => {
  const saved = { paymentIntentId: 'pi_fixture', amountPence: 1000, attemptedAt: 1234, stripeRefundId: 're_correct', approvalRequestId: 'apreq_correct', status: 'pending' };
  const booking = put('bookings', { status: 'returned' });
  const charge = put('rental_security_charges', { bookingId: booking._id, accountId: 'fixture-account', state: 'paid', intentId: saved.paymentIntentId, paidPence: 1000, refundReceipt: saved });
  const ctx = { db, scheduler: { runAfter: async () => {} } };
  for (const receipt of [
    { ...saved, stripeRefundId: 're_other' },
    { ...saved, stripeRefundId: undefined },
    { ...saved, approvalRequestId: 'apreq_other' },
    { ...saved, approvalRequestId: undefined },
  ]) {
    await assert.rejects(state.recordRefund.handler(ctx, { id: charge._id, receipt, refundedPence: 0 }), /refund.*(identity|reference)/i);
    assert.deepEqual(charge.refundReceipt, saved);
  }
  await state.reconciliationFailed.handler(ctx,{id:charge._id,refund:true,permanent:true});
  const review = tables.get('admin_notifications').find(row=>row.eventKey===`security-refund-reconcile-review:${charge._id}:1`);
  assert(review,'A stopped refund reconciliation alerts the team');
  await db.patch(charge._id,{refundReceipt:{...saved,status:'succeeded'},refundedPence:1000,refundReconcileAt:undefined});
  await state.reconciliationFailed.handler(ctx,{id:charge._id,refund:true,permanent:true});
  assert.equal(charge.refundReconcileAt,undefined,'A late poll failure cannot reopen a settled refund');
  await state.recordRefund.handler(ctx,{id:charge._id,receipt:saved,refundedPence:0});
  assert.equal(charge.refundReceipt.status,'succeeded','Stale pending evidence cannot overwrite a settled refund');
  assert.equal(charge.refundedPence,1000);
  const account = put('accounts', {email:'refund@example.invalid'});
  const refundRental = put('bookings', {status:'returned',accountId:account._id});
  const settledCharge = put('rental_security_charges', {bookingId:refundRental._id,accountId:account._id,state:'paid',paidPence:1000,refundedPence:1000,refundNoticeSequence:1});
  const eventKey = `security-refund:${settledCharge._id}:1`;
  const notice = put('rental_security_refund_notices', {chargeId:settledCharge._id,bookingId:refundRental._id,accountId:account._id,sequence:1,cumulativePence:1000,eventKey,status:'sending',attempts:8});
  await state.finishRefundNotice.handler(ctx,{noticeId:notice._id,sent:false});
  const alert = tables.get('admin_notifications').find(row=>row.eventKey===`security-refund-email-failure:${eventKey}`);
  assert(await currentAdminNotification(ctx,alert),'A confirmed refund with a failed email requires attention');
  const thread = put('email_threads',{accountId:account._id,bookingId:refundRental._id,email:account.email});
  const email = put('email_messages',{threadId:thread._id,recipient:account.email,providerId:`rental-context:${eventKey}`,bookingId:refundRental._id,direction:'out',state:'sent'});
  assert.equal(await currentAdminNotification(ctx,alert),null,'The exact accepted transaction email clears the failure');
  await db.patch(email._id,{recipientDeliveryStatuses:[{recipient:account.email,status:'bounced'}]});
  assert(await currentAdminNotification(ctx,alert),'A bounce keeps the delivery failure visible');
  await db.patch(settledCharge._id,{refundedPence:0});
  assert.equal(await currentAdminNotification(ctx,alert),null,'A refund reversal removes the outdated failed-email instruction');
  console.log('PASS assessment refund receipt identity, exact email recovery, bounce and reversal.');
})().catch(error => { console.error(error); process.exitCode = 1; });
