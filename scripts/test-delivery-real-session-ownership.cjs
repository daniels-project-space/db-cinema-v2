const assert = require("node:assert/strict");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");

const delivery = load("convex/rentalDeliveryState.ts");
const owner = put("accounts", { email: "owner@example.invalid" });
const other = put("accounts", { email: "other@example.invalid" });
const session = put("sessions", { token: "owner-session", accountId: owner._id, expiresAt: Date.now() + 60000 });
put("sessions", { token: "other-session", accountId: other._id, expiresAt: Date.now() + 60000 });
const booking = put("bookings", { accountId: owner._id, fulfilment: "delivery" });
const quote = put("rental_delivery_quotes", { accountId: owner._id, bookingId: booking._id, status: "paid", acceptedAt: Date.now(), amountPence: 1000 });
booking.deliveryQuoteId = quote._id;
const context = { db };
const accept = token => delivery.accept.handler(context, { token, id: quote._id, accepted: true });

async function main() {
  assert.equal((await accept("owner-session"))._id, quote._id);
  await assert.rejects(accept("other-session"), /unavailable/i);
  await assert.rejects(accept("missing-session"), /tick/i);
  session.expiresAt = Date.now() - 1;
  await assert.rejects(accept("owner-session"), /tick/i);
  session.expiresAt = Date.now() + 60000;
  owner.blockedAt = Date.now();
  await assert.rejects(accept("owner-session"), /tick/i);
  owner.blockedAt = undefined;
  owner.emailVerificationRequired = true;
  await assert.rejects(accept("owner-session"), /tick/i);
  owner.emailVerificationRequired = false;
  booking.accountId = other._id;
  await assert.rejects(accept("owner-session"), /not available/i);
  assert.equal(quote.status, "paid");
  console.log("Delivery quote real-session ownership checks passed");
}

main().catch(error => { console.error(error); process.exitCode = 1; });
