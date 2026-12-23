const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const harness = require("./lib/rentalTestHarness.cjs");

harness.setMock("../shared/laterHandoverRollout", {
  LATER_HANDOVER_REVERIFICATION_READY: true,
  HISTORICAL_WEBHOOK_ROUTING_READY: false,
  ROTATED_SOURCE_AUTH_READY: false,
});
harness.setMock("../shared/verificationSourceRollout", { SOURCE_LEVEL_FENCE_READY: true });
harness.setMock("./verificationArchive", {
  queueVerificationArchive: async () => {},
  assertVerificationArchive: async () => {},
  saveAccountDiditVerificationWithArchive: async () => {},
});
harness.setMock("./lib/restrictedIdentityMatch", {
  sameAccountApprovedDiditSource: async () => null,
  notifyRestrictedIdentityMatch: async () => false,
});

Object.assign(process.env, {
  DIDIT_API_KEY: "fixture-key",
  DIDIT_WORKFLOW_ID: "workflow-fixture",
  DIDIT_WEBHOOK_SECRET: "fixture-secret",
  DIDIT_APPLICATION_ID: "fixture-app",
  DIDIT_ENVIRONMENT: "sandbox",
  INVOICE_SECRET: "fixture-identity-secret",
  STRIPE_SECRET_KEY: "sk_test_didit_manual_approval_fixture",
});
global.fetch = async (url) => { throw new Error(`Unexpected fixture network request: ${url}`); };

const stripeSessions = new Map();
class StripeFixture {
  checkout = {
    sessions: {
      retrieve: async (id) => {
        const session = stripeSessions.get(id);
        assert(session, `unexpected Stripe checkout session ${id}`);
        return session;
      },
    },
  };
  paymentIntents = {
    retrieve: async (id) => ({
      id,
      status: "succeeded",
      amount: 10000,
      amount_received: 10000,
      currency: "gbp",
      payment_method: "pm_fixture",
    }),
  };
  webhooks = { constructEvent: () => { throw new Error("unexpected Stripe webhook"); } };
}
harness.setMock("stripe", { default: StripeFixture });

const didit = harness.load("convex/didit.ts");
const bookings = harness.load("convex/bookings.ts");
const checkout = harness.load("convex/checkout.ts");
const chat = harness.load("convex/chat.ts");
const notify = harness.load("convex/notify.ts");
const invoice = harness.load("convex/invoice.ts");
const diditShadow = harness.load("convex/diditShadow.ts");
const reviewClaims = harness.load("convex/diditReviewClaims.ts");
const { verificationDeadlineAt } = harness.load("shared/verificationProgress.ts");
const { stockAllocationFingerprint } = harness.load("convex/lib/rentalAllocation.ts");
const now = Date.now();
harness.put("normalized_account_email_migrations", {
  key: "accounts-v1",
  cursor: null,
  complete: true,
  updatedAt: now,
});

const scheduled = [];
const persistenceCtx = {
  db: harness.db,
  scheduler: {
    runAfter: async (delay, reference, args) => scheduled.push({ delay, reference, args }),
  },
};

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
}

function signed(event) {
  const body = JSON.stringify(event);
  const signature = crypto.createHmac("sha256", "fixture-secret")
    .update(JSON.stringify(canonical(event)))
    .digest("hex");
  return { body, signature, timestamp: String(event.timestamp) };
}

let serial = 0;
function makeBooking(decisionAuthority) {
  const suffix = ++serial;
  const email = `renter-${decisionAuthority}-${suffix}@example.invalid`;
  const inventory = harness.put("inventory_units", { name: "Fixture camera", sku: `camera-${suffix}`, quantityOwned: 1, active: true });
  const listing = harness.put("listings", {
    title: "Fixture camera",
    active: true,
    stockMappingStatus: "complete",
    depositAmount: 1500,
    components: [{ inventoryUnitId: inventory._id, qty: 1 }],
  });
  const account = harness.put("accounts", { email, normalizedEmail: email, name: "Fixture renter", emailVerifiedAt: now - 60_000 });
  const booking = harness.put("bookings", {
    status: "pending_verification",
    verificationProvider: "didit",
    diditSessionId: `didit-approved-${decisionAuthority}-${suffix}`,
    guestEmail: email,
    accountId: account._id,
    fulfilment: "pickup",
    subtotal: 100,
    depositAmount: 0,
    idVerifyStatus: "manual_review",
    idVerificationSource: "didit",
    verificationChecks: { identity: "review", selfie: "review", address: "review" },
    stripeCheckoutSessionId: `cs_didit_approved_${decisionAuthority}_${suffix}`,
    checkoutPaidAt: now - 60_000,
    checkoutPaymentStatus: "paid",
    checkoutPaymentAmountPence: 10000,
    checkoutPaymentCurrency: "GBP",
    stripePaymentIntentId: `pi_didit_approved_${decisionAuthority}_${suffix}`,
    total: 100,
    currency: "GBP",
    lineItems: [{
      listingId: listing._id,
      title: listing.title,
      qty: 1,
      start: Math.floor(now / 86_400_000) * 86_400_000 + 2 * 86_400_000,
      end: Math.floor(now / 86_400_000) * 86_400_000 + 3 * 86_400_000,
      pickupTime: "12:00",
      returnTime: "12:00",
      lineTotal: 100,
    }],
    pickupTime: "12:00",
    returnTime: "12:00",
  });
  const [line] = booking.lineItems;
  const hold = harness.put("reservations", {
    inventoryUnitId: inventory._id,
    listingId: listing._id,
    bookingId: booking._id,
    qty: 1,
    start: line.start,
    end: line.end,
    source: "site",
    status: "hold",
  });
  booking.stockHoldFingerprint = stockAllocationFingerprint(booking, [hold]);
  booking.checkoutLocalStockStatus = "allocated_local";
  stripeSessions.set(booking.stripeCheckoutSessionId, {
    id: booking.stripeCheckoutSessionId,
    status: "complete",
    payment_status: "paid",
    payment_intent: booking.stripePaymentIntentId,
    amount_total: 10000,
    currency: "gbp",
    customer_details: { email: booking.guestEmail },
    metadata: { bookingId: String(booking._id) },
  });
  return booking;
}

async function applySignedApproval(booking, decisionAuthority, approvalFixture = {}) {
  const timestamp = Math.floor(Date.now() / 1000);
  const providerStatus = approvalFixture.providerStatus ?? "Approved";
  const featureStatus = providerStatus === "In Review" ? "In Review" : decisionAuthority === "manual" ? "In Review" : "Approved";
  const featureRows = approvalFixture.featureRows ?? {
    id_verifications: [{ status: featureStatus, full_name: "Test Rental Customer", date_of_birth: "1990-04-03" }],
    liveness_checks: [{ status: featureStatus }],
    face_matches: [{ status: featureStatus }],
    poa_verifications: [{ status: featureStatus, poa_parsed_address: { postal_code: "SW1A 1AA" } }],
  };
  const event = {
    webhook_type: "status.updated",
    environment: "sandbox",
    application_id: "fixture-app",
    workflow_id: "workflow-fixture",
    session_kind: "user",
    vendor_data: `dbc-booking-${booking._id}`,
    session_id: booking.diditSessionId,
    event_id: `event-approved-${decisionAuthority}-${booking._id}`,
    created_at: timestamp,
    timestamp,
    status: providerStatus,
    decision: {
      status: providerStatus,
      decision_trace: {
        decided_by: decisionAuthority,
        ...(decisionAuthority === "manual"
          ? { automatic_status: "In Review" }
          : { decided_at: new Date(timestamp * 1000 - 1000).toISOString() }),
      },
      ...(decisionAuthority === "manual"
        ? { status_override: { overridden_at: new Date(timestamp * 1000 - 1000).toISOString() } }
        : {}),
      // Didit's final session status is authoritative; sparse rows are retained
      // as diagnostics after the webhook reconciles the provider snapshot.
      ...featureRows,
    },
  };
  if (approvalFixture.omitDecisionTrace) delete event.decision.decision_trace;
  const webhookCtx = {
    runQuery: async (reference, args) => {
      assert.equal(String(reference), "bookings.verificationAccess");
      return bookings.verificationAccess.handler(persistenceCtx, args);
    },
    runMutation: async (reference, args) => {
      assert.equal(String(reference), "bookings.setDiditResult");
      try { return await bookings.setDiditResult.handler(persistenceCtx, args); }
      catch (error) { console.error("fixture setDiditResult failure:", error); throw error; }
    },
  };
  const previousFetch = global.fetch;
  if (approvalFixture.providerRead) {
    global.fetch = async (url) => {
      assert.match(String(url), new RegExp(`${booking.diditSessionId}/decision/`),
        "an event with missing feature rows is checked against the current Didit session");
      return new Response(JSON.stringify({
        ...event.decision,
        session_id: event.session_id,
        session_kind: event.session_kind,
        vendor_data: event.vendor_data,
        workflow_id: event.workflow_id,
        contact_details: { email: booking.guestEmail },
      }), { status: 200 });
    };
  }
  let webhookResult;
  try { webhookResult = await didit.webhook.handler(webhookCtx, signed(event)); }
  finally { global.fetch = previousFetch; }
  assert.equal(webhookResult, true,
    `the signed ${decisionAuthority} ${providerStatus} status.updated callback is accepted`);
  assert.equal(booking.diditProviderStatus, providerStatus);
  if (providerStatus === "In Review") {
    assert.equal(booking.idVerifyStatus, "manual_review", "Didit's non-final In Review status stays pending");
    assert.deepEqual(booking.verificationChecks, { identity: "review", selfie: "review", address: "review" });
    assert.equal(booking.idVerifiedAt, undefined, "a non-final provider status cannot grant a verified timestamp");
    assert.equal(booking.verificationExpiresAt, undefined, "a non-final provider status cannot grant 90-day reuse");
    assert.equal(booking.diditSessionApprovalSeen, undefined, "a non-final provider status cannot establish badge eligibility");
    assert.equal(scheduled.some(entry => String(entry.reference) === "checkout.confirmAfterVerification" &&
      entry.args?.bookingId === booking._id), false, "a non-final provider status cannot queue rental confirmation");
    return null;
  }
  assert.equal(booking.idVerifyStatus, "verified");
  assert.deepEqual(booking.verificationChecks, { identity: "approved", selfie: "approved", address: "approved" });
  if (decisionAuthority === "manual") {
    assert.equal(booking.diditManualApprovalSessionId, booking.diditSessionId,
      "Didit's manual decision is retained as audit evidence without downgrading provider approval");
    assert.equal(booking.diditDecisionAt, Date.parse(event.decision.status_override.overridden_at),
      "the provider's decision time is persisted for verification-window checks");
    assert.deepEqual(booking.diditProviderCheckDiscrepancies, [
      { feature: "identity", state: "review" },
      { feature: "selfie", state: "review" },
      { feature: "address", state: "review" },
    ], "stale per-feature review rows are retained for audit without overriding Didit's final approval");
  }
  if (approvalFixture.expectedDiscrepancies)
    assert.deepEqual(booking.diditProviderCheckDiscrepancies, approvalFixture.expectedDiscrepancies,
      "sparse details from the provider's final approval remain visible as diagnostics");
  const job = scheduled.findLast(entry => String(entry.reference) === "checkout.confirmAfterVerification" &&
    entry.args?.bookingId === booking._id);
  assert(job, `the ${decisionAuthority} provider approval queues paid booking confirmation`);
  return job;
}

async function executeConfirmation(job, booking, { requireStockRetry = false } = {}) {
  const operations = [];
  const retries = [];
  const actionCtx = {
    scheduler: { runAfter: async (...args) => retries.push(args) },
    runQuery: async (reference, args) => {
      const ref = String(reference);
      if (ref === "bookings.verificationAccess") return booking;
      if (ref === "savedCardState.context" || ref === "bookings.holdContext") return null;
      throw new Error(`unexpected confirmation query ${ref}`);
    },
    runAction: async (reference, args) => {
      const ref = String(reference);
      operations.push(ref);
      if (ref === "sync.syncHyggloReservations") {
        if (requireStockRetry) throw new Error("Rental Manager is unavailable in this fixture");
        const checkedAt = Date.now();
        const snapshot = { key: "shared-stock-v1", status: "ok", cursor: JSON.stringify({ checkedAt }) };
        const existing = (harness.tables.get("rmv2_sync_state") ?? [])[0];
        if (existing) await harness.db.patch(existing._id, snapshot);
        else harness.put("rmv2_sync_state", snapshot);
        return { checkedAt };
      }
      throw new Error(`unexpected confirmation action ${ref}`);
    },
    runMutation: async (reference, args) => {
      const ref = String(reference);
      operations.push(ref);
      if (ref === "bookings.recordPaidCheckoutReceipt")
        return bookings.recordPaidCheckoutReceipt.handler(persistenceCtx, args);
      if (ref === "bookings.confirm") {
        assert.equal(args.bookingId, booking._id);
        assert(Number.isSafeInteger(args.rentalManagerCheckedAt), "confirmation waits for a successful live stock check");
        return bookings.confirm.handler(persistenceCtx, args);
      }
      if (ref === "analytics.track") return true;
      throw new Error(`unexpected confirmation mutation ${ref}`);
    },
  };
  if (requireStockRetry) {
    const scheduledBeforeAttempt = scheduled.length;
    const previousError = console.error;
    try {
      console.error = (message, _, error) => {
        assert.equal(message, "Paid Didit booking confirmation failed");
        assert.equal(error?.data?.code, "STOCK_CHECK_UNAVAILABLE");
      };
      await checkout.confirmAfterVerification.handler(actionCtx, job.args);
    } finally { console.error = previousError; }
    assert.deepEqual(retries, [[15 * 60_000, "checkout.confirmAfterVerification", { bookingId: booking._id, attempt: 1 }]]);
    assert(!scheduled.slice(scheduledBeforeAttempt).some(entry => String(entry.reference) === "checkout.confirmAfterVerification"),
      "reprocessing the same paid receipt must not spawn immediate retries during the stock outage");
    assert.equal(booking.status, "pending_verification", "verified payment remains held until Rental Manager availability is refreshed");
    const allocations = (harness.tables.get("reservations") ?? []).filter(row => row.bookingId === booking._id);
    assert.deepEqual(allocations.map(row => row.status), ["hold"]);
    assert(!(harness.tables.get("rental_email_deliveries") ?? []).some(row =>
      row.bookingId === booking._id && row.verificationStatus === "verified"), "pending stock must not publish the handover email");
    assert(!scheduled.some(entry => String(entry.reference) === "chat.postBookingMessages" && entry.args.bookingId === booking._id));
    return;
  }
  await checkout.confirmAfterVerification.handler(actionCtx, job.args);
  await checkout.confirmAfterVerification.handler(actionCtx, job.args);
  assert.deepEqual(retries, [], "successful confirmation and its replay need no retry");
  assert.equal(booking.status, "confirmed", "the scheduled paid confirmation path completes when its payment and stock gates pass");
  assert(operations.includes("bookings.confirm"), "the shared booking transition is executed");
  const allocations = (harness.tables.get("reservations") ?? []).filter(row => row.bookingId === booking._id);
  assert.equal(allocations.length, 1, "the transient checkout reservation converts into a single confirmed allocation");
  assert.equal(allocations[0].status, "confirmed");
  assert.equal(allocations[0].listingId, booking.lineItems[0].listingId);
  const confirmation = (harness.tables.get("rental_email_deliveries") ?? []).filter(row =>
    row.bookingId === booking._id && row.verificationStatus === "verified");
  assert.equal(confirmation.length, 1, "the verified rental queues its normal confirmation email exactly once");
  assert.equal(confirmation[0].confirmationRecipient.email, booking.guestEmail);
  const previousFetch = global.fetch;
  const invoicePdf = Buffer.from("%PDF-1.7 fixture");
  global.fetch = async (url, options) => {
    assert.equal(new URL(url).pathname, `/api/invoice/${booking._id}`);
    assert.equal(options.headers["x-invoice-key"], process.env.INVOICE_SECRET);
    return new Response(invoicePdf, { headers: { "content-type": "application/pdf" } });
  };
  try {
    const emailContext = {
      runQuery: async (reference, args) => {
        switch (String(reference)) {
          case "bookings.get": return bookings.get.handler(persistenceCtx, args);
          case "bookings.receiptContext": return bookings.receiptContext.handler(persistenceCtx, args);
          case "bookings.invoiceData": return bookings.invoiceData.handler(persistenceCtx, args);
          case "diditShadow.bookingSourceAllowed": return diditShadow.bookingSourceAllowed.handler(persistenceCtx, args);
          default: throw new Error(`Unexpected confirmation email query ${reference}`);
        }
      },
      runMutation: async (reference, args) => {
        assert.equal(String(reference), "bookings.saveInitialInvoiceSnapshot");
        return bookings.saveInitialInvoiceSnapshot.handler(persistenceCtx, args);
      },
      runAction: async (reference, args) => {
        assert.equal(String(reference), "invoice.invoiceEmail");
        return invoice.invoiceEmail.handler(emailContext, args);
      },
    };
    const payload = await notify.verificationEmail.handler(emailContext, {
      bookingId: booking._id,
      status: confirmation[0].verificationStatus,
      deliveryKey: confirmation[0].key,
      prepareOnly: true,
    });
    assert.equal(payload.to, booking.guestEmail);
    assert.equal(payload.subject, "Your rental is confirmed");
    assert.match(payload.text, /Trafalgar Square/);
    assert.match(payload.text, /Call Leo/);
    assert(payload.text.includes(`rental=${booking._id}#chat`), "the renter gets the exact booking conversation");
    assert.deepEqual(Buffer.from(payload.attachments[0].content, "base64"), invoicePdf);
    assert.equal(booking.invoiceSnapshot.total, 100, "the original paid invoice is saved before preparing the email");
  } finally { global.fetch = previousFetch; }
  const bookingMessages = scheduled.filter(entry => String(entry.reference) === "chat.postBookingMessages" && entry.args.bookingId === booking._id);
  assert.equal(bookingMessages.length, 1);
  await chat.postBookingMessages.handler(persistenceCtx, bookingMessages[0].args);
  await chat.postBookingMessages.handler(persistenceCtx, bookingMessages[0].args);
  const messages = (harness.tables.get("messages") ?? []).filter(row => row.bookingId === booking._id && row.meta?.kind === "booking_confirmation");
  assert.equal(messages.length, 1, "replaying the scheduled chat job keeps one confirmation");
  assert.match(messages[0].text, /Your rental is confirmed[\s\S]*Trafalgar Square/);
  return operations;
}

async function exerciseAdminApprovalAtCutoff(decisionOffset) {
  const approvalNearCutoff = makeBooking("manual-near-cutoff");
  const cutoff = verificationDeadlineAt(approvalNearCutoff);
  assert(cutoff);
  let reviewClock = cutoff - 5_000;
  let providerApprovedAt;
  const previousNow = Date.now;
  const previousFetch = global.fetch;
  Date.now = () => reviewClock;
  global.fetch = async (url,options={}) => {
    assert(String(url).includes(approvalNearCutoff.diditSessionId));
    if(options.method === "PATCH") {
      assert.equal(JSON.parse(options.body).new_status,"Approved");
      providerApprovedAt = cutoff + decisionOffset;
      reviewClock = cutoff + 1_000;
      return new Response(JSON.stringify({session_id:approvalNearCutoff.diditSessionId}),{status:200});
    }
    return new Response(JSON.stringify({
      session_id:approvalNearCutoff.diditSessionId,session_kind:"user",vendor_data:`dbc-booking-${approvalNearCutoff._id}`,
      workflow_id:"workflow-fixture",contact_details:{email:approvalNearCutoff.guestEmail},
      status:providerApprovedAt?"Approved":"In Review",
      ...(providerApprovedAt?{decision_trace:{decided_by:"manual"},status_override:{overridden_at:new Date(providerApprovedAt).toISOString()}}:{}),
    }),{status:200});
  };
  try {
    const approval = didit.adminReview.handler({
      runQuery: async (ref,input) => {
        assert.equal(ref,"bookings.verificationAccess");
        return bookings.verificationAccess.handler(persistenceCtx,input);
      },
      runMutation: async (ref,input) => {
        if(ref==="adminAuth.assertAdminInternal"||ref==="adminAccountSessionV2.authorizeDiditReview")return true;
        if(ref==="bookings.setDiditResult")return bookings.setDiditResult.handler(persistenceCtx,input);
        assert(ref.startsWith("diditReviewClaims."));
        return reviewClaims[ref.split(".")[1]].handler(persistenceCtx,input);
      },
    },{
      token:"local-only",bookingId:approvalNearCutoff._id,decision:"approve",
      note:"Approved verification before cutoff",requestId:"local-approval-cutoff-review",
    });
    if (decisionOffset < 0) {
      assert.deepEqual(await approval,{status:"verified",providerStatus:"Approved"});
      assert.equal(approvalNearCutoff.diditDecisionAt,providerApprovedAt,"provider decision time remains authoritative");
      assert.equal(approvalNearCutoff.diditReviewClaim,undefined,"a confirmed timely provider decision clears the review claim");
    } else {
      await assert.rejects(approval,/rental changed during review/i);
      assert.equal(approvalNearCutoff.diditDecisionAt,undefined,"an approval at the exact cutoff cannot be applied through the late read");
      assert.equal(approvalNearCutoff.idVerifyStatus,"manual_review");
    }
    assert.equal(approvalNearCutoff.paidConfirmedAt,undefined,"guarded confirmation still decides whether the rental can proceed");
  } finally { Date.now=previousNow; global.fetch=previousFetch; }
}

// Cover the exact website-admin action as well as a manually decided Didit
// webhook: both must reach the same paid confirmation and invoice email.
async function exerciseAdminApprovalThroughEmail() {
  const booking = makeBooking("admin-action");
  let approved = false;
  const decisionAt = Date.now() - 1000;
  const previousFetch = global.fetch;
  global.fetch = async (url, options = {}) => {
    assert(String(url).includes(booking.diditSessionId));
    if (options.method === "PATCH") {
      const request = JSON.parse(options.body);
      assert.equal(request.new_status, "Approved");
      assert.equal(request.send_email, false, "only the website sends the confirmation");
      approved = true;
      return new Response(JSON.stringify({ session_id: booking.diditSessionId }), { status: 200 });
    }
    return new Response(JSON.stringify({
      session_id: booking.diditSessionId, session_kind: "user", vendor_data: `dbc-booking-${booking._id}`,
      workflow_id: "workflow-fixture", contact_details: { email: booking.guestEmail },
      status: approved ? "Approved" : "In Review",
      ...(approved ? { decision_trace: { decided_by: "manual", automatic_status: "In Review" },
        status_override: { overridden_at: new Date(decisionAt).toISOString() } } : {}),
      id_verifications: [{ status: "In Review", full_name: "Test Rental Customer", date_of_birth: "1990-04-03" }],
      liveness_checks: [{ status: "In Review" }], face_matches: [{ status: "In Review" }],
      poa_verifications: [{ status: "In Review", poa_parsed_address: { postal_code: "SW1A 1AA" } }],
    }), { status: 200 });
  };
  try {
    const result = await didit.adminReview.handler({
      runQuery: async (ref, input) => {
        assert.equal(ref, "bookings.verificationAccess");
        return bookings.verificationAccess.handler(persistenceCtx, input);
      },
      runMutation: async (ref, input) => {
        if (ref === "adminAuth.assertAdminInternal" || ref === "adminAccountSessionV2.authorizeDiditReview") return true;
        if (ref === "bookings.setDiditResult") return bookings.setDiditResult.handler(persistenceCtx, input);
        assert(ref.startsWith("diditReviewClaims."));
        return reviewClaims[ref.split(".")[1]].handler(persistenceCtx, input);
      },
    }, { token: "local-only", bookingId: booking._id, decision: "approve",
      note: "Reviewed the verification", requestId: "local-admin-approval-email-test" });
    assert.deepEqual(result, { status: "verified", providerStatus: "Approved" });
    const jobs = scheduled.filter(entry => String(entry.reference) === "checkout.confirmAfterVerification" && entry.args.bookingId === booking._id);
    assert.equal(jobs.length, 1, "admin approval queues exactly one paid confirmation");
    await executeConfirmation(jobs[0], booking);
  } finally { global.fetch = previousFetch; }
}

(async () => {
  await exerciseAdminApprovalAtCutoff(-1000);
  await exerciseAdminApprovalAtCutoff(0);
  await exerciseAdminApprovalThroughEmail();
  const manualBooking = makeBooking("manual");
  const automaticBooking = makeBooking("automatic");
  const sparseApprovalBooking = makeBooking("automatic-sparse");
  const inReviewBooking = makeBooking("automatic-in-review");
  const approvalBeforePayment = makeBooking("approval-before-payment");
  const manualJob = await applySignedApproval(manualBooking, "manual");
  const automaticJob = await applySignedApproval(automaticBooking, "automatic");
  const sparseApprovalJob = await applySignedApproval(sparseApprovalBooking, "automatic", {
    featureRows: {
      id_verifications: [{ status: "Approved", full_name: "Test Rental Customer", date_of_birth: "1990-04-03" }],
      liveness_checks: [{ status: "Approved" }],
      face_matches: [{ status: "Approved" }],
      poa_verifications: [],
    },
    expectedDiscrepancies: [{ feature: "address", state: "waiting" }],
    providerRead: true,
  });
  const inReviewJob = await applySignedApproval(inReviewBooking, "automatic", { providerStatus: "In Review" });
  const overrideOnlyBooking = makeBooking("manual-override-only");
  const overrideOnlyJob = await applySignedApproval(overrideOnlyBooking, "manual", { omitDecisionTrace: true, providerRead: true });

  assert.equal(String(manualJob.reference), String(automaticJob.reference),
    "manual Didit approval and automatic Didit approval queue the exact same confirmation action");
  assert.deepEqual(manualJob.args, { bookingId: manualBooking._id }, "manual approval queues the booking-scoped confirmation job");
  assert.deepEqual(automaticJob.args, { bookingId: automaticBooking._id }, "automatic approval queues the same booking-scoped job");
  assert.deepEqual(sparseApprovalJob.args, { bookingId: sparseApprovalBooking._id }, "a sparse but final provider approval queues confirmation after reconciliation");
  assert.deepEqual(overrideOnlyJob.args, { bookingId: overrideOnlyBooking._id }, "an explicit provider override without a decision trace still queues confirmation");
  assert.equal(inReviewJob, null, "a Didit In Review event remains non-final and never queues confirmation");

  const firstPayment = {
    bookingId: approvalBeforePayment._id,
    sessionId: approvalBeforePayment.stripeCheckoutSessionId,
    paymentIntentId: approvalBeforePayment.stripePaymentIntentId,
    paymentStatus: "paid",
    amountTotalPence: 10_000,
    currency: "GBP",
  };
  await harness.db.patch(approvalBeforePayment._id, {
    status: "pending_payment",
    idVerifyStatus: "verified",
    checkoutPaidAt: undefined,
    checkoutPaymentStatus: undefined,
    checkoutPaymentAmountPence: undefined,
    checkoutPaymentCurrency: undefined,
    stripePaymentIntentId: undefined,
  });
  const paymentResult = await bookings.recordPaidCheckoutReceipt.handler(persistenceCtx, firstPayment);
  assert.equal(paymentResult.recorded, true);
  const paymentConfirmations = () => scheduled.filter(entry => String(entry.reference) === "checkout.confirmAfterVerification" &&
    entry.args.bookingId === approvalBeforePayment._id);
  assert.equal(paymentConfirmations().length, 1, "the first paid receipt still wakes an already verified rental");
  await bookings.recordPaidCheckoutReceipt.handler(persistenceCtx, firstPayment);
  assert.equal(paymentConfirmations().length, 1, "replaying its receipt does not wake another confirmation job");

  await executeConfirmation(manualJob, manualBooking, { requireStockRetry: true });
  const manualOperations = await executeConfirmation(manualJob, manualBooking);
  const automaticOperations = await executeConfirmation(automaticJob, automaticBooking);
  const sparseOperations = await executeConfirmation(sparseApprovalJob, sparseApprovalBooking);
  assert.deepEqual(manualOperations, automaticOperations,
    "manual approval executes the same payment, Rental Manager, live-stock and confirm sequence as automatic approval");
  assert.deepEqual(sparseOperations, automaticOperations,
    "a sparse final provider approval uses the same guarded confirmation sequence after provider reconciliation");

  console.log("PASS website-admin approval and signed Didit manual, automatic, and sparse approvals confirm a real stock allocation, prepare one rental email with invoice, and post one chat confirmation; In Review stays held.");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
