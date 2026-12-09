const assert = require("node:assert/strict");
const h = require("./lib/rentalTestHarness.cjs");
process.env.ADMIN_TOKEN = "qa-exposure-owner";
let stockAuthorityEnabled = false;
h.setMock("./lib/rentalSwapAuthority", { checkoutStockAuthorityAvailable: () => stockAuthorityEnabled });
const { stockAllocationFingerprint } = h.load("convex/lib/rentalAllocation.ts");
const { adminRecheckInsuranceCapacity, adminSetStatus, confirm, setDiditResult } = h.load("convex/bookings.ts");
const claims = h.load("convex/bookingStockClaims.ts");
const { assertRenterExposure } = h.load("convex/lib/rentalExposure.ts");

const now = Date.now();
const day = 86400000;
const start = Math.floor(now / day) * day + 3 * day;
const checks = { identity: "approved", selfie: "approved", address: "approved" };
const jobs = [];
const ctx = { db: h.db, scheduler: { runAfter: async (...args) => jobs.push(args) } };

function rental(id, value, status, date = start, personKey = undefined) {
  const account = h.put("accounts", { email: `${id}@example.invalid`, renterPersonKey: personKey });
  const unit = h.put("inventory_units", { quantityOwned: 2, active: true, rmv2ItemId: id });
  const listing = h.put("listings", { title: id, active: true, depositAmount: value, components: [{ inventoryUnitId: unit._id, qty: 1 }] });
  const line = { listingId: listing._id, title: id, qty: 1, start: date, end: date, pickupTime: "10:00", returnTime: "17:00", lineTotal: 100 };
  const booking = h.put("bookings", {
    accountId: account._id, guestEmail: account.email, renterPersonKey: personKey, status, lineItems: [line],
    ...(status === "confirmed" ? { paidConfirmedAt: now - 1000 } : {}),
    verificationProvider: "didit", idVerifyStatus: "processing", diditSessionId: `didit-${id}`,
    checkoutPaidAt: now - 2000, checkoutPaymentStatus: "paid", checkoutPaymentAmountPence: 10000, checkoutExpectedAmountPence: 10000,
    checkoutPaymentCurrency: "GBP", currency: "GBP", total: 100,
    stripeCheckoutSessionId: `cs_${id}`, stripePaymentIntentId: `pi_${id}`,
    replacementValues: [{ listingId: listing._id, unitPence: value * 100 }],
  });
  const reservation = h.put("reservations", {
    bookingId: booking._id, listingId: listing._id, inventoryUnitId: unit._id,
    qty: 1, start: date, end: date, source: "site", status: status === "confirmed" ? "confirmed" : "hold",
  });
  booking.stockHoldFingerprint = stockAllocationFingerprint(booking, [reservation]);
  return { booking, reservation };
}

async function diditApproved(booking, personKey) {
  assert.equal(await setDiditResult.handler(ctx, {
    bookingId: booking._id, sessionId: booking.diditSessionId, eventId: `approved-${booking._id}`,
    eventAt: now - 100, decisionAt: now - 100, status: "verified", providerStatus: "Approved",
    poaPostcodes: [], checks, personKey,
  }), true);
}

const confirmRental = booking => confirm.handler(ctx, { bookingId: booking._id, paymentIntentId: booking.stripePaymentIntentId });

(async () => {
  const samePerson = "a".repeat(64);
  const first = rental("confirmed-seven", 7000, "confirmed", start, samePerson);
  const second = rental("paid-six", 6000, "pending_verification");
  assert.equal((await assertRenterExposure(ctx, second.booking)).peakPence, 600000, "independent paid checkouts cannot infer a cross-account identity before Didit");
  await diditApproved(second.booking, samePerson);
  assert.equal(second.booking.idVerifyStatus, "verified", "Didit approval remains valid identity evidence");
  const before = jobs.length;
  const result = await confirmRental(second.booking);
  assert.equal(result.awaitingExposureReview, true, "approval that links £13k across paid overlapping rentals cannot confirm the second rental");
  assert.equal(second.booking.status, "pending_verification");
  assert.equal(second.booking.verificationConfirmationIssue, "renter_exposure_review");
  assert.equal(second.booking.checkoutPaymentStatus, "paid");
  assert.equal(await h.db.get(second.reservation._id), second.reservation, "confirmation review preserves the original paid stock allocation");
  assert.equal(second.reservation.status, "hold");
  assert.equal(first.reservation.status, "confirmed");
  assert(!jobs.slice(before).some(([,ref]) => /postBookingMessages|confirmationEmail|paidBookingEmail/.test(ref)), "no confirmation or handover messages are queued for a held booking");
  assert.equal((await confirmRental(second.booking)).awaitingExposureReview, true, "retry rechecks the same paid rental without losing its allocation");
  for (const status of ["confirmed", "active"]) {
    await assert.rejects(adminSetStatus.handler(ctx, { token: "qa-exposure-owner", bookingId: second.booking._id, status }), /Payment and Didit verification must be approved|Only the paid checkout and verification flow|Only a confirmed booking/, "admin status changes cannot override the paid finalization boundary");
  }
  const recheck = token => adminRecheckInsuranceCapacity.handler(ctx, { token, bookingId: second.booking._id });
  await assert.rejects(recheck("renter-token"), /unauthorized/);
  const beforeRecheck = jobs.length;
  assert.deepEqual(await recheck("qa-exposure-owner"), { status: "limit_exceeded" });
  assert.equal(jobs.length, beforeRecheck, "a known over-limit result does not queue more work");
  await h.db.patch(second.booking._id, { renterPersonKey: undefined });
  assert.deepEqual(await recheck("qa-exposure-owner"), { status: "unavailable" });
  assert.equal((await confirmRental(second.booking)).awaitingExposureReview, true, "missing identity evidence cannot clear a recorded exposure review");
  await h.db.patch(second.booking._id, { renterPersonKey: samePerson });

  await h.db.patch(first.booking._id, { status: "returned" });
  await h.db.patch(first.reservation._id, { status: "returned" });
  assert.deepEqual(await recheck("qa-exposure-owner"), { status: "queued" });
  assert.equal(jobs.at(-1)[1], "checkout.confirmAfterVerification");
  assert.equal(second.booking.status, "pending_verification", "the admin button schedules the ordinary confirmation and cannot confirm by itself");
  await confirmRental(second.booking);
  assert.equal(second.booking.status, "confirmed", "a resolved overlap permits ordinary confirmation without another verification or payment");
  assert.equal(second.booking.verificationConfirmationIssue, undefined);

  for (const [label, otherValue, otherStart] of [["at-limit", 5000, start], ["disjoint", 6000, start + day]]) {
    const person = (label === "at-limit" ? "b" : "c").repeat(64);
    rental(`${label}-prior`, 7000, "confirmed", otherStart, person);
    const own = rental(`${label}-paid`, otherValue, "pending_verification");
    await diditApproved(own.booking, person);
    await confirmRental(own.booking);
    assert.equal(own.booking.status, "confirmed", `${label} is not falsely blocked`);
  }

  const linkedPerson = "d".repeat(64);
  const waiting = rental("waiting-overlap", 6000, "pending_verification", start, linkedPerson);
  const discovered = rental("later-discovery", 7000, "pending_verification");
  await diditApproved(waiting.booking, linkedPerson);
  stockAuthorityEnabled = true;
  const claimArgs = { bookingId: waiting.booking._id, sessionId: waiting.booking.stripeCheckoutSessionId, paymentIntentId: waiting.booking.stripePaymentIntentId };
  const original = await claims.prepare.handler(ctx, claimArgs);
  assert.equal(original.ready, true);
  assert.equal((await claims.lease.handler(ctx, { id: original.id, token: "acquire" })).status, "leased");
  const managerId = `booking_${waiting.booking._id}`;
  assert.equal((await claims.record.handler(ctx, { id: original.id, token: "acquire", receipt: { requestId: managerId, fingerprint: "prepared-fingerprint", state: "prepared" } })).status, "prepared");
  // The competing Didit approval lands after Manager acquired this claim but before conversion.
  await diditApproved(discovered.booking, linkedPerson);
  assert.deepEqual(await claims.prepare.handler(ctx, claimArgs), { ready: false });
  assert.deepEqual(await claims.advance.handler({
    runMutation: (ref, args) => { assert.equal(ref, "bookingStockClaims.lease"); return claims.lease.handler(ctx, args); },
    runAction: () => assert.fail("over-limit replay must not execute a remote stock claim"),
  }, { id: original.id }), { status: "exposure_review" });
  const priorClaim = await h.db.get(original.id);
  const previousRetry = priorClaim.retryAt;
  assert.equal((await confirmRental(waiting.booking)).awaitingExposureReview, true);
  assert.equal((await confirmRental(discovered.booking)).awaitingExposureReview, true);
  assert.equal(priorClaim.state, "prepared", "the remote acquisition evidence is preserved");
  assert.equal(priorClaim.managerRequestId, managerId);
  assert.equal(priorClaim.fingerprint, "prepared-fingerprint");
  assert.equal(priorClaim.retryAt, undefined, "a deterministic exposure block does not loop in stock recovery");
  await claims.finishRecoveryAttempt.handler(ctx, { id: original.id, expectedState: "prepared", expectedAttempts: 0, expectedRetryAt: previousRetry });
  assert.equal(priorClaim.retryAt, undefined, "a stale queued attempt cannot re-enable the retry loop");
  assert.equal(waiting.reservation.status, "hold");
  assert.equal(discovered.reservation.status, "hold");
  await h.db.patch(discovered.booking._id, { status: "cancelled" });
  const resumed = await claims.prepare.handler(ctx, claimArgs);
  assert.equal(resumed.id, original.id, "after resolution, the same pending checkout reuses the original Manager claim");
  const execution = await claims.lease.handler(ctx, { id: original.id, token: "execute-after-resolution" });
  assert.equal(execution.request.operation, "beginExecution");
  assert.equal(execution.request.args.id, managerId);
  console.log("PASS paid confirmation enforces verified-person overlap; preserves payment, stock and Didit evidence; no live calls.");
})().catch(error => { console.error(error); process.exitCode = 1; });
