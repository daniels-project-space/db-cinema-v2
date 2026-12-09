const assert = require("node:assert/strict");
const { load, db, put, tables, putFreshSharedStock } = require("./lib/rentalTestHarness.cjs");

process.env.ADMIN_TOKEN = "fixture-rental-date-admin";
const operations = load("convex/rentalOperations.ts");
const requests = load("convex/rentalRequests.ts");
const jobs = [];
const ctx = {
  db,
  scheduler: { runAfter: async (...args) => jobs.push(args), runAt: async (...args) => jobs.push(args) },
  runQuery: async (reference, args) => {
    if (reference === "rentalOperations.renterReschedulePreview") return operations.renterReschedulePreview.handler(ctx, args);
    if (reference === "rentalOperations.previewReschedule") return operations.previewReschedule.handler(ctx, args);
    throw Error(`Unexpected query ${reference}`);
  },
};

const account = put("accounts", { email: "date-change-renter@example.invalid" });
const otherAccount = put("accounts", { email: "other-renter@example.invalid" });
put("sessions", { token: "renter-date-session", accountId: account._id, expiresAt: Date.now() + 600000 });
const unit = put("inventory_units", { name: "Sony camera", quantityOwned: 1 });
const listing = put("listings", {
  title: "Sony FX3 camera",
  active: true,
  depositAmount: 3000,
  components: [{ inventoryUnitId: unit._id, qty: 1 }],
  unavailableDates: [],
});
const day = 86400000;
const originalStart = Math.floor(Date.now() / day) * day + 3 * day;
const requestedStart = originalStart + 4 * day;
const booking = put("bookings", {
  accountId: account._id,
  guestEmail: account.email,
  status: "confirmed",
  total: 75,
  paidConfirmedAt: Date.now() - 1000,
  verificationProvider: "didit",
  idVerifyStatus: "verified",
  idVerificationSource: "didit",
  idVerifiedAt: Date.now() - 1000,
  pickupTime: "10:00",
  returnTime: "12:00",
  verificationExpiresAt: Date.now() + 89 * day,
  verificationChecks: { identity: "approved", selfie: "approved", address: "approved" },
  lineItems: [{ lineInstanceId: '00000000-0000-4000-8000-000000000001', listingId: listing._id, title: listing.title, qty: 1, start: originalStart, end: originalStart + day, lineTotal: 75 }],
});
const originalReservation = put("reservations", {
  inventoryUnitId: unit._id,
  listingId: listing._id,
  lineInstanceId: booking.lineItems[0].lineInstanceId,
  bookingId: booking._id,
  start: originalStart,
  end: originalStart + day,
  qty: 1,
  source: "site",
  status: "confirmed",
});

(async () => {
  putFreshSharedStock();
  const preview = await operations.renterReschedulePreview.handler(ctx, {
    token: "renter-date-session",
    bookingId: booking._id,
    start: requestedStart,
    reason: "Please move the booking dates.",
  });
  assert.equal(preview.ok, true, "renter preview confirms current shared stock before request submission");

  const submission = {
    token: "renter-date-session",
    bookingId: booking._id,
    requestId: "renter-date-change-0001",
    kind: "dates",
    detail: "Please move the booking dates.",
    proposedStart: requestedStart,
  };
  const reviewedSubmission = { ...submission, displayedDatePreview: { end: preview.end, snapshot: preview.controlsSnapshot } };
  booking.lineItems[0].end += day;
  originalReservation.end += day;
  const changedPreview = await operations.renterReschedulePreview.handler(ctx, {
    token: submission.token, bookingId: booking._id, start: requestedStart, reason: submission.detail,
  });
  assert.equal(changedPreview.end, preview.end + day, "A concurrent extension changes the proposed return date");
  assert.notEqual(changedPreview.controlsSnapshot, preview.controlsSnapshot);
  await assert.rejects(requests.submit.handler(ctx, reviewedSubmission), /choose a start date/i,
    "The reviewed date cannot silently submit the later return from a different booking snapshot");
  await assert.rejects(requests.submit.handler(ctx, submission), /choose a start date/i,
    "A new date change requires an actual reviewed snapshot");
  assert.equal((tables.get("rental_change_requests") ?? []).length, 0, "Neither rejected request creates a pending change");
  assert.equal((tables.get("messages") ?? []).length, 0, "Neither rejected request posts a chat message");
  booking.lineItems[0].end -= day;
  originalReservation.end -= day;
  await assert.rejects(requests.submit.handler(ctx, { ...reviewedSubmission, displayedDatePreview: { ...reviewedSubmission.displayedDatePreview, end: preview.end + day } }),
    /choose a start date/i, "The same booking snapshot cannot submit a different projected return date");
  const result = await requests.submit.handler(ctx, reviewedSubmission);
  const request = tables.get("rental_change_requests").find(row => row.messageId === result.messageId);
  assert.equal(request.requestedEnd, preview.end);
  assert.equal(request.requestedSnapshot, preview.controlsSnapshot);
  assert.deepEqual(await requests.submit.handler(ctx, reviewedSubmission), result, "The same reviewed request replays its original receipt");
  assert.deepEqual(await requests.submit.handler(ctx, submission), result, "An older client can retrieve its exact recorded receipt");
  await assert.rejects(requests.submit.handler(ctx, { ...reviewedSubmission, displayedDatePreview: { end: changedPreview.end, snapshot: changedPreview.controlsSnapshot } }),
    /different change/, "A replay cannot change the originally reviewed snapshot");

  await assert.rejects(operations.reschedule.handler(ctx, {
    token: "wrong-token",
    bookingId: booking._id,
    changeRequestId: request._id,
    start: requestedStart,
    reason: "Approved date change",
    expectedSnapshot: request.requestedSnapshot,
  }), /unauthorized/, "date application keeps the existing admin authorization boundary");
  await assert.rejects(operations.reschedule.handler(ctx, {
    token: process.env.ADMIN_TOKEN,
    bookingId: booking._id,
    changeRequestId: request._id,
    start: requestedStart,
    reason: "Approved date change",
    expectedSnapshot: request.requestedSnapshot,
  }), /approved request/, "a pending renter request cannot be applied directly by the admin operation");

  const wrongBooking = put("bookings", { accountId: otherAccount._id, guestEmail: otherAccount.email, status: "confirmed", lineItems: [] });
  const foreignRequest = put("rental_change_requests", {
    requestId: "foreign-date-change-0001",
    accountId: otherAccount._id,
    bookingId: wrongBooking._id,
    kind: "dates",
    detail: "A different rental request.",
    messageId: "message-foreign-date-change",
    createdAt: Date.now(),
    requestedStart,
    requestedEnd: requestedStart + day,
    requestedSnapshot: request.requestedSnapshot,
    status: "approved",
  });
  await assert.rejects(operations.reschedule.handler(ctx, {
    token: process.env.ADMIN_TOKEN,
    bookingId: booking._id,
    changeRequestId: foreignRequest._id,
    start: requestedStart,
    reason: "Approved date change",
    expectedSnapshot: request.requestedSnapshot,
  }), /approved request/, "an approved request belonging to another booking cannot be applied");

  await requests.review.handler(ctx, {
    token: process.env.ADMIN_TOKEN,
    bookingId: booking._id,
    id: request._id,
    decision: "approved",
    note: "Approved date change.",
  });
  assert.equal(request.status, "approved", "admin review records approval only after rechecking the stored proposal");
  assert.deepEqual(booking.lineItems.map(line => [line.start, line.end]), [[originalStart, originalStart + day]],
    "approval alone does not change the booked dates");

  const conflictingBooking = put("bookings", {
    accountId: otherAccount._id,
    guestEmail: otherAccount.email,
    status: "confirmed",
    lineItems: [{ listingId: listing._id, title: listing.title, qty: 1, start: requestedStart, end: requestedStart + day }],
  });
  const conflict = put("reservations", {
    inventoryUnitId: unit._id,
    listingId: listing._id,
    bookingId: conflictingBooking._id,
    start: requestedStart,
    end: requestedStart + day,
    qty: 1,
    source: "site",
    status: "confirmed",
  });
  await assert.rejects(operations.reschedule.handler(ctx, {
    token: process.env.ADMIN_TOKEN,
    bookingId: booking._id,
    changeRequestId: request._id,
    start: requestedStart,
    reason: "Approved date change.",
    expectedSnapshot: request.requestedSnapshot,
  }), /already reserved/, "the apply operation rechecks shared stock after approval and rejects a newly occupied date");
  assert.deepEqual(booking.lineItems.map(line => [line.start, line.end]), [[originalStart, originalStart + day]],
    "a stock race leaves the original booking dates unchanged");
  assert.equal(originalReservation.status, "confirmed", "a failed stock recheck preserves the existing allocation");
  assert.equal(request.execution, undefined, "a failed application remains recoverable, not falsely marked complete");

  await db.delete(conflict._id);
  await db.delete(conflictingBooking._id);
  const applied = await operations.reschedule.handler(ctx, {
    token: process.env.ADMIN_TOKEN,
    bookingId: booking._id,
    changeRequestId: request._id,
    start: requestedStart,
    reason: "Approved date change.",
    expectedSnapshot: request.requestedSnapshot,
  });
  assert.deepEqual(applied, { ok: true, status: "applied" }, "the exact approved request applies after fresh shared stock confirms availability");
  assert.deepEqual(booking.lineItems.map(line => [line.start, line.end]), [[requestedStart, requestedStart + day]],
    "the booking receives the approved date window");
  assert.equal(originalReservation.status, "cancelled", "the old allocation is released only after new availability passes");
  const newReservation = tables.get("reservations").find(row => row.bookingId === booking._id && row.status === "confirmed");
  assert.equal(newReservation.lineInstanceId,booking.lineItems[0].lineInstanceId,'Rescheduling preserves the existing booking-line identity');
  assert.deepEqual([newReservation.start, newReservation.end], [requestedStart, requestedStart + day],
    "the shared reservation ledger moves with the booking");
  assert.equal(request.execution.status, "applied", "the request stores an idempotent applied receipt");
  assert.equal(booking.rmv2SyncStatus, "pending", "the rental-manager calendar sync is queued after the date change");
  assert.equal(booking.rmv2Revision, 1, "the rental-manager calendar revision advances once");
  const messageCount = tables.get("messages").filter(row => row.bookingId === booking._id).length;
  const replay = await operations.reschedule.handler(ctx, {
    token: process.env.ADMIN_TOKEN,
    bookingId: booking._id,
    changeRequestId: request._id,
    start: requestedStart,
    reason: "Approved date change.",
    expectedSnapshot: request.requestedSnapshot,
  });
  assert.deepEqual(replay, applied, "a replay returns the same applied status");
  assert.equal(tables.get("reservations").filter(row => row.bookingId === booking._id && row.status === "confirmed").length, 1,
    "a successful replay does not duplicate the active stock allocation");
  assert.equal(booking.rmv2Revision, 1, "an applied replay does not queue another calendar revision");
  assert.equal(tables.get("messages").filter(row => row.bookingId === booking._id).length, messageCount,
    "an applied replay does not duplicate renter chat messages");

  console.log("PASS renter date-change execution: admin-only apply, matching approval, fresh shared-stock recheck, booking/reservation/calendar update, safe retry; fixture database only, no provider or live booking mutation.");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
