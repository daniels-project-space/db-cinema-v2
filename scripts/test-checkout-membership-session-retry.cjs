const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");

const scenario = process.env.DBC_CHECKOUT_MEMBERSHIP_RETRY_CASE;

async function runCase() {
  const harness = require("./lib/rentalTestHarness.cjs");
  const trace = [];
  const bookingId = "bookings-membership-retry";
  const membershipId = "membership-checkouts-retry";
  const requestId = "membership-request-retry-000000000000";
  const expiryThrowsPaid = scenario.includes("terms-refetch-paid");
  const expirationRacesPaid = scenario === "params-no-stock-paid-race" || scenario.includes("terms-race-paid") || scenario.includes("pickup-race-paid") || scenario.includes("accessory-race-paid");
  const providerPaid = scenario.includes("paid") && !expirationRacesPaid && !expiryThrowsPaid;
  const nonCardCheckout = scenario.endsWith("non-card");
  const replacementReview = scenario === "prior-attempt-replacement-paid-review";
  const paymentSession = {
    id: "cs-membership-retry",
    status: providerPaid ? "complete" : scenario.includes("expired") ? "expired" : scenario.includes("pending") ? "complete" : "open",
    payment_status: providerPaid ? "paid" : "unpaid",
    payment_method_types: nonCardCheckout ? ["card", "revolut_pay"] : ["card"],
    url: "https://checkout.stripe.test/membership-retry",
    metadata: { bookingId: scenario.includes("wrong-metadata") ? "bookings-someone-else" : bookingId, ...(replacementReview ? {pendingAdditionId:"draft-equipment-change"} : {}) },
    amount_total: 10000,
    currency: "gbp",
    payment_intent: providerPaid ? "pi-membership-retry" : undefined,
  };
  const existing = {
    _id: membershipId,
    _creationTime: Date.now() - (scenario === "params-stale-idempotency" || scenario === "prior-attempt-pickup-old-already-paid" ? 24 * 60 * 60 * 1000 : 60 * 1000),
    bookingId: scenario === "unlinked-session" ? undefined : bookingId,
    state: scenario.startsWith("params-") || scenario === "partial-bind" ? "open" : scenario.includes("paid") ? "complete" : scenario.includes("expired") ? "expired" : "open",
    sessionId: scenario.startsWith("params-") || scenario === "partial-bind" ? undefined : paymentSession.id,
    sessionParams: scenario.startsWith("params-") || scenario === "partial-bind"
      ? JSON.stringify({ mode: "subscription", metadata: { bookingId } })
      : undefined,
  };
  const priorAttempt = {
    bookingId,
    sessionId: undefined,
    membershipCheckoutId: membershipId,
    fingerprintMatches: !scenario.includes("changed-quote-session"),
  };
  if (scenario === "params-open-fractional") existing._creationTime += 0.5;
  let bookingSessionId;
  let createCount = 0;
  let retrieveCount = 0;
  let bookingBindCount = 0;
  let failFirstRetrieve = scenario === "params-retrieve-fails";
  let failFirstBookingBind = scenario === "partial-bind";
  let expiryThrew = false;
  if (scenario.startsWith("prior-attempt-")) bookingSessionId = paymentSession.id;
  const expectedSession = paymentSession;

  harness.setMock("../shared/legalDocuments", { RENTAL_DRAFT_RELEASE_READY: true });
  harness.setMock("../shared/rentalAgreementRelease", { RENTAL_DRAFT_RELEASE_READY: true });
  harness.setMock("./lib/rentalSwapAuthority", { checkoutStockAuthorityAvailable: () => true, swapAuthorityAvailable: () => true });
  harness.setMock("./lib/diditCapacity", { assertDiditCheckoutCapacity: async () => { trace.push("didit.capacity"); } });
  harness.setMock("stripe", {
    default: class StripeFixture {
      checkout = {
        sessions: {
          retrieve: async id => {
            trace.push("stripe.retrieve");
            retrieveCount++;
            assert.equal(id, paymentSession.id);
            if (failFirstRetrieve) { failFirstRetrieve = false; throw Error("Synthetic retrieval outage"); }
            if (scenario === "params-retrieved-wrong-metadata") return { ...paymentSession, metadata: { bookingId: "bookings-foreign" } };
            return expiryThrew ? { ...paymentSession, status: "complete", payment_status: "paid", payment_intent: "pi-membership-retry" } : expectedSession;
          },
          create: async (params, options) => {
            trace.push("stripe.create");
            createCount++;
            assert.deepEqual(params, JSON.parse(existing.sessionParams));
            assert.equal(options.idempotencyKey, `dbc-member-checkout-${membershipId}`);
            return scenario === "params-paid-stale-create" ? { ...expectedSession, status: "open", payment_status: "unpaid", payment_intent: undefined } : expectedSession;
          },
          expire: async id => {
            trace.push("stripe.expire");
            assert.equal(id, paymentSession.id);
            if(expiryThrowsPaid){expiryThrew=true;throw Error("Already completed");}
            return expirationRacesPaid
              ? { ...paymentSession, status: "complete", payment_status: "paid", payment_intent: "pi-membership-retry" }
              : { ...paymentSession, status: "expired" };
          },
        },
      };
      paymentIntents = {
        retrieve: async id => {
          trace.push("stripe.paymentIntent.retrieve");
          assert.equal(id, "pi-membership-retry");
          return { id, status: "succeeded", amount_received: 10000, currency: "gbp" };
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
    SHARED_STOCK_CHECKOUT_AUTHORITY_READY: "enabled",
    SHARED_STOCK_BRIDGE_EXPERIMENTAL: "true",
    SHARED_STOCK_WEBSITE_SECRET: "fixture-stock-authority-secret-at-least-32-characters",
    RMV2_WEBHOOK_URL: "https://fixture-manager.convex.site/dbcinema/shared-stock",
  });

  const checkout = harness.load("convex/checkout.ts");
  const { agreementsForSecurityPolicy } = harness.load("src/lib/legal.ts");
  const { currentRentalSecurityPolicy } = harness.load("shared/rentalSecurity.ts");
  const { MEMBERSHIP_TERMS_VERSION } = harness.load("shared/membership.ts");
  const securityPolicyVersion = currentRentalSecurityPolicy(process.env);
  const cancellationProtectionEnabled = process.env.CANCELLATION_PROTECTION_POLICY_ENABLED === "true";
  const args = {
    items: [{ listingId: "listings-fixture", title: "Fixture camera", start: Date.UTC(2035,0,1), end: Date.UTC(2035,0,2), qty: 1, total: 100, deposit: 50 }],
    customer: { email: "renter@example.invalid", name: "Fixture Renter", phone: "+447700900123", billingAddress: "123 Fixture Street, London SW1A 1AA", billingPostcode: "SW1A 1AA" },
    fulfilment: "pickup",
    deliveryFee: 0,
    expectedTotalDue: 100,
    expectedSavedCardLimit: 100,
    pickupTime: "10:00",
    returnTime: "18:00",
    agreement: { name: "Fixture Renter", requestId: "combined-rental-membership-retry-0001", securityHoldConsent: true, laterChargeConsent: true, lossTheftSavedCardConsent: true, documents: agreementsForSecurityPolicy(securityPolicyVersion, cancellationProtectionEnabled).map(({kind,version})=>({kind,version})) },
    selectedMembership: { requestId, intro: "none", tier: "pro", termsVersion: MEMBERSHIP_TERMS_VERSION },
  };
  if (scenario === "prior-attempt-legacy-phone-paid" || scenario === "prior-attempt-legacy-phone-open") args.customer.phone = "0000000000";
  if(scenario.includes("pickup-")){args.items[0].start=Date.UTC(2020,0,1);args.items[0].end=Date.UTC(2020,0,2);}
  if (scenario.includes("pickup-invalid-order")) {
    args.items[0].start = args.items[0].end = Date.UTC(2035,0,1);
    args.returnTime = "09:00";
  }
  if (scenario === "prior-attempt-legacy-postcode") {
    delete args.customer.billingPostcode;
    args.items[0].start += 12 * 60 * 60 * 1000;
    args.items[0].end += 12 * 60 * 60 * 1000;
  }
  if(scenario.includes("stale-terms")||scenario.includes("terms-race-paid")||expiryThrowsPaid) args.agreement.documents[0].version="expired-version";
  if(scenario.includes("accessory-")) args.items[0].offerType="checkout-accessory-v1";
  if(scenario.includes("accessory-category-correction")) {
    delete args.items[0].offerType;
    args.items.push({...args.items[0],listingId:'listing-corrected',offerType:'checkout-accessory-v1'});
  }
  if(scenario.includes("stale-membership")) args.selectedMembership.termsVersion="expired-membership-version";
  const ctx = {
    runQuery: async (ref, queryArgs) => {
      trace.push(`query:${ref}`);
      if (ref === "settings.get") return { acceptingOrders: true };
      if (ref === "catalog.repriceLines") {
        if (scenario.includes("accessory-read-error")) throw Error("Synthetic catalogue outage");
        if (scenario.includes("accessory-category-correction")) return [
          {title:'Sony FX3 camera',itemType:'camera-body',catalogItemType:'camera-body',total:200},
          {title:'Sony camera',itemType:'camera-body',catalogItemType:'camera-body',total:50,accessoryOnlyVerified:true},
        ];
        return [{accessoryOnlyVerified: false}];
      }
      if (ref === "catalog.compatibilityKits") return [];
      if (ref === "bookings.checkoutAttempt") {
        if (scenario.startsWith("prior-attempt-legacy")) {
          const { billingPostcode, ...oldCustomer } = args.customer;
          const oldFingerprint = require('node:crypto').createHash('sha256').update(harness.load('shared/rentalAgreement.ts').agreementRequestFingerprint({ ...args, customer: oldCustomer, token: undefined })).digest('hex');
          assert.equal(queryArgs.checkoutInputFingerprint, oldFingerprint, "Billing postcode and operational time normalization must not change an existing signed-checkout fingerprint");
        }
        return scenario === "unlinked-session" || scenario.includes("stale-quote-session") ? null : { ...priorAttempt, sessionId: bookingSessionId };
      }
      if (ref === "membershipBenefits.byRequest") return existing;
      if (ref === "bookings.assertCheckoutReservation") {
        trace.push("reservation.assert");
        if (scenario.includes("no-stock")) throw Error("This checkout no longer has available stock.");
        if (scenario.includes("paid") || scenario.includes("expired") || scenario.includes("pending"))
          throw Error("A committed or terminal provider session must reconcile without requiring an open-session stock hold.");
        return true;
      }
      throw Error(`Unexpected query ${ref}`);
    },
    runMutation: async (ref, value) => {
      trace.push(`mutation:${ref}`);
      if (ref === "membershipBenefits.bindCheckout") {
        assert.equal(String(value.id), membershipId);
        assert.equal(value.sessionId, paymentSession.id);
        assert.equal(String(value.bookingId), bookingId);
        existing.sessionId = value.sessionId;
        existing.state = existing.state === "complete" ? "complete" : "open";
        return true;
      }
      if (ref === "bookings.bindCheckoutSession") {
        assert.equal(String(value.bookingId), bookingId);
        assert.equal(value.sessionId, paymentSession.id);
        bookingBindCount++;
        if (failFirstBookingBind) {
          failFirstBookingBind = false;
          throw Error("Synthetic partial bind failure");
        }
        bookingSessionId = value.sessionId;
        return true;
      }
      if (ref === "bookings.expireUnpaidPending") {
        assert.equal(String(value.bookingId), bookingId);
        assert.equal(value.sessionId, paymentSession.id);
        return true;
      }
      if (ref === "bookings.recordPaidCheckoutReceipt")
        return { requiresSavedCard: false, awaitingVerification: true };
      if (ref === "bookingStockClaims.prepare") return { id: "booking-stock-claim-fixture", ready: true };
      if (ref === "bookings.confirm") return { confirmed: true };
      throw Error(`Unexpected mutation ${ref} ${JSON.stringify(value)}`);
    },
    runAction: async (ref, value) => {
      trace.push(`action:${ref}`);
      if (ref === "rentalAdditions.finalizePaid" && replacementReview) {
        assert.deepEqual(value,{id:"draft-equipment-change",sessionId:paymentSession.id});
        return {closed:false,status:"needs_review"};
      }
      if (ref === "rmv2_webhook.push") return { ok: true };
      if (ref === "sync.syncHyggloReservations") return { checkedAt: Date.now() };
      if (ref === "bookingStockClaims.advance") return { status: "executed" };
      throw Error(`Unexpected action ${ref}`);
    },
  };

  if (scenario.includes("accessory-")) {
    if (scenario.includes("read-error")) {
      await assert.rejects(checkout.start.handler(ctx,args), /Synthetic catalogue outage/);
      assert(!trace.includes("stripe.expire"), "Read failure cannot retire a session");
    } else if (scenario.includes("race-paid")) {
      assert.deepEqual(await checkout.start.handler(ctx,args),{bookingId,alreadyPaid:true,sessionId:paymentSession.id});
      assert(trace.includes("stripe.expire"));
      assert(trace.includes("mutation:bookings.recordPaidCheckoutReceipt"));
    } else {
      await assert.rejects(checkout.start.handler(ctx,args),error=>error?.data?.code==="CHECKOUT_TERMS_CHANGED");
      assert(trace.includes("stripe.expire"));
      assert(trace.includes("mutation:bookings.expireUnpaidPending"));
    }
    return;
  }
  if (replacementReview) {
    assert.deepEqual(await checkout.start.handler(ctx,args),{bookingId,alreadyPaid:true,sessionId:paymentSession.id});
    assert(trace.includes("action:rentalAdditions.finalizePaid"));
    assert(!trace.includes("mutation:bookings.recordPaidCheckoutReceipt"));
    assert.equal(createCount,0);
    return;
  }
  if (scenario === "params-stale-idempotency" || scenario === "params-missing-created-at" || scenario === "params-future-created-at") {
    if (scenario === "params-missing-created-at") delete existing._creationTime;
    if (scenario === "params-future-created-at") existing._creationTime = Date.now() + 60000;
    await assert.rejects(checkout.start.handler(ctx, args), error => error?.data?.code === "CHECKOUT_RECONCILIATION_REQUIRED");
    assert.equal(createCount, 0, "Expired provider idempotency protection must not create another checkout");
    assert.equal(bookingBindCount, 0);
    return;
  }
  if (scenario === "params-retrieve-fails") {
    await assert.rejects(checkout.start.handler(ctx, args), /Synthetic retrieval outage/);
    assert.equal(bookingBindCount, 0, "A failed status lookup cannot bind or offer the session");
    const result = await checkout.start.handler(ctx, args);
    assert.deepEqual(result, { url: paymentSession.url, sessionId: paymentSession.id });
    assert.equal(createCount, 2, "Retry reuses the same saved parameters and provider key");
    assert.equal(retrieveCount, 2);
    return;
  }
  if (scenario === "params-retrieved-wrong-metadata") {
    await assert.rejects(checkout.start.handler(ctx, args), /does not match the saved booking/i);
    assert.equal(bookingBindCount, 0, "Retrieved provider identity must match before binding");
    return;
  }
  if (scenario === "params-paid-stale-create") {
    const result = await checkout.start.handler(ctx, args);
    assert.deepEqual(result, { bookingId, alreadyPaid: true, sessionId: paymentSession.id });
    assert.equal(createCount, 1);
    assert.equal(retrieveCount, 1, "A replayed create response must be refreshed before it is offered or reconciled");
    assert(trace.includes("mutation:bookings.recordPaidCheckoutReceipt"));
    return;
  }
  if (scenario.includes("pickup-")) {
    if(scenario.includes("paid")) {
      const result=await checkout.start.handler(ctx,args);
      assert.deepEqual(result,{bookingId,alreadyPaid:true,sessionId:paymentSession.id},"A paid session is reconciled even if pickup is past");
      if(scenario.includes("race"))assert(trace.includes("stripe.expire"),"An expiry racing payment is reconciled");
      assert(trace.includes("mutation:bookings.recordPaidCheckoutReceipt"));
      assert(trace.includes("mutation:bookingStockClaims.prepare"), "Paid replay keeps the Rental Manager reservation before final confirmation.");
    } else {
      const message = scenario.includes("pickup-invalid-order") ? /valid pickup and return/i : /pickup time has passed/i;
      await assert.rejects(checkout.start.handler(ctx,args),error=>error?.data?.code==="CHECKOUT_TERMS_CHANGED"&&message.test(error.data.message));
      assert(trace.includes("stripe.expire"));assert(trace.includes("mutation:bookings.expireUnpaidPending"));assert(!trace.includes("reservation.assert"));
    }
    console.log("PASS past or invalid timing closes open unpaid checkout while preserving paid reconciliation.");return;
  }
  if (scenario === "unlinked-session") {
    await assert.rejects(checkout.start.handler(ctx, args), /not attached to a rental/i);
    assert.equal(retrieveCount, 0, "An unrelated membership-only Session is never returned as a rental checkout URL");
    assert.equal(bookingBindCount, 0);
    console.log("PASS unrelated standalone membership session is not returned from rental checkout.");
    return;
  }

  if (scenario.includes("stale-terms") || scenario.includes("stale-membership")) {
    await assert.rejects(checkout.start.handler(ctx,args),error=>error?.data?.code==="CHECKOUT_TERMS_CHANGED"&&error?.data?.freshAcceptanceRequired===true);
    assert(trace.includes("stripe.expire"));assert(trace.includes("mutation:bookings.expireUnpaidPending"));assert(!trace.includes("reservation.assert"));
    console.log("PASS stale terms retire the unpaid session before requiring a new signature.");return;
  }
  if (scenario.includes("terms-race-paid") || expiryThrowsPaid) {
    const result=await checkout.start.handler(ctx,args);
    assert.deepEqual(result,{bookingId,alreadyPaid:true,sessionId:paymentSession.id});
    assert(trace.includes("stripe.expire"));assert(trace.includes("mutation:bookings.recordPaidCheckoutReceipt"));
    if(expiryThrowsPaid)assert(trace.lastIndexOf("stripe.retrieve")>trace.indexOf("stripe.expire"),"Stripe is re-read after the expiry error");
    console.log("PASS a payment racing stale-terms expiry is reconciled under its signed terms.");return;
  }

  if (scenario.includes("stale-quote-session")) {
    await assert.rejects(checkout.start.handler(ctx, args), error => error?.data?.code === "CHECKOUT_MEMBERSHIP_SESSION_RETIRED" && error?.data?.freshAcceptanceRequired === false,
      "A fresh agreement request must not receive the Stripe URL attached to an earlier quote");
    assert(trace.includes("stripe.expire"), "The old unpaid Stripe Session is closed before a changed quote can continue");
    assert(trace.includes("mutation:bookings.expireUnpaidPending"), "The old pending booking and membership reservation are released only after the provider confirms expiry");
    assert.equal(bookingBindCount, 1, "The existing booking is only rebound idempotently before stale-session reconciliation");
    assert(!trace.includes("reservation.assert"), "The old reservation is not treated as the current quote's reservation");
    if (scenario.startsWith("params-")) assert.equal(createCount, 1, "Saved Stripe parameters are materialized idempotently before the stale Session is expired");
    console.log("PASS a recreated agreement attempt cannot reuse an old open membership rental Session.");
    return;
  }

  if (scenario.includes("changed-quote-session")) {
    await assert.rejects(checkout.start.handler(ctx, args), error => error?.data?.code === "CHECKOUT_TERMS_CHANGED" && error?.data?.freshAcceptanceRequired === true,
      "A changed checkout fingerprint must retire the old Session and require fresh agreement acceptance");
    assert(trace.includes("stripe.expire"), "The mismatched unpaid Stripe Session is expired before retry");
    assert(trace.includes("mutation:bookings.expireUnpaidPending"), "The mismatched pending booking is released only after Stripe confirms expiry");
    assert(!trace.includes("reservation.assert"), "The stale booking is not treated as the current quote reservation");
    if (scenario.startsWith("params-")) assert.equal(createCount, 1, "Saved Stripe parameters are materialized idempotently before stale-session retirement");
    console.log("PASS a changed checkout fingerprint cannot reuse an old membership rental Session.");
    return;
  }

  if (scenario.includes("wrong-metadata")) {
    await assert.rejects(checkout.start.handler(ctx, args), /does not match the saved booking/i);
    assert.equal(bookingBindCount, 0, "A Stripe Session with foreign booking metadata is never bound or returned");
    assert(!trace.some(event => event === "mutation:bookings.bindCheckoutSession"));
    console.log("PASS membership retry rejects mismatched Stripe booking metadata before binding.");
    return;
  }

  if (nonCardCheckout) {
    await assert.rejects(checkout.start.handler(ctx, args), error =>
      error?.data?.code === "CHECKOUT_TERMS_CHANGED" && error?.data?.freshAcceptanceRequired === true &&
      /previous payment link was closed/i.test(error.data.message));
    assert.equal(createCount, scenario.startsWith("params-") ? 1 : 0,
      "Only a saved Stripe request may be replayed, and it retains its original parameters and idempotency key");
    assert(trace.indexOf("stripe.expire") >= 0);
    assert(trace.indexOf("mutation:bookings.expireUnpaidPending") > trace.indexOf("stripe.expire"));
    assert(!trace.includes("reservation.assert"), "An unsafe previously issued link is never offered again");
    assert(!trace.includes("mutation:bookings.recordPaidCheckoutReceipt"));
    console.log("PASS an old unpaid rental session offering Revolut Pay is closed before payment and requires a fresh checkout.");
    return;
  }

  if (scenario === "prior-attempt-legacy-phone-paid") {
    assert.deepEqual(await checkout.start.handler(ctx,args),{bookingId,alreadyPaid:true,sessionId:paymentSession.id});
    assert(trace.includes("mutation:bookings.recordPaidCheckoutReceipt"));
    assert.equal(createCount,0);
    return;
  }
  if (scenario.startsWith("prior-attempt-") && !scenario.includes("no-stock")) {
    const result = await checkout.start.handler(ctx, args);
    assert.deepEqual(result, { url: paymentSession.url, sessionId: paymentSession.id });
    assert.equal(retrieveCount, 1);
    assert.equal(createCount, 0);
    assert(trace.indexOf("stripe.retrieve") < trace.indexOf("reservation.assert"));
    console.log("PASS previously bound membership checkout checks Stripe before stock and reuses only its existing open Session.");
    return;
  }

  if (scenario.includes("no-stock")) {
    if (scenario === "params-no-stock-paid-race") {
      const result = await checkout.start.handler(ctx, args);
      assert.deepEqual(result, { bookingId, alreadyPaid: true, sessionId: paymentSession.id });
      assert(trace.indexOf("stripe.create") < trace.indexOf("reservation.assert"));
      assert(trace.indexOf("reservation.assert") < trace.indexOf("stripe.expire"));
      assert(trace.indexOf("stripe.expire") < trace.indexOf("mutation:bookings.recordPaidCheckoutReceipt"));
      console.log("PASS a payment racing stock-rejection expiry is recovered and reconciled, not discarded.");
    } else {
      await assert.rejects(checkout.start.handler(ctx, args), error => error?.data?.code === "CHECKOUT_STOCK_REJECTED");
      assert(trace.includes("reservation.assert"));
      assert(trace.includes("stripe.expire"), "Open unpaid checkout is expired when its reservation is gone");
      assert(trace.includes("mutation:bookings.expireUnpaidPending"), "Booking cleanup follows the provider-confirmed expiry");
      assert(!trace.includes("mutation:bookings.recordPaidCheckoutReceipt"));
      if (scenario.startsWith("params-")) {
        assert(trace.indexOf("stripe.create") < trace.indexOf("reservation.assert"), "Saved Stripe idempotency replay is read before deciding inventory is stale");
        assert(bookingSessionId === paymentSession.id, "The provider Session is bound before stale-stock cleanup");
      } else {
        assert(trace.indexOf("stripe.retrieve") < trace.indexOf("reservation.assert"), "Existing provider status is read before deciding inventory is stale");
      }
      console.log("PASS an open unpaid checkout with a stale reservation is closed safely instead of returning a payment URL.");
    }
    return;
  }

  if (scenario === "partial-bind") {
    await assert.rejects(checkout.start.handler(ctx, args), /Synthetic partial bind failure/);
    assert.equal(createCount, 1, "The first request creates one Stripe Checkout Session");
    assert.equal(existing.sessionId, paymentSession.id, "The membership row records the idempotent Stripe result before booking bind failure");
    assert.equal(bookingSessionId, undefined, "The simulated failure leaves the booking unbound");
    const result = await checkout.start.handler(ctx, args);
    assert.deepEqual(result, { url: paymentSession.url, sessionId: paymentSession.id }, "Retry recovers the existing open Session and returns its URL and identity");
    assert.equal(createCount, 1, "Retry retrieves the existing provider Session instead of creating another");
    assert.equal(retrieveCount, 2);
    assert.equal(bookingSessionId, paymentSession.id, "The retry repairs the booking-to-Session binding");
    assert(trace.lastIndexOf("mutation:bookings.bindCheckoutSession") > trace.indexOf("stripe.retrieve"));
    assert(trace.lastIndexOf("reservation.assert") > trace.indexOf("stripe.retrieve"), "Open-session stock is checked only after provider identity/state are validated");
    console.log("PASS partial Stripe/membership bind is repaired idempotently without creating a duplicate Session.");
    return;
  }

  const result = scenario.includes("paid")
    ? await checkout.start.handler(ctx, args)
    : scenario.includes("expired")
      ? await assert.rejects(checkout.start.handler(ctx, args), error => error?.data?.code === "CHECKOUT_CLOSED")
      : scenario.includes("pending")
        ? await assert.rejects(checkout.start.handler(ctx, args), error => error?.data?.code === "CHECKOUT_PAYMENT_PENDING")
        : await checkout.start.handler(ctx, args);

  if (scenario.includes("paid")) {
    assert.deepEqual(result, { bookingId, alreadyPaid: true, sessionId: paymentSession.id });
    assert(!trace.includes("reservation.assert"), "Paid reconciliation is not blocked by an open-session hold assertion");
    assert(trace.indexOf("mutation:bookings.bindCheckoutSession") < trace.indexOf("mutation:bookings.recordPaidCheckoutReceipt"), "Booking binding precedes payment receipt reconciliation");
    assert(trace.includes("mutation:bookings.confirm"), "Paid rental continues through the normal verification/stock confirmation flow");
    console.log("PASS already-paid membership Session is bound and reconciled instead of returning a payment URL.");
  } else if (scenario.includes("expired")) {
    assert(!trace.includes("reservation.assert"), "Expired unpaid sessions are reconciled without requiring the live open-session reservation");
    assert(trace.indexOf("mutation:bookings.bindCheckoutSession") < trace.indexOf("mutation:bookings.expireUnpaidPending"));
    assert(!trace.includes("stripe.expire"), "An already-expired provider Session is not expired twice");
    console.log("PASS expired unpaid membership Session closes the local checkout after binding its provider receipt.");
  } else if (scenario.includes("pending")) {
    assert(!trace.includes("reservation.assert"), "Indeterminate complete/unpaid sessions are preserved for reconciliation");
    assert(!trace.includes("mutation:bookings.expireUnpaidPending"));
    assert(!trace.includes("mutation:bookings.confirm"));
    console.log("PASS complete/unpaid membership Session remains pending and cannot be paid twice.");
  } else {
    assert.deepEqual(result, { url: paymentSession.url, sessionId: paymentSession.id });
    assert.equal(retrieveCount, 1);
    assert.equal(createCount, 1);
    assert(trace.indexOf("mutation:bookings.bindCheckoutSession") < trace.length);
    assert(trace.includes("reservation.assert"), "Only an open unpaid Session requires a fresh saved stock reservation before returning its URL");
    console.log("PASS saved-params open Session is checked, bound to the rental, then returned.");
  }
}

async function runSuite() {
  const cases = [
    "prior-attempt-accessory-stale", "session-accessory-stale", "params-accessory-stale", "prior-attempt-accessory-category-correction",
    "prior-attempt-accessory-race-paid", "prior-attempt-accessory-read-error",
    "prior-attempt-pickup-passed",
    "prior-attempt-pickup-invalid-order-paid",
    "prior-attempt-pickup-invalid-order",
    "session-pickup-passed",
    "params-pickup-passed",
    "session-pickup-race-paid",
    "session-pickup-already-paid",
    "prior-attempt-pickup-old-already-paid", "prior-attempt-legacy-phone-paid", "prior-attempt-legacy-phone-open",
    "prior-attempt-replacement-paid-review",
    "partial-bind",
    "session-paid",
    "session-expired",
    "session-pending",
    "session-wrong-metadata",
    "params-open",
    "params-open-fractional",
    "params-paid",
    "params-paid-stale-create",
    "params-stale-idempotency",
    "params-missing-created-at",
    "params-future-created-at",
    "params-retrieve-fails",
    "params-retrieved-wrong-metadata",
    "params-pending",
    "params-wrong-metadata",
    "params-non-card",
    "session-non-card",
    "prior-attempt-non-card",
    "session-no-stock",
    "prior-attempt-open",
    "prior-attempt-legacy-postcode",
    "prior-attempt-legacy-with-postcode",
    "prior-attempt-no-stock",
    "params-no-stock",
    "params-no-stock-paid-race",
    "unlinked-session",
    "stale-quote-session",
    "params-stale-quote-session",
    "changed-quote-session",
    "params-changed-quote-session",
    "prior-attempt-stale-terms",
    "session-stale-terms",
    "params-stale-terms",
    "prior-attempt-terms-race-paid",
    "session-terms-race-paid",
    "params-terms-race-paid",
    "prior-attempt-terms-refetch-paid",
    "params-terms-refetch-paid",
    "prior-attempt-stale-membership",
    "session-stale-membership",
    "params-stale-membership",
  ];
  for (const childCase of cases) {
    const result = spawnSync(process.execPath, [__filename], {
      encoding: "utf8",
      env: { ...process.env, DBC_CHECKOUT_MEMBERSHIP_RETRY_CASE: childCase },
    });
    assert.equal(result.status, 0, `${childCase} failed:\n${result.stdout}\n${result.stderr}`);
    process.stdout.write(result.stdout);
  }
  console.log("PASS combined rental/membership checkout Session retry invariants; synthetic Stripe and database only.");
}

(scenario ? runCase() : runSuite()).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
