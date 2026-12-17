const assert = require('node:assert/strict');
const harness = require('./lib/rentalTestHarness.cjs');
process.env.TELEGRAM_BOT_TOKEN = 'fixture-token';
process.env.TELEGRAM_ADMIN_CHAT_ID = 'fixture-chat';
const messages = [];
global.fetch = async (_url, options) => { messages.push(JSON.parse(options.body)); return { ok: true }; };
const notify = harness.load('convex/notify.ts');
const pickupStart = Date.now() + 2 * 24 * 60 * 60 * 1000;
const booking = {
  guestEmail: 'renter@example.invalid', status: 'confirmed', paidConfirmedAt: Date.now(),
  verificationProvider: 'didit', idVerificationSource: 'didit', idVerifyStatus: 'verified', idVerifiedAt: Date.now(),
  verificationChecks: { identity: 'approved', selfie: 'approved', address: 'approved' },
  fulfilment: 'pickup', pickupTime: '10:00', returnTime: '10:00', total: 100, depositAmount: 0, depositHoldAmount: 0,
  securityPolicyVersion: '2026-11-immediate-claim-v3', savedCardLimit: 250,
  lineItems: [{ title: 'Camera <kit>', start: pickupStart, end: pickupStart + 24 * 60 * 60 * 1000, lineTotal: 100 }],
};
const context = { runQuery: async () => booking };
(async () => {
  booking.idVerifyStatus = 'processing';
  await notify.bookingOwnerAlert.handler(context, { bookingId: 'fixture' });
  assert.equal(messages.length, 0, 'pending verification cannot trigger a confirmed booking alert');
  booking.idVerifyStatus = 'verified';
  await notify.bookingOwnerAlert.handler(context, { bookingId: 'fixture' });
  assert.equal(messages.length, 1);
  assert.match(messages[0].text, /saved-card.*£250\.00/i);
  assert.doesNotMatch(messages[0].text, /card hold|refundable security payment/i);
  assert.match(messages[0].text, /Camera &lt;kit&gt;/);
  booking.securityPolicyVersion = '2026-11-card-hold-v1';
  booking.depositHoldAmount = 100;
  await notify.bookingOwnerAlert.handler(context, { bookingId: 'fixture' });
  assert.match(messages[1].text, /card hold.*£100\.00/i);
  const sentCount = messages.length;
  booking.idVerifiedAt = Date.now() - 91 * 24 * 60 * 60 * 1000;
  await notify.bookingOwnerAlert.handler(context, { bookingId: 'fixture' });
  assert.equal(messages.length, sentCount, 'expired verification must not send a confirmed booking alert');
  console.log('PASS owner booking notices require verification and describe the agreed security accurately');
})().catch(error => { console.error(error); process.exitCode = 1; });
