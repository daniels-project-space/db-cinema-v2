const assert = require("node:assert/strict");
const { load, db, put, tables } = require("./lib/rentalTestHarness.cjs");
const { begin, candidate, finalize } = load("convex/noHandoverClosure.ts");
const { inspectNoHandoverClosure } = load("convex/didit.ts");
const { send } = load("convex/sharedStockBridge.ts");
const { setDiditResult } = load("convex/bookings.ts");

process.env.ADMIN_TOKEN = "fixture-admin";
process.env.DIDIT_ENVIRONMENT = "sandbox";
process.env.DIDIT_API_KEY = "fixture-key";
process.env.DIDIT_WORKFLOW_ID = "fixture-workflow";
process.env.DIDIT_WEBHOOK_SECRET = "fixture-webhook";
process.env.DIDIT_APPLICATION_ID = "fixture-application";
process.env.SHARED_STOCK_CHECKOUT_AUTHORITY_READY = "enabled";
process.env.SHARED_STOCK_BRIDGE_EXPERIMENTAL = "true";
process.env.SHARED_STOCK_WEBSITE_SECRET = "fixture-bridge-secret-0123456789";
process.env.RMV2_WEBHOOK_URL = "https://manager.convex.site/dbcinema/booking-sync";

const start = Date.UTC(2025, 0, 3), end = Date.UTC(2025, 0, 4);
const unit = put("inventory_units", { rmv2ItemId: "manager-camera", name: "Fixture Camera" });
const listing = put("listings", { title: "Camera", components: [{ inventoryUnitId: unit._id, qty: 1 }] });
const renter = put("accounts",{email:"renter@example.invalid"});
const booking = put("bookings", {
  accountId:renter._id,
  status: "pending_verification", verificationProvider: "didit", idVerifyStatus: "rejected",
  diditSessionId: "fixture-session", guestEmail: "renter@example.invalid", guestName: "Fixture Renter",
  currency: "GBP", total: 45, stripePaymentIntentId: "pi_fixture", stripeCheckoutSessionId: "cs_fixture",
  checkoutPaidAt: start - 60_000, checkoutPaymentAmountPence: 4500, checkoutPaymentCurrency: "gbp", checkoutPaymentStatus: "paid",
  rmv2Revision: 7, rmv2DeliveredRevision: 7, rmv2SyncStatus: "delivered",
  lineItems: [{ listingId: listing._id, title: "Camera", start, end, qty: 2, pickupTime: "10:00", returnTime: "16:00" }],
});
renter.activeDiditVerification={bookingId:booking._id,sessionId:booking.diditSessionId};
const reservation = put("reservations", {
  bookingId: booking._id, listingId: listing._id, inventoryUnitId: unit._id, source: "site", status: "hold", qty: 2, start, end,
});
const observation = put("rental_no_handover_evidence", {
  bookingId: booking._id, bookingRevision: 7, requestId: "fixture-observation", observedAt: end + 17 * 3600000,
});
const args = { bookingId: booking._id, token: process.env.ADMIN_TOKEN };
const report = {
  session_id: booking.diditSessionId, vendor_data: `dbc-booking-${booking._id}`, status: "Declined", session_kind: "user",
  contact_details: { email: booking.guestEmail }, workflow_id: process.env.DIDIT_WORKFLOW_ID,
};
const dbState = () => structuredClone([...tables]);
const ctx = { runQuery: async (ref, value) => {
  assert.equal(ref, "noHandoverClosure.candidate");
  return candidate.handler({ db }, value);
}, runAction: async (ref, value) => {
  assert.equal(ref, "sharedStockBridge.send");
  return send.handler({}, value);
} };

(async () => {
  const originalFetch = global.fetch;
  const initial = dbState();
  const expectedFingerprint = JSON.stringify([["manager-camera", start + 10 * 3600000, end + 17 * 3600000, 2]]);
  const managerReceipt = { version: 1, ok: true, operation: "inspectNoHandoverAllocation", bookingId: booking._id,
    bookingRevision: 7, allocationFingerprint: expectedFingerprint, claimHeld: true, mirrorId: "fixture-mirror" };
  const mockFetch = (providerRead = () => Response.json(report), managerRead = () => Response.json(managerReceipt)) => {
    global.fetch = async (target, options) => {
      const url = String(target);
      if (url.startsWith("https://manager.convex.site/")) {
        const request = JSON.parse(options.body);
        assert.deepEqual(request, { version: 1, operation: "inspectNoHandoverAllocation", args: { bookingId: booking._id,
          bookingRevision: 7, items: [{ itemId: "manager-camera", start: start + 10 * 3600000, returnAt: end + 16 * 3600000, quantity: 2 }] } });
        return managerRead();
      }
      assert.equal(url, "https://verification.didit.me/v3/session/fixture-session/decision/");
      assert.equal(options.headers["x-api-key"], "fixture-key");
      assert.equal(options.method, undefined, "Didit access is read-only");
      return providerRead();
    };
  };
  try {
    mockFetch();
    await assert.rejects(inspectNoHandoverClosure.handler(ctx, { ...args, token: "renter" }), /Unauthorized/);
    const ready = await inspectNoHandoverClosure.handler(ctx, args);
    assert.equal(ready.providerStatus, "Declined");
    assert.equal(ready.bookingRevision, 7);
    assert.equal(ready.observationRequestId, observation.requestId);
    assert.equal(ready.allocationFingerprint, expectedFingerprint);
    assert.equal(ready.managerMirrorId, managerReceipt.mirrorId);
    assert.match(ready.candidateDigest, /^[a-f0-9]{64}$/);
    assert.equal(ready.provider, undefined);
    assert.deepEqual(dbState(), initial, "preflight closes nothing and preserves stock and payment");

    for (const status of ["Approved", "In Review", "In Progress", "Not Started", "Awaiting User"]) {
      mockFetch(() => Response.json({ ...report, status, approved_at: new Date(start).toISOString() }), () => assert.fail("Didit must permit inspection first"));
      assert.equal(await inspectNoHandoverClosure.handler(ctx, args), null, status);
    }
    for (const field of ["vendor_data", "session_id", "workflow_id"]) {
      mockFetch(() => Response.json({ ...report, [field]: "different-binding" }), () => assert.fail("Didit must permit inspection first"));
      await assert.rejects(inspectNoHandoverClosure.handler(ctx, args), /does not match/);
    }
    mockFetch(undefined, () => {
      booking.diditEventId = "newer-signed-webhook";
      return Response.json(managerReceipt);
    });
    assert.equal(await inspectNoHandoverClosure.handler(ctx, args), null);
    delete booking.diditEventId;
    mockFetch(undefined, () => {
      reservation.qty++;
      return Response.json(managerReceipt);
    });
    assert.equal(await inspectNoHandoverClosure.handler(ctx, args), null, "physical allocation changed on same revision");
    reservation.qty--;
    for (const [field, value] of [["bookingId", "different"], ["bookingRevision", 6], ["allocationFingerprint", "different"], ["claimHeld", false], ["mirrorId", ""], ["extra", true]]) {
      mockFetch(undefined, () => Response.json({ ...managerReceipt, [field]: value }));
      assert.equal(await inspectNoHandoverClosure.handler(ctx, args), null, field);
    }
    mockFetch(undefined, () => new Response(null, { status: 409 }));
    assert.equal(await inspectNoHandoverClosure.handler(ctx, args), null, "Manager conflict keeps the reservation intact");

    global.fetch = () => assert.fail("ineligible records must stop before contacting Didit");
    for (const [field, value] of [["pickedUpAt", start], ["diditProviderPendingRevision", 1], ["verificationLateOverrideAt", start], ["checkoutPaymentAmountPence", 100], ["rmv2DeliveredRevision", 6]]) {
      const previous = booking[field];
      booking[field] = value;
      assert.equal(await inspectNoHandoverClosure.handler(ctx, args), null, field);
      if (previous === undefined) delete booking[field];
      else booking[field] = previous;
    }
    observation.observedAt = start;
    assert.equal(await inspectNoHandoverClosure.handler(ctx, args), null, "a pre-return observation cannot prove a no-show");
    observation.observedAt = end + 17 * 3600000;

    const { candidateDigest, bookingRevision, managerMirrorId, allocationFingerprint, providerSessionId, providerStatus, providerReadStartedAt, observationRequestId } = ready;
    const stage = { ...args, decisionId: "fixture-no-show-decision", reason: "Equipment was never collected.", candidateDigest,
      bookingRevision, managerMirrorId, allocationFingerprint, providerSessionId, providerStatus, providerReadStartedAt, observationRequestId };
    await assert.rejects(begin.handler({ db }, stage), /unavailable/);
    process.env.RENTAL_NO_HANDOVER_CLOSURE_ENABLED = "enabled";
    await assert.rejects(begin.handler({ db }, { ...stage, providerReadStartedAt: Date.now() - 61_000 }), /Check Didit and Rental Manager again/);
    await assert.rejects(begin.handler({ db }, { ...stage, candidateDigest: "0".repeat(64) }), /booking changed/);
    assert.equal(booking.noHandoverClosureFence, undefined);
    assert.deepEqual(await begin.handler({ db }, stage), { decisionId: stage.decisionId, staged: true, replayed: false });
    assert.deepEqual(await begin.handler({ db }, stage), { decisionId: stage.decisionId, staged: true, replayed: true });
    await assert.rejects(begin.handler({ db }, { ...stage, reason: "A different operator reason." }), /different no-handover decision/);
    const receipt = { version: 1, ok: true, operation: "releaseNoHandoverAllocation", bookingId: booking._id, bookingRevision,
      closureId: stage.decisionId, mirrorId: managerMirrorId, allocationFingerprint, claimReleased: true, mirrorReleased: true };
    await assert.rejects(finalize.handler({ db }, { bookingId: booking._id, receipt: { ...receipt, mirrorId: "other" } }), /exact no-handover decision/);
    reservation.qty++;
    await assert.rejects(finalize.handler({ db }, { bookingId: booking._id, receipt }), /allocation has changed/);
    assert.equal(booking.status, "pending_verification");
    assert.equal(reservation.status, "hold");
    reservation.qty--;
    assert.deepEqual(await finalize.handler({ db }, { bookingId: booking._id, receipt }), { closed: true, replayed: false });
    assert.equal(renter.activeDiditVerification,undefined,"Rental Manager acknowledgement retires the exact provider pointer");
    const newPointer={bookingId:"new-rental",sessionId:"new-session"};
    await db.patch(renter._id,{activeDiditVerification:newPointer});
    assert.deepEqual(await finalize.handler({ db }, { bookingId: booking._id, receipt }), { closed: true, replayed: true });
    assert.deepEqual(renter.activeDiditVerification,newPointer,"a closure replay cannot release another rental's provider slot");
    assert.equal(booking.status, "no_handover_closed");
    assert.equal(booking.stripePaymentIntentId, "pi_fixture");
    assert.equal(reservation.status, "cancelled");

    const raced = put("bookings", { ...booking, _id: "bookings-pre-cutoff-race", status: "pending_verification",
      diditSessionId: "fixture-race-session", noHandoverClosureFence: undefined });
    const racedHold = put("reservations", { ...reservation, _id: "reservations-pre-cutoff-race", bookingId: raced._id, status: "hold" });
    put("rental_no_handover_evidence", { ...observation, _id: "rental_no_handover_evidence-pre-cutoff-race",
      bookingId: raced._id, requestId: "fixture-race-observation" });
    const racedArgs = { ...args, bookingId: raced._id };
    const raceReport = { ...report, session_id: raced.diditSessionId, vendor_data: `dbc-booking-${raced._id}` };
    const raceReceipt = { ...managerReceipt, bookingId: raced._id };
    global.fetch = async target => String(target).includes("manager.convex.site") ? Response.json(raceReceipt) : Response.json(raceReport);
    const racedProof = await inspectNoHandoverClosure.handler(ctx, racedArgs);
    assert.equal(racedProof.providerStatus, "Declined");
    const approvalAt = racedProof.deadline - 60_000;
    assert.equal(await setDiditResult.handler({ db, scheduler: { runAfter: async () => {} } }, {
      bookingId: raced._id, sessionId: raced.diditSessionId, eventId: "fixture-delayed-pre-cutoff-approval",
      status: "verified", providerStatus: "Approved", decisionAt: approvalAt, eventAt: racedProof.deadline + 60_000,
      checks: { identity: "approved", selfie: "approved", address: "approved" }, poaPostcodes: [],
    }), true);
    assert.equal(raced.idVerifyStatus, "verified");
    assert.equal(raced.diditDecisionAt, approvalAt);
    assert.equal(raced.verificationLateBlockedAt, undefined);
    await assert.rejects(begin.handler({ db }, { ...racedArgs, decisionId: "fixture-race-decision", reason: stage.reason,
      candidateDigest: racedProof.candidateDigest, bookingRevision: racedProof.bookingRevision, managerMirrorId: racedProof.managerMirrorId,
      allocationFingerprint: racedProof.allocationFingerprint, providerSessionId: racedProof.providerSessionId,
      providerStatus: racedProof.providerStatus, providerReadStartedAt: racedProof.providerReadStartedAt,
      observationRequestId: racedProof.observationRequestId }), /booking changed/);
    assert.equal(raced.noHandoverClosureFence, undefined, "Delayed, timely approval invalidates inspected closure evidence");
    assert.equal(racedHold.status, "hold");
  } finally { global.fetch = originalFetch; }
  console.log("PASS no-handover closure preflight: current paid ledger, provider binding, revisions, observation, stock and read-only races");
})().catch(error => { console.error(error); process.exitCode = 1; });
