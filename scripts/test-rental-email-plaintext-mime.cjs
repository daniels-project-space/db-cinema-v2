const assert = require('node:assert/strict');
const nodemailer = require('nodemailer');
const harness = require('./lib/rentalTestHarness.cjs');

const { auditMessageText } = harness.load('convex/lib/rentalContextEmail.ts');
const worker = harness.load('convex/rentalEmailMail.ts');
const bookingUrl = 'https://dbcinemarentals.com/account?rental=fixture-123&view=chat#chat';
const privateUrl = `https://dbcinemarentals.com/account/access?next=verification#${'a'.repeat(43)}`;
const mail = {
  to: 'renter@example.invalid',
  subject: 'Your rental is confirmed',
  html: `<p>Hi Zoë &amp; team,</p><p><a href="${bookingUrl.replace('&', '&amp;')}">Ask Gaffer about your rental</a></p>`,
  text: `Hi Zoë & team,\n\nAsk Gaffer about your rental: ${bookingUrl}`,
};
const audit = auditMessageText({ ...mail, html: `${mail.html}<a href="${privateUrl}">Verify</a>` });
assert(!audit.includes(bookingUrl) && !audit.includes(privateUrl) && !audit.includes('a'.repeat(43)), 'Persisted audit text must not retain URLs or verification secrets');

function mimePart(mime, contentType) {
  const match = mime.match(new RegExp(`Content-Type: ${contentType}[^\\r\\n]*(?:\\r?\\n[ \\t][^\\r\\n]*)*\\r?\\n([\\s\\S]*?)\\r?\\n\\r?\\n([\\s\\S]*?)\\r?\\n--`, 'i'));
  assert(match, `Missing MIME ${contentType} part`);
  const headers = match[1];
  let body = match[2];
  if (/content-transfer-encoding:\s*base64/i.test(headers)) return Buffer.from(body.replace(/\s/g, ''), 'base64').toString('utf8');
  if (/content-transfer-encoding:\s*quoted-printable/i.test(headers)) {
    body = body.replace(/=\r?\n/g, '');
    return Buffer.from(body.replace(/=([0-9a-f]{2})/gi, (_, value) => String.fromCharCode(parseInt(value, 16))), 'binary').toString('utf8');
  }
  return body;
}

(async () => {
  const row = { transport: 'gmail', kind: 'verification', key: 'synthetic-mail', bookingId: 'booking-fixture', payloadStorageId: 'payload-fixture', plainTextVersion: 1 };
  let rawMime, auditRow;
  const context = {
    storage: { get: async () => new Blob([JSON.stringify(row.plainTextVersion ? mail : { ...mail, text: undefined })], { type: 'application/json' }) },
    runQuery: async ref => { assert.equal(ref, 'rentalEmailDelivery.ready'); return row; },
    runMutation: async (ref, args) => {
      if (ref === 'emailInbox.prepareRentalEmailThread') { auditRow = args.text; return { ok: true, tracked: true, replyTo: 'support@example.invalid' }; }
      if (ref === 'emailInbox.finishRentalEmailThread' || ref === 'rentalEmailDelivery.finish') return true;
      throw Error(`Unexpected mutation ${ref}`);
    },
    runAction: async (ref, args) => {
      assert.equal(ref, 'gmailTransport.send');
      const transport = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' });
      rawMime = (await transport.sendMail({ from: 'info@example.invalid', ...args.mail })).message.toString();
      return { status: 'accepted', providerMessageId: 'synthetic-message' };
    },
  };
  await worker.deliver.handler(context, { deliveryId: 'delivery-fixture', generation: 1 });
  assert(rawMime, 'The fixture must reach the synthetic Gmail transport');
  assert(!auditRow.includes(bookingUrl), 'The persisted conversation audit stays redacted');
  const plain = mimePart(rawMime, 'text/plain');
  const html = mimePart(rawMime, 'text/html');
  assert.match(html, /Ask Gaffer about your rental/);
  assert(plain.includes(bookingUrl), `The plain-text MIME part must contain the usable booking-specific URL: ${plain}`);
  assert.match(plain, /Zoë & team/, 'Unicode and HTML entities remain readable after MIME decoding');
  assert(!plain.includes('\r\nBcc:'), 'Body content must not create MIME headers');
  delete row.plainTextVersion;
  await worker.deliver.handler(context, { deliveryId: 'legacy-delivery', generation: 1 });
  const legacy = mimePart(rawMime, 'text/plain');
  assert.equal(legacy.replace(/\r\n/g,'\n'), auditMessageText({ ...mail, text: undefined }), 'Unversioned retries retain their original redacted Gmail fingerprint');
  console.log('PASS transactional Gmail plain-text MIME links and redacted audit');
})().catch(error => { console.error(error); process.exitCode = 1; });
