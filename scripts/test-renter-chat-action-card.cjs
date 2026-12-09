const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { load, db, put, tables } = require('./lib/rentalTestHarness.cjs');
const rentalChat = load('convex/rentalChat.ts');
const { renterChatActionMessage } = load('shared/renterChatAction.ts');
const ctx = { db, scheduler: { runAfter: async () => {} } };
const digest = value => createHash('sha256').update(value.trim()).digest('hex');
process.env.ADMIN_TOKEN = 'renter-action-card-admin';

const day = 86_400_000;
const start = Math.floor(Date.now() / day) * day + day;
const qualifiedBooking = {
  status: 'confirmed', fulfilment: 'pickup', pickupTime: '10:00', returnTime: '18:00', paidConfirmedAt: Date.now() - 1000,
  stripePaymentIntentId: 'pi_owner_card_fixture',
  idVerifyStatus: 'verified', idVerificationSource: 'didit', verificationProvider: 'didit',
  idVerifiedAt: Date.now() - 1000, verificationChecks: { identity: 'approved', selfie: 'approved', address: 'approved' },
  lineItems: [{ listingId: 'fixture-listing', title: 'Camera', qty: 1, start, end: start + day }],
};

(async () => {
  const account = put('accounts', { email: 'action-card@example.invalid' });
  const booking = put('bookings', { ...qualifiedBooking, accountId: account._id });
  put('sessions', { token: 'action-card-renter', accountId: account._id, expiresAt: Date.now() + 60_000 });
  const owner = { token: 'renter-action-card-admin', accountId: account._id, bookingId: booking._id, admin: true };
  const available = await rentalChat.ownerRenterActions.handler(ctx, owner);
  assert.deepEqual(available.map(action => action.handoverKind ?? action.kind).sort(),
    ['cancel', 'dates', 'delivery', 'extension', 'items', 'pickup', 'refund', 'return'],
    'All qualifying request types can be placed from the selected rental');
  await assert.rejects(rentalChat.ownerRenterActions.handler(ctx, { ...owner, token: 'action-card-renter' }), /unauthorized/i);
  const changeItems = { kind: 'items' };
  const itemText = renterChatActionMessage(changeItems);
  const itemRequestId = 'renter-action-items-00001';

  await assert.rejects(
    rentalChat.sendOwner.handler(ctx, { ...owner, text: itemText, requestId: itemRequestId, renterAction: changeItems }),
    /recoverable send attempt/i,
    'A typed owner card cannot write before its durable attempt exists',
  );
  assert.equal((tables.get('messages') ?? []).some(row => row.clientRequestId === itemRequestId), false);

  const pending = await rentalChat.beginSendAttempt.handler(ctx, {
    ...owner, textDigest: digest(itemText), proposedRequestId: itemRequestId, renterAction: changeItems,
  });
  assert.deepEqual(pending.renterAction, changeItems, 'The renter action is part of the durable attempt identity');
  await assert.rejects(
    rentalChat.beginSendAttempt.handler(ctx, {
      ...owner, textDigest: digest(itemText), proposedRequestId: 'renter-action-renter-0001', renterAction: changeItems, admin: false, token: 'action-card-renter',
    }),
    /cannot be sent/i,
    'Renter sessions cannot mint an owner action card',
  );
  const dateAction = { kind: 'dates' };
  await assert.rejects(
    rentalChat.sendOwner.handler(ctx, { ...owner, text: renterChatActionMessage(dateAction), requestId: itemRequestId, renterAction: dateAction }),
    /no longer matches/i,
    'Changing typed action data during a retry is fenced',
  );
  await rentalChat.sendOwner.handler(ctx, { ...owner, text: itemText, requestId: itemRequestId, renterAction: changeItems });
  await rentalChat.sendOwner.handler(ctx, { ...owner, text: itemText, requestId: itemRequestId, renterAction: changeItems });

  const persisted = (tables.get('messages') ?? []).find(row => row.clientRequestId === itemRequestId);
  assert.equal(persisted.sender, 'owner');
  assert.equal(String(persisted.bookingId), String(booking._id));
  assert.deepEqual(persisted.meta.renterAction, changeItems);
  assert.equal((tables.get('messages') ?? []).filter(row => row.clientRequestId === itemRequestId).length, 1, 'Same card retry persists one message');
  assert.equal((tables.get('rental_change_requests') ?? []).length, 0, 'Sending a card does not apply or submit the renter change');
  assert.equal((await db.get(booking._id)).status, 'confirmed', 'Sending a card leaves rental state untouched');

  await rentalChat.ackSendAttempt.handler(ctx, { ...owner, requestId: itemRequestId });
  await db.patch(booking._id, { status: 'active' });
  assert.equal((await rentalChat.ownerRenterActions.handler(ctx, owner)).some(action => action.handoverKind === 'pickup'), false);
  await assert.rejects(rentalChat.beginSendAttempt.handler(ctx, {
    ...owner, textDigest: digest(itemText), proposedRequestId: 'stale-items-action-00001', renterAction: changeItems,
  }), error => error.data?.code === 'RENTER_ACTION_UNAVAILABLE');
  await rentalChat.sendOwner.handler(ctx, { ...owner, text: itemText, requestId: itemRequestId, renterAction: changeItems });
  assert.equal((tables.get('messages') ?? []).filter(row => row.clientRequestId === itemRequestId).length, 1, 'An already sent card remains replayable when its action is no longer available');
  await db.patch(booking._id, { status: 'confirmed' });
  const replacementText = renterChatActionMessage(dateAction);
  const replacementId = 'renter-action-dates-00001';
  await rentalChat.beginSendAttempt.handler(ctx, {
    ...owner, textDigest: digest(replacementText), proposedRequestId: replacementId, renterAction: dateAction,
  });
  await rentalChat.sendOwner.handler(ctx, { ...owner, text: itemText, requestId: itemRequestId, renterAction: changeItems });
  assert.equal((await rentalChat.getSendAttempt.handler(ctx, owner)).requestId, replacementId,
    'An exact old message replay is harmless and does not acknowledge or replace the new pending attempt');
  assert.equal((tables.get('messages') ?? []).filter(row => row.clientRequestId === itemRequestId).length, 1);

  await db.patch(booking._id, { idVerifyStatus: 'required' });
  await assert.rejects(rentalChat.sendOwner.handler(ctx, {
    ...owner, text: replacementText, requestId: replacementId, renterAction: dateAction,
  }), error => error.data?.code === 'RENTER_ACTION_UNAVAILABLE', 'A booking that loses verification between preview and send cannot receive the stale card');
  assert.equal((tables.get('messages') ?? []).some(row => row.clientRequestId === replacementId), false);
  await rentalChat.reconcileScopeSendAttempt.handler(ctx, { ...owner, requestId: replacementId });

  const completedAt = Date.now() - 500;
  await db.patch(booking._id, {
    status: 'returned', returnedAt: completedAt, actualReturnedAt: completedAt,
    depositAmount: 0, lateFeeAmount: 0, lateFeeStatus: 'none',
    returnStatement: { issuedAt: completedAt, actualReturnedAt: completedAt, securityPaid: 0, securityRefunded: 0, damageTotal: 0, damageFromHold: 0, lateAssessed: 0, rentalRefunded: 0 },
    returnDecision: { actualReturnedAt: completedAt, damageKept: 0, chargeLate: false },
  });
  assert.deepEqual(await rentalChat.ownerRenterActions.handler(ctx, owner), [{ kind: 'refund' }], 'A paid clean return keeps the manual refund-review card without requiring current verification');
  const refundAction = { kind: 'refund' };
  const refundText = renterChatActionMessage(refundAction);
  const refundId = 'returned-refund-card-0001';
  await rentalChat.beginSendAttempt.handler(ctx, { ...owner, textDigest: digest(refundText), proposedRequestId: refundId, renterAction: refundAction });
  await rentalChat.sendOwner.handler(ctx, { ...owner, requestId: refundId, text: refundText, renterAction: refundAction });
  assert.equal((tables.get('rental_refunds') ?? []).length, 0, 'Offering review never issues money');

  const otherAccount = put('accounts', { email: 'action-card-other@example.invalid' });
  await assert.rejects(rentalChat.ownerRenterActions.handler(ctx, { ...owner, accountId: otherAccount._id }), /Conversation unavailable/i);
  const otherBooking = put('bookings', { accountId: otherAccount._id, status: 'confirmed' });
  const otherOwner = { ...owner, accountId: otherAccount._id, bookingId: otherBooking._id };
  await assert.rejects(
    rentalChat.sendOwner.handler(ctx, { ...otherOwner, text: itemText, requestId: itemRequestId, renterAction: changeItems }),
    /recoverable send attempt/i,
    'An action request id cannot be replayed across booking/account scope',
  );
  assert.equal((tables.get('messages') ?? []).filter(row => row.clientRequestId === itemRequestId).length, 1);

  put('normalized_account_email_migrations', { key: 'accounts-v1', complete: true });
  const conflictEmail = 'action-conflict@example.invalid';
  const conflictAccount = put('accounts', { email: conflictEmail, normalizedEmail: conflictEmail, emailVerifiedAt: Date.now() });
  const conflictBooking = put('bookings', { ...qualifiedBooking, accountId: conflictAccount._id });
  const conflictOwner = { token: owner.token, accountId: conflictAccount._id, bookingId: conflictBooking._id, admin: true };
  const plainText = 'Please check the request details.';
  const plainId = 'action-card-email-plain-0001';
  await rentalChat.beginSendAttempt.handler(ctx, { ...conflictOwner, textDigest: digest(plainText), proposedRequestId: plainId });
  await rentalChat.sendOwner.handler(ctx, { ...conflictOwner, text: plainText, requestId: plainId });
  const emailThread = put('email_threads', { accountId: conflictAccount._id, email: conflictEmail, verifiedRenterEmail: conflictEmail, subject: 'Rental', status: 'open' });
  const uncertainEmail = put('email_messages', { threadId: emailThread._id, direction: 'out', chatSender: 'owner', state: 'uncertain', providerId: 'out:email-owner:uncertain', bookingId: conflictBooking._id });
  await assert.rejects(
    rentalChat.beginSendAttempt.handler(ctx, { ...conflictOwner, textDigest: digest(plainText), proposedRequestId: 'action-card-email-meta-0001', renterAction: changeItems }),
    error => error?.data?.code === 'OWNER_CROSS_CHANNEL_REVIEW' && error.data.channel === 'email',
    'Changing action metadata while keeping identical message bytes still performs the email conflict check',
  );
  const agreedSplit = await rentalChat.beginSendAttempt.handler(ctx, {
    ...conflictOwner, textDigest: digest(plainText), proposedRequestId: 'action-card-email-meta-0002', renterAction: changeItems, separateFromEmailMessageId: uncertainEmail._id,
  });
  assert.equal(agreedSplit.state, 'pending', 'An explicitly acknowledged separate email attempt can start');
  console.log('PASS typed renter action card attempt, owner-only scope, action-bound retry, exact replay, no implicit rental change, and independent booking scope; synthetic handlers only.');
})().catch(error => { console.error(error); process.exitCode = 1; });
