const assert = require("node:assert/strict");
const h = require("./lib/rentalTestHarness.cjs");
const mailer = h.load("convex/lib/mailer.ts");

const originalFetch = global.fetch;
const originalEnv = {
  RESEND_API_KEY: process.env.RESEND_API_KEY,
  RESEND_FROM: process.env.RESEND_FROM,
};
const stableMail = {
  deliveryKey: "fixture:retry:transport-pin:1",
  to: "renter@example.invalid",
  subject: "Synthetic retry fence",
  html: "<p>Test only</p>",
};

(async () => {
  let gmailReady = true;
  let gmailOutcome = { status: "uncertain" };
  const gmailCalls = [];
  let resendCalls = 0;
  const resendHeaders = [];
  process.env.RESEND_API_KEY = "synthetic-test-key";
  process.env.RESEND_FROM = "DB Cinema <bookings@dbcinemarentals.com>";
  global.fetch = async (url, options) => {
    assert.equal(url, "https://api.resend.com/emails");
    resendCalls += 1;
    resendHeaders.push(options.headers["Idempotency-Key"]);
    return new Response(JSON.stringify({ id: `synthetic-${resendCalls}` }), { status: resendCalls === 1 ? 503 : 200 });
  };
  const ctx = {
    runQuery: async (ref) => {
      assert.equal(ref, "gmailConnection.canSendTransactional");
      return gmailReady;
    },
    runAction: async (ref, args) => {
      assert.equal(ref, "gmailTransport.send");
      gmailCalls.push(args.mail);
      return gmailOutcome;
    },
  };

  assert.equal(await mailer.preferredBusinessMailTransport(ctx), "gmail");
  let result = await mailer.sendBusinessMailOnTransport(ctx, "gmail", stableMail);
  assert.equal(result.sent, false);
  assert.equal(result.failure.ambiguous, true, "Gmail uncertainty remains an uncertain outcome");
  assert.equal(resendCalls, 0, "an ambiguous Gmail send never falls back to Resend");

  gmailOutcome = { status: "failed_before_dispatch" };
  result = await mailer.sendBusinessMailOnTransport(ctx, "gmail", stableMail);
  assert.equal(result.failure.ambiguous, false, "a definite pre-dispatch failure is retryable on its pinned provider");
  assert.equal(resendCalls, 0, "a definite Gmail failure also does not switch providers");

  gmailReady = false;
  assert.equal(await mailer.preferredBusinessMailTransport(ctx), "resend", "new work can choose Resend when Gmail is not ready");
  result = await mailer.sendBusinessMailOnTransport(ctx, "gmail", stableMail);
  assert.equal(result.failure.code, "gmail_not_ready", "a persisted Gmail pin stays Gmail when readiness changes");
  assert.equal(resendCalls, 0, "a pinned provider is never replaced by the current preference");

  const savedConsoleError = console.error;
  console.error = () => {};
  try {
    result = await mailer.sendBusinessMailOnTransport(ctx, "resend", stableMail);
    assert.equal(result.failure.ambiguous, true, "a Resend network/server uncertainty is reported as ambiguous");
    const retry = await mailer.sendBusinessMailOnTransport(ctx, "resend", stableMail);
    assert.deepEqual(retry, { sent: true, provider: "resend" });
  } finally {
    console.error = savedConsoleError;
  }
  assert.equal(resendCalls, 2);
  assert.deepEqual(resendHeaders, [stableMail.deliveryKey, stableMail.deliveryKey], "Resend retries reuse the stable provider idempotency key");
  assert.equal(gmailCalls.length, 2, "Resend dispatch does not invoke Gmail");
  console.log("PASS pinned Gmail/Resend dispatch: no cross-provider fallback; stable synthetic idempotency key; no real mail sent.");
})().finally(() => {
  global.fetch = originalFetch;
  if (originalEnv.RESEND_API_KEY === undefined) delete process.env.RESEND_API_KEY;
  else process.env.RESEND_API_KEY = originalEnv.RESEND_API_KEY;
  if (originalEnv.RESEND_FROM === undefined) delete process.env.RESEND_FROM;
  else process.env.RESEND_FROM = originalEnv.RESEND_FROM;
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
