const assert = require('node:assert/strict');
const harness = require('./lib/rentalTestHarness.cjs');
const emails = [];
const messages = [];
harness.setMock('./lib/mailer', { OWNER_EMAIL: () => 'info@dbcinemarentals.com', sendMail: async (...args) => { emails.push(args.at(-1)); return true; } });
process.env.TELEGRAM_BOT_TOKEN = 'fixture-token';
process.env.TELEGRAM_ADMIN_CHAT_ID = 'fixture-chat';
global.fetch = async (_url, options) => { messages.push(JSON.parse(options.body)); return { ok: true }; };
const notify = harness.load('convex/notify.ts');

(async () => {
  await notify.ownerLead.handler({}, { kind: 'inquiry <b>', name: 'A & B', message: '<a href="https://example.invalid">click</a>' });
  assert.match(emails[0].html, /inquiry &lt;b&gt;/);
  assert.match(emails[0].html, /A &amp; B/);
  assert.match(emails[0].html, /&lt;a href=&quot;https:\/\/example\.invalid&quot;&gt;click&lt;\/a&gt;/);
  assert.doesNotMatch(emails[0].html, /<a href=/);
  assert.match(messages[0].text, /inquiry &lt;b&gt;/);
  assert.match(messages[0].text, /A &amp; B/);
  assert.match(messages[0].text, /&lt;a href=&quot;https:\/\/example\.invalid&quot;&gt;click&lt;\/a&gt;/);
  console.log('PASS voice lead content is escaped for email and Telegram HTML');
})().catch(error => { console.error(error); process.exitCode = 1; });
