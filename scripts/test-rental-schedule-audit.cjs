const assert = require("node:assert/strict");
const h = require("./lib/rentalTestHarness.cjs");
Object.assign(process.env, {
  ADMIN_TOKEN: "fixture-admin",
  DBCINEMA_DATE_STOCK_TRANSFER_ENABLED: "false",
  SHARED_STOCK_AUTHORITY_READY: "enabled",
});
const operations = h.load("convex/rentalOperations.ts");
const { rentalControlsSnapshot } = h.load("convex/lib/rentalControlsSnapshot.ts");
const { recordRentalScheduleAudit } = h.load("convex/lib/rentalScheduleAudit.ts");
const day = 86400000;
const start = (Math.floor(Date.now() / day) + 10) * day;
const jobs = [];
const ctx = { db: h.db, scheduler: { runAfter: async (...args) => jobs.push(args) } };
h.putFreshSharedStock();

function fixture() {
  const account = h.put("accounts", { email: "schedule@example.invalid", emailVerifiedAt: Date.now() });
  const unit = h.put("inventory_units", { name: "Camera", quantityOwned: 3, rmv2ItemId: "fixture-camera" });
  const listing = h.put("listings", { title: "Camera kit", active: true, depositAmount: 10,
    components: [{ inventoryUnitId: unit._id, qty: 1 }] });
  const booking = h.put("bookings", { accountId: account._id, guestEmail: account.email,
    status: "confirmed", pickupTime: "10:00", returnTime: "18:00",
    lineItems: [{ listingId: listing._id, title: listing.title, start, end: start + day, qty: 1, lineTotal: 50 }],
    subtotal: 50, total: 50, cancellationPolicyStart: start });
  h.put("reservations", { bookingId: booking._id, inventoryUnitId: unit._id, listingId: listing._id,
    start, end: start + day, qty: 1, source: "site", status: "confirmed" });
  return booking;
}
(async () => {
  const booking = fixture();
  const audits = () => (h.tables.get("rental_schedule_audits") ?? []).filter(a => a.bookingId === booking._id);
  const pickup = { token: process.env.ADMIN_TOKEN, bookingId: booking._id, requestId: "fixture-pickup-0001",
    lineIndex: 0, pickupTime: "11:00", expectedSnapshot: rentalControlsSnapshot(booking), reason: "Agreed pickup time" };
  await operations.changePickupTime.handler(ctx, pickup);
  assert.equal(audits().length, 1);
  assert.equal(audits()[0].kind, "pickup");
  assert.equal(audits()[0].actor, "admin_shared_credential");
  assert.equal(audits()[0].requestId, pickup.requestId);
  assert.equal(audits()[0].previous[0].pickupTime, "10:00");
  assert.equal(audits()[0].next[0].pickupTime, "11:00");
  assert.equal(audits()[0].next[0].returnTime, "18:00");
  await operations.changePickupTime.handler(ctx, pickup);
  assert.equal(audits().length, 1, "Retries must not duplicate audit records");
  const returned = { token: process.env.ADMIN_TOKEN, bookingId: booking._id, requestId: "fixture-return-0001",
    lineIndexes: [0], kind: "return", time: "19:00", expectedSnapshot: rentalControlsSnapshot(booking), reason: "Agreed return time" };
  await operations.changeHandoverTimes.handler(ctx, returned);
  assert.equal(audits().length, 2);
  assert.equal(audits()[1].kind, "return");
  assert.equal(audits()[1].previous[0].returnTime, "18:00");
  assert.equal(audits()[1].next[0].returnTime, "19:00");
  assert.equal(audits()[1].next[0].pickupTime, "11:00");
  await operations.changeHandoverTimes.handler(ctx, returned);
  await assert.rejects(() => operations.changeHandoverTimes.handler(ctx, {
    ...returned, requestId: "fixture-return-0002", time: "20:00",
  }), /changed/i);
  assert.equal(audits().length, 2, "Rejected changes must not be recorded as completed");
  const listingId = booking.lineItems[0].listingId;
  const duplicateLines = [
    { listingId, lineInstanceId: "line-first", qty: 1, start, end: start + day },
    { listingId, lineInstanceId: "line-second", qty: 2, start, end: start + day },
  ];
  const movedLines = [duplicateLines[0], { ...duplicateLines[1], end: start + 2 * day }];
  await recordRentalScheduleAudit(ctx, { bookingId: booking._id, actor: { actor: "admin_shared_credential" }, kind: "dates", previous: duplicateLines, next: movedLines });
  assert.deepEqual(audits()[2].previous, duplicateLines, "Audit retains each same-listing line and its quantity");
  assert.deepEqual(audits()[2].next, movedLines, "Audit identifies the exact line whose dates moved");
  assert.equal(audits()[0].previous[0].lineInstanceId, undefined, "Legacy snapshots remain valid without a line identifier");
  assert.equal(audits()[0].previous[0].qty, 1, "Existing lines with known quantities include them");
  const legacyLine = { listingId, start, end: start + day };
  await recordRentalScheduleAudit(ctx, { bookingId: booking._id, actor: { actor: "unknown_legacy" }, kind: "dates", previous: [legacyLine], next: [legacyLine] });
  assert.deepEqual(audits()[3].previous, [legacyLine], "Legacy lines without identity or quantity retain their original shape");
  console.log("PASS schedule audit records clocks, actors and request IDs once per committed change; same-listing line identities, quantities and legacy snapshots remain distinguishable");
})().catch(error => { console.error(error); process.exitCode = 1; });
