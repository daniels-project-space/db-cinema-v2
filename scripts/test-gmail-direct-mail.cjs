const assert = require("node:assert/strict");
const { load } = require("./lib/rentalTestHarness.cjs");
const { sendMail } = load("convex/lib/mailer.ts");

(async () => {
  const sent = [];
  const resent = [];
  process.env.RESEND_API_KEY = "test-resend-key";
  process.env.RESEND_FROM = "DB Cinema Rentals <info@dbcinemarentals.com>";
  const originalFetch = global.fetch;
  global.fetch = async (url, init) => {
    assert.equal(String(url), "https://api.resend.com/emails");
    resent.push({ headers: init.headers, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ id: `resend-${resent.length}` }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  const ctx = {
    runQuery: async (reference) => {
      assert.equal(reference, "gmailConnection.canSendTransactional");
      return true;
    },
    runAction: async (reference, args) => {
      assert.equal(reference, "gmailTransport.send");
      sent.push(args.mail);
      return { status: "accepted", providerId: "gmail-message" };
    },
  };
  const mail = {
    to: "Ella@example.invalid",
    subject: "Your rental is confirmed",
    html: "<p>Your booking is ready.</p>",
    from: "DB Cinema Rentals <info@dbcinemarentals.com>",
    cleanReturnRequired: true,
  };
  assert.equal(await sendMail(ctx, mail), true);
  assert.match(sent[0].deliveryKey, /^mail:auto:[a-f0-9]{64}$/);
  assert.equal(sent[0].to, "Ella@example.invalid");
  assert.equal("from" in sent[0], false, "Gmail transport owns the verified business From address");
  assert.equal("cleanReturnRequired" in sent[0], false, "app-only metadata is not sent to the Gmail validator");
  await sendMail(ctx, mail);
  assert.equal(sent[1].deliveryKey, sent[0].deliveryKey, "replayed identical sends reuse the same idempotency key");
  await sendMail(ctx, { ...mail, html: "<p>Updated confirmation.</p>" });
  assert.notEqual(sent[2].deliveryKey, sent[0].deliveryKey, "different message content gets a different stable key");
  const notDispatched = {
    runQuery: async () => true,
    runAction: async () => ({ status: "failed_before_dispatch" }),
  };
  assert.equal(await sendMail(notDispatched, mail), true,
    "Gmail pre-dispatch failure falls back to the configured business sender");
  assert.equal(resent[0].body.from, "DB Cinema Rentals <info@dbcinemarentals.com>");
  assert.equal(resent[0].headers["Idempotency-Key"], sent[0].deliveryKey,
    "Resend fallback reuses the stable Gmail delivery key");
  assert.equal(await sendMail(ctx, { ...mail, replyTo: ["one@example.invalid", "two@example.invalid"] }), true,
    "unsupported Gmail reply shape falls back to the business sender");
  assert.equal(await sendMail(ctx, { ...mail, attachments: [{ filename: "invoice.pdf", path: "/tmp/invoice.pdf" }] }), true,
    "path attachments unsupported by Gmail fall back to the business sender");
  const beforeAmbiguous = resent.length;
  assert.equal(await sendMail({ runQuery: async () => true, runAction: async () => ({ status: "uncertain" }) }, mail), false,
    "an ambiguous Gmail result is not reported as delivered");
  assert.equal(resent.length, beforeAmbiguous, "ambiguous Gmail outcomes do not trigger duplicate Resend attempts");
  assert.equal(await sendMail({ runQuery: async () => false, runAction: async () => { throw new Error("must not call Gmail"); } }, mail), true,
    "an unverified Gmail alias is bypassed and the configured business sender is used");
  assert.equal(resent.at(-1).body.from, "DB Cinema Rentals <info@dbcinemarentals.com>");
  assert.equal(sent.length, 3);

  const invoiceMail = {
    ...mail,
    subject: "PDF attachment MIME fixture",
    attachments: [{ filename: "invoice.pdf", content: Buffer.from("%PDF-1.7 fixture").toString("base64") }],
  };
  assert.equal(await sendMail(ctx, invoiceMail), true);
  assert.equal(sent.at(-1).attachments[0].contentType, "application/pdf", "Gmail transport receives an explicit PDF media type");
  assert.equal(await sendMail({ runQuery: async () => false }, invoiceMail), true);
  assert.equal(resent.at(-1).body.attachments[0].content_type, "application/pdf", "Resend API uses its documented snake-case PDF content_type field");
  assert.equal("contentType" in resent.at(-1).body.attachments[0], false, "provider payload does not contain the SDK-only camel-case field");

  global.fetch = originalFetch;
  console.log("Direct business email fallback and idempotency tests passed");
})().catch((error) => { console.error(error); process.exitCode = 1; });
