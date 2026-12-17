const assert = require('node:assert/strict');
const h = require('./lib/rentalTestHarness.cjs');

process.env.RESEND_API_KEY = 'synthetic-mailer-test-key';
process.env.RESEND_FROM = 'DB Cinema Rentals <info@dbcinemarentals.com>';
process.env.OWNER_EMAIL = 'daniel-personal@example.invalid';
process.env.INBOUND_REPLY_ADDRESS = 'replies@example.invalid';

const mailer = h.load('convex/lib/mailer.ts');
const sent = [];
global.fetch = async (url, options) => {
  assert.equal(url, 'https://api.resend.com/emails');
  sent.push(JSON.parse(options.body));
  return new Response(JSON.stringify({ id: `synthetic-${sent.length}` }), { status: 200 });
};

(async () => {
  const withInbound = await mailer.sendBusinessMailTracked({
    deliveryKey: 'mailer-reply-address:configured',
    to: 'renter@example.invalid', subject: 'Rental update', html: '<p>Ready</p>',
  });
  assert.equal(withInbound.sent, true);
  assert.equal(sent[0].reply_to, 'replies@example.invalid', 'configured Gaffer inbound address remains the reply route');

  delete process.env.INBOUND_REPLY_ADDRESS;
  const defaultRoute = await mailer.sendBusinessMailTracked({
    deliveryKey: 'mailer-reply-address:default',
    to: 'renter@example.invalid', subject: 'Rental update', html: '<p>Ready</p>',
  });
  assert.equal(defaultRoute.sent, true);
  assert.equal(sent[1].reply_to, 'info@dbcinemarentals.com', 'customer replies default to the centralized business inbox, not OWNER_EMAIL');
  assert.equal(mailer.OWNER_EMAIL(), 'daniel-personal@example.invalid', 'internal owner alert routing remains independently configurable');
  console.log('PASS customer reply routing stays centralized while owner alerts can use a separate mailbox. Synthetic transport only.');
})().catch(error => { console.error(error); process.exitCode = 1; });
