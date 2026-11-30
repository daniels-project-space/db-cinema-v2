const assert = require("node:assert/strict");
const harness = require("./lib/rentalTestHarness.cjs");
const evidence = harness.load("convex/noHandoverEvidence.ts");

(async () => {
  process.env.ADMIN_TOKEN = "fixture-admin";
  process.env.RENTAL_NO_HANDOVER_INGEST_ENABLED = "enabled";
  process.env.RENTAL_NO_HANDOVER_READ_SECRET = "fixture-no-handover-secret-0123456789";
  process.env.RMV2_WEBHOOK_URL = "https://manager.convex.site/dbcinema/booking-sync";
  const booking = harness.put("bookings", { status: "pending_verification", rmv2Revision: 1 });
  const args = { token: "fixture-admin", bookingId: booking._id, requestId: "no-handover-fixture-001" };
  const now = Date.now();
  const payload = { requestId: args.requestId, bookingId: booking._id, bookingRevision: 1, observedAt: now - 1000, recordedAt: now - 500, reason: "Equipment was not handed over", stockReleased: false };
  const ctx = { runQuery: async (_ref, value) => evidence.request.handler({ db: harness.db }, value), runMutation: async (_ref, value) => evidence.ingest.handler({ db: harness.db }, value) };
  const originalFetch = global.fetch;
  try {
    global.fetch = async () => Response.json(payload);
    assert.deepEqual(await evidence.fetchObservation.handler(ctx, args), { recorded: true, replayed: false });
    assert.deepEqual(await evidence.fetchObservation.handler(ctx, args), { recorded: true, replayed: true });
    await assert.rejects(() => evidence.fetchObservation.handler(ctx, { ...args, token: "wrong" }), /Unauthorized/);
    global.fetch = async () => { booking.rmv2Revision = 2; return Response.json(payload); };
    await assert.rejects(() => evidence.fetchObservation.handler(ctx, args), /review/);
    assert.equal(harness.tables.get("rental_no_handover_evidence").length, 1);
    assert.equal(booking.status, "pending_verification");
    console.log("PASS no-handover observation ingestion and revision fence");
  } finally { global.fetch = originalFetch; }
})().catch(error => { console.error(error); process.exitCode = 1; });
