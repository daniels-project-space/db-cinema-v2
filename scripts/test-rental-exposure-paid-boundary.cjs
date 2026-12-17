const assert = require("node:assert/strict");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");
const { assertRenterExposure } = load("convex/lib/rentalExposure.ts");

const account = put("accounts", { email: "exposure-boundary@example.invalid" });
const start = Date.UTC(2031, 0, 10);
const highValue = put("listings", { title: "High-value package", depositAmount: 12000 });
const smallItem = put("listings", { title: "Small add-on", depositAmount: 1 });
const line = (listingId) => ({ listingId, qty: 1, start, end: start });
const pending = put("bookings", {
  accountId: account._id,
  guestEmail: account.email,
  status: "pending_payment",
  lineItems: [line(highValue._id)],
});
const proposed = {
  accountId: account._id,
  guestEmail: account.email,
  status: "pending_payment",
  lineItems: [line(smallItem._id)],
};
const ctx = { db };

(async () => {
  await assertRenterExposure(ctx, proposed, proposed.lineItems);

  // The pending checkout becomes an exposure only after the trusted receipt
  // mutation's attestation exists, including before its status transition.
  await db.patch(pending._id, { checkoutPaidAt: Date.now(), checkoutPaymentStatus: "paid" });
  await assert.rejects(() => assertRenterExposure(ctx, proposed, proposed.lineItems), /£12,000.*limit/i);

  await db.patch(pending._id, { status: "pending_verification" });
  await assert.rejects(() => assertRenterExposure(ctx, proposed, proposed.lineItems), /£12,000.*limit/i);

  console.log("PASS unpaid pending checkout does not consume renter exposure; receipt-attested paid pending_payment and pending_verification rentals do.");
})().catch(error => { console.error(error); process.exitCode = 1; });
