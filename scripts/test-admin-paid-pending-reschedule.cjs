const assert = require("node:assert/strict");
const h = require("./lib/rentalTestHarness.cjs");
process.env.ADMIN_TOKEN = "fixture-admin";
delete process.env.DBCINEMA_DATE_STOCK_TRANSFER_ENABLED;
const operations = h.load("convex/rentalOperations.ts");
const { stockAllocationFingerprint } = h.load("shared/stockAllocationFingerprint.ts");
const { verificationConfirmationSchedule } = h.load("convex/lib/rentalEmailQueue.ts");
const { rentalControlsSnapshot: snapshot } = h.load("convex/lib/rentalControlsSnapshot.ts");
const day = 86_400_000, start = (Math.floor(Date.now() / day) + 10) * day;
const jobs = [], ctx = { db: h.db, scheduler: { runAfter: async (...args) => jobs.push(args) } };
h.put("rmv2_sync_state", { key: "shared-stock-v1", status: "ok", lastSyncedAt: Date.now(), cursor: JSON.stringify({ checkedAt: Date.now() }) });
function fixture() {
  const account = h.put("accounts", { email: "renter@example.invalid", emailVerifiedAt: Date.now() });
  const unit = h.put("inventory_units", { name: "Camera", quantityOwned: 1, rmv2ItemId: "camera" });
  const listing = h.put("listings", { title: "Camera", active: true, components: [{ inventoryUnitId: unit._id, qty: 1 }] });
  const booking = h.put("bookings", { accountId: account._id, guestEmail: account.email,
    status: "pending_verification", verificationProvider: "didit", idVerifyStatus: "required",
    pickupTime: "10:00", returnTime: "18:00", lineItems: [{ listingId: listing._id, title: "Camera", start, end: start + day, qty: 1, lineTotal: 50 }],
    replacementValues: [{ listingId: listing._id, unitPence: 10000 }],
    subtotal: 50, total: 50, depositAmount: 0, currency: "GBP", checkoutPaidAt: Date.now() - 1000,
    checkoutPaymentAmountPence: 5000, checkoutPaymentCurrency: "GBP", checkoutPaymentStatus: "paid",
    stripeCheckoutSessionId: "cs_fixture", stripePaymentIntentId: "pi_fixture" });
  const hold = h.put("reservations", { bookingId: booking._id, inventoryUnitId: unit._id, listingId: listing._id,
    start, end: start + day, qty: 1, source: "site", status: "hold" });
  booking.stockHoldFingerprint = stockAllocationFingerprint(booking, [hold]);
  return { booking, hold, unit };
}
function args(f) {
  return { token: "fixture-admin", bookingId: f.booking._id, start: start + 10 * day,
    reason: "Renter requested a later collection", expectedSnapshot: snapshot(f.booking, []) };
}
(async () => {
  const f = fixture();
  const prior = h.put("rental_email_deliveries", { bookingId: f.booking._id, kind: "verification_reminder", sequence: 1, state: "sent" });
  const preview = await operations.previewReschedule.handler(ctx, args(f));
  assert.equal(preview.ok, true, preview.reason);
  await assert.rejects(operations.reschedule.handler(ctx, { ...args(f), token: "renter" }), /unauthorized/i);
  await operations.reschedule.handler(ctx, args(f));
  assert.equal(f.booking.lineItems[0].start, start + 10 * day);
  assert.equal(f.booking.lineItems[0].end, start + 11 * day);
  assert.equal(f.booking.status, "pending_verification");
  assert.equal(f.booking.idVerifyStatus, "required");
  assert.equal(f.hold.status, "cancelled");
  const holds = h.tables.get("reservations").filter(r => r.bookingId === f.booking._id && r.status === "hold");
  assert.equal(holds.length, 1);
  assert.equal(f.booking.stockHoldFingerprint, stockAllocationFingerprint(f.booking, holds));
  const notices = h.tables.get("rental_email_deliveries").filter(r => r.bookingId === f.booking._id && r.kind === "verification_reminder");
  assert.equal(notices.length, 2);
  assert.equal(notices[1].sequence, 2);
  assert.equal(notices[1].verificationSchedule, verificationConfirmationSchedule(f.booking));
  assert(!jobs.some(([, ref]) => ref === "checkout.confirmAfterVerification"));
  await assert.rejects(operations.reschedule.handler(ctx, { ...args(f), expectedSnapshot: preview.controlsSnapshot }), /changed/i);
  assert.equal(h.tables.get("rental_email_deliveries").filter(r => r.bookingId === f.booking._id && r.kind === "verification_reminder").length, 2);
  for (const change of [{ diditSessionId: "session" }, { diditCreationUnknown: true }, { checkoutPaymentStatus: "unpaid" }, { stockHoldFingerprint: "invalid" }, { idVerifyStatus: "rejected" }]) {
    const other = fixture(); Object.assign(other.booking, change);
    const result = await operations.previewReschedule.handler(ctx, args(other));
    assert.equal(result.ok, false, JSON.stringify(change));
    await assert.rejects(operations.reschedule.handler(ctx, args(other)));
    assert.equal(other.hold.status, "hold");
  }
  console.log("Admin paid pending reschedule, stock, authorization and fresh verification checks passed");
})().catch(error => { console.error(error); process.exitCode = 1; });
