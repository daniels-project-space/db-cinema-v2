const assert = require('node:assert/strict');
const harness = require('./lib/rentalTestHarness.cjs');
const sent = [];
harness.setMock('./lib/mailer', { sendMail: async (_ctx, mail) => { sent.push(mail); return true; }, OWNER_EMAIL: () => 'info@dbcinemarentals.com' });
harness.setMock('./rateLimit', { bump: async () => ({ allowed: true }) });
const notifications = harness.load('convex/filmFundNotifications.ts');
const fund = harness.load('convex/filmFund.ts');
const prize = harness.load('convex/reviewPrizeMail.ts');
process.env.FILM_FUND_EMAIL_SECRET = 'fixture-secret';

(async () => {
  const jobs = [];
  const fundContext = { db: harness.db, scheduler: { runAfter: async (_delay, ref, args) => jobs.push({ ref, args }) } };
  await fund.notify.handler(fundContext, { email: 'renter@example.invalid', consent: true });
  await fund.notify.handler(fundContext, { email: 'renter@example.invalid', consent: true });
  assert.equal(jobs.length, 1, 'repeated signup while active does not create another notice');
  await fund.unsubscribeNotification.handler(fundContext, { email: 'renter@example.invalid' });
  await fund.notify.handler(fundContext, { email: 'renter@example.invalid', consent: true });
  assert.equal(jobs.length, 2, 'resubscription creates a new notice');
  assert(jobs[1].args.consentAt > jobs[0].args.consentAt, 'each consent event has a distinct identity, even within one millisecond');
  let consent = { id: 'signup-1', consentAt: 100 };
  const context = {
    runQuery: async ref => {
      if (ref === 'filmFund.notificationConsent') return consent;
      if (ref === 'filmFund.notificationSchedule') return { rounds: [] };
      if (ref === 'reviewPrize.mailCandidates') return ['round-1'];
      throw Error(ref);
    },
    runMutation: async ref => {
      if (ref === 'reviewPrize.claimMail') return { id: 'round-1', stage: 'judging_due', lease: 1, key: 'round', deadline: 100, payBy: 200 };
      if (ref === 'reviewPrize.finishMail') return;
      throw Error(ref);
    },
  };
  await notifications.confirm.handler(context, { email: 'renter@example.invalid', consentAt: 100 });
  await notifications.confirm.handler(context, { email: 'renter@example.invalid', consentAt: 100 });
  assert.equal(sent[0].deliveryKey, sent[1].deliveryKey, 'retry of one consent retains its key');
  consent = { id: 'signup-1', consentAt: 101 };
  await notifications.confirm.handler(context, { email: 'renter@example.invalid', consentAt: 100 });
  assert.equal(sent.length, 2, 'a stale scheduled signup does not send for newer consent');
  await notifications.confirm.handler(context, { email: 'renter@example.invalid', consentAt: 101 });
  assert.equal(sent[0].html, sent[2].html, 'resubscription can have exactly the same message');
  assert.notEqual(sent[0].deliveryKey, sent[2].deliveryKey, 'new consent is a new send even with identical content');
  consent = null;
  await notifications.confirm.handler(context, { email: 'renter@example.invalid', consentAt: 101 });
  assert.equal(sent.length, 3, 'unsubscribed contacts receive no confirmation');
  await prize.processDue.handler(context);
  assert.equal(sent[3].deliveryKey, 'review-prize:round-1:judging_due');
  console.log('PASS distinct signup events and stable retry keys for scheduled notices');
})().catch(error => { console.error(error); process.exitCode = 1; });
