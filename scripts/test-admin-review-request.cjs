const assert = require('node:assert/strict');
const { load, db, put, tables } = require('./lib/rentalTestHarness.cjs');
const invitations = load('convex/reviewInvitations.ts');
const { reviewContext } = load('convex/lib/reviewContext.ts');
const { reviewSettlementFingerprint } = load('convex/lib/reviewEligibility.ts');
const { findReviewInvitationMessage } = load('convex/lib/reviewInvitationState.ts');
const { dateLabel, londonRentalInstant } = load('shared/rentalWindow.ts');
const original = process.env.ADMIN_TOKEN;
process.env.ADMIN_TOKEN = 'review-admin-test';
const account = put('accounts', { email: 'renter@example.invalid', name: 'Renter' });
put('sessions', { token: 'renter-session', accountId: account._id, expiresAt: Date.now() + 60_000 });
const returnDate = dateLabel(Date.now() - 3 * 86_400_000), actualReturnedAt = londonRentalInstant(returnDate, '20:00');
const booking = put('bookings', { accountId: account._id, guestEmail: account.email, status: 'returned', idVerifyStatus: 'verified', paidConfirmedAt: Date.now() - 4 * 86_400_000, stripePaymentIntentId: 'pi-admin-review-fixture', depositAmount: 0, total: 40, pickedUpAt: actualReturnedAt - 86_400_000, returnedAt: actualReturnedAt, actualReturnedAt, lineItems: [{ start: returnDate - 86_400_000, end: returnDate, returnTime: '20:00' }] });
const ctx = { db, scheduler: { runAfter: async () => {} } };
const args = { token: 'review-admin-test', bookingId: booking._id };
(async () => {
  assert.equal(await invitations.adminStatus.handler(ctx, { ...args, token: 'wrong' }), null);
  await assert.rejects(invitations.sendByAdmin.handler(ctx, { ...args, token: 'wrong' }), /unauthorized/);
  const lateBooking = put('bookings', { accountId: account._id, guestEmail: account.email, status: 'returned', idVerifyStatus: 'verified', depositAmount: 0, total: 40, pickedUpAt: Date.now() - 3 * 86_400_000, lineItems: [], reviewFollowUpDueAt: Date.now() - 1 });
  lateBooking.reviewEligibilityFingerprint = reviewSettlementFingerprint(await reviewContext(ctx, lateBooking));
  await db.patch(lateBooking._id, { verificationLateBlockedAt: Date.now(), verificationLateBlockedEventId: 'late-admin-event', verificationLateBlockedProviderStatus: 'Approved' });
  const lateArgs = { token: 'review-admin-test', bookingId: lateBooking._id };
  assert.equal((await invitations.adminStatus.handler(ctx, lateArgs)).state, 'not_settled', 'Admin review status rejects a stale verified state after a late Didit block');
  await assert.rejects(invitations.sendByAdmin.handler(ctx, lateArgs), /settlement/);
  assert.equal((tables.get('messages') ?? []).length, 0, 'Admin cannot bypass a late-verification review block');
  assert.equal((await invitations.adminStatus.handler(ctx, args)).state, 'check_required');
  await assert.rejects(invitations.sendByAdmin.handler(ctx, args), /settlement/);
  assert.equal((tables.get('messages') ?? []).length, 0);
  await db.patch(booking._id, { reviewFollowUpDueAt: Date.now() - 1 });
  await db.patch(booking._id, { reviewEligibilityFingerprint: reviewSettlementFingerprint(await reviewContext(ctx, await db.get(booking._id))) });
  assert.equal((await invitations.adminStatus.handler(ctx, args)).state, 'ready');
  await db.patch(booking._id, { depositHoldAmount: 50 });
  assert.equal((await invitations.adminStatus.handler(ctx, args)).state, 'not_settled', 'An untraceable newly recorded hold cannot reuse an older settlement approval');
  await assert.rejects(invitations.sendByAdmin.handler(ctx, args), /settlement/);
  assert.equal((await invitations.eligibility.handler(ctx, { token: 'renter-session', bookingId: booking._id })).eligible, false);
  await db.patch(booking._id, { depositHoldAmount: 0 });
  await db.patch(booking._id, { lateFeeAmount: 5, lateFeeStatus: 'pending' });
  assert.equal((await invitations.adminStatus.handler(ctx, args)).state, 'not_settled');
  await assert.rejects(invitations.sendByAdmin.handler(ctx, args), /settlement/);
  await db.patch(booking._id, { lateFeeAmount: undefined, lateFeeStatus: undefined });
  await db.patch(booking._id, { status: 'active' });
  await assert.rejects(invitations.sendByAdmin.handler(ctx, args), /settlement/);
  await db.patch(booking._id, { status: 'returned' });
  assert.equal((await invitations.sendByAdmin.handler(ctx, args)).state, 'sent');
  assert.equal((await db.get(booking._id)).reviewFollowUpStatus, 'sent', 'The booking records the chat invitation as the one completed review follow-up');
  assert.equal((await db.get(booking._id)).remindedReview, true, 'The chat follow-up is recorded atomically');
  assert.equal((tables.get('rental_email_deliveries') ?? []).filter(row => row.bookingId === booking._id && row.reviewChatCompanion).length, 1, 'The review email is queued once with the chat invitation');
  assert.equal((await invitations.sendByAdmin.handler(ctx, args)).state, 'sent');
  assert.equal(tables.get('messages').length, 1, 'retries never send a duplicate invitation');
  assert.equal(tables.get('messages')[0].meta.kind, 'review_invitation');
  assert.match(tables.get('messages')[0].text, /https:\/\/dbcinemarentals\.com\/account\?rental=/, 'The invitation keeps a usable review link');
  assert.equal((await invitations.adminStatus.handler(ctx, args)).state, 'sent');
  await db.patch(tables.get('messages')[0]._id, { at: Date.now() - 25 * 60 * 60 * 1000 });
  assert.equal((await invitations.adminStatus.handler(ctx, args)).state, 'sent', 'A sent review request stays closed after 24 hours');
  assert.equal((await invitations.sendByAdmin.handler(ctx, args)).state, 'sent');
  assert.equal(tables.get('messages').length, 1, 'An old request cannot be resent as a duplicate');
  const current = await db.get(booking._id);
  const fingerprint = reviewSettlementFingerprint(await reviewContext(ctx, current));
  await invitations.recordEligibility.handler(ctx, { bookingId: booking._id, fingerprint, eligible: true });
  await invitations.recordEligibility.handler(ctx, { bookingId: booking._id, fingerprint, eligible: true });
  assert.equal(tables.get('messages').length, 1, 'Repeated scheduled settlement checks cannot duplicate a chat invitation');
  assert.equal((await db.get(booking._id)).reviewFollowUpStatus, 'sent', 'Repeated checks keep the cross-channel follow-up closed');
  put('reviews', { verifiedBookingId: booking._id, source: 'native', rating: 4 });
  assert.equal((await invitations.adminStatus.handler(ctx, args)).state, 'reviewed');
  assert.equal((await invitations.sendByAdmin.handler(ctx, args)).state, 'reviewed');
  assert.equal(tables.get('messages').length, 1, 'completed reviews prevent new requests');
  const emailSent = put('bookings', { accountId: account._id, guestEmail: account.email, status: 'returned', depositAmount: 0, total: 40, lineItems: [], reviewFollowUpStatus: 'sent', remindedReview: true });
  const emailArgs = { token: 'review-admin-test', bookingId: emailSent._id };
  assert.equal((await invitations.adminStatus.handler(ctx, emailArgs)).state, 'sent', 'A sent email closes the admin chat invitation too');
  assert.equal((await invitations.sendByAdmin.handler(ctx, emailArgs)).state, 'sent');
  const emailSending = put('bookings', { accountId: account._id, guestEmail: account.email, status: 'returned', idVerifyStatus: 'verified',
    paidConfirmedAt: Date.now() - 4 * 86_400_000, stripePaymentIntentId: 'pi-review-email-sending', depositAmount: 0, total: 40,
    pickedUpAt: actualReturnedAt - 86_400_000, returnedAt: actualReturnedAt, actualReturnedAt,
    lineItems: [{ start: actualReturnedAt - 2 * 86_400_000, end: actualReturnedAt, returnTime: '20:00' }],
    reviewFollowUpDueAt: Date.now() - 1, reviewFollowUpStatus: 'sending' });
  const sendingArgs = { token: 'review-admin-test', bookingId: emailSending._id };
  assert.equal((await invitations.adminStatus.handler(ctx, sendingArgs)).state, 'sending', 'An in-flight email closes the admin chat invitation');
  assert.equal((await invitations.sendByAdmin.handler(ctx, sendingArgs)).state, 'sending');
  assert.equal(tables.get('messages').length, 1, 'Email sent/in-flight state cannot create another invitation in chat');
  const emailUncertain = put('bookings', { accountId: account._id, guestEmail: account.email, status: 'returned', idVerifyStatus: 'verified', depositAmount: 0, total: 40, lineItems: [], reviewFollowUpStatus: 'failed', reviewFollowUpDueAt: Date.now() - 1 });
  emailUncertain.reviewEligibilityFingerprint = reviewSettlementFingerprint(await reviewContext(ctx, emailUncertain));
  put('rental_email_deliveries', { bookingId: emailUncertain._id, kind: 'review', state: 'failed', generation: 8, attempts: 8, dueAt: Date.now(), key: `${emailUncertain._id}:review:1`, updatedAt: Date.now() });
  const uncertainArgs = { token: 'review-admin-test', bookingId: emailUncertain._id };
  assert.equal((await invitations.adminStatus.handler(ctx, uncertainArgs)).state, 'delivery_uncertain', 'An exhausted email attempt is not silently reopened as a chat request');
  assert.equal((await invitations.sendByAdmin.handler(ctx, uncertainArgs)).state, 'delivery_uncertain');
  assert.equal(tables.get('messages').length, 1, 'Admin retry cannot create a second-channel follow-up after uncertain email delivery');
  const { _id: sourceBookingId, ...historicalBase } = booking;
  for (const [outboxState, adminState, bookingState] of [
    ['sent', 'sent', 'sent'],
    ['sending', 'sending', 'sending'],
    ['pending', 'sending', 'sending'],
    ['uncertain', 'delivery_uncertain', 'failed'],
    ['failed', 'delivery_uncertain', 'failed'],
  ]) {
    const historical = put('bookings', { ...historicalBase, reviewFollowUpStatus: undefined, reviewFollowUpSentAt: undefined, reviewInvitationMessageId: undefined, remindedReview: undefined });
    assert.notEqual(historical._id, sourceBookingId);
    const historicalFingerprint = reviewSettlementFingerprint(await reviewContext(ctx, historical));
    await db.patch(historical._id, { reviewEligibilityFingerprint: historicalFingerprint });
    const receipt = put('rental_email_deliveries', { bookingId: historical._id, kind: 'review', state: outboxState,
      generation: 1, attempts: 1, dueAt: Date.now(), key: `${historical._id}:review:1`, updatedAt: Date.now() });
    const historicalArgs = { ...args, bookingId: historical._id };
    assert.equal((await invitations.adminStatus.handler(ctx, historicalArgs)).state, adminState, `Existing ${outboxState} email is recognized when booking markers are missing`);
    assert.equal((await invitations.sendByAdmin.handler(ctx, historicalArgs)).state, adminState);
    assert.equal(await invitations.recordEligibility.handler(ctx, {bookingId: historical._id, fingerprint: historicalFingerprint, eligible: true}), true);
    assert.equal((await db.get(historical._id)).reviewFollowUpStatus, bookingState);
    assert.equal((await db.get(receipt._id)).state, outboxState, 'Existing delivery and its normal retry path remain intact');
    assert(!(tables.get('messages')??[]).some(row=>row.bookingId===historical._id), 'Neither entry point creates a second chat invite');
    assert.equal((await invitations.eligibility.handler(ctx, {token:'renter-session',bookingId:historical._id})).eligible, true, 'An existing invitation never stops the renter submitting their review');
  }
  const skipped = put('bookings', { ...historicalBase, reviewFollowUpStatus: undefined, reviewFollowUpSentAt: undefined, reviewInvitationMessageId: undefined, remindedReview: undefined });
  await db.patch(skipped._id, { reviewEligibilityFingerprint: reviewSettlementFingerprint(await reviewContext(ctx, skipped)) });
  put('rental_email_deliveries', { bookingId: skipped._id, kind:'review', state:'skipped', key:`${skipped._id}:review:1`, sequence:1, generation:1, attempts:0, dueAt:Date.now(), updatedAt:Date.now() });
  assert.equal((await invitations.adminStatus.handler(ctx, { ...args, bookingId: skipped._id })).state, 'ready', 'A definitively skipped email alone is not delivery evidence');
  assert.equal((await invitations.sendByAdmin.handler(ctx, { ...args, bookingId: skipped._id })).state, 'sent');
  assert.equal(tables.get('messages').filter(row=>row.bookingId===skipped._id).length, 1, 'A definitively skipped email permits one eligible chat invitation');
  assert.equal((await invitations.sendByAdmin.handler(ctx, { ...args, bookingId: skipped._id })).state, 'sent');
  const retryRows = tables.get('rental_email_deliveries').filter(row=>row.bookingId===skipped._id);
  assert.deepEqual(retryRows.map(row=>[row.key,row.state,row.reviewChatCompanion]),[
    [`${skipped._id}:review:1`,'skipped',undefined], [`${skipped._id}:review:2`,'pending',true],
  ],'The chat invitation queues one new companion after a definitively skipped older email');
  const historyBooking = put('bookings', { ...historicalBase, reviewFollowUpStatus: undefined, reviewFollowUpSentAt: undefined, reviewInvitationMessageId: undefined, remindedReview: undefined });
  const otherBookingInvite = put('messages', {accountId: account._id, bookingId: booking._id, sender:'system', meta:{kind:'review_invitation'}, at: Date.now() - 10});
  const supportInvite = put('messages', {accountId: account._id, sender:'system', meta:{kind:'review_invitation'}, at: Date.now() - 9});
  const mislabeledOwnerMessage = put('messages', {accountId: account._id, bookingId: historyBooking._id, sender:'owner', meta:{kind:'review_invitation'}, at: Date.now() - 8});
  assert.equal(await findReviewInvitationMessage(ctx, historyBooking), null, 'A non-system message cannot count as a sent rental invitation');
  const oldAccount = put('accounts', {email:'previous-renter@example.invalid'});
  const legacyInvite = put('messages', {accountId:oldAccount._id, bookingId:historyBooking._id, sender:'system', meta:{kind:'review_invitation'}, at: Date.now() - 7});
  const duplicateInvite = put('messages', {accountId:account._id, bookingId:historyBooking._id, sender:'system', meta:{kind:'review_invitation'}, at: Date.now() - 6});
  const narrowRead = {
    ...ctx,
    db: {
      ...db,
      query(table) {
        assert.equal(table, 'messages');
        return {
          withIndex(index, constrain) {
            assert.equal(index, 'by_booking_sender_kind_at');
            const ordered = db.query(table).withIndex(index, constrain);
            return { order: direction => ({ first: () => ordered.order(direction).first() }) };
          },
        };
      },
    },
  };
  assert.equal((await findReviewInvitationMessage(narrowRead, historyBooking))._id, legacyInvite._id,
    'The first real invitation remains canonical after ownership changes and requires no conversation scan');
  for (const invalidMarker of [otherBookingInvite, supportInvite, mislabeledOwnerMessage]) {
    assert.equal((await findReviewInvitationMessage(ctx, {...historyBooking,reviewInvitationMessageId:invalidMarker._id}))._id, legacyInvite._id);
  }
  assert.equal((await findReviewInvitationMessage(ctx, {...historyBooking,reviewInvitationMessageId:duplicateInvite._id}))._id, duplicateInvite._id, 'A valid recorded system invitation takes priority over legacy duplicates');
  const historyFingerprint = reviewSettlementFingerprint(await reviewContext(ctx, historyBooking));
  assert.equal(await invitations.recordEligibility.handler(ctx, { bookingId:historyBooking._id, fingerprint:historyFingerprint, eligible:true }), true);
  assert.equal((await db.get(historyBooking._id)).reviewInvitationMessageId, legacyInvite._id);
  assert.equal((await invitations.sendByAdmin.handler(ctx, { ...args, bookingId:historyBooking._id })).state, 'sent');
  assert.equal(tables.get('messages').filter(row=>row.bookingId===historyBooking._id).length, 3, 'Automation and manual send leave the historical chat unchanged');
  console.log('PASS admin review request: authorization, settlement gate, changed state, native chat and duplicate prevention including uncertain email delivery');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { if (original === undefined) delete process.env.ADMIN_TOKEN; else process.env.ADMIN_TOKEN = original; });
