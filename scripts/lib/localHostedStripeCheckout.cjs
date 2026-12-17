const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const Stripe = require("stripe");
const { payTestCheckout } = require("./stripeTestCheckout.cjs");

async function until(check, label, timeout = 60_000) {
  const end = Date.now() + timeout;
  do {
    const value = await check();
    if (value) return value;
    await delay(200);
  } while (Date.now() < end);
  throw Error(label);
}

const sandboxConfig = process.env.DBC_STRIPE_SANDBOX_CONFIG;
const expectedAccount = process.env.DBC_STRIPE_SANDBOX_ACCOUNT;

function installHostedProviderFixtures(workspace) {
  const providerCalls = [
    ["convex/lib/mailer.ts", 'fetch("https://api.resend.com/emails", {'],
    ["convex/sync.ts", 'fetch(new URL("/dbcinema/storefront-read", base).href, {'],
    ["convex/rmv2_webhook.ts", "fetch(url, {"],
    ["convex/lib/sharedStockTransport.ts", "(config.fetcher ?? fetch)(url, {"],
  ];
  for (const [relative, call] of providerCalls) {
    const file = path.join(workspace, relative);
    const source = fs.readFileSync(file, "utf8");
    const providerImport = relative.includes("/lib/") ? "./checkoutHostedProviderFixture" : "./lib/checkoutHostedProviderFixture";
    assert.equal(source.split(call).length, 2, `Update the isolated provider fixture for ${relative}`);
    const replacement = call.replace(/^\(config\.fetcher \?\? fetch\)|^fetch/, "checkoutHostedProviderFetch");
    const importStatement = `import { checkoutHostedProviderFetch } from "${providerImport}";\n`;
    const withImport = source.startsWith('"use node";')
      ? source.replace('"use node";', '"use node";\n' + importStatement) : importStatement + source;
    fs.writeFileSync(file, withImport.replace(call, replacement));
  }
  fs.writeFileSync(path.join(workspace, "convex/lib/checkoutHostedProviderFixture.ts"), `
export async function checkoutHostedProviderFetch(raw: string, request: RequestInit): Promise<Response> {
  const url = new URL(raw);
  if (url.href === "https://api.resend.com/emails") {
    const relay = new URL(process.env.APP_URL ?? "");
    if (relay.protocol !== "http:" || relay.hostname !== "127.0.0.1" || !relay.port)
      throw Error("Synthetic mail requires the loopback checkout relay");
    return fetch(new URL("/synthetic-mail", relay), {
      method: "POST", headers: { "content-type": "application/json" }, body: request.body,
    });
  }
  if (url.origin !== "https://checkout-fixture.convex.site" || request.method !== "POST")
    throw Error("Unexpected external provider request in isolated hosted checkout");
  const input = JSON.parse(String(request.body));
  if (url.pathname === "/dbcinema/storefront-read" && input.path === "items:sharedStockForStorefront")
    return Response.json({ protocolVersion: 1, status: "success", path: input.path, value: [
      { version: 2, turnaroundBufferMinutes: 60, checkedAt: Date.now(),
        units: [{ masterItemId: "synthetic-camera", active: true, quantityOwned: 3, windows: [] }] },
    ] });
  if (url.pathname === "/dbcinema/booking-sync") {
    const booking = input.booking;
    return Response.json({ ok: true, version: 1, bookingId: booking.id, receivedRevision: booking.revision,
      appliedRevision: booking.revision, outcome: "applied" });
  }
  if (url.pathname === "/dbcinema/shared-stock" && input.operation === "acquirePaidBooking") {
    const { bookingId, requestId, items } = input.args;
    const rows = items.map((item: any) => [item.itemId, item.start, item.returnAt + 3_600_000, item.quantity]);
    rows.sort((a: any[], b: any[]) => a[0].localeCompare(b[0]) || a[1] - b[1] || a[2] - b[2] || a[3] - b[3]);
    return Response.json({ version: 1, ok: true, operation: input.operation, requestId, bookingId,
      fingerprint: JSON.stringify(rows), outcome: "execution_started", holdsStock: true,
      executionKey: "booking_execution_" + bookingId, replayed: false });
  }
  throw Error("Unexpected Rental Manager operation in isolated hosted checkout");
}
`);
}

async function startHostedStripe(site, setSecret, set, { expectConfigurationRejection = false } = {}) {
  assert.equal(new URL(site).hostname, "127.0.0.1");
  assert(sandboxConfig && expectedAccount, "Use a separately provisioned Stripe sandbox and its expected account ID");
  assert.equal(fs.statSync(sandboxConfig).mode & 0o077, 0, "Stripe sandbox config must be private");
  const secretKey = execFileSync("python3", ["-c",
    'import sys,tomllib; print(tomllib.load(open(sys.argv[1],"rb"))["default"]["test_mode_api_key"])',
    sandboxConfig], { encoding: "utf8" }).trim();
  assert(/^(sk|rk|rkcs)_test_/.test(secretKey), "Stripe credential must be test-only");
  const stripe = new Stripe(secretKey);
  const account = await stripe.accounts.retrieve();
  assert.equal(account.id, expectedAccount, "Stripe account differs from the disposable sandbox");
  assert.equal((await stripe.webhookEndpoints.list({ limit: 1 })).data.length, 0, "Stripe sandbox already has external webhook consumers");
  const configuredPaymentMethodId = process.env.DBC_STRIPE_SANDBOX_PAYMENT_CONFIGURATION;
  const paymentConfiguration = configuredPaymentMethodId
    ? await stripe.paymentMethodConfigurations.retrieve(configuredPaymentMethodId)
    : (await stripe.paymentMethodConfigurations.list({ limit: 100 })).data.find(method => method.is_default);
  assert(paymentConfiguration, "Select a sandbox payment configuration");
  const reusableCard = paymentConfiguration.active && paymentConfiguration.card?.display_preference?.value === "on" &&
    [paymentConfiguration.apple_pay, paymentConfiguration.google_pay, paymentConfiguration.link]
      .every(wallet => wallet?.display_preference?.value === "off");
  assert.equal(reusableCard, !expectConfigurationRejection, expectConfigurationRejection
    ? "Rejection proof requires a sandbox configuration that fails the reusable-card check"
    : "Configure the sandbox with an active Card on and Apple Pay, Google Pay and Link off");

  const events = new Map();
  const forwardStatus = new Map();
  const mail = [];
  const relay = http.createServer(async (req, res) => {
    try {
      if (req.method === "GET" && req.url.startsWith("/checkout/success?")) {
        res.writeHead(200, { "content-type": "text/plain" }).end("Stripe returned to the local webhook verification fixture.");
        return;
      }
      if (req.method === "POST" && req.url === "/synthetic-mail") {
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          assert(size <= 1_000_000);
          chunks.push(chunk);
        }
        const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        assert.match(input.to, /@example\.invalid$/);
        assert.equal(input.from, "DB Cinema Rentals <info@dbcinemarentals.com>");
        if (/^Payment received/.test(input.subject)) assert.match(input.reply_to, /^gaffer\+[a-f0-9]{24}@example\.invalid$/);
        mail.push(input);
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: `local-email-fixture-${mail.length}` }));
        return;
      }
      assert(req.method === "POST" && typeof req.headers["stripe-signature"] === "string");
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks).toString("utf8");
      const event = JSON.parse(body);
      assert.equal(event.livemode, false);
      assert.equal(event.type, "checkout.session.completed");
      const sig = req.headers["stripe-signature"];
      events.set(event.data.object.id, { body, sig, event });
      const request = { method: "POST", headers: { "stripe-signature": sig }, body };
      let response = await fetch(site + "/stripe-webhook", request);
      for (const wait of [500, 1500, 4000]) {
        if (response.status !== 500) break;
        await response.body?.cancel();
        await delay(wait);
        response = await fetch(site + "/stripe-webhook", request);
      }
      forwardStatus.set(event.data.object.id, response.status);
      if (!response.ok) {
        const detail = await response.text();
        const codes = [...new Set(detail.match(/\b[A-Z][A-Z_]{8,}\b/g) ?? [])].slice(0, 12);
        console.error("Checkout test webhook failed", { status: response.status, codes });
      }
      res.writeHead(response.status).end();
    } catch { res.writeHead(500).end(); }
  });
  await new Promise(resolve => relay.listen(0, "127.0.0.1", resolve));
  const childEnv = { ...process.env };
  delete childEnv.STRIPE_API_KEY;
  const listener = spawn("stripe", ["listen", "--config", sandboxConfig, "--events", "checkout.session.completed",
    "--forward-to", `http://127.0.0.1:${relay.address().port}/`, "--color", "off"], { env: childEnv, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  for (const stream of [listener.stdout, listener.stderr]) stream.on("data", chunk => { output = (output + chunk).slice(-18000); });
  const stopListener = () => {
    if (listener.pid) {
      try { process.kill(-listener.pid, "SIGTERM"); }
      catch (error) { if (error.code !== "ESRCH") throw error; }
    }
  };
  process.once("exit", stopListener);
  const close = async () => {
    stopListener();
    process.removeListener("exit", stopListener);
    await new Promise(resolve => relay.close(resolve));
  };
  try {
    const webhookSecret = await until(() => {
      if (listener.exitCode !== null) throw Error("Isolated Stripe CLI listener exited before readiness");
      return /whsec_[A-Za-z0-9]+/.exec(output)?.[0];
    }, "Isolated Stripe CLI listener did not produce a signing secret");
    await setSecret("STRIPE_SECRET_KEY", secretKey);
    await setSecret("STRIPE_WEBHOOK_SECRET", webhookSecret);
    for (const [name, value] of Object.entries({
      STRIPE_RENTAL_PAYMENT_METHOD_CONFIGURATION_ID: paymentConfiguration.id,
      DIDIT_API_KEY: "local-sandbox-fixture",
      DIDIT_ENVIRONMENT: "sandbox",
      DIDIT_APPLICATION_ID: "local-sandbox-fixture",
      DIDIT_WORKFLOW_ID: "local-sandbox-fixture",
      DIDIT_WEBHOOK_SECRET: "local-sandbox-fixture",
      INVOICE_SECRET: "local-checkout-fixture-invoice-credential-only",
      BUSINESS_LEGAL_NAME: "Synthetic Rental Fixture",
      BUSINESS_INVOICE_ADDRESS: "1 Test Street, London SW1A 2AA",
      RESEND_API_KEY: "local-email-fixture",
      RESEND_FROM: "info@dbcinemarentals.com",
      INBOUND_REPLY_ADDRESS: "gaffer@example.invalid",
      RMV2_WEBHOOK_SECRET: "local-stock-fixture",
    })) await set(name, value);
  } catch (error) {
    await close();
    throw error;
  }
  return {
    close,
    origin: `http://127.0.0.1:${relay.address().port}`,
    mailFor(recipient) { return mail.filter(message => message.to === recipient); },
    async guestAccessMail(recipient) {
      return until(() => mail.find(message => message.to === recipient && /^Payment received/.test(message.subject)),
        "The paid rental worker did not dispatch the guest verification notice to the local mail relay");
    },
    async assertNoSessions() {
      assert.equal((await stripe.checkout.sessions.list({ limit: 1 })).data.length, 0,
        "Rejected configuration must leave the fresh Stripe sandbox without sessions");
    },
    async pay(url, sessionId) {
      const hosted = new URL(url);
      assert(hosted.origin === "https://checkout.stripe.com" && hosted.pathname.includes(sessionId), "Checkout must use the authentic Stripe hosted session");
      assert.match(sessionId, /^cs_test_/);
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      assert.equal(session.livemode, false);
      assert.deepEqual(session.payment_method_types, ["card"], "Stripe must expose only a reusable card before payment");
      await payTestCheckout(url, stripe, sessionId);
    },
    async assertPaid(sessionId, expectedPence, snapshot) {
      assert.match(sessionId, /^cs_test_/);
      const { event, body, sig } = await until(() => {
        const status = forwardStatus.get(sessionId);
        if (status && status !== 200) throw Error(`Isolated Convex rejected the authentic Stripe webhook (HTTP ${status})`);
        if (listener.exitCode !== null) throw Error(`Isolated Stripe CLI listener exited during payment (code ${listener.exitCode})`);
        return status === 200 ? events.get(sessionId) : null;
      }, "Authentic Stripe webhook did not reach isolated Convex");
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      assert.equal(session.livemode, false);
      assert.deepEqual(session.payment_method_types, ["card"]);
      assert.equal(session.status, "complete");
      assert.equal(session.currency, "gbp");
      if (expectedPence === 0) {
        assert.equal(session.mode, "setup");
        assert.equal(session.payment_status, "no_payment_required");
        assert.equal(session.amount_total, null);
        assert.equal(event.data.object.amount_total, null);
        assert.equal(session.payment_intent, null);
        const setup = await stripe.setupIntents.retrieve(session.setup_intent);
        assert.equal(setup.status, "succeeded");
        assert.equal(setup.usage, "off_session");
        assert.equal(setup.customer, session.customer);
        const card = await stripe.paymentMethods.retrieve(setup.payment_method);
        assert.equal(card.type, "card");
        assert.equal(card.customer, session.customer);
      } else {
        assert.equal(session.payment_status, "paid");
        assert.equal(session.amount_total, expectedPence);
        assert.equal(event.data.object.amount_total, expectedPence);
      }
      const state = await snapshot();
      assert.equal(state.status, "pending_verification", "Payment must hold stock without confirming unverified rental");
      assert.equal(state.checkoutPaid, true);
      assert.equal(state.hasHeldStock, true);
      assert.equal(state.savedCard, true);
      assert.equal(state.paidEmailIds.length, 1);
      const response = await fetch(site + "/stripe-webhook", { method: "POST", headers: { "stripe-signature": sig }, body });
      assert.equal(response.status, 200);
      assert.deepEqual(await snapshot(), state, "Replayed authentic Stripe event changed the paid booking or held stock");
      const outcome = expectedPence === 0 ? "saved a card without charging" : `paid ${expectedPence} pence GBP`;
      console.log(`PASS isolated Stripe test mode: hosted Checkout ${outcome}, webhooks kept the booking pending verification, and signed replay preserved booking and stock state.`);
    },
  };
}

module.exports = { installHostedProviderFixtures, startHostedStripe };
