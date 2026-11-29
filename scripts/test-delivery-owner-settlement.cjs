const assert = require("node:assert/strict");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");

const delivery = load("convex/rentalDeliveryState.ts");
const { rentalDeliveryBookingFingerprint } = load("shared/rentalDeliveryQuote.ts");
const scheduler = { runAfter: async () => { throw Error("No side effects should be scheduled"); } };
const ctx = { db, scheduler };

(async () => {
  const original = put("accounts", { email: "delivery-original@example.invalid" });
  const replacement = put("accounts", { email: "delivery-new@example.invalid" });
  const now = Date.now();
  const booking = put("bookings", {
    accountId: original._id, guestEmail: original.email, status: "confirmed", fulfilment: "pickup",
    paidConfirmedAt: now, verificationProvider: "didit", idVerificationSource: "didit", idVerifyStatus: "verified",
    idVerifiedAt: now, verificationChecks: { identity: "approved", selfie: "approved", address: "approved" },
    lineItems: [{ title: "Camera", start: now, end: now + 86400000, qty: 1 }],
  });
  const quote = put("rental_delivery_quotes", {
    accountId: original._id, bookingId: booking._id, status: "checkout_open", acceptedAt: now,
    checkoutSessionId: "cs_fixture", amountPence: 1200, cardDuePence: 1200,
    bookingFingerprint: rentalDeliveryBookingFingerprint(booking),
  });
  booking.activeDeliveryQuoteId = quote._id;
  booking.accountId = replacement._id;
  await assert.rejects(delivery.markPaid.handler(ctx, {
    id: quote._id, sessionId: "cs_fixture", paymentIntentId: "pi_fixture", amountPence: 1200,
  }), /no longer eligible/i);
  assert.equal(booking.fulfilment, "pickup");
  assert.equal(booking.activeDeliveryQuoteId, quote._id);
  assert.equal(quote.status, "checkout_open");
  console.log("PASS delivery settlement rechecks real account ownership after a paid quote is transferred; no provider calls or messages.");
})().catch(error => { console.error(error); process.exitCode = 1; });
