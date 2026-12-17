const assert = require('node:assert/strict');
const harness = require('./lib/rentalTestHarness.cjs');
let delivered = true;
harness.setMock('./lib/mailer', {
  OWNER_EMAIL: () => 'info@dbcinemarentals.com',
  sendMail: async () => delivered,
  sendMailWithOutcome: async () => delivered
    ? { sent: true, provider: 'resend' }
    : { sent: false, failure: { provider: 'resend', code: 'resend_network_uncertain', ambiguous: true } },
  formatMailFailure: failure => failure.ambiguous ? 'The mail sender did not confirm delivery.' : 'The mail sender rejected the message.',
});
process.env.TELEGRAM_BOT_TOKEN = 'fixture-token';
process.env.TELEGRAM_ADMIN_CHAT_ID = 'fixture-chat';
const messages = [];
global.fetch = async (_url, options) => { messages.push(JSON.parse(options.body)); return { ok: true }; };
const notify = harness.load('convex/notify.ts');
const { rentalReminderDates } = harness.load('shared/rentalReminderDates.ts');
const body = 'Can I rent <camera> & lens?';
const ctx = {
  runQuery: async () => ({ email: 'renter@example.invalid', subject: '<question>', body }),
  runMutation: async () => ({ scheduled: true }),
};

(async () => {
  await notify.contactAlert.handler(ctx, { name: 'A & B', email: 'renter@example.invalid', message: body });
  assert.match(messages[0].text, /A &amp; B/);
  assert.match(messages[0].text, /&lt;camera&gt; &amp; lens/);
  await notify.emailHumanRequestAlert.handler(ctx, { email: 'renter@example.invalid', subject: '<question>', body, inboundId: 'fixture' });
  assert.match(messages[1].text, /&lt;question&gt;/);
  assert.match(messages[1].text, /&lt;camera&gt; &amp; lens/);
  delivered = false;
  await notify.emailHumanRequestAlert.handler(ctx, { email: 'renter@example.invalid', subject: '<question>', body, inboundId: 'fixture', attempt: 1 });
  assert.match(messages[2].text, /&lt;question&gt;/);
  assert.doesNotMatch(messages[2].text, /camera|lens/i, 'A failed email alert does not expose the customer message in an operational failure ping');
  await notify.emailHumanRequestAlert.handler(ctx, { email: 'renter@example.invalid', subject: '<question>', body, inboundId: 'fixture', attempt: 3 });
  assert.match(messages[3].text, /&lt;question&gt;/);
  assert.doesNotMatch(messages[3].text, /camera|lens/i, 'The terminal failure ping contains status only, not the customer message');
  const { today, tomorrow } = rentalReminderDates(Date.now());
  const reminder = { _id: 'booking', start: Date.parse(`${tomorrow}T00:00:00Z`), end: Date.parse(`${today}T00:00:00Z`), guestEmail: 'renter@example.invalid', summary: 'Camera <kit> & lens' };
  await notify.sendReminders.handler({ runQuery: async () => [reminder], runMutation: async () => ({ queued: true }) });
  assert.match(messages[4].text, /Camera &lt;kit&gt; &amp; lens/);
  assert.match(messages[5].text, /Camera &lt;kit&gt; &amp; lens/);
  console.log('PASS contact and human-request Telegram alerts escape renter-supplied text');
})().catch(error => { console.error(error); process.exitCode = 1; });
