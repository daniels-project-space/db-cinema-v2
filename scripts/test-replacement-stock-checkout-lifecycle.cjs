const assert = require("node:assert/strict");
const fs = require("node:fs");
const h = require("./lib/rentalTestHarness.cjs");
const { expireUnpaidPending, checkoutCreationRejected } = h.load("convex/bookings.ts");
const ctx = { db: h.db, scheduler: { runAfter: async () => {} } };

(async () => {
  const booking = h.put("bookings", {status:"pending_payment", stripeCheckoutSessionId:"cs_paired"});
  const pair = h.put("replacement_stock_reservations", {bookingId:booking._id, state:"bound", sessionId:"cs_paired"});
  const expiry = {bookingId:booking._id, sessionId:"cs_paired", sessionStatus:"expired", paymentStatus:"unpaid"};
  assert.equal(await expireUnpaidPending.handler(ctx, expiry), false, "local stock cannot be freed before remote release");
  assert.equal(booking.status, "pending_payment");
  pair.state = "releasing";
  assert.equal(await expireUnpaidPending.handler(ctx, expiry), false, "unknown remote release cannot free local stock");
  pair.state = "released";
  pair.sessionId = "cs_other";
  assert.equal(await expireUnpaidPending.handler(ctx, expiry), false, "a different session cannot release this booking");
  pair.sessionId = "cs_paired";
  booking.checkoutPaidAt = Date.now();
  assert.equal(await expireUnpaidPending.handler(ctx, expiry), false, "late payment retains the booking");
  delete booking.checkoutPaidAt;
  assert.equal(await expireUnpaidPending.handler(ctx, expiry), true, "matching released session may close locally");
  assert.equal(booking.status, "cancelled");

  const unbound = h.put("bookings", {status:"pending_payment"});
  h.put("replacement_stock_reservations", {bookingId:unbound._id, state:"reserving"});
  await checkoutCreationRejected.handler(ctx, {bookingId:unbound._id});
  assert.equal(unbound.status, "pending_payment", "uncertain remote reservation remains fenced");

  // Guard the orchestration order at the action boundary as well as the
  // transaction-level checks above.
  const source = fs.readFileSync("convex/checkout.ts","utf8");
  const place = source.indexOf("internal.bookings.placeHolds");
  const reserve = source.indexOf("replacementStockReservationActions.reserve", place);
  const create = source.indexOf("sb.checkout.sessions.create(sessionParams", reserve);
  const localBind = source.indexOf("internal.bookings.bindCheckoutSession", create);
  const remoteBind = source.indexOf("bindPairedCheckoutSession(ctx, bookingId, session)", localBind);
  assert(place >= 0 && reserve > place && create > reserve && localBind > create && remoteBind > localBind,
    "reserve before Stripe, bind locally then remotely before returning");
  const expiryAction = source.indexOf("await releasePairedExpiredCheckout(ctx,bookingId,session)");
  assert(expiryAction >= 0 && source.indexOf("internal.bookings.expireUnpaidPending", expiryAction) > expiryAction);
  console.log("Replacement checkout paired lifecycle tests passed");
})().catch(error => { console.error(error); process.exitCode = 1; });
