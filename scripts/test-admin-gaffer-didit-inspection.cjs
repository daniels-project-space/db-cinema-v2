const assert = require("node:assert/strict");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");

Object.assign(process.env, {
  ADMIN_TOKEN: "admin-fixture", DIDIT_API_KEY: "fixture-only",
  DIDIT_WORKFLOW_ID: "workflow-fixture", DIDIT_WEBHOOK_SECRET: "fixture-only",
  DIDIT_APPLICATION_ID: "fixture-only", DIDIT_ENVIRONMENT: "sandbox",
});
delete process.env.ADMIN_SESSION_DIDIT_REVIEW_V2;
const { inspectForAdminGaffer } = load("convex/didit.ts");
const { recheck } = load("convex/adminGafferScope.ts");
const owner = put("accounts", { email: "renter@example.invalid" });
const other = put("accounts", { email: "other@example.invalid" });
const booking = put("bookings", {
  accountId: owner._id, guestEmail: owner.email, verificationProvider: "didit",
  diditSessionId: "session-fixture-123", idVerifyStatus: "manual_review", status: "pending_verification",
});
const args = { token: "admin-fixture", accountId: owner._id, bookingId: booking._id };
let providerReads = 0, duringRead = () => {}, wrongWorkflow = false, wrongBinding = false;
const ctx = {
  runMutation: async (ref, input) => {
    assert.equal(ref, "adminAuth.assertAdminInternal");
    if (input.token !== process.env.ADMIN_TOKEN) throw Error("unauthorized");
  },
  runQuery: async (ref, input) => {
    if (ref === "adminGafferScope.recheck") return recheck.handler({ db }, input);
    if (ref === "bookings.verificationAccess") {
      const current = await db.get(input.bookingId);
      return current && { ...current, readOwnerAccountId: current.accountId };
    }
    throw Error("Unexpected query " + ref);
  },
};
const originalFetch = global.fetch;
global.fetch = async () => {
  providerReads++;
  duringRead();
  return new Response(JSON.stringify({
    session_id: booking.diditSessionId, session_kind: "user",
    vendor_data: wrongBinding ? "dbc-booking-foreign" : "dbc-booking-" + booking._id,
    workflow_id: wrongWorkflow ? "foreign-workflow" : process.env.DIDIT_WORKFLOW_ID,
    contact_details: { email: owner.email }, status: "In Review",
    id_verifications: [{ status: "Approved", document_number: "PRIVATE" }],
    poa_verifications: [{ status: "In Review", warnings: [{ risk: "ADDRESS_MISMATCH" }], address: "PRIVATE" }],
    session_url: "https://private.invalid/session",
  }), { status: 200 });
};
(async () => {
  await assert.rejects(inspectForAdminGaffer.handler(ctx, { ...args, token: "wrong" }), /unauthorized/);
  await assert.rejects(inspectForAdminGaffer.handler(ctx, { ...args, accountId: other._id }), /unavailable/);
  assert.equal(providerReads, 0);
  const result = await inspectForAdminGaffer.handler(ctx, args);
  assert.equal(result.state, "recorded");
  assert.equal(result.decision, "In Review");
  assert.equal(result.addressMismatch, true);
  assert.deepEqual(result.checks, [{ feature: "photo ID", status: "Approved" }, { feature: "proof of address", status: "In Review" }]);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|private\.invalid|session-fixture|example\.invalid/);
  wrongWorkflow = true;
  await assert.rejects(inspectForAdminGaffer.handler(ctx, args), /workflow/);
  wrongWorkflow = false; wrongBinding = true;
  await assert.rejects(inspectForAdminGaffer.handler(ctx, args), /does not match/);
  wrongBinding = false;
  duringRead = () => { booking.diditEventId = "new-event"; };
  assert.deepEqual(await inspectForAdminGaffer.handler(ctx, args), { state: "unavailable" });
  duringRead = () => { booking.accountId = other._id; };
  await assert.rejects(inspectForAdminGaffer.handler(ctx, args), /unavailable/);
  console.log("PASS admin Gaffer live Didit inspection: authorization, binding, redaction and stale results");
})().catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => { global.fetch = originalFetch; });
