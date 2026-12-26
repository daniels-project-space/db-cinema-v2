const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { load } = require("./lib/rentalTestHarness.cjs");
const fs = require("node:fs");
const path = require("node:path");

const gateCase = process.env.DBC_CHECKOUT_GATE_CASE;
const unavailableTrial = error => error?.data?.code === "CHECKOUT_MEMBERSHIP_TRIAL_UNAVAILABLE"
  && /only be started from the Memberships page/i.test(error.data.message);
const unavailableListings = (...indices) => error => error?.data?.code === "CHECKOUT_LISTING_UNAVAILABLE"
  && JSON.stringify(error.data.lineIndices) === JSON.stringify(indices)
  && /alternative/i.test(error.data.message);

function fixtureStockAuthority() {
  Object.assign(process.env, {
    SHARED_STOCK_CHECKOUT_AUTHORITY_READY: "enabled",
    SHARED_STOCK_BRIDGE_EXPERIMENTAL: "true",
    RMV2_OUTBOUND_ENABLED: "true",
    RMV2_WEBHOOK_URL: "https://manager.convex.site/dbcinema/booking-sync",
    SHARED_STOCK_WEBSITE_SECRET: "fixture-stock-secret-with-minimum-length",
  });
  if (["stock", "public-readiness-stock"].includes(gateCase)) delete process.env.SHARED_STOCK_CHECKOUT_AUTHORITY_READY;
  if (["outbound", "public-readiness-outbound"].includes(gateCase)) process.env.RMV2_OUTBOUND_ENABLED = "false";
  if (gateCase.endsWith("bridge-toggle")) process.env.SHARED_STOCK_BRIDGE_EXPERIMENTAL = "false";
  if (gateCase.endsWith("bridge-secret")) process.env.SHARED_STOCK_WEBSITE_SECRET = "short";
  if (gateCase.endsWith("bridge-origin")) process.env.RMV2_WEBHOOK_URL = "https://manager.example.invalid/dbcinema/booking-sync";
}

function testStripeConfigurationFormats() {
  const { rentalPaymentConfiguration } = load("convex/lib/rentalCheckoutReadiness.ts");
  const keys = ["STRIPE_SECRET_KEY", "STRIPE_RENTAL_PAYMENT_METHOD_CONFIGURATION_ID", "STRIPE_WEBHOOK_SECRET", "DIDIT_ENVIRONMENT", "APP_URL"];
  const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  try {
    Object.assign(process.env, { STRIPE_SECRET_KEY: "rk_live_fixture", STRIPE_RENTAL_PAYMENT_METHOD_CONFIGURATION_ID: "pmc_fixture", STRIPE_WEBHOOK_SECRET: "fixture", DIDIT_ENVIRONMENT: "live" });
    assert.equal(rentalPaymentConfiguration(), "pmc_fixture");
    for (const key of ["placeholder", "pk_live_fixture", "sk_test_fixture", "sk_live_", "sk_live_fixture\nextra"]) {
      process.env.STRIPE_SECRET_KEY = key;
      assert.equal(rentalPaymentConfiguration(), null, "Invalid or mismatched Stripe keys fail closed");
    }
    process.env.STRIPE_SECRET_KEY = "sk_live_fixture";
    process.env.STRIPE_RENTAL_PAYMENT_METHOD_CONFIGURATION_ID = "not-a-configuration";
    assert.equal(rentalPaymentConfiguration(), null, "Invalid payment configuration cannot advertise readiness");
    Object.assign(process.env, { APP_URL: "https://dbcinemarentals.com", DIDIT_ENVIRONMENT: "sandbox", STRIPE_SECRET_KEY: "sk_test_fixture", STRIPE_RENTAL_PAYMENT_METHOD_CONFIGURATION_ID: "pmc_fixture" });
    assert.equal(rentalPaymentConfiguration(), null, "Production must never accept sandbox payments and verification");
    process.env.APP_URL = "https://www.dbcinemarentals.com";
    assert.equal(rentalPaymentConfiguration(), null, "The production www domain must also reject sandbox payments");
    Object.assign(process.env, { DIDIT_ENVIRONMENT: "live", STRIPE_SECRET_KEY: "sk_live_fixture" });
    assert.equal(rentalPaymentConfiguration(), "pmc_fixture", "Production accepts matching live configuration");
    Object.assign(process.env, { APP_URL: "https://preview.fixture.invalid", DIDIT_ENVIRONMENT: "sandbox", STRIPE_SECRET_KEY: "sk_test_fixture" });
    assert.equal(rentalPaymentConfiguration(), "pmc_fixture", "An explicitly separate preview can use sandbox payments");
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}

async function runSavedSessionGateCase() {
  fixtureStockAuthority();
  if (gateCase.startsWith("public-readiness-")) {
    const { setMock } = require("./lib/rentalTestHarness.cjs");
    setMock("../shared/rentalAgreementRelease", { RENTAL_DRAFT_RELEASE_READY: gateCase !== "public-readiness-agreement" });
    setMock("../../shared/rentalAgreementRelease", { RENTAL_DRAFT_RELEASE_READY: gateCase !== "public-readiness-agreement" });
    process.env.RENTAL_CHECKOUT_ENABLED = gateCase !== "public-readiness-disabled" ? "true" : "false";
    process.env.INBOUND_REPLY_ADDRESS = gateCase === "public-readiness-mail-reply-route" ? "" : "gaffer@example.invalid";
    Object.assign(process.env, {
      DIDIT_API_KEY: "fixture", DIDIT_WORKFLOW_ID: "fixture", DIDIT_WEBHOOK_SECRET: "fixture",
      DIDIT_APPLICATION_ID: "fixture", DIDIT_ENVIRONMENT: "sandbox",
      STRIPE_SECRET_KEY: "sk_test_fixture", STRIPE_WEBHOOK_SECRET: "fixture",
      STRIPE_RENTAL_PAYMENT_METHOD_CONFIGURATION_ID: "pmc_fixture",
      INVOICE_SECRET: "fixture", APP_URL: "https://rental.fixture.invalid",
      BUSINESS_LEGAL_NAME: "Fixture supplier", BUSINESS_INVOICE_ADDRESS: "Fixture address",
      BUSINESS_VAT_REGISTERED: "false",
      RESEND_API_KEY: "fixture", RESEND_FROM: "DB Cinema Rentals <bookings@dbcinemarentals.com>",
      PRIVATE_VERIFICATION_EMAIL_ENABLED: "false",
      GMAIL_TRANSACTIONAL_ENABLED: "true", GMAIL_OUTBOUND_ENABLED: "true",
      GOOGLE_OAUTH_CLIENT_ID: "fixture", GOOGLE_OAUTH_CLIENT_SECRET: "fixture",
      GMAIL_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
      GMAIL_DELIVERY_FINGERPRINT_KEY: Buffer.alloc(32, 2).toString("base64"),
    });
    const changes = {
      "didit": { DIDIT_API_KEY: " " },
      "payment-mode": { STRIPE_SECRET_KEY: "sk_live_fixture" },
      "payment-webhook": { STRIPE_WEBHOOK_SECRET: "" },
      "payment-method": { STRIPE_RENTAL_PAYMENT_METHOD_CONFIGURATION_ID: "" },
      "invoice": { INVOICE_SECRET: "" },
      "invoice-vat": { BUSINESS_VAT_REGISTERED: "true" },
      "invoice-origin-malformed": { APP_URL: "not a URL" },
      "invoice-origin-credentials": { APP_URL: "https://checkout:fixture@rental.fixture.invalid" },
      "invoice-origin-http": { APP_URL: "http://rental.fixture.invalid" },
      "invoice-origin-path": { APP_URL: "https://rental.fixture.invalid/wrong/base" },
      "invoice-origin-query": { APP_URL: "https://rental.fixture.invalid/?wrong=base" },
      "invoice-origin-sandbox": { APP_URL: "http://127.0.0.1:41209" },
      "missing-mail": { RESEND_API_KEY: "" },
      "private-verification": { PRIVATE_VERIFICATION_EMAIL_ENABLED: "true" },
      "gmail-only": { RESEND_API_KEY: "" },
      "gmail-stale-alias": { RESEND_API_KEY: "" },
    };
    const paymentCase = gateCase.slice("public-readiness-provider-".length);
    if (gateCase.startsWith("public-readiness-provider-")) Object.assign(process.env, changes[paymentCase]);
    const settings = load("convex/settings.ts");
    const acceptingOrders = gateCase !== "public-readiness-orders";
    let mailboxReads = 0;
    const ctx = { db: { query: table => ({ first: async () => {
      if (table === "settings") return { acceptingOrders };
      assert.equal(table, "gmail_connections");
      mailboxReads++;
      if (!["gmail-only", "gmail-stale-alias"].includes(paymentCase)) return null;
      return {
        email: "info@dbcinemarentals.com",
        senderAliasEmail: "info@dbcinemarentals.com",
        senderAliasVerifiedAt: paymentCase === "gmail-only" ? 1 : undefined,
        encryptedRefreshToken: "fixture",
      };
    } }) } };
    const publicConfig = await settings.get.handler(ctx, {});
    assert.equal(publicConfig.checkoutEnabled, process.env.RENTAL_CHECKOUT_ENABLED === "true" && acceptingOrders, "membership checkout follows its own enablement and order setting");
    const quoteReady = gateCase === "public-readiness-ready" || gateCase.startsWith("public-readiness-provider-");
    assert.equal(publicConfig.rentalCheckoutEnabled, quoteReady, "Provider configuration does not stop rental price quotes");
    assert.equal(publicConfig.rentalPaymentReady, gateCase === "public-readiness-ready" || ["gmail-only", "invoice-origin-sandbox"].includes(paymentCase));
    const { rentalLaunchChecks } = load("convex/lib/rentalCheckoutReadiness.ts");
    const checks = rentalLaunchChecks(acceptingOrders, paymentCase === "gmail-only");
    assert.equal(checks.length, 8);
    assert.equal(checks.every(check => check.ready), publicConfig.rentalPaymentReady,
      "Admin launch checks must agree with the public payment readiness decision");
    assert.equal(new Set(checks.map(check => check.key)).size, checks.length);
    assert.equal(mailboxReads, Number(["missing-mail", "private-verification", "gmail-only", "gmail-stale-alias"].includes(paymentCase)), "Use the Gmail mailbox only when the rental is otherwise ready and needs Gmail");
    assert.deepEqual(Object.keys(publicConfig).filter(key => /didit|stripe|invoice|mail/i.test(key)), [], "Public readiness does not disclose provider settings");
    return;
  }
  if (gateCase === "membership-replay-paid") return runSavedMembershipReplayPaid();
  const { setMock } = require("./lib/rentalTestHarness.cjs");
  let stripeRetrievals = 0;
  let stripeCreates = 0;
  let diditCapacityReads = 0;
  const calls = [];
  setMock("../shared/rentalAgreementRelease", { RENTAL_DRAFT_RELEASE_READY: gateCase !== "release" });
  setMock("stripe", {
    default: class StripeFixture {
      checkout = {
        sessions: {
          retrieve: async id => {
            stripeRetrievals++;
            return { id, status: "open", payment_status: "unpaid", url: "https://checkout.stripe.test/saved", metadata: { bookingId: "bookings-saved" } };
          },
          create: async () => {
            stripeCreates++;
            return { id: "cs-created", url: "https://checkout.stripe.test/new" };
          },
        },
      };
    },
  });
  Object.assign(process.env, {
    RENTAL_CHECKOUT_ENABLED: "true",
    DIDIT_API_KEY: "fixture",
    DIDIT_WORKFLOW_ID: "fixture",
    DIDIT_WEBHOOK_SECRET: "fixture",
    DIDIT_APPLICATION_ID: "fixture",
    DIDIT_ENVIRONMENT: "sandbox",
    STRIPE_SECRET_KEY: "sk_test_fixture",
    STRIPE_WEBHOOK_SECRET: "fixture",
    STRIPE_RENTAL_PAYMENT_METHOD_CONFIGURATION_ID: "pmc_fixture",
    INVOICE_SECRET: "fixture",
    APP_URL: "https://rental.fixture.invalid",
    BUSINESS_LEGAL_NAME: "DB Cinema Rentals Ltd",
    BUSINESS_INVOICE_ADDRESS: "Trafalgar Square, London",
    RESEND_API_KEY: "fixture",
    RESEND_FROM: "DB Cinema Rentals <bookings@dbcinemarentals.com>", INBOUND_REPLY_ADDRESS: "gaffer@example.invalid",
    SETUP_INTENT_SECURITY_POLICY_ENABLED: "false",
    CARD_HOLD_SECURITY_POLICY_ENABLED: "false",
    ASSESSMENT_SECURITY_POLICY_ENABLED: "false",
    REFUNDABLE_DEPOSIT_POLICY_ENABLED: "false",
    CANCELLATION_PROTECTION_POLICY_ENABLED: "false",
  });
  if (gateCase === "checkout") process.env.RENTAL_CHECKOUT_ENABLED = "false";
  if (gateCase === "didit") delete process.env.DIDIT_API_KEY;
  if (gateCase === "mail") delete process.env.RESEND_API_KEY;
  if (gateCase === "mail-reply-route") delete process.env.INBOUND_REPLY_ADDRESS;
  if (gateCase === "mail-malformed-reply-route") process.env.INBOUND_REPLY_ADDRESS = "not an email address";
  if (gateCase === "stripe-key") delete process.env.STRIPE_SECRET_KEY;
  if (gateCase === "payment-config") delete process.env.STRIPE_RENTAL_PAYMENT_METHOD_CONFIGURATION_ID;
  if (gateCase === "payment-webhook") delete process.env.STRIPE_WEBHOOK_SECRET;
  if (gateCase === "payment-mode") process.env.STRIPE_SECRET_KEY = "sk_live_fixture";
  if (gateCase === "invoice-tax-config") process.env.BUSINESS_VAT_REGISTERED = "true";
  if (gateCase === "invoice-origin-malformed") process.env.APP_URL = "not a URL";
  if (gateCase === "invoice-origin-loopback-live") {
    process.env.APP_URL = "http://127.0.0.1:41209";
    process.env.DIDIT_ENVIRONMENT = "live";
    process.env.STRIPE_SECRET_KEY = "sk_live_fixture";
  }
  if (gateCase === "didit-capacity") {
    process.env.DIDIT_ENVIRONMENT = "live";
    process.env.DIDIT_MAX_WORKFLOW_PRICE_USD = "0.50";
    process.env.STRIPE_SECRET_KEY = "sk_live_fixture";
    global.fetch = async url => {
      diditCapacityReads++;
      return { ok: true, json: async () => String(url).includes("/workflows/")
        ? { results: [{ workflow_id: "fixture", status: "published", version: 1, max_price: "0.50", features: "OCR + LIVENESS + FACE_MATCH + PROOF_OF_ADDRESS" }] }
        : { balance: "0.00" } };
    };
  }

  const checkout = require("./lib/rentalTestHarness.cjs").load("convex/checkout.ts");
  const args = {
    items: [{ listingId: "listings-fixture", title: "Fixture camera", start: Date.UTC(2035, 0, 1), end: Date.UTC(2035, 0, 2), qty: 1, total: 100, deposit: 50 }],
    customer: { email: "renter@example.invalid", name: "Fixture Renter", phone: "+447700900123", billingAddress: "123 Fixture Street, London" },
    fulfilment: "pickup",
    deliveryFee: 0,
    expectedTotalDue: 100,
    expectedSavedCardLimit: 100,
    pickupTime: "10:00",
    returnTime: "18:00",
    agreement: { name: "Fixture Renter", requestId: "saved-session-gate-fixture-001", securityHoldConsent: true, laterChargeConsent: true, lossTheftSavedCardConsent: true, documents: require("./lib/rentalTestHarness.cjs").load("src/lib/legal.ts").agreementsForSecurityPolicy(require("./lib/rentalTestHarness.cjs").load("shared/rentalSecurity.ts").SECURITY_POLICY_VERSION, false).map(({kind,version}) => ({kind,version})) },
  };
  let unavailableListing = { title: "Display only", displayOnly: true };
  const priorAttempt = { bookingId: "bookings-saved", sessionId: "cs-saved", fingerprintMatches: true, membershipCheckoutId: "membership-checkout-saved" };
  const ctx = {
    runQuery: async ref => {
      calls.push(`query:${ref}`);
      if (ref === "settings.get") return { acceptingOrders: true };
      if (gateCase === "new-basket-trial" && ["bookings.checkoutAttempt", "membershipBenefits.byRequest"].includes(ref)) return null;
      if (gateCase === "listing-retired-before-payment") {
        if (ref === "bookings.checkoutAttempt" || ref === "accounts._byEmail") return null;
        if (ref === "catalog.repriceLines") return [unavailableListing];
      }
      if (ref === "bookings.checkoutAttempt") return priorAttempt;
      if (ref === "bookings.assertCheckoutReservation") return true;
      if (ref === "gmailConnection.canSendTransactional") return gateCase !== "mail";
      throw Error(`Unexpected query ${ref}`);
    },
    runMutation: async ref => { calls.push(`mutation:${ref}`); throw Error(`Unexpected mutation ${ref}`); },
    runAction: async ref => {
      calls.push(`action:${ref}`);
      if (gateCase === "listing-retired-before-payment" && ref === "sync.syncHyggloReservations") return {};
      throw Error(`Unexpected action ${ref}`);
    },
  };
  if (gateCase === "new-basket-trial") {
    await assert.rejects(checkout.start.handler(ctx, {
      ...args,
      customer: { ...args.customer, billingAddress: "123 Fixture Street, London SW1A 1AA", billingPostcode: "SW1A 1AA" },
      selectedMembership: { tier: "plus", intro: "trial", requestId: "new-basket-membership-trial-00001", termsVersion: "fixture" },
    }), unavailableTrial, "Fresh payment starts reject the same trial as checkout quotes");
    assert.deepEqual(calls, ["query:settings.get", "query:bookings.checkoutAttempt", "query:membershipBenefits.byRequest"]);
    assert.equal(stripeCreates + stripeRetrievals, 0, "Ineligible trials never reach Stripe");
    return;
  }
  if (gateCase === "listing-retired-before-payment") {
    for (const listing of [unavailableListing, { title: "Marketing", marketingOnly: true }]) {
      unavailableListing = listing;
      calls.length = 0;
      await assert.rejects(checkout.start.handler(ctx, {
        ...args,
        items: args.items.map(item => ({ ...item, title: "Available camera", total: 1, deposit: 0 })),
        customer: { ...args.customer, billingAddress: "123 Fixture Street, London SW1A 1AA", billingPostcode: "SW1A 1AA" },
      }), unavailableListings(0), "Canonical listing eligibility cannot be overridden by client title or price.");
      assert.deepEqual(calls, [
        "query:settings.get", "query:bookings.checkoutAttempt", "action:sync.syncHyggloReservations",
        "query:accounts._byEmail", "query:catalog.repriceLines",
      ]);
      assert.equal(stripeCreates + stripeRetrievals, 0, "An unavailable listing never reaches Stripe");
    }
    return;
  }
  const expected = {
    checkout: error => error?.data?.code === "CHECKOUT_PAUSED",
    release: error => error?.data?.code === "RENTAL_AGREEMENT_REVIEW",
    stock: error => error?.data?.code === "STOCK_SYNC_UNAVAILABLE",
    outbound: error => error?.data?.code === "STOCK_SYNC_UNAVAILABLE",
    "bridge-toggle": error => error?.data?.code === "STOCK_SYNC_UNAVAILABLE",
    "bridge-secret": error => error?.data?.code === "STOCK_SYNC_UNAVAILABLE",
    "bridge-origin": error => error?.data?.code === "STOCK_SYNC_UNAVAILABLE",
    didit: error => /Automatic identity and address verification is being configured/.test(error?.message ?? ""),
    "didit-capacity": error => /Identity verification is temporarily unavailable/.test(error?.message ?? ""),
    ...Object.fromEntries(["mail", "mail-reply-route", "mail-malformed-reply-route", "invoice-tax-config", "invoice-origin-malformed", "invoice-origin-loopback-live"].map(key =>
      [key, error => error?.data?.code === "RENTAL_CONFIRMATION_UNAVAILABLE"])),
    ...Object.fromEntries(["stripe-key", "payment-config", "payment-webhook", "payment-mode"].map(key =>
      [key, error => error?.data?.code === "RENTAL_PAYMENT_UNAVAILABLE"])),
  }[gateCase];
  assert.ok(expected, `Unknown checkout gate case: ${gateCase}`);
  await assert.rejects(checkout.start.handler(ctx, args), expected, `Saved checkout retry must fail closed when ${gateCase} readiness is disabled`);
  if (gateCase === "didit-capacity") {
    assert.deepEqual(calls, ["query:settings.get", "query:bookings.checkoutAttempt"], "The live credit recheck stops before asserting stock or returning the existing URL");
    assert.equal(stripeRetrievals, 1, "The saved Stripe session is verified as open before the live Didit balance check");
    assert.equal(diditCapacityReads, 2, "Both the published workflow and prepaid balance are rechecked");
  } else if (gateCase === "mail") {
    assert.deepEqual(calls, ["query:gmailConnection.canSendTransactional"], "When Resend is unavailable, checkout checks the verified Gmail sender before failing closed");
    assert.equal(stripeRetrievals, 0, "The mail readiness gate runs before retrieving the saved Stripe session");
  } else {
    assert.deepEqual(calls, [], `The ${gateCase} gate must run before loading the saved booking/session`);
    assert.equal(stripeRetrievals, 0, `The ${gateCase} gate must run before retrieving the saved Stripe session`);
  }
  assert.equal(stripeCreates, 0, `The ${gateCase} gate must run before creating a Stripe session`);
  console.log(`PASS saved-session retry stops before DB or Stripe access when ${gateCase} readiness is disabled.`);
}

async function runSavedMembershipReplayPaid() {
  const { setMock } = require("./lib/rentalTestHarness.cjs");
  const trace = [];
  setMock("../shared/rentalAgreementRelease", { RENTAL_DRAFT_RELEASE_READY: true });
  setMock("./lib/rentalSwapAuthority", { checkoutStockAuthorityAvailable: () => true });
  setMock("stripe", { default: class StripeFixture {
    checkout = { sessions: {
      create: async () => ({ id: "cs-membership-replay-paid", status: "open", payment_status: "unpaid", url: "https://checkout.stripe.test/completed", metadata: { bookingId: "bookings-saved" } }),
      retrieve: async id => { assert.equal(id, "cs-membership-replay-paid"); return { id, status: "complete", payment_status: "paid", url: "https://checkout.stripe.test/completed", amount_total: 10000, currency: "gbp", payment_intent: "pi-membership-replay-paid", metadata: { bookingId: "bookings-saved" } }; },
    } };
    paymentIntents = { retrieve: async id => ({ id, status: "succeeded", amount_received: 10000, currency: "gbp" }) };
  } });
  Object.assign(process.env, {
    RENTAL_CHECKOUT_ENABLED: "true", DIDIT_API_KEY: "fixture", DIDIT_WORKFLOW_ID: "fixture", DIDIT_WEBHOOK_SECRET: "fixture",
    DIDIT_APPLICATION_ID: "fixture", DIDIT_ENVIRONMENT: "sandbox", STRIPE_SECRET_KEY: "sk_test_fixture", STRIPE_WEBHOOK_SECRET: "fixture",
    STRIPE_RENTAL_PAYMENT_METHOD_CONFIGURATION_ID: "pmc_fixture", INVOICE_SECRET: "fixture", APP_URL: "https://rental.fixture.invalid",
    BUSINESS_LEGAL_NAME: "DB Cinema Rentals Ltd", BUSINESS_INVOICE_ADDRESS: "Trafalgar Square, London", RESEND_API_KEY: "fixture",
    RESEND_FROM: "DB Cinema Rentals <bookings@dbcinemarentals.com>", INBOUND_REPLY_ADDRESS: "gaffer@example.invalid", SHARED_STOCK_CHECKOUT_AUTHORITY_READY: "enabled",
    SHARED_STOCK_BRIDGE_EXPERIMENTAL: "true", SHARED_STOCK_WEBSITE_SECRET: "fixture-stock-authority-secret-at-least-32-characters",
    RMV2_WEBHOOK_URL: "https://fixture-manager.convex.site/dbcinema/shared-stock",
  });
  const checkout = require("./lib/rentalTestHarness.cjs").load("convex/checkout.ts");
  const requestId = "membership-replay-request-000000000000";
  const args = {
    items: [{ listingId: "listings-fixture", title: "Fixture camera", start: 1_900_000_000_000, end: 1_900_086_400_000, qty: 1, total: 100, deposit: 50 }],
    customer: { email: "renter@example.invalid", name: "Fixture Renter", phone: "+447700900123", billingAddress: "123 Fixture Street, London" },
    fulfilment: "pickup", deliveryFee: 0, expectedTotalDue: 100, expectedSavedCardLimit: 100, pickupTime: "10:00", returnTime: "18:00",
    agreement: { name: "Fixture Renter", requestId: "saved-session-gate-fixture-001", securityHoldConsent: true, laterChargeConsent: true, lossTheftSavedCardConsent: true, documents: [] },
    selectedMembership: { requestId, intro: "none", tier: "pro" },
  };
  const priorAttempt = { bookingId: "bookings-saved", fingerprintMatches: true, membershipCheckoutId: "membership-checkout-saved" };
  const existing = { _id: "membership-checkout-saved", _creationTime: Date.now() - 60000, bookingId: "bookings-saved", state: "creating", tier: "pro", sessionParams: JSON.stringify({ metadata: { bookingId: "bookings-saved" } }) };
  const ctx = {
    runQuery: async ref => {
      trace.push(`query:${ref}`);
      if (ref === "settings.get") return { acceptingOrders: true };
      if (ref === "bookings.checkoutAttempt") return priorAttempt;
      if (ref === "membershipBenefits.byRequest") return existing;
      if (ref === "bookings.assertCheckoutReservation") return true;
      throw Error(`Unexpected query ${ref}`);
    },
    runMutation: async (ref, value) => {
      trace.push(`mutation:${ref}`);
      if (ref === "bookings.recordPaidCheckoutReceipt") return { requiresSavedCard: false, awaitingVerification: true };
      if (ref === "bookings.confirm") return { awaitingVerification: true };
      if (ref === "bookingStockClaims.prepare") return { id: "booking-stock-claim-saved", ready: true };
      if (ref === "membershipBenefits.bindCheckout" || ref === "bookings.bindCheckoutSession") return true;
      throw Error(`Unexpected mutation ${ref} ${JSON.stringify(value)}`);
    },
    runAction: async ref => {
      trace.push(`action:${ref}`);
      if (ref === "rmv2_webhook.push") return { ok: true };
      if (ref === "sync.syncHyggloReservations") return { checkedAt: Date.now() };
      if (ref === "bookingStockClaims.advance") return { status: "executed" };
      throw Error(`Unexpected action ${ref}`);
    },
  };
  const result = await checkout.start.handler(ctx, args);
  assert.deepEqual(result, { bookingId: "bookings-saved", alreadyPaid: true, sessionId: "cs-membership-replay-paid" }, "an idempotent Stripe replay returns paid status, never a completed checkout URL");
  assert.ok(trace.indexOf("mutation:bookings.bindCheckoutSession") < trace.indexOf("mutation:bookings.recordPaidCheckoutReceipt"), "the replayed paid session binds to the rental before its receipt is confirmed");
  assert.ok(trace.indexOf("mutation:bookingStockClaims.prepare") < trace.indexOf("mutation:bookings.confirm"), "the paid replay claims shared stock before confirmation");
  assert.ok(trace.includes("mutation:bookings.confirm"), "the payment flow remains pending verification behind the normal confirmation gate");
  console.log("PASS lost-response membership checkout replay reconciles a paid session instead of returning a stale payment link.");
}

async function runReadinessSuite() {
  const checkoutSource = fs.readFileSync(path.join(__dirname, "../convex/checkout.ts"), "utf8");
  const checkoutPageSource = fs.readFileSync(path.join(__dirname, "../src/app/checkout/page.tsx"), "utf8");
  const gatePositions = [
    checkoutSource.indexOf('if (process.env.RENTAL_CHECKOUT_ENABLED !== "true")'),
    checkoutSource.indexOf("if (!RENTAL_DRAFT_RELEASE_READY)"),
    checkoutSource.indexOf("if (!checkoutStockAuthorityAvailable())"),
    checkoutSource.indexOf("if (!rentalVerificationConfigured())"),
    checkoutSource.indexOf("if (!paymentConfigId)"),
    checkoutSource.indexOf("if (!receiptOrigin)"),
    checkoutSource.indexOf("if (!emailReadiness.confirmation || !emailReadiness.paidVerification)"),
  ];
  const savedAttemptLookup = checkoutSource.indexOf("internal.bookings.checkoutAttempt");
  assert(gatePositions.every(position => position >= 0 && position < savedAttemptLookup),
    "Checkout, agreement-release, stock-authority, Didit, and mail/payment configuration gates must precede saved-session lookup");
  assert.match(checkoutSource, /if\s*\(!RENTAL_DRAFT_RELEASE_READY\)[\s\S]{0,300}RENTAL_AGREEMENT_REVIEW/,
    "Rental checkout must share the handover release-readiness gate");
  assert.match(checkoutSource, /if\s*\(!checkoutStockAuthorityAvailable\(\)\)[\s\S]{0,300}STOCK_SYNC_UNAVAILABLE/,
    "Rental checkout must stop before payment when paid pending-verification stock claims cannot reach Rental Manager");
  assert.match(checkoutSource, /assertRentalBasketTrialAllowed\(a\.selectedMembership\.intro,\s*!!existingMembershipCheckout\)/,
    "New rental-basket membership attempts must use the server trial rule after preserving an existing accepted attempt");

  const { RENTAL_DRAFT_RELEASE_READY } = load("shared/legalDocuments.ts");
  assert.equal(RENTAL_DRAFT_RELEASE_READY, true, "The operator-approved agreement release is enabled");
  assert.match(checkoutPageSource, /import \{ RENTAL_DRAFT_RELEASE_READY \} from "\.\.\/\.\.\/\.\.\/shared\/rentalAgreementRelease"/,
    "The renter-facing form shares the same release flag as the server");
  assert.match(checkoutPageSource, /const savedCardQuoteReady = RENTAL_DRAFT_RELEASE_READY &&/,
    "The renter-facing form stays disabled while the server release gate is closed");
  assert.match(checkoutPageSource, /IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION/,
    "The current scaled SetupIntent quote has an explicit UI path once the unchanged release gate is opened");
  assert.match(checkoutPageSource, /savedCardLimit === expectedSetupIntentLimit/,
    "The UI validates the exact £50/£100/£200 or scaled limit against catalog replacement value");
  assert.match(checkoutPageSource, /const agreementQuoteReady = draftReady && \(replacementCheckout \? RENTAL_DRAFT_RELEASE_READY && replacementAgreementsReady && effectiveConsentMatches : !componentSelection && savedCardQuoteReady &&/,
    "Both replacement and ordinary acceptance remain subordinate to the release-gated security quote");
  assert.match(checkoutPageSource, /rental-agreement-checkbox"[^\n]+disabled=\{!agreementQuoteReady/,
    "A renter cannot accept or sign terms while the shared release gate is closed");
  assert.match(checkoutPageSource, /disabled=\{!draftReady \|\| !agreementQuoteReady/,
    "The signature field remains disabled until both the draft and exact security quote are ready");
  process.env.RENTAL_CHECKOUT_ENABLED = "true";
  process.env.SHARED_STOCK_AUTHORITY_READY = "disabled";
  const checkout = load("convex/checkout.ts");
  assert.throws(() => checkout.assertRentalBasketTrialAllowed("trial", false), unavailableTrial,
    "A direct new rental-checkout request cannot obtain the standalone seven-day trial");
  assert.doesNotThrow(() => checkout.assertRentalBasketTrialAllowed("trial", true),
    "An already reserved membership checkout can finish the trial it previously accepted");
  assert.doesNotThrow(() => checkout.assertRentalBasketTrialAllowed("none", false),
    "The normal paid monthly membership option remains available in a rental basket");

  let externalCalls = 0;
  const ctx = {
    runQuery: async () => { externalCalls++; throw Error("query must not run before release readiness"); },
    runMutation: async () => { externalCalls++; throw Error("mutation must not run before release readiness"); },
    runAction: async () => { externalCalls++; throw Error("action must not run before release readiness"); },
  };
  const args = {
    items: [{ listingId: "listings-fixture", title: "Fixture camera", start: 1_900_000_000_000, end: 1_900_086_400_000, qty: 1, total: 100, deposit: 50 }],
    customer: { email: "renter@example.invalid", name: "Fixture Renter", phone: "+447700900123", billingAddress: "123 Fixture Street, London" },
    fulfilment: "pickup", deliveryFee: 0, expectedTotalDue: 100, expectedSavedCardLimit: 100, pickupTime: "10:00", returnTime: "18:00",
    agreement: { name: "Fixture Renter", requestId: "saved-session-gate-fixture-001", securityHoldConsent: true, laterChargeConsent: true, lossTheftSavedCardConsent: true, documents: [] },
  };
  await assert.rejects(() => checkout.start.handler(ctx, args), error => error?.data?.code === "STOCK_SYNC_UNAVAILABLE",
    "Opening the agreement gate must not bypass stock coordination");
  assert.equal(externalCalls, 0, "A blocked new checkout never reads/writes database, inventory, Didit, or Stripe");

  const quoteArgs = { items: args.items, customerEmail: "", fulfilment: "pickup" };
  const quoteContext = {
    runQuery: async ref => {
      if (ref === "settings.get") return { rentalCheckoutEnabled: true };
      if (ref === "accounts._byToken") return { email: "renter@example.invalid" };
      throw Error(`Unexpected quote query ${ref}`);
    },
    runMutation: async ref => {
      assert.equal(ref, "delivery.allowBenefitPreview");
      return true;
    },
  };
  const trialSelection = { tier: "plus", intro: "trial" };
  await assert.rejects(checkout.priceQuote.handler(quoteContext, { ...quoteArgs, selectedMembership: trialSelection }),
    unavailableTrial, "The rental quote cannot sign an ineligible trial");
  await assert.rejects(checkout.priceQuote.handler(quoteContext, {
    ...quoteArgs, selectedMembership: { tier: "starter", intro: "none" },
  }), error => error?.data?.code === "CHECKOUT_MEMBERSHIP_PLAN_UNAVAILABLE" && /remove it/i.test(error.data.message),
  "An unavailable tier returns renter-facing recovery text before pricing stock");
  const { unavailableCheckoutListingIndices } = load("shared/checkoutQuoteError.ts");
  const retiredQuoteContext = {
    ...quoteContext,
    runQuery: async ref => ref === "catalog.repriceLines" ? [{ title: "Bookable" }, { title: "Display only", displayOnly: true }, null, { title: "Marketing", marketingOnly: true }] : quoteContext.runQuery(ref),
  };
  await assert.rejects(checkout.priceQuote.handler(retiredQuoteContext, {
    ...quoteArgs, items: ["bookable", "display-only", "removed", "marketing"].map(id => ({ ...quoteArgs.items[0], listingId: `listings-${id}` })),
  }), error => unavailableListings(1, 2, 3)(error) && JSON.stringify(unavailableCheckoutListingIndices(error, 4)) === "[1,2,3]",
  "Checkout identifies canonical marketing, display-only and removed items before signing a quote");
  const previousPreviewSecret = process.env.DELIVERY_PREVIEW_SECRET;
  process.env.DELIVERY_PREVIEW_SECRET = "synthetic-delivery-preview-secret-123456";
  try {
    await assert.rejects(checkout.deliveryBenefitPreview.handler(quoteContext, {
      ...quoteArgs, token: "fixture-token", previewProof: "fixture-proof", fulfilment: "delivery", selectedMembership: trialSelection,
    }), unavailableTrial, "Signing in does not let the delivery benefit preview price an ineligible trial");
  } finally {
    if (previousPreviewSecret === undefined) delete process.env.DELIVERY_PREVIEW_SECRET;
    else process.env.DELIVERY_PREVIEW_SECRET = previousPreviewSecret;
  }

  for (const childCase of ["checkout", "release", "stock", "outbound", "bridge-toggle", "bridge-secret", "bridge-origin",
    "didit", "didit-capacity", "stripe-key", "payment-config", "payment-webhook", "payment-mode", "mail", "mail-reply-route", "mail-malformed-reply-route", "invoice-tax-config", "invoice-origin-malformed", "invoice-origin-loopback-live", "new-basket-trial", "listing-retired-before-payment",
    "public-readiness-agreement", "public-readiness-stock", "public-readiness-outbound", "public-readiness-disabled", "public-readiness-orders",
    "public-readiness-bridge-toggle", "public-readiness-bridge-secret", "public-readiness-bridge-origin", "public-readiness-mail-reply-route", "public-readiness-ready",
    ...["didit", "payment-mode", "payment-webhook", "payment-method", "invoice", "invoice-vat", "invoice-origin-malformed", "invoice-origin-credentials", "invoice-origin-http", "invoice-origin-path", "invoice-origin-query", "invoice-origin-sandbox", "missing-mail", "private-verification", "gmail-only", "gmail-stale-alias"].map(name => `public-readiness-provider-${name}`)]) {
    const result = spawnSync(process.execPath, [__filename], {
      encoding: "utf8",
      env: { ...process.env, DBC_CHECKOUT_GATE_CASE: childCase },
    });
    assert.equal(result.status, 0, `${childCase} saved-session gate failed:\n${result.stdout}\n${result.stderr}`);
    process.stdout.write(result.stdout);
  }
  const replay = spawnSync(process.execPath, [__filename], {
    encoding: "utf8",
    env: { ...process.env, DBC_CHECKOUT_GATE_CASE: "membership-replay-paid" },
  });
  assert.equal(replay.status, 0, `Paid membership-session replay failed:\n${replay.stdout}\n${replay.stderr}`);
  process.stdout.write(replay.stdout);
  console.log("PASS checkout remains fail-closed before database, inventory, Didit, or Stripe work. Synthetic data only.");
}

(gateCase ? runSavedSessionGateCase() : (testStripeConfigurationFormats(), runReadinessSuite())).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
