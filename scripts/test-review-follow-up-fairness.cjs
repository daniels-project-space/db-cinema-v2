const assert = require('node:assert/strict');
const harness = require('./lib/rentalTestHarness.cjs');

let now = Date.UTC(2030, 0, 10);
Date.now = () => now;
harness.setMock('stripe', { default: class Stripe {} });
process.env.STRIPE_SECRET_KEY = 'fixture';

const state = harness.load('convex/reviewFollowUpState.ts');
const invitations = harness.load('convex/reviewInvitations.ts');
const actions = harness.load('convex/reviewFollowUp.ts');
const reviewContext = harness.load('convex/lib/reviewContext.ts').reviewContext;
const ctx = {
  db: harness.db,
  scheduler: { runAfter: async () => {} },
  runQuery: async () => {
    const rows = (harness.tables.get('bookings') ?? [])
      .filter(row => row.status === 'returned' && !row.remindedReview && !row.reviewInvitationMessageId && !['sending', 'sent', 'failed'].includes(row.reviewFollowUpStatus))
      .sort((left, right) => (left.reviewFollowUpCheckedAt ?? 0) - (right.reviewFollowUpCheckedAt ?? 0) || left._creationTime - right._creationTime)
      .slice(0, 50);
    return Promise.all(rows.map(async row => ({ ...await reviewContext(ctx, row), hasAccount: !!row.accountId })));
  },
  runMutation: async (ref, args) => {
    const [module, name] = ref.split('.');
    return ({ reviewFollowUpState: state, reviewInvitations: invitations })[module][name].handler(ctx, args);
  },
};

function booking(dueAt) {
  return harness.put('bookings', {
    status: 'returned', idVerifyStatus: 'verified', guestEmail: 'renter@example.invalid',
    paidConfirmedAt: now - 4 * 86400000, stripePaymentIntentId: 'pi_fixture', total: 100,
    depositAmount: 0, pickedUpAt: now - 3 * 86400000, actualReturnedAt: now - 2 * 86400000,
    returnedAt: now - 2 * 86400000, reviewFollowUpDueAt: dueAt,
    lineItems: [{ title: 'Camera', start: now - 3 * 86400000, end: now - 2 * 86400000 }],
  });
}

(async () => {
  const future = Array.from({ length: 50 }, () => booking(now + 86400000));
  const due = booking(now - 1);
  await actions.processDue.handler(ctx, {});
  assert(future.every(row => row.reviewFollowUpCheckedAt === now), 'Future reviews move behind unchecked rentals in the indexed queue');
  assert.equal((harness.tables.get('rental_email_deliveries') ?? []).length, 0, 'Future reviews never enqueue early');
  await actions.processDue.handler(ctx, {});
  assert.equal(due.reviewFollowUpStatus, 'sending', 'An eligible rental behind 50 future reviews is processed on the next pass');
  assert.equal((harness.tables.get('rental_email_deliveries') ?? []).filter(row => row.bookingId === due._id).length, 1);
  const account = harness.put('accounts', { email: 'account@example.invalid' });
  const accountFuture = Array.from({ length: 50 }, () => booking(now + 86400000));
  for (const row of accountFuture) await harness.db.patch(row._id, { accountId: account._id, guestEmail: account.email });
  const later = booking(now - 1);
  now++;
  await actions.processDue.handler(ctx, {});
  assert(accountFuture.every(row => row.reviewFollowUpCheckedAt === now), 'Account rentals rotate even when their invitation is not yet due');
  assert(accountFuture.every(row => !row.reviewInvitationMessageId), 'Account renters are not invited before their review is due');
  await actions.processDue.handler(ctx, {});
  assert.equal(later.reviewFollowUpStatus, 'sending', 'A guest behind 50 account rentals is not starved');
  const stale = accountFuture[0];
  const staleFingerprint = harness.load('convex/lib/reviewEligibility.ts').reviewSettlementFingerprint(await reviewContext(ctx, stale));
  const previousCheck = stale.reviewFollowUpCheckedAt;
  await harness.db.patch(stale._id, { status: 'active' });
  now++;
  assert.equal(await invitations.recordEligibility.handler(ctx, { bookingId: stale._id, fingerprint: staleFingerprint, eligible: true }), false);
  assert.equal(stale.reviewFollowUpCheckedAt, previousCheck, 'A stale provider check cannot advance the current booking state');
  await harness.db.patch(stale._id, { status: 'returned' });
  now += 86400000;
  for (let pass = 0; pass < 4; pass++) { now++; await actions.processDue.handler(ctx, {}); }
  assert(stale.reviewInvitationMessageId, 'A previously not-due account rental is reconsidered after becoming eligible');
  const invitationId = stale.reviewInvitationMessageId;
  const currentFingerprint = harness.load('convex/lib/reviewEligibility.ts').reviewSettlementFingerprint(await reviewContext(ctx, stale));
  await invitations.recordEligibility.handler(ctx, { bookingId: stale._id, fingerprint: currentFingerprint, eligible: true });
  assert.equal(stale.reviewInvitationMessageId, invitationId, 'A replay retains the single existing invitation');
  assert.equal((harness.tables.get('messages') ?? []).filter(row => row.bookingId === stale._id && row.meta?.kind === 'review_invitation').length, 1);
  const race = booking(now - 1);
  const eligibility = harness.load('convex/lib/reviewEligibility.ts');
  const checkedContext = await reviewContext(ctx, race);
  const fingerprint = eligibility.reviewFingerprint(race);
  const settlementFingerprint = eligibility.reviewSettlementFingerprint(checkedContext);
  await invitations.recordEligibility.handler(ctx, { bookingId: race._id, fingerprint: settlementFingerprint, eligible: true });
  harness.put('rental_additions', { bookingId: race._id, status: 'refund_pending', paymentIntentId: 'pi_unsettled', securityCharge: 50 });
  assert.equal(await state.recordCheck.handler(ctx, { bookingId: race._id, fingerprint, settlementFingerprint, claim: true }), false,
    'A guest review cannot be claimed using provider evidence from before a new unsettled security payment');
  assert.notEqual(race.reviewFollowUpStatus, 'sending', 'A stale check does not strand the review in sending state');
  assert.equal((harness.tables.get('rental_email_deliveries') ?? []).filter(row => row.bookingId === race._id).length, 0);
  const refundRace=booking(now-1);
  const old=await reviewContext(ctx,refundRace);
  const oldFingerprint=eligibility.reviewSettlementFingerprint(old);
  const refund=harness.put('rental_refunds',{bookingId:refundRace._id,status:'prepared',amountPence:1000,refundReceipts:[]});
  const pending=await reviewContext(ctx,refundRace);
  assert.equal(eligibility.customerReviewGate(pending),'rental_refund_pending','Unsettled rental item refunds suppress invitations even before Stripe creates a receipt');
  assert.equal(await invitations.recordEligibility.handler(ctx,{bookingId:refundRace._id,fingerprint:oldFingerprint,eligible:true}),false);
  await harness.db.patch(refund._id,{status:'succeeded',stripeRefundId:'re_complete'});
  const settled=await reviewContext(ctx,refundRace);
  assert.equal(eligibility.customerReviewGate(settled),null,'A settled rental refund does not indefinitely exclude the renter');
  await harness.db.patch(refund._id,{refundStatusConflict:true});
  assert.equal(eligibility.customerReviewGate(await reviewContext(ctx,refundRace)),'rental_refund_pending');
  const caseRace=booking(now-1);
  const oldCase=await reviewContext(ctx,caseRace);
  const oldCaseFingerprint=eligibility.reviewSettlementFingerprint(oldCase);
  const damage=harness.put('rental_damage_cases',{bookingId:caseRace._id,status:'open',openedAt:now});
  assert.equal(eligibility.customerReviewGate(await reviewContext(ctx,caseRace)),'return_case_open','An open damage case defers a return invitation even with no money retained');
  assert.equal(await invitations.recordEligibility.handler(ctx,{bookingId:caseRace._id,fingerprint:oldCaseFingerprint,eligible:true}),false);
  await harness.db.patch(damage._id,{status:'closed',closedAt:now});
  assert.equal(eligibility.customerReviewGate(await reviewContext(ctx,caseRace)),null,'An issue resolved without a deduction can be reconsidered');
  const claim=harness.put('rental_security_charges',{bookingId:caseRace._id,state:'processing',amountPence:100,paidPence:0});
  assert.equal(eligibility.customerReviewGate(await reviewContext(ctx,caseRace)),'return_claim_pending');
  await harness.db.patch(claim._id,{state:'paid',paidPence:100});
  assert.equal(eligibility.customerReviewGate(await reviewContext(ctx,caseRace)),'deposit_retained');
  await harness.db.patch(claim._id,{state:'voided',paidPence:0});
  assert.equal(eligibility.customerReviewGate(await reviewContext(ctx,caseRace)),null,'A claim withdrawn with no collection no longer defers invitation');
  console.log('Review follow-up queue fairness passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
