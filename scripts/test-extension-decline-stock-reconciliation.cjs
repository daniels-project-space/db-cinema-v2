const assert = require("node:assert/strict");
const { load, db, put, setMock } = require("./lib/rentalTestHarness.cjs");
process.env.ADMIN_TOKEN = "extension-stock-owner";
const chat = load("convex/lib/rentalChat.ts");
setMock("./lib/rentalChat", { ...chat, postRentalMessage: async () => {} });
const extension = load("convex/rentalExtensions.ts");
const { extensionDecisionSnapshot } = load("shared/extensionDecisionSnapshot.ts");
const { reservationOccupancy } = load("convex/lib/reservationOccupancy.ts");
const ctx = { db, scheduler: { runAfter: async () => {} } };
const now = Date.now();

(async () => {
  for (const mode of ["admin", "webhook"]) {
    const booking = put("bookings", { status: "confirmed", lineItems: [] });
    const request = put("booking_change_requests", { bookingId: booking._id, accountId: "accounts-fixture", type: "extend", status: "pending", createdAt: now });
    const hold = put("reservations", { bookingId: booking._id, extensionRequestId: request._id, source: "site", status: "hold", holdExpiresAt: now - 1, start: now, end: now + 3_600_000, endExclusive: true, qty: 1 });
    const snapshot = extensionDecisionSnapshot(request);
    const decline = () => mode === "admin"
      ? extension.decline.handler(ctx, { token: process.env.ADMIN_TOKEN, requestId: request._id, reason: "Unavailable dates", expectedDecisionSnapshot: snapshot })
      : extension.declineFromOwnerWebhook.handler(ctx, { requestId: request._id, expectedDecisionSnapshot: snapshot });
    assert.ok(await reservationOccupancy(ctx, hold));
    await assert.rejects(decline(), /inventory to reconcile/);
    assert.equal(request.status, "pending");
    assert.ok(await reservationOccupancy(ctx, hold), `${mode} cannot silently free an unresolved extension hold`);
    hold.status = "cancelled";
    await decline();
    assert.equal(request.status, "declined", `${mode} still declines when the inventory is resolved`);
  }
  const account = put("accounts", { email: "expiry@example.invalid" });
  const booking = put("bookings", { status: "confirmed", accountId: account._id, lineItems: [] });
  const request = put("booking_change_requests", { bookingId: booking._id, accountId: account._id, type: "extend", status: "pending", createdAt: now - 100, expiresAt: now - 1, creditAppliedPence: 500 });
  const credit = put("rental_credit_reservations", { bookingId: booking._id, accountId: request.accountId, operationType: "extension", operationId: request._id, state: "reserved", amountPence: 500, expiresAt: request.expiresAt });
  request.creditReservationId = credit._id;
  const job = put("extension_credit_expiry_jobs", { requestId: request._id, status: "queued", attempt: 1 });
  const hold = put("reservations", { bookingId: booking._id, extensionRequestId: request._id, source: "site", status: "hold", holdExpiresAt: now - 1, start: now, end: now + 3_600_000, endExclusive: true, qty: 1 });
  await assert.rejects(extension.applyCreditExpiry.handler(ctx, { requestId: request._id, jobId: job._id, attempt: 1 }), /inventory to reconcile/);
  assert.equal(request.status, "pending", "Credit expiry cannot mark unresolved stock terminal");
  assert.equal(credit.state, "reserved", "Credit expiry does not release wallet credit before the stock check");
  assert.ok(await reservationOccupancy(ctx, hold));
  await assert.rejects(extension.prepare.handler(ctx, { requestId: request._id, reason: "Approve extension", expectedDecisionSnapshot: extensionDecisionSnapshot(request) }), /inventory to reconcile/, "Manual approval must not bypass the expiry worker's stock check");
  assert.equal(request.status, "pending");
  assert.equal(credit.state, "reserved");
  assert.ok(await reservationOccupancy(ctx, hold));
  console.log("PASS admin and webhook extension declines preserve unresolved stock and proceed after reconciliation.");
})().catch(error => { console.error(error); process.exitCode = 1; });
