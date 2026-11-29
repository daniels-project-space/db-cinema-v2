const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { load, db, put, tables } = require('./lib/rentalTestHarness.cjs');
const chat = load('convex/chat.ts'), rentalChat = load('convex/rentalChat.ts');
const ctx = { db, scheduler: { runAfter: async () => {} } };
const digest = text => createHash('sha256').update(text.trim()).digest('hex');
process.env.ADMIN_TOKEN = 'reservation-admin';

(async () => {
  const account = put('accounts', { email: 'reservation@example.invalid' });
  put('sessions', { token: 'renter-session', accountId: account._id, expiresAt: Date.now() + 60000 });
  const scope = { token: 'reservation-admin', admin: true, accountId: account._id };
  const first = { ...scope, textDigest: digest('Hello'), proposedRequestId: 'reservation-first-000001' };
  const pending = await rentalChat.beginSendAttempt.handler(ctx, first);
  assert.deepEqual(pending, { requestId: first.proposedRequestId, textDigest: first.textDigest, state: 'pending' });
  assert.deepEqual(await rentalChat.beginSendAttempt.handler(ctx, { ...first, proposedRequestId: 'reservation-second-00002' }), pending);
  await assert.rejects(rentalChat.beginSendAttempt.handler(ctx, { ...first, textDigest: digest('Other') }), /different message/);
  await assert.rejects(rentalChat.sendOwner.handler(ctx, { ...scope, requestId: first.proposedRequestId, text: 'Altered' }), /no longer matches/);
  await assert.rejects(rentalChat.sendOwner.handler(ctx, { ...scope, text: 'Unreserved legacy send' }), /already being sent/);
  await assert.rejects(rentalChat.getSendAttempt.handler(ctx, { ...scope, token: 'wrong' }), /unauthorized/i);
  await assert.rejects(rentalChat.getSendAttempt.handler(ctx, { ...scope, token: 'renter-session', admin: false, accountId: 'another-account' }), /unavailable/);
  assert.equal(JSON.stringify(tables.get('chat_send_attempts')).includes('Hello'), false, 'attempt ledger never stores message plaintext');
  await rentalChat.sendOwner.handler(ctx, { ...scope, requestId: first.proposedRequestId, text: ' Hello ' });
  await rentalChat.sendOwner.handler(ctx, { ...scope, requestId: first.proposedRequestId, text: 'Hello' });
  assert.equal(tables.get('messages').filter(row => row.clientRequestId === first.proposedRequestId).length, 1);
  assert.equal((await rentalChat.getSendAttempt.handler(ctx, scope)).state, 'sent');
  const second = await rentalChat.beginSendAttempt.handler(ctx, { ...scope, textDigest: digest('Next'), proposedRequestId: 'reservation-next-0000001' });
  assert.equal(second.state, 'pending');
  await assert.rejects(rentalChat.ackSendAttempt.handler(ctx, { ...scope, requestId: first.proposedRequestId }), /changed/);
  await assert.rejects(rentalChat.reconcileScopeSendAttempt.handler(ctx, { ...scope, requestId: first.proposedRequestId }), /changed/);
  assert.deepEqual(await rentalChat.reconcileScopeSendAttempt.handler(ctx, { ...scope, requestId: second.requestId }), { state: 'abandoned', requestId: second.requestId });
  await assert.rejects(rentalChat.sendOwner.handler(ctx, { ...scope, requestId: second.requestId, text: 'Next' }), /attempt was closed/);
  await assert.rejects(rentalChat.beginSendAttempt.handler(ctx, { ...scope, textDigest: digest('Next'), proposedRequestId: second.requestId }), /already in use/);
  put('sessions', { token: 'expired-session', accountId: account._id, expiresAt: Date.now() - 1 });
  await assert.rejects(rentalChat.beginSendAttempt.handler(ctx, { token: 'expired-session', admin: false, accountId: account._id, textDigest: digest('Late'), proposedRequestId: 'reservation-expired-001' }), /unauthorized|unavailable/i);
  const legacyAbandoned = 'reservation-old-closed01';
  await rentalChat.reconcileSendAttempt.handler(ctx, { ...scope, requestId: legacyAbandoned });
  await assert.rejects(rentalChat.beginSendAttempt.handler(ctx, { ...scope, textDigest: digest('Late'), proposedRequestId: legacyAbandoned }), /already in use/);
  const renterScope = { token: 'renter-session', admin: false, accountId: account._id };
  const otherAccount = put('accounts', { email: 'other-reservation@example.invalid' });
  const otherBooking = put('bookings', { accountId: otherAccount._id, guestEmail: otherAccount.email });
  for (const [name, extra] of [
    ['getSendAttempt', {}],
    ['beginSendAttempt', { textDigest: digest('Forbidden'), proposedRequestId: 'forbidden-attempt-00001' }],
    ['reconcileScopeSendAttempt', { requestId: 'forbidden-attempt-00001' }],
    ['ackSendAttempt', { requestId: 'forbidden-attempt-00001' }],
  ]) {
    const handler = rentalChat[name].handler;
    await assert.rejects(handler(ctx, { ...renterScope, bookingId: otherBooking._id, ...extra }), /not available|unavailable/i, `${name} rejects another renter's booking`);
    await assert.rejects(handler(ctx, { ...renterScope, accountId: otherAccount._id, ...extra }), /unavailable/i, `${name} rejects account substitution`);
    await assert.rejects(handler(ctx, { token: renterScope.token, admin: true, accountId: otherAccount._id, ...extra }), /unauthorized/i, `${name} rejects a renter impersonating an admin`);
  }
  const renter = await rentalChat.beginSendAttempt.handler(ctx, { ...renterScope, textDigest: digest('Renter message'), proposedRequestId: 'reservation-renter-0001' });
  await chat.send.handler(ctx, { token: renterScope.token, requestId: renter.requestId, text: 'Renter message' });
  assert.equal((await rentalChat.reconcileScopeSendAttempt.handler(ctx, { ...renterScope, requestId: renter.requestId })).state, 'sent');
  assert.deepEqual(await rentalChat.ackSendAttempt.handler(ctx, { ...renterScope, requestId: renter.requestId }), { cleared: true });
  assert.deepEqual(await rentalChat.reconcileScopeSendAttempt.handler(ctx, { ...renterScope, requestId: renter.requestId }), { state: 'none' });
  for (const [activeScope, legacyToken, sender, suffix] of [[scope, scope.token, 'owner', 'owner'], [renterScope, renterScope.token, 'renter', 'renter']]) {
    const requestId = `legacy-mixed-${suffix}-0000001`;
    const attempt = await rentalChat.beginSendAttempt.handler(ctx, { ...activeScope, textDigest: digest('Mixed client retry'), proposedRequestId: requestId });
    assert.deepEqual(await rentalChat.reconcileSendAttempt.handler(ctx, { ...activeScope, requestId }), { state: 'abandoned' });
    assert.equal(await rentalChat.getSendAttempt.handler(ctx, activeScope), null, 'Legacy reconciliation clears the matching modern pending reservation');
    const send = sender === 'owner' ? rentalChat.sendOwner.handler : chat.send.handler;
    await assert.rejects(send(ctx, { token: legacyToken, ...(sender === 'owner' ? { accountId: account._id } : {}), requestId, text: 'Mixed client retry' }), /attempt was closed/);
    const next = await rentalChat.beginSendAttempt.handler(ctx, { ...activeScope, textDigest: digest('A different message'), proposedRequestId: `legacy-next-${suffix}-00000002` });
    assert.equal(next.state, 'pending', 'A fresh message can be reserved after the old attempt is safely abandoned');
    await rentalChat.reconcileScopeSendAttempt.handler(ctx, { ...activeScope, requestId: next.requestId });
  }
  const recoveredId = 'legacy-found-receipt-0001';
  await rentalChat.beginSendAttempt.handler(ctx, { ...scope, textDigest: digest('Already recorded'), proposedRequestId: recoveredId });
  const recorded = put('messages', { accountId: account._id, sender: 'owner', text: 'Already recorded', clientRequestId: recoveredId, at: Date.now() });
  assert.deepEqual(await rentalChat.reconcileSendAttempt.handler(ctx, { ...scope, requestId: recoveredId }), { state: 'sent' });
  assert.equal((await rentalChat.getSendAttempt.handler(ctx, scope)).state, 'sent', 'An existing message repairs a pending reservation into the sent state');
  assert.equal(tables.get('chat_send_attempts').find(row => row.requestId === recoveredId).messageId, recorded._id);
  await rentalChat.ackSendAttempt.handler(ctx, { ...scope, requestId: recoveredId });
  const mismatchId = 'legacy-mismatch-receipt01';
  await rentalChat.beginSendAttempt.handler(ctx, { ...scope, textDigest: digest('Expected text'), proposedRequestId: mismatchId });
  put('messages', { accountId: account._id, sender: 'owner', text: 'Different text', clientRequestId: mismatchId, at: Date.now() });
  await assert.rejects(rentalChat.reconcileSendAttempt.handler(ctx, { ...scope, requestId: mismatchId }), /no longer matches/, 'A conflicting message cannot repair or acknowledge the wrong reservation');
  assert.equal((await rentalChat.getSendAttempt.handler(ctx, scope)).state, 'pending');
  console.log('PASS direct chat attempt scope, digest, ownership, duplicate, abandonment and acknowledgement; synthetic sequential handlers only.');
})().catch(error => { console.error(error); process.exitCode = 1; });
