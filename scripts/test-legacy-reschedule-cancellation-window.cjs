const assert = require("node:assert/strict");
const { load, db, put, setMock, tables } = require("./lib/rentalTestHarness.cjs");

setMock("./lib/swapStockFence", { assertSwapStockReconciled: async () => {} });
class FixtureUnavailableError extends Error {}
let inventoryFailure;
let stagedTransferArgs;
let stagedTransferFailure;
setMock("./rentalOperations", {
  dateStockTransferRolloutConfigured: () => process.env.DBCINEMA_DATE_STOCK_TRANSFER_ENABLED === "true",
  stageDateStockTransfer: async (_ctx, args) => {
    if (stagedTransferFailure) throw stagedTransferFailure;
    stagedTransferArgs = args;
    return { status: "pending", operationId: "pending-date-move" };
  },
});
setMock("./lib/rentalInventory", { RentalInventoryUnavailableError: FixtureUnavailableError, assertRentalInventory: async () => { if (inventoryFailure) throw inventoryFailure; } });
setMock("./lib/rentalAllocation", { ...load("convex/lib/rentalAllocation.ts"), assertRentalAllocation: async () => "legacy" });
setMock("./pickupSecurity", { schedulePickupHold: async () => {} });
setMock("./lib/rentalExposure", { assertRenterExposure: async () => {} });
setMock("./lib/rentalChat", { postRentalMessage: async (_ctx, message) => put("messages", { ...message, at: Date.now() })._id });
setMock("./lib/rmv2SyncQueue", { queueRmv2Sync: async () => {} });

const changes = load("convex/changes.ts");
const { bookingCancelKind, londonStartOfDay } = load("src/lib/cancellationPolicy.ts");
const day = 86400000;
const originalStart = Date.UTC(2030, 0, 4);
const originalEnd = originalStart + day;
const requestedStart = Date.UTC(2030, 0, 20);
const requestedEnd = requestedStart + day;
const account = put("accounts", { email: "legacy-reschedule@example.invalid" });
const unit = put("inventory_units", { name: "Camera unit", quantityOwned: 1 });
const listing = put("listings", { title: "Camera", depositAmount: 100, components: [{ inventoryUnitId: unit._id, qty: 1 }] });
const booking = put("bookings", {
  accountId: account._id,
  guestEmail: account.email,
  status: "confirmed",
  pickupTime: "10:00",
  cancellationPolicyStart: originalStart,
  agreementDocs: [{ kind: "cancellation", version: "2026-11-v26" }],
  lineItems: [{ listingId: listing._id, title: listing.title, start: originalStart, end: originalEnd, qty: 1, lineTotal: 100 }],
});
const request = put("booking_change_requests", {
  bookingId: booking._id,
  accountId: account._id,
  type: "reschedule",
  status: "pending",
  requestedStart,
  requestedEnd,
});
const jobs = [];
const ctx = { db, scheduler: { runAfter: async (...args) => jobs.push(args) } };

(async () => {
  process.env.SHARED_STOCK_RELEASE_WRITE_FENCE_EXPERIMENTAL = "true";
  const fence = put("shared_stock_release_write_fence", { key: "shared-stock", state: "locked", generation: 1, updatedAt: 1 });
  const stockState = put("rmv2_sync_state", { key: "shared-stock-v1", status: "ok", lastSyncedAt: Date.now(), cursor: JSON.stringify({ checkedAt: Date.now() }) });
  const policyCheckAt = Date.UTC(2030, 0, 1);
  assert.equal(bookingCancelKind(booking, policyCheckAt), "store_credit", "Before approval, cancellation timing follows the originally agreed rental date");

  await assert.rejects(changes._applyReschedule.handler(ctx, { requestId: request._id }), /recovery is in progress/);
  assert.equal(request.status, "pending");
  assert.equal(booking.lineItems[0].start, originalStart);
  fence.state = "open";
  stockState.lastSyncedAt = Date.now() - 360000;stockState.cursor = JSON.stringify({ checkedAt: stockState.lastSyncedAt });
  await assert.rejects(changes._applyReschedule.handler(ctx, { requestId: request._id }), /fresh check/, "legacy approval cannot move stock on a stale snapshot");
  assert.equal(request.status, "pending");assert.equal(booking.lineItems[0].start, originalStart);
  stockState.lastSyncedAt = Date.now();stockState.cursor = JSON.stringify({ checkedAt: stockState.lastSyncedAt });
  const unresolved = put("reservations", { bookingId: booking._id, source: "site", status: "hold", extensionRequestId: "booking_change_requests-orphan" });
  await assert.rejects(changes._applyReschedule.handler(ctx, { requestId: request._id }), /stock hold/);
  assert.equal(unresolved.status, "hold");assert.equal(request.status, "pending");assert.equal(booking.lineItems[0].start, originalStart);
  await db.patch(unresolved._id, { status: "confirmed" });
  await assert.rejects(changes._applyReschedule.handler(ctx, { requestId: request._id }), /unresolved inventory reference/);
  assert.equal(unresolved.status, "confirmed");await db.patch(unresolved._id, { status: "cancelled" });
  const extension = put("booking_change_requests", { bookingId: booking._id, accountId: account._id, type: "extend", status: "pending" });
  assert.deepEqual(await changes._decline.handler(ctx, { requestId: extension._id }), { ok: false });
  assert.equal(extension.status, "pending", "legacy reschedule decline cannot bypass extension settlement");
  const replacementOwner = put("accounts", { email: "new-owner@example.invalid" });
  booking.accountId = replacementOwner._id;
  await assert.rejects(changes._applyReschedule.handler(ctx, { requestId: request._id }), /ownership changed/);
  await assert.rejects(changes._decline.handler(ctx, { requestId: request._id }), /ownership changed/);
  assert.equal(request.status, "pending");assert.equal(booking.lineItems[0].start, originalStart);
  booking.accountId = account._id;
  request.requestedEnd = requestedEnd + day;
  await assert.rejects(changes._applyReschedule.handler(ctx, { requestId: request._id }), /item periods or rental duration/);
  assert.equal(request.status, "pending");assert.equal(booking.lineItems[0].end, originalEnd);
  request.requestedEnd = requestedEnd;
  booking.lineItems.push({ ...booking.lineItems[0], start: originalStart + day, end: originalEnd + day });
  await assert.rejects(changes._applyReschedule.handler(ctx, { requestId: request._id }), /item periods or rental duration/);
  assert.equal(request.status, "pending");assert.equal(booking.lineItems[1].start, originalStart + day);
  booking.lineItems.pop();
  const result = await changes._applyReschedule.handler(ctx, { requestId: request._id });
  const { rentalItemDateFingerprint } = load("convex/lib/rentalEmailQueue.ts");
  assert.deepEqual(jobs.find(([,ref]) => ref === "notify.changeEmail")[2], {
    bookingId: booking._id, kind: "rescheduled", detail: "2030-01-20 → 2030-01-21",
    expectedAccountId: account._id, rescheduleDates: rentalItemDateFingerprint(booking),
    rescheduleMessageId: (await db.query("messages").withIndex("by_booking_at", q=>q.eq("bookingId", booking._id)).order("desc").take(1))[0]._id,
  });

  assert.deepEqual(result, { ok: true });
  assert.equal(booking.lineItems[0].start, requestedStart, "The manually approved legacy request moves the rental dates");
  assert.equal(booking.cancellationPolicyStart, requestedStart, "The legacy apply path moves the cancellation-policy anchor with the approved rental");
  assert.equal(bookingCancelKind(booking, policyCheckAt), "full_refund", "Cancellation eligibility now follows the renter's approved rescheduled start");
  assert.equal(request.status, "applied");
  assert.deepEqual(await changes._applyReschedule.handler(ctx, { requestId: request._id }), { ok: false, reason: "gone" });
  const verifiedAt = Date.now() - 1000;
  const lateStart = Math.ceil((verifiedAt + 91 * day) / day) * day;
  Object.assign(booking, { verificationProvider: "didit", idVerificationSource: "didit", idVerifyStatus: "verified", idVerifiedAt: verifiedAt, verificationChecks: { identity: "approved", selfie: "approved", address: "approved" } });
  const lateRequest = put("booking_change_requests", { bookingId: booking._id, accountId: account._id, type: "reschedule", status: "pending", requestedStart: lateStart, requestedEnd: lateStart + day });
  await assert.rejects(changes._applyReschedule.handler(ctx, { requestId: lateRequest._id }), /verification expires/i, "legacy approval must not move pickup beyond the 90-day verification window");
  assert.equal(lateRequest.status, "pending");
  assert.equal(booking.lineItems[0].start, requestedStart, "rejected date change leaves the rental unchanged");
  const assignedUnit = put("inventory_units", { name: "Assigned replacement", quantityOwned: 1 });
  const allocatedBooking = put("bookings", {
    accountId: account._id, guestEmail: account.email, status: "confirmed", pickupTime: "10:00",
    lineItems: [{ listingId: listing._id, title: listing.title, start: originalStart, end: originalEnd, qty: 1, lineTotal: 100,
      physicalAllocation: { version: "component-allocation-v1", id: "allocated-camera", replacementValuePence: 10000, components: [{ inventoryUnitId: assignedUnit._id, qty: 1 }] } }],
  });
  const allocatedRequest = put("booking_change_requests", { bookingId: allocatedBooking._id, accountId: account._id, type: "reschedule", status: "pending", requestedStart, requestedEnd });
  await changes._applyReschedule.handler(ctx, { requestId: allocatedRequest._id });
  const movedReservations = tables.get("reservations").filter(row => row.bookingId === allocatedBooking._id && row.status === "confirmed");
  assert.deepEqual(movedReservations.map(row => row.inventoryUnitId), [assignedUnit._id], "reschedule retains the booked physical allocation instead of substituting current catalogue components");
  const past = Math.floor(Date.now() / day) * day - 3 * day;
  const pastRequest = put("booking_change_requests", { bookingId: allocatedBooking._id, accountId: account._id, type: "reschedule", status: "pending", requestedStart: past, requestedEnd: past + day });
  await assert.rejects(changes._applyReschedule.handler(ctx, { requestId: pastRequest._id }), /future start date/i, "an old Telegram approval cannot move a confirmed rental into the past");
  assert.equal(pastRequest.status, "pending");
  assert.equal(allocatedBooking.lineItems[0].start, requestedStart, "a past request leaves dates and stock untouched");
  const today = londonStartOfDay(Date.now());
  allocatedBooking.pickupTime = undefined;
  allocatedBooking.lineItems[0].pickupTime = undefined;
  const todayRequest = put("booking_change_requests", { bookingId: allocatedBooking._id, accountId: account._id, type: "reschedule", status: "pending", requestedStart: today, requestedEnd: today + day });
  await assert.rejects(changes._applyReschedule.handler(ctx, { requestId: todayRequest._id }), /future pickup time/i, "same-day changes require a future specified pickup");
  assert.equal(todayRequest.status, "pending");
  assert.equal(allocatedBooking.lineItems[0].start, requestedStart);
  const retryRequest = put("booking_change_requests", { bookingId: allocatedBooking._id, accountId: account._id, type: "reschedule", status: "pending", requestedStart: requestedStart + 5 * day, requestedEnd: requestedEnd + 5 * day });
  inventoryFailure = new Error("Inventory service unavailable");
  await assert.rejects(changes._applyReschedule.handler(ctx, { requestId: retryRequest._id }), /Inventory service unavailable/, "operational inventory failures must not be described as unavailable equipment");
  assert.equal(retryRequest.status, "pending", "a transient check failure cannot decline the renter's request");
  inventoryFailure = new FixtureUnavailableError("Equipment is unavailable");
  assert.deepEqual(await changes._applyReschedule.handler(ctx, { requestId: retryRequest._id }), { ok: false, reason: "unavailable" });
  assert.equal(retryRequest.status, "declined", "a confirmed inventory conflict still declines the request");
  inventoryFailure = undefined;

  const pendingRequest = put("booking_change_requests", {
    bookingId: allocatedBooking._id, accountId: account._id, type: "reschedule", status: "pending",
    requestedStart: requestedStart + 5 * day, requestedEnd: requestedEnd + 5 * day,
  });
  process.env.DBCINEMA_DATE_STOCK_TRANSFER_ENABLED = "true";
  stagedTransferFailure = new Error("Rental Manager is unavailable");
  await assert.rejects(changes._applyReschedule.handler(ctx, { requestId: pendingRequest._id }), /Manager is unavailable/);
  assert.equal(allocatedBooking.lineItems[0].start, requestedStart, "Flagged legacy approval never falls back to a local move");
  stagedTransferFailure = undefined;
  assert.deepEqual(await changes._applyReschedule.handler(ctx, { requestId: pendingRequest._id }), { ok: false, status: "pending", operationId: "pending-date-move" });
  assert.equal(stagedTransferArgs.legacyRequestId, pendingRequest._id);
  assert.equal(stagedTransferArgs.lines[0].start, pendingRequest.requestedStart);
  assert.equal(stagedTransferArgs.allocationMode, "legacy");
  assert.equal(pendingRequest.status, "pending");
  assert.equal(allocatedBooking.lineItems[0].start, requestedStart);
  allocatedBooking.activeDateStockTransferId = "pending-date-move";
  const transfer = put("rental_date_stock_transfers", {
    operationId: "pending-date-move", bookingId: allocatedBooking._id, legacyRequestId: pendingRequest._id, status: "pending_prepare",
  });
  delete process.env.DBCINEMA_DATE_STOCK_TRANSFER_ENABLED;
  assert.deepEqual(await changes._applyReschedule.handler(ctx, { requestId: pendingRequest._id }), { ok: false, status: "pending" });
  transfer.status = "review";
  assert.deepEqual(await changes._applyReschedule.handler(ctx, { requestId: pendingRequest._id }), { ok: false, status: "review" });
  const competingRequest = put("booking_change_requests", {
    bookingId: allocatedBooking._id, accountId: account._id, type: "reschedule", status: "pending",
    requestedStart: pendingRequest.requestedStart + day, requestedEnd: pendingRequest.requestedEnd + day,
  });
  await assert.rejects(changes._applyReschedule.handler(ctx, { requestId: competingRequest._id }), /date change is still syncing stock/);
  assert.equal(competingRequest.status, "pending");
  await assert.rejects(changes._decline.handler(ctx, { requestId: pendingRequest._id }), /date change is still syncing stock/);
  assert.equal(pendingRequest.status, "pending", "A competing legacy decline cannot change an operation with stock in flight");

  const priorFetch = global.fetch;
  const priorTelegram = process.env.TELEGRAM_BOT_TOKEN;
  const messages = [];
  process.env.TELEGRAM_BOT_TOKEN = "fixture-token";
  global.fetch = async (url, init) => {
    assert.match(url, /^https:\/\/api\.telegram\.org\/botfixture-token\//);
    messages.push(JSON.parse(init.body));
    return { ok: true };
  };
  try {
    const resolveArgs = { requestId: pendingRequest._id, action: "approve", callbackQueryId: "fixture-callback" };
    const runQuery = async () => ({ status: "pending", type: "reschedule" });
    for (const [transferStatus, expected] of [["pending", "Stock check in progress"], ["review", "Review this date change in the admin panel"], ["needs_review", "Review this date change in the admin panel"], ["applied", "Rescheduled ✓"], ["committed", "Rescheduled ✓"]]) {
      await changes.resolveChange.handler({
        runQuery, runMutation: async () => ({ ok: transferStatus === "committed", status: transferStatus }),
      }, resolveArgs);
      assert.equal(messages.at(-1).text, expected);
    }
    await changes.resolveChange.handler({
      runQuery, runMutation: async () => { throw Error("Stock coordinator temporarily unavailable"); },
    }, resolveArgs);
    assert.equal(messages.at(-1).text, "Review this date change in the admin panel");
  } finally {
    global.fetch = priorFetch;
    if (priorTelegram === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = priorTelegram;
  }
  const actualNow = Date.now;
  try {
    Date.now = () => Date.UTC(2029, 0, 1, 10, 15);
    stockState.lastSyncedAt = Date.now();
    stockState.cursor = JSON.stringify({ checkedAt: Date.now() });
    const exactBooking = put("bookings", {
      accountId: account._id, guestEmail: account.email, status: "confirmed", pickupTime: "10:30", returnTime: "17:30",
      lineItems: [{ listingId: listing._id, title: listing.title, start: originalStart, end: originalEnd, qty: 1, lineTotal: 100 }],
    });
    const moveToday = put("booking_change_requests", { bookingId: exactBooking._id, accountId: account._id, type: "reschedule", status: "pending", requestedStart: londonStartOfDay(Date.now()), requestedEnd: londonStartOfDay(Date.now()) + day });
    await changes._applyReschedule.handler(ctx, { requestId: moveToday._id });
    assert.equal(moveToday.status, "applied", "A future same-day pickup on the half-hour can be rescheduled");
    assert.equal(exactBooking.lineItems[0].pickupTime, "10:30");
  } finally { Date.now = actualNow; }
  console.log("PASS legacy Telegram reschedule: approved date changes also move the cancellation window anchor.");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
