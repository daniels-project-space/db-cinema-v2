const assert = require("node:assert/strict");
const h = require("./lib/rentalTestHarness.cjs");

Object.assign(process.env, {
  ADMIN_TOKEN: "fixture-admin",
  DBCINEMA_DATE_STOCK_TRANSFER_ENABLED: "true",
  SHARED_STOCK_AUTHORITY_READY: "enabled",
  SHARED_STOCK_BRIDGE_EXPERIMENTAL: "true",
  RMV2_OUTBOUND_ENABLED: "true",
  RMV2_WEBHOOK_URL: "https://fixture-manager.convex.site/dbcinema/booking-sync",
  RMV2_WEBHOOK_SECRET: "fixture-booking-sync",
  SHARED_STOCK_WEBSITE_SECRET: "fixture-shared-stock-secret-over-32",
});
const operations = h.load("convex/rentalOperations.ts");
const { queueRevenueEvidenceSync } = h.load("convex/lib/rentalRevenueSync.ts");
const { rentalControlsSnapshot } = h.load("convex/lib/rentalControlsSnapshot.ts");
const day = 86_400_000;
const start = Date.UTC(2030, 0, 12);
const jobs = [];
const ctx = {
  db: h.db,
  scheduler: { runAfter: async (...args) => jobs.push(args) },
  runMutation: async (ref, args) => {
    const [module, name] = ref.split(".");
    assert.equal(module, "rentalOperations");
    return operations[name].handler(ctx, args);
  },
};

h.put("rmv2_sync_state", {
  key: "shared-stock-v1", status: "ok", lastSyncedAt: Date.now(),
  cursor: JSON.stringify({ checkedAt: Date.now() }),
});

function bookingFixture() {
  const account = h.put("accounts", { email: "date-transfer@example.invalid", emailVerifiedAt: Date.now() });
  const unit = h.put("inventory_units", { name: "Camera", quantityOwned: 3, rmv2ItemId: "fixture-camera" });
  const listing = h.put("listings", {
    title: "Camera kit", active: true, depositAmount: 10,
    components: [{ inventoryUnitId: unit._id, qty: 1 }],
  });
  const booking = h.put("bookings", {
    accountId: account._id, guestEmail: account.email, status: "confirmed",
    pickupTime: "10:00", returnTime: "18:00",
    lineItems: [{ listingId: listing._id, title: listing.title, start, end: start + day, qty: 1, lineTotal: 50 }],
    subtotal: 50, total: 50, rmv2Revision: 7, rmv2DeliveredRevision: 7, rmv2SyncStatus: "delivered",
    cancellationPolicyStart: start,
  });
  const original = h.put("reservations", {
    bookingId: booking._id, inventoryUnitId: unit._id, listingId: listing._id,
    start, end: start + day, qty: 1, source: "site", status: "confirmed",
  });
  return { booking, original };
}

async function stage() {
  const fixture = bookingFixture();
  const result = await operations.reschedule.handler(ctx, {
    token: process.env.ADMIN_TOKEN, bookingId: fixture.booking._id, start: start + day,
    reason: "Agreed new collection date", expectedSnapshot: rentalControlsSnapshot(fixture.booking, []),
  });
  assert.equal(result.status, "pending");
  const operation = h.tables.get("rental_date_stock_transfers").find(row => row.operationId === result.operationId);
  const candidates = h.tables.get("reservations").filter(row => row.bookingId === fixture.booking._id && row.externalRef);
  assert.equal(candidates.length, 1, "The overlapping move holds only its additional interval");
  assert(candidates[0].start > fixture.original.start);
  assert.equal(candidates[0].status, "hold");
  return { ...fixture, operation, candidate: candidates[0] };
}

function fingerprint(windows) {
  return JSON.stringify(windows.map(({ itemId, start, end, quantity }) => [itemId, start, end, quantity]));
}

function installManager(fixture, { loseFirstCommit = false, capacityConflict = false, corruptPrepare = false } = {}) {
  const { booking, original, candidate, operation } = fixture;
  const phases = [];
  let immutablePayload;
  global.fetch = async (url, init) => {
    assert.equal(url, process.env.RMV2_WEBHOOK_URL, "The test intercepts the authenticated outbound HTTP call");
    assert.equal(init.headers["x-dbcinema-sync-token"], process.env.RMV2_WEBHOOK_SECRET);
    const envelope = JSON.parse(init.body);
    assert.deepEqual(Object.keys(envelope), ["booking"]);
    const { dateStockTransfer: transfer, ...payload } = envelope.booking;
    const { phase } = transfer;
    assert.equal(payload.id, booking._id);
    assert.equal(payload.revision, 8);
    assert.equal(transfer.operationId, operation.operationId);
    assert.deepEqual(transfer.oldWindows, operation.oldWindows);
    assert.deepEqual(transfer.newWindows, operation.newWindows);
    immutablePayload ??= payload;
    assert.deepEqual(payload, immutablePayload, "Every phase and replay must send the same frozen booking");
    assert.equal(booking.lineItems[0].start, start, "The website keeps the original dates until the exact commit response");
    assert.equal(original.status, "confirmed");
    assert.equal(candidate.status, "hold");
    phases.push(phase);
    if (loseFirstCommit && phase === "commit" && phases.filter(value => value === "commit").length === 1) {
      throw new Error("Synthetic response lost after commit could have been applied");
    }
    const base = { ok: true, version: 1, bookingId: booking._id, receivedRevision: 8, appliedRevision: phase === "commit" ? 8 : 7 };
    if (capacityConflict && phase === "prepare") {
      return Response.json({ ...base, outcome: "ignored", reason: "date_transfer_capacity_conflict" });
    }
    const state = { prepare: "prepared", commit: "committed", abort: "aborted" }[phase];
    const outcome = { prepare: "date_transfer_prepared", commit: loseFirstCommit ? "unchanged" : "applied", abort: "date_transfer_aborted" }[phase];
    return Response.json({
      ...base, outcome, dateStockTransferAcknowledgement: {
        version: 1, state, operationId: corruptPrepare && phase === "prepare" ? "other-operation" : operation.operationId,
        sourceRevision: 7, bookingRevision: 8,
        oldFingerprint: fingerprint(transfer.oldWindows), newFingerprint: fingerprint(transfer.newWindows),
      },
    });
  };
  return phases;
}

async function runWorker(fixture) {
  await operations.processDateStockTransfer.handler(ctx, { transferId: fixture.operation._id });
}

(async () => {
  const priorFetch = global.fetch;
  try {
    const success = await stage();
    const phases = installManager(success, { loseFirstCommit: true });
    const jobOffset = jobs.length;
    await queueRevenueEvidenceSync(ctx, success.booking._id);
    await queueRevenueEvidenceSync(ctx, success.booking._id);
    assert.equal(success.booking.rmv2RevenueEvidencePending, true);
    assert.equal(success.booking.rmv2Revision, 7, "New cash proof cannot disturb an in-flight stock transfer revision");
    await runWorker(success);
    assert.equal(success.operation.status, "prepared");
    await runWorker(success);
    assert.equal(success.operation.status, "commit_pending");
    await runWorker(success);
    assert.equal(success.operation.status, "commit_pending");
    assert.equal(success.candidate.status, "hold");
    assert.equal(success.booking.rmv2Revision, 7);
    assert(!jobs.slice(jobOffset).some(([, ref]) => ref === "notify.changeEmail"));
    await operations.resumeDateStockTransfer.handler(ctx, {
      token: process.env.ADMIN_TOKEN, bookingId: success.booking._id, operationId: success.operation.operationId,
    });
    await runWorker(success);
    await runWorker(success);
    assert.deepEqual(phases, ["prepare", "commit", "commit"]);
    assert.equal(success.operation.status, "committed");
    assert.equal(success.booking.lineItems[0].start, start + day);
    assert.equal(success.booking.rmv2DeliveredRevision, 8);
    assert.equal(success.booking.activeDateStockTransferId, undefined);
    assert.equal(success.booking.rmv2Revision, 9, "The deferred cash proof is delivered after the stock commit");
    assert.equal(success.booking.rmv2RevenueEvidencePending, undefined);
    assert.equal(success.booking.rmv2SyncStatus, "pending");
    assert.equal(success.original.status, "cancelled");
    assert.equal(success.candidate.status, "cancelled");
    assert.equal(jobs.slice(jobOffset).filter(([, ref]) => ref === "notify.changeEmail").length, 1);

    const blocked = await stage();
    const rejectedPhases = installManager(blocked, { capacityConflict: true });
    await queueRevenueEvidenceSync(ctx, blocked.booking._id);
    await runWorker(blocked);
    assert.deepEqual(rejectedPhases, ["prepare", "abort"]);
    assert.equal(blocked.operation.status, "aborted");
    assert.equal(blocked.candidate.status, "cancelled");
    assert.equal(blocked.original.status, "confirmed");
    assert.equal(blocked.booking.lineItems[0].start, start);
    assert.equal(blocked.booking.activeDateStockTransferId, undefined);
    assert.equal(blocked.booking.rmv2RevenueEvidencePending, undefined);
    assert.equal(blocked.booking.rmv2Revision, 8, "Aborting also delivers deferred financial proof");

    const changedHold = await stage();
    const changedHoldPhases = installManager(changedHold);
    await runWorker(changedHold);
    changedHold.candidate.qty += 1;
    await runWorker(changedHold);
    assert.deepEqual(changedHoldPhases, ["prepare", "abort"], "A modified provisional allocation cannot reach remote commit");
    assert.equal(changedHold.operation.status, "review");
    assert.equal(changedHold.candidate.status, "hold", "A modified local ledger is preserved for reconciliation");
    assert.equal(changedHold.original.status, "confirmed");
    assert.equal(changedHold.booking.lineItems[0].start, start);

    const badReceipt = await stage();
    const wrongPhases = installManager(badReceipt, { corruptPrepare: true });
    await runWorker(badReceipt);
    assert.deepEqual(wrongPhases, ["prepare"]);
    assert.equal(badReceipt.operation.status, "review");
    assert.equal(badReceipt.candidate.status, "hold");
    assert.equal(badReceipt.original.status, "confirmed");
    assert.equal(badReceipt.booking.activeDateStockTransferId, badReceipt.operation.operationId);

    const interrupted = await stage();
    interrupted.operation.attempts = 11;
    let unavailableAttempts = 0;
    global.fetch = async url => {
      assert.equal(url, process.env.RMV2_WEBHOOK_URL);
      unavailableAttempts++;
      throw new Error("Synthetic Manager outage");
    };
    await runWorker(interrupted);
    interrupted.operation.dueAt = Date.now();
    await runWorker(interrupted);
    assert.equal(unavailableAttempts, 1, "After the retry limit a scheduled recovery cannot keep calling Rental Manager");
    assert.equal(interrupted.original.status, "confirmed");
    assert.equal(interrupted.candidate.status, "hold");
    const resumedPhases = installManager(interrupted);
    await operations.resumeDateStockTransfer.handler(ctx, {
      token: process.env.ADMIN_TOKEN, bookingId: interrupted.booking._id, operationId: interrupted.operation.operationId,
    });
    await runWorker(interrupted);
    assert.deepEqual(resumedPhases, ["prepare"], "An admin can retry the same saved operation");
    assert.equal(interrupted.operation.status, "prepared");
    console.log("PASS real Website date transfer handlers: exact HTTP phases, old stock during lost acknowledgement, idempotent finalization, exact conflict abort, and mismatched receipt protection. Controlled HTTP, storage and scheduler.");
  } finally { global.fetch = priorFetch; }
})().catch(error => { console.error(error); process.exitCode = 1; });
