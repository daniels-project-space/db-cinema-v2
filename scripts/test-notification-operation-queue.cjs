const assert = require("node:assert/strict");
const { load } = require("./lib/rentalTestHarness.cjs");
const { runNotificationOperation, reserveNotificationOperation } = load("src/lib/notificationOperationQueue.ts");

(async () => {
  let finishUnsubscribe, remounted = false;
  const oldInstance = runNotificationOperation(() => new Promise(resolve => { finishUnsubscribe = resolve; }));
  await Promise.resolve();
  const newInstance = runNotificationOperation(async () => { remounted = true; });
  await Promise.resolve();
  assert.equal(remounted, false, "A remounted bell waits for the previous bell's pending unsubscribe");
  finishUnsubscribe();
  await Promise.all([oldInstance, newInstance]);
  assert.equal(remounted, true);
  const held = reserveNotificationOperation();
  await held.previous;
  let nextRan = false;
  const next = runNotificationOperation(async () => { nextRan = true; });
  await Promise.resolve();
  assert.equal(nextRan, false);
  held.release();
  await next;
  assert.equal(nextRan, true);
  await assert.rejects(runNotificationOperation(async () => { throw new Error("synthetic failure"); }), /synthetic failure/);
  await runNotificationOperation(async () => { nextRan = true; });
  console.log("PASS notification operation queue: remount, permission reservation and failure recovery serialize across instances.");
})().catch(error => { console.error(error); process.exitCode = 1; });
