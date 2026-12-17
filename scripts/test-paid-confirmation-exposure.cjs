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

function rental(id, value, status, date = start, personKey = undefined, existingAccount = undefined) {
  const account = existingAccount ?? h.put("accounts", { email: `${id}@example.invalid`, renterPersonKey: personKey });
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

  const accountWithoutFingerprint = h.put("accounts", { email: "same-renter@example.invalid", emailVerifiedAt: now - 1000 });
  const settledFirst = rental("same-account-first", 7000, "pending_verification", start, undefined, accountWithoutFingerprint);
  await diditApproved(settledFirst.booking);
  const sameAccountClaimArgs = { bookingId: settledFirst.booking._id, sessionId: settledFirst.booking.stripeCheckoutSessionId, paymentIntentId: settledFirst.booking.stripePaymentIntentId };
  stockAuthorityEnabled = true;
  const firstClaim = await claims.prepare.handler(ctx, sameAccountClaimArgs);
  assert.equal(firstClaim.ready, true, "The first paid rental can queue a Manager claim within the cap");
  const settledSecond = rental("same-account-second", 6000, "pending_verification", start, undefined, accountWithoutFingerprint);
  assert.deepEqual(await claims.prepare.handler(ctx, sameAccountClaimArgs), { ready: false }, "A new settled payment blocks Manager claim preparation without a fingerprint");
  assert.deepEqual(await claims.lease.handler(ctx, { id: firstClaim.id, token: "same-account-overlap" }), { status: "exposure_review" }, "An already queued claim rechecks the concurrent value before provider dispatch");
  stockAuthorityEnabled = false;
  assert.equal(settledFirst.booking.renterPersonKey, undefined, "Didit may omit the cross-account identity fingerprint");
  assert.equal((await confirmRental(settledFirst.booking)).awaitingExposureReview, true,
    "Two distinct settled payments on the same account cannot approve £13,000 of overlapping kit even when the provider omits the fingerprint");
  assert.equal(settledFirst.booking.idVerifyStatus, "verified");
  assert.equal(settledFirst.booking.verificationExposureReviewScope, "account");
  assert.equal(settledSecond.booking.checkoutPaymentStatus, "paid");
  assert.equal(settledSecond.reservation.status, "hold");
  const sameAccountSeparate = rental("same-account-separate", 6000, "pending_verification", start + day, undefined, accountWithoutFingerprint);
  await diditApproved(sameAccountSeparate.booking);
  await confirmRental(sameAccountSeparate.booking);
  assert.equal(sameAccountSeparate.booking.status, "confirmed", "The same renter may confirm a disjoint schedule without a fingerprint");
  await h.db.patch(settledSecond.booking._id, { status: "cancelled" });
  const resolvedAccountReview = await adminRecheckInsuranceCapacity.handler(ctx, { token: "qa-exposure-owner", bookingId: settledFirst.booking._id });
  assert.deepEqual(resolvedAccountReview, { status: "queued" }, "Removing the overlap clears an account-scoped review without requiring new fingerprints or verification");
  await confirmRental(settledFirst.booking);
  assert.equal(settledFirst.booking.status, "confirmed");
  assert.equal(settledFirst.booking.verificationExposureReviewScope, undefined);

  const promotedFirst = rental("scope-promotion-first", 7000, "pending_verification", start + 2 * day, undefined, accountWithoutFingerprint);
  const promotedSecond = rental("scope-promotion-second", 6000, "pending_verification", start + 2 * day, undefined, accountWithoutFingerprint);
  await diditApproved(promotedFirst.booking);
  assert.equal((await confirmRental(promotedFirst.booking)).awaitingExposureReview, true);
  assert.equal(promotedFirst.booking.verificationExposureReviewScope, "account");
  await h.db.patch(promotedFirst.booking._id, { renterPersonKey: samePerson });
  assert.equal((await confirmRental(promotedFirst.booking)).awaitingExposureReview, true);
  assert.equal(promotedFirst.booking.verificationExposureReviewScope, "person");
  await h.db.patch(promotedFirst.booking._id, { renterPersonKey: undefined });
  await h.db.patch(promotedSecond.booking._id, { status: "cancelled" });
  assert.deepEqual(await adminRecheckInsuranceCapacity.handler(ctx, { token: "qa-exposure-owner", bookingId: promotedFirst.booking._id }), { status: "unavailable" }, "A review that acquired person-level evidence never silently downgrades to account-only");

  const inheritedPerson = "9".repeat(64), inheritedDate = start + 3 * day;
  const inheritedAccount = h.put("accounts", { email: "same-fingerprint@example.invalid", renterPersonKey: inheritedPerson });
  const olderBooking = rental("inherited-fingerprint", 6000, "pending_verification", inheritedDate, undefined, inheritedAccount);
  const crossAccountBooking = rental("inherited-fingerprint-overlap", 7000, "confirmed", inheritedDate, inheritedPerson);
  await diditApproved(olderBooking.booking);
  assert.equal((await confirmRental(olderBooking.booking)).awaitingExposureReview, true);
  assert.equal(olderBooking.booking.verificationExposureReviewScope, "account_person");
  const recheckInherited = () => adminRecheckInsuranceCapacity.handler(ctx, { token: "qa-exposure-owner", bookingId: olderBooking.booking._id });
  await h.db.patch(inheritedAccount._id, { renterPersonKey: undefined });
  assert.deepEqual(await recheckInherited(), { status: "unavailable" }, "Losing inherited proof does not erase the other account from an existing review");
  await h.db.patch(inheritedAccount._id, { renterPersonKey: inheritedPerson });
  assert.deepEqual(await recheckInherited(), { status: "limit_exceeded" });
  await h.db.patch(crossAccountBooking.booking._id, { status: "cancelled" });
  assert.deepEqual(await recheckInherited(), { status: "queued" });

  const withAmendment = rental("separate-amendment-hold", 1000, "pending_verification");
  await diditApproved(withAmendment.booking, "e".repeat(64));
  const extensionHold = h.put("reservations", {
    bookingId: withAmendment.booking._id, listingId: withAmendment.reservation.listingId,
    inventoryUnitId: withAmendment.reservation.inventoryUnitId, qty: 1, source: "site", status: "hold",
    extensionRequestId: "extension-fixture", start: start + day, end: start + day, holdExpiresAt: now + 60_000,
  });
  await confirmRental(withAmendment.booking);
  assert.equal(withAmendment.booking.status, "confirmed", "A separate amendment hold does not invalidate the signed base allocation");
  assert.equal((await h.db.get(extensionHold._id)).status, "hold", "Base confirmation must not convert or delete the separate amendment hold");
  const withOverlap = rental("competing-amendment-hold", 1000, "pending_verification");
  await diditApproved(withOverlap.booking, "f".repeat(64));
  const overlapHold = h.put("reservations", {
    bookingId: withOverlap.booking._id, listingId: withOverlap.reservation.listingId,
    inventoryUnitId: withOverlap.reservation.inventoryUnitId, qty: 2, source: "site", status: "hold",
    externalRef: "addition:unresolved-fixture", start, end: start, holdExpiresAt: now + 60_000,
  });
  assert.equal((await confirmRental(withOverlap.booking)).awaitingInventoryReview,true,"A conflicting, unsettled amendment still occupies the equipment");
  assert.equal(withOverlap.booking.status,"pending_verification");
  assert.equal((await h.db.get(overlapHold._id)).status,"hold");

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
