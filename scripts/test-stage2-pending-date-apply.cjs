const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const h = require("./lib/rentalTestHarness.cjs");

Object.assign(process.env, {
  ADMIN_TOKEN: "fixture-admin",
  DBCINEMA_DATE_STOCK_TRANSFER_ENABLED: "true",
  DBCINEMA_PAID_PENDING_DATE_TRANSFER_ENABLED: "true",
  SHARED_STOCK_AUTHORITY_READY: "enabled",
  SHARED_STOCK_BRIDGE_EXPERIMENTAL: "true",
  RMV2_OUTBOUND_ENABLED: "true",
  RMV2_WEBHOOK_URL: "https://fixture-manager.convex.site/dbcinema/booking-sync",
  RMV2_WEBHOOK_SECRET: "fixture-booking-sync",
  SHARED_STOCK_WEBSITE_SECRET: "fixture-shared-stock-secret-over-32",
});

const operations = h.load("convex/rentalOperations.ts");
const { rentalControlsSnapshot } = h.load("convex/lib/rentalControlsSnapshot.ts");
const { stockAllocationFingerprint } = h.load("shared/stockAllocationFingerprint.ts");
const { paidPendingStockItems, paidPendingStockFingerprint } = h.load("convex/lib/paidPendingStockItems.ts");

const day = 86_400_000;
const start = (Math.floor(Date.now() / day) + 10) * day;
const ctx = {
  db: h.db,
  scheduler: { runAfter: async () => "scheduled" },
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

function pendingPaidFixture(suffix) {
  const account = h.put("accounts", { email: `pending-date-${suffix}@example.invalid`, emailVerifiedAt: Date.now() });
  const unit = h.put("inventory_units", { name: "Camera", quantityOwned: 3, rmv2ItemId: "fixture-camera" });
  const listing = h.put("listings", {
    title: "Camera kit", active: true, depositAmount: 10,
    components: [{ inventoryUnitId: unit._id, qty: 1 }],
  });
  const paidAt = Date.now() - 2000;
  const booking = h.put("bookings", {
    accountId: account._id, guestEmail: account.email, status: "pending_verification",
    verificationProvider: "didit", idVerifyStatus: "requires_input",
    diditSessionId: `didit-${suffix}`,
    pickupTime: "10:00", returnTime: "18:00",
    lineItems: [{ listingId: listing._id, title: listing.title, start, end: start + day, qty: 1, lineTotal: 50 }],
    subtotal: 50, total: 50, currency: "GBP", checkoutPaidAt: paidAt,
    checkoutPaymentAmountPence: 5000, checkoutPaymentCurrency: "GBP", checkoutPaymentStatus: "paid",
    stripeCheckoutSessionId: `cs_${suffix}`, stripePaymentIntentId: `pi_${suffix}`,
    rmv2Revision: 7, rmv2DeliveredRevision: 7, rmv2SyncStatus: "delivered",
    cancellationPolicyStart: start,
  });
  const original = h.put("reservations", {
    bookingId: booking._id, inventoryUnitId: unit._id, listingId: listing._id,
    start, end: start + day, qty: 1, source: "site", status: "hold",
  });
  booking.stockHoldFingerprint = stockAllocationFingerprint(booking, [original]);
  const items = paidPendingStockItems([{ rmv2ItemId: "fixture-camera", start, end: start + day, qty: 1, pickupTime: "10:00", returnTime: "18:00" }]);
  h.put("booking_stock_claims", {
    bookingId: booking._id, sessionId: booking.stripeCheckoutSessionId, paymentIntentId: booking.stripePaymentIntentId,
    state: "executed", managerRequestId: `booking_${booking._id}`, items, fingerprint: paidPendingStockFingerprint(items),
    attempts: 0, createdAt: paidAt, updatedAt: paidAt,
  });
  return { account, booking, original };
}

(async () => {
  const direct = pendingPaidFixture("direct");
  await assert.rejects(operations.reschedule.handler(ctx, {
    token: process.env.ADMIN_TOKEN, bookingId: direct.booking._id, start: start + day,
    reason: "Direct admin move", expectedSnapshot: rentalControlsSnapshot(direct.booking, []),
  }), /upcoming rental|changed|verification/i, "A direct admin move of an in-progress Didit booking stays blocked");
  assert.equal(direct.booking.lineItems[0].start, start);
  assert.equal(direct.booking.status, "pending_verification");

  const approved = pendingPaidFixture("approved");
  const snapshot = rentalControlsSnapshot(approved.booking, []);
  const message = h.put("messages", { accountId: approved.account._id, bookingId: approved.booking._id, sender: "renter", text: "Please move my dates", createdAt: Date.now() });
  const request = h.put("rental_change_requests", {
    requestId: "approved-pending-date-0001", accountId: approved.account._id, bookingId: approved.booking._id,
    kind: "dates", detail: "Please move the rental by one day.", messageId: message._id, createdAt: Date.now(),
    requestedStart: start + day, requestedEnd: start + 2 * day, requestedSnapshot: snapshot, status: "approved",
  });
  const result = await operations.reschedule.handler(ctx, {
    token: process.env.ADMIN_TOKEN, bookingId: approved.booking._id, start: start + day,
    reason: "Approved date change", expectedSnapshot: snapshot, changeRequestId: request._id,
  });
  assert.equal(result.status, "pending", JSON.stringify(result));
  const operation = h.tables.get("rental_date_stock_transfers").find(row => row.operationId === result.operationId);
  assert.equal(operation.paidDiditDateCorrection, true);
  assert.equal(operation.changeRequestId, request._id);
  assert.equal(approved.booking.status, "pending_verification", "Applying dates does not confirm an unverified rental");
  assert.equal(approved.booking.lineItems[0].start, start, "Dates stay unchanged until the stock transfer commits");
  assert.equal(approved.original.status, "hold");

  const cancelled = pendingPaidFixture("cancelled");
  cancelled.booking.cancellationDecision = { kind: "full_refund", createdAt: Date.now() };
  const cancelledSnapshot = rentalControlsSnapshot(cancelled.booking, []);
  const cancelledMessage = h.put("messages", { accountId: cancelled.account._id, bookingId: cancelled.booking._id, sender: "renter", text: "dates", createdAt: Date.now() });
  const cancelledRequest = h.put("rental_change_requests", {
    requestId: "approved-pending-date-cancel", accountId: cancelled.account._id, bookingId: cancelled.booking._id,
    kind: "dates", detail: "Please move the rental by one day.", messageId: cancelledMessage._id, createdAt: Date.now(),
    requestedStart: start + day, requestedEnd: start + 2 * day, requestedSnapshot: cancelledSnapshot, status: "approved",
  });
  await assert.rejects(operations.reschedule.handler(ctx, {
    token: process.env.ADMIN_TOKEN, bookingId: cancelled.booking._id, start: start + day,
    reason: "Approved date change", expectedSnapshot: cancelledSnapshot, changeRequestId: cancelledRequest._id,
  }), /./, "A cancellation decision still blocks the paid pending date apply");
  assert.equal(cancelled.booking.lineItems[0].start, start);

  const duration = h.load("shared/rentalDuration.ts");
  const pickupDay = Date.UTC(2026, 11, 11), nextDay = Date.UTC(2026, 11, 12);
  assert.equal(duration.rentalPricingDays(pickupDay, pickupDay), 1);
  assert.equal(duration.rentalPricingDays(pickupDay, nextDay, "10:00", "09:00"), 1, "next-morning return within 24 hours stays one rental day");
  assert.equal(duration.rentalPricingDays(pickupDay, nextDay, "10:00", "10:00"), 1, "return exactly 24 hours later stays one rental day");
  assert.equal(duration.rentalPricingDays(pickupDay, nextDay, "10:00", "11:00"), 2, "return after 24 hours bills the next started day");
  assert.equal(duration.rentalPricingDays(pickupDay, nextDay), 2, "date-only next-day return stays the inclusive two-day preview");
  const dates = fs.readFileSync(path.join(__dirname, "../src/components/cart/CartItemDates.tsx"), "utf8");
  assert.match(dates, /nextMorningReturn/);
  assert.match(dates, /keepPreviewTimes/);
  console.log("PASS stage 2 pending date apply and next-morning one-day return within 24 hours.");
})().catch(error => { console.error(error); process.exitCode = 1; });
