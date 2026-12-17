const assert = require("node:assert/strict");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");
process.env.SHARED_STOCK_RELEASE_WRITE_FENCE_EXPERIMENTAL = "true";
const admin = load("convex/marketingAdmin.ts");
const { currentAdminNotification } = load("convex/adminNotifications.ts");
const originalNow = Date.now;
let now = originalNow();
Date.now = () => now;
const ctx = { db, scheduler: { runAfter: async () => {} } };
const fence = put("shared_stock_release_write_fence", { key: "shared-stock", state: "locked", generation: 1 });
const listing = put("listings", { title: "Camera", active: true, hyggloProductId: 101, marketingOnly: false, marketingOnlySource: "rental_manager", marketingOnlyUpdatedAt: 10 });
const requestId = "00000000-0000-4000-8000-000000000001";
const changes = [{ listingId: listing._id, marketingOnly: true, expectedUpdatedAt: 10 }];
const results = [{ productId: 101, marketingOnly: true, mode: "manual", updatedAt: 11 }];
const worker = {
  runQuery: async (ref, args) => admin[ref.split(".")[1]].handler(ctx, args),
  runMutation: async (ref, args) => admin[ref.split(".")[1]].handler(ctx, args),
};

(async () => {
  const operation = await admin.prepareSave.handler(ctx, { requestId, changes });
  await assert.rejects(admin.checkpointManagerReceipt.handler(ctx, { requestId, results: [{ ...results[0], marketingOnly: false }] }), /does not match/);
  await admin.checkpointManagerReceipt.handler(ctx, { requestId, results });
  await admin.checkpointManagerReceipt.handler(ctx, { requestId, results });
  await assert.rejects(admin.checkpointManagerReceipt.handler(ctx, { requestId, results: [{ ...results[0], updatedAt: 12 }] }), /receipt changed/);
  await assert.rejects(admin.finishSave.handler(ctx, { requestId, results }), /recovery is in progress/);
  assert.equal(listing.marketingOnly, false);
  await admin.recoverManagerReceipts.handler(worker, {});
  assert.equal(operation.recoveryAttempts, 1);
  assert.equal(listing.marketingOnly, false);
  const nextDue = operation.recoveryDueAt;
  await admin.finishReceiptRecovery.handler(ctx, { requestId, generation: 0, failed: false });
  assert.equal(operation.recoveryDueAt, nextDue, "A stale worker cannot clear the active retry");
  fence.state = "open";
  now = nextDue;
  await admin.recoverManagerReceipts.handler(worker, {});
  assert.equal(listing.marketingOnly, true);
  assert.equal(operation.state, "complete");
  assert.equal(operation.recoveryDueAt, undefined);
  await admin.recoverManagerReceipts.handler(worker, {});
  assert.equal(operation.saved, 1, "Recovery replay does not repeat the save");
  const prepareRecovery = async (requestId, productId) => {
    const row = put("listings", { title: `Camera ${productId}`, active: true, hyggloProductId: productId, marketingOnly: false, marketingOnlySource: "rental_manager", marketingOnlyUpdatedAt: 10 });
    const newChanges = [{ listingId: row._id, marketingOnly: true, expectedUpdatedAt: 10 }];
    const newResults = [{ productId, marketingOnly: true, mode: "manual", updatedAt: 11 }];
    const newOperation = await admin.prepareSave.handler(ctx, { requestId, changes: newChanges });
    await admin.checkpointManagerReceipt.handler(ctx, { requestId, results: newResults });
    return { row, newOperation };
  };
  const claimFailureId = "00000000-0000-4000-8000-000000000002", claimNextId = "00000000-0000-4000-8000-000000000003";
  const claimFailure = await prepareRecovery(claimFailureId, 102), claimNext = await prepareRecovery(claimNextId, 103);
  const claimWorker = { ...worker, runMutation: async (ref, args) => {
    if (ref === "marketingAdmin.claimReceiptRecovery" && args.requestId === claimFailureId) throw Error("Transient claim error");
    return worker.runMutation(ref, args);
  } };
  await admin.recoverManagerReceipts.handler(claimWorker, {});
  assert.equal(claimFailure.row.marketingOnly, false);
  assert.equal(claimNext.row.marketingOnly, true, "A failed claim cannot starve the next receipt");
  const completionFailureId = "00000000-0000-4000-8000-000000000004", completionNextId = "00000000-0000-4000-8000-000000000005";
  const completionFailure = await prepareRecovery(completionFailureId, 104), completionNext = await prepareRecovery(completionNextId, 105);
  const completionWorker = { ...worker, runMutation: async (ref, args) => {
    if (args.requestId === completionFailureId && (ref === "marketingAdmin.finishSave" || ref === "marketingAdmin.finishReceiptRecovery")) throw Error("Transient completion error");
    return worker.runMutation(ref, args);
  } };
  await admin.recoverManagerReceipts.handler(completionWorker, {});
  assert.equal(completionFailure.row.marketingOnly, false);
  assert.equal(completionNext.row.marketingOnly, true, "A failed completion cannot starve the next receipt");
  assert.ok(completionFailure.newOperation.recoveryDueAt > now, "The abandoned lease becomes eligible again");
  now = completionFailure.newOperation.recoveryDueAt;
  await admin.recoverManagerReceipts.handler(worker, {});
  assert.equal(completionFailure.row.marketingOnly, true, "Recovery resumes after the lease expires");
  const priorFetch = global.fetch, priorUrl = process.env.RMV2_WEBHOOK_URL, priorSecret = process.env.RMV2_MARKETING_WRITE_SECRET;
  process.env.RMV2_WEBHOOK_URL = "https://fixture-manager.convex.site/dbcinema/booking-sync";
  process.env.RMV2_MARKETING_WRITE_SECRET = "synthetic-secret";
  const calls = [], receipts = new Map();
  let dropSecond = true;
  global.fetch = async (_url, options) => {
    const body = JSON.parse(options.body);
    calls.push(body);
    const previous = receipts.get(body.requestId);
    if (previous) assert.deepEqual(body, previous.body, "A replay must use the identical chunk request and payload");
    else receipts.set(body.requestId, { body, response: { protocolVersion: 1, status: "success", requestId: body.requestId, results: body.changes.map(change => ({ productId: change.productId, marketingOnly: change.marketingOnly, mode: "manual", updatedAt: change.expectedUpdatedAt + 1 })) } });
    if (calls.length === 2 && dropSecond) { dropSecond = false; throw Error("Provider accepted the chunk but the response was lost"); }
    return { ok: true, json: async () => receipts.get(body.requestId).response };
  };
  try {
    const batchId = "00000000-0000-4000-8000-000000000006";
    const batch = Array.from({ length: 51 }, (_, index) => put("listings", { title: `Batch ${index}`, active: true, hyggloProductId: 1000 + index, marketingOnly: false, marketingOnlySource: "rental_manager", marketingOnlyUpdatedAt: 10 }));
    const batchChanges = batch.map(row => ({ listingId: row._id, marketingOnly: true, expectedUpdatedAt: 10 }));
    const foreground = { runMutation: async (ref, args) => ref === "adminAuth.assertAdminInternal" ? true : worker.runMutation(ref, args) };
    await assert.rejects(admin.saveThroughManager.handler(foreground, { token: "authorized-fixture", requestId: batchId, changes: batchChanges }), /response was lost/);
    assert(batch.every(row => !row.marketingOnly), "A partial manager response cannot update website listings");
    const batchOperation = (await db.query("marketing_save_operations").withIndex("by_request", q => q.eq("requestId", batchId)).unique());
    assert.equal(batchOperation.managerReceipt, undefined);
    now = batchOperation.recoveryDueAt;
    await admin.recoverManagerReceipts.handler(worker, {});
    assert.equal(batchOperation.state, "complete");
    assert(batch.every(row => row.marketingOnly), "The durable recovery applies the entire batch after all receipts");
    assert.deepEqual(calls.map(body => body.changes.length), [50, 1, 50, 1]);
    assert.deepEqual(calls[0], calls[2]);
    assert.deepEqual(calls[1], calls[3]);
  } finally {
    global.fetch = priorFetch;
    if (priorUrl === undefined) delete process.env.RMV2_WEBHOOK_URL; else process.env.RMV2_WEBHOOK_URL = priorUrl;
    if (priorSecret === undefined) delete process.env.RMV2_MARKETING_WRITE_SECRET; else process.env.RMV2_MARKETING_WRITE_SECRET = priorSecret;
  }
  const raceId = "00000000-0000-4000-8000-000000000007";
  const raceListing = put("listings", { title: "Race camera", active: true, hyggloProductId: 2000, marketingOnly: false, marketingOnlySource: "rental_manager", marketingOnlyUpdatedAt: 10 });
  const raceResults = [{ productId: 2000, marketingOnly: true, mode: "manual", updatedAt: 11 }];
  const race = await admin.prepareSave.handler(ctx, { requestId: raceId, changes: [{ listingId: raceListing._id, marketingOnly: true, expectedUpdatedAt: 10 }] });
  now = race.recoveryDueAt;
  const raceClaim = await admin.claimReceiptRecovery.handler(ctx, { requestId: raceId });
  const leaseDue = race.recoveryDueAt;
  await admin.checkpointManagerReceipt.handler(ctx, { requestId: raceId, results: raceResults });
  assert.equal(race.recoveryGeneration, raceClaim.generation, "Foreground checkpoint preserves the worker generation");
  assert.equal(race.recoveryDueAt, leaseDue, "Foreground checkpoint does not steal a worker lease");
  await admin.finishSave.handler(ctx, { requestId: raceId, results: raceResults });
  await admin.finishReceiptRecovery.handler(ctx, { requestId: raceId, generation: raceClaim.generation, failed: true });
  assert.equal(race.state, "complete");
  assert.equal(race.recoveryDueAt, undefined, "A late worker failure cannot revive a completed save");
  const terminal = put("marketing_save_operations", { requestId: "terminal", state: "pending", changes: [{ listingId: listing._id, productId: 101, marketingOnly: true, expectedUpdatedAt: 10 }], managerReceipt: results, recoveryDueAt: now, recoveryAttempts: 11, recoveryGeneration: 0 });
  fence.state = "locked";
  await admin.recoverManagerReceipts.handler(worker, {});
  assert.equal(terminal.recoveryDueAt, undefined, "Permanent failures stop retrying after the bounded limit");
  assert.equal(terminal.recoveryError, "Manager receipt needs review.");
  const alert=(await db.query("admin_notifications").collect()).find(row=>row.eventKey===`marketing-receipt-recovery:${terminal._id}`);
  assert.match((await currentAdminNotification(ctx,alert)).body,/saved listing changes/);
  assert.equal(await currentAdminNotification(ctx,{...alert,bookingId:"bookings-unrelated"}),null);
  fence.state = "open";
  await admin.finishSave.handler(ctx,{requestId:terminal.requestId,results});
  assert.equal(await currentAdminNotification(ctx,alert),null,'Applying the matching receipt clears the recovery warning');
  assert(await db.get(alert._id));
  console.log("PASS durable manager marketing receipts retry after a stock lock without a second provider call.");
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { Date.now = originalNow; });
