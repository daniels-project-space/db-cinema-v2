const assert = require("node:assert/strict");
const { load, db, put, tables } = require("./lib/rentalTestHarness.cjs");

process.env.ADMIN_TOKEN = "fixture-credit-request-admin";
const requests = load("convex/rentalRequests.ts");
const bookings = load("convex/bookings.ts");
const creditOffers = load("convex/rentalCreditOffers.ts");
const { creditOfferFingerprint } = load("convex/lib/rentalCreditPolicy.ts");
const { conservativeServerTime } = load("src/lib/offerClock.ts");
assert.equal(conservativeServerTime(1000, 100, 5000, 100, 11000), 7000, "Wall time advances expiry even if the monotonic clock pauses during device sleep");
assert.equal(conservativeServerTime(1000, 100, 5000, 1100, 4000), 2000, "A backwards wall-clock change cannot extend the offer while monotonic time advances");
assert.equal(conservativeServerTime(1000, 100, 5000, 50, 4000), 1000, "Neither clock can move the estimated server time backwards");
const scheduled = [];
const ctx = {
  db,
  scheduler: { runAfter: async (...args) => scheduled.push(args) },
  runQuery: async (_query, args) => ({ ok: true, start: args.start, end: args.start + 86400000, controlsSnapshot: "fixture-snapshot" }),
};
const owner = put("accounts", { email: "credit-request-owner@example.invalid" });
const other = put("accounts", { email: "credit-request-other@example.invalid" });
put("sessions", { token: "credit-request-owner", accountId: owner._id, expiresAt: Date.now() + 600000 });
put("sessions", { token: "credit-request-other", accountId: other._id, expiresAt: Date.now() + 600000 });
const makeBooking = (suffix, account = owner) => put("bookings", {
  guestEmail: account.email, accountId: account._id, status: "confirmed", total: 120,
  paidConfirmedAt: Date.now(), stripePaymentIntentId: `pi-credit-${suffix}`,
  verificationProvider: "didit", idVerifyStatus: "verified", idVerificationSource: "didit", idVerifiedAt: Date.now(),
  verificationChecks: { identity: "approved", selfie: "approved", address: "approved" },
  lineItems: [{ listingId: "fixture-listing", title: "Camera", qty: 1, lineTotal: 120, start: Date.now() + 20 * 86400000, end: Date.now() + 21 * 86400000, pickupTime: "10:00", returnTime: "10:00" }],
});
const makeOffer = (booking, overrides = {}) => put("rental_credit_offers", {
  accountId: booking.accountId, bookingId: booking._id, amountPence: 12000,
  fingerprint: creditOfferFingerprint(booking), expiresAt: Date.now() + 600000, status: "offered", ...overrides,
});
const requestArgs = (booking, requestId, creditOfferId, token = "credit-request-owner") => ({
  token, bookingId: booking._id, requestId, kind: "cancel",
  detail: "Please review the proposed account-credit option shown in this chat.",
  displayedCancellationKind: "full_refund", displayedCancellationVersion: "2026-10-v10",
  creditOfferId,
});

(async () => {
  const booking = makeBooking("primary"), offer = makeOffer(booking);
  put("sessions", { token: "credit-request-unbounded", accountId: owner._id });
  assert.equal(await creditOffers.get.handler(ctx,{token:"credit-request-unbounded",offerId:offer._id}),null,"A session without expiry cannot view a private cancellation offer");
  assert.ok(await creditOffers.get.handler(ctx,{token:"credit-request-owner",offerId:offer._id}),"A current owner can still view their offer");
  const failedRefund = put('rental_refunds',{bookingId:booking._id,requestId:'credit-offer-failed-refund',amountPence:1000,status:'failed'});
  assert.equal((await creditOffers.get.handler(ctx,{token:'credit-request-owner',offerId:offer._id})).eligible,false,'a failed refund disables a new credit offer');
  await db.delete(failedRefund._id);
  const before = JSON.stringify({ status: booking.status, total: booking.total, lineItems: booking.lineItems });
  const { displayedCancellationKind, displayedCancellationVersion, ...missingSnapshot } = requestArgs(booking, "credit-review-missing-snapshot", offer._id);
  await assert.rejects(requests.submit.handler(ctx, missingSnapshot), /Cancellation options changed/, "A stale client cannot submit without the displayed cancellation outcome and terms");
  await assert.rejects(requests.submit.handler(ctx, { ...requestArgs(booking, "credit-review-stale-snapshot", offer._id), displayedCancellationKind: "no_refund" }), /Cancellation options changed/, "A changed displayed cancellation outcome cannot be silently accepted");
  const result = await requests.submit.handler(ctx, requestArgs(booking, "credit-review-request-0001", offer._id));
  assert.equal(result.ok, true);
  const request = tables.get("rental_change_requests").find(row => row.requestId === "credit-review-request-0001");
  assert.equal(request.status, "pending", "A credit-offer CTA creates a pending request");
  assert.equal(request.bookingId, booking._id, "The request remains bound to the exact rental");
  assert.equal(request.accountId, owner._id, "The request remains bound to the authenticated renter");
  assert.equal(request.creditOfferId, offer._id, "The exact offer id persists on the request");
  assert.equal(booking.status, "confirmed");
  assert.equal(booking.cancellationDecision, undefined);
  assert.equal(booking.total, 120);
  assert.equal((tables.get("credits") ?? []).length, 0, "No account credit is issued before review");
  assert.equal((tables.get("rental_refunds") ?? []).length, 0, "No refund is created before review");
  assert.equal(JSON.stringify({ status: booking.status, total: booking.total, lineItems: booking.lineItems }), before, "No rental state changes before review");
  const adminPage = await requests.list.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: booking._id, admin: true, paginationOpts: { numItems: 30, cursor: null } });
  assert.equal(adminPage.page[0].creditOfferId, offer._id, "Admin review sees the exact linked offer id");
  const renterPage = await requests.list.handler(ctx, { token: "credit-request-owner", bookingId: booking._id, paginationOpts: { numItems: 30, cursor: null } });
  assert.equal("creditOfferId" in renterPage.page[0], false, "The internal offer identity is not exposed in renter request history");
  assert.equal(adminPage.page[0].creditOfferAmountPence, 12000, "Admin sees the requested credit amount before approval");
  assert.equal(renterPage.page[0].creditOfferAmountPence, 12000, "The renter sees the requested credit amount in request history");
  const approval = { token: process.env.ADMIN_TOKEN, bookingId: booking._id, id: request._id, decision: "approved", note: "Approved for cancellation." };
  await assert.rejects(requests.review.handler(ctx, { ...approval, token: "not-admin" }), /unauthorized/, "A renter cannot approve their own offer");
  const approved = await requests.review.handler(ctx, approval);
  assert.equal(request.status, "approved", "A valid offer can be approved for settlement");
  assert.equal((await requests.review.handler(ctx, approval)).messageId, approved.messageId, "Approval replay does not duplicate the message");
  assert.equal(booking.cancellationDecision, undefined, "Review alone does not initiate cancellation");
  assert.equal((tables.get("credits") ?? []).length, 0, "Review alone does not issue credit");

  await assert.rejects(requests.submit.handler(ctx, { ...requestArgs(booking, "credit-review-request-0001", "rental_credit_offers-other") }), /different change/, "Idempotency cannot be reused with another offer id");
  const wrongRental = makeBooking("wrong-rental");
  await assert.rejects(requests.submit.handler(ctx, requestArgs(wrongRental, "wrong-rental-credit-request-0001", offer._id)), /unavailable for this rental/, "An offer cannot be attached to another rental owned by the same account");
  const foreignBooking = makeBooking("foreign", other), foreignOffer = makeOffer(foreignBooking);
  await assert.rejects(requests.submit.handler(ctx, requestArgs(foreignBooking, "foreign-credit-request-0001", foreignOffer._id, "credit-request-owner")), /not available/, "A different account cannot submit against the offer or booking");

  const expiredBooking = makeBooking("expired"), expiredOffer = makeOffer(expiredBooking, { expiresAt: Date.now() - 1 });
  await assert.rejects(requests.submit.handler(ctx, requestArgs(expiredBooking, "expired-credit-request-0001", expiredOffer._id)), /no longer available/, "Expired offers are rechecked at submission, not trusted from a stale card render");
  const unknownTimeBooking = makeBooking("unknown-time"), unknownTimeOffer = makeOffer(unknownTimeBooking);
  await db.patch(unknownTimeBooking._id, { lineItems: unknownTimeBooking.lineItems.map(line => ({ ...line, pickupTime: undefined })) });
  await assert.rejects(requests.submit.handler(ctx, requestArgs(unknownTimeBooking, "unknown-time-credit-request-0001", unknownTimeOffer._id)), /payment and Didit verification/, "Removing a pickup time prevents verification validity at pickup from being established");
  const staleBooking = makeBooking("stale"), staleOffer = makeOffer(staleBooking);
  await db.patch(staleBooking._id, { total: staleBooking.total + 1 });
  await assert.rejects(requests.submit.handler(ctx, requestArgs(staleBooking, "stale-credit-request-0001", staleOffer._id)), /no longer available/, "Offer fingerprints are rechecked against current booking data");
  await assert.rejects(requests.submit.handler(ctx, { ...requestArgs(staleBooking, "wrong-kind-credit-request-0001", staleOffer._id), kind: "items" }), /only be linked to a cancellation/, "Credit offers cannot be attached to another request type");
  assert.equal(tables.get("rental_change_requests").length, 1, "Wrong, foreign, expired and stale selections create no requests");
  assert.equal(booking.status, "confirmed");
  assert.equal((tables.get("credits") ?? []).length, 0);
  assert.equal((tables.get("rental_refunds") ?? []).length, 0);
  assert.ok(scheduled.length > 0, "The request is routed through the normal team notification path");
  const boundBooking = makeBooking("bound"), boundOffer = makeOffer(boundBooking);
  const boundRequest = put("rental_change_requests", { bookingId: boundBooking._id, accountId: owner._id, kind: "cancel", status: "approved", creditOfferId: boundOffer._id, createdAt: Date.now(), cancellationKindAtRequest: "full_refund", cancellationTermsVersion: "2026-10-v10" });
  await assert.rejects(bookings.prepareCancellation.handler(ctx, { bookingId: boundBooking._id, expectedAccountId: other._id, changeRequestId: boundRequest._id }), /ownership changed/, "Cancellation cannot begin after the reviewed account changes");
  assert.equal(boundBooking.cancellationDecision, undefined, "An ownership mismatch cannot freeze a cancellation decision");
  assert.equal(boundRequest.execution, undefined, "An ownership mismatch cannot start the approved request");
  await assert.rejects(bookings.prepareCancellation.handler(ctx, { bookingId: boundBooking._id, expectedAccountId: owner._id, changeRequestId: boundRequest._id, fullCreditOfferId: offer._id }), /does not match/, "A caller cannot substitute another offer for the approved request");
  assert.equal(boundBooking.cancellationDecision, undefined);
  const failedCancellationRefund = put('rental_refunds',{bookingId:boundBooking._id,requestId:'cancel-failed-refund',amountPence:1000,status:'failed'});
  await assert.rejects(bookings.prepareCancellation.handler(ctx,{bookingId:boundBooking._id,expectedAccountId:owner._id,changeRequestId:boundRequest._id}),/refund is still processing/i,'a failed refund fences the authoritative cancellation mutation');
  await db.delete(failedCancellationRefund._id);
  const decision = await bookings.prepareCancellation.handler(ctx, { bookingId: boundBooking._id, expectedAccountId: owner._id, changeRequestId: boundRequest._id });
  assert.equal(decision.fullCreditOfferId, boundOffer._id, "The authoritative cancellation mutation derives the exact offer from the approved renter request");
  assert.equal(boundRequest.execution.status, "processing");
  const retried = await bookings.prepareCancellation.handler(ctx, { bookingId: boundBooking._id, expectedAccountId: owner._id, changeRequestId: boundRequest._id });
  assert.equal(retried.fullCreditOfferId, boundOffer._id, "Retry retains the same selected offer");
  const foreignBoundBooking = makeBooking("foreign-bound"), foreignBoundOffer = makeOffer(foreignBoundBooking, { accountId: other._id });
  const foreignBoundRequest = put("rental_change_requests", { bookingId: foreignBoundBooking._id, accountId: owner._id, kind: "cancel", status: "approved", creditOfferId: foreignBoundOffer._id, createdAt: Date.now(), cancellationKindAtRequest: "full_refund", cancellationTermsVersion: "2026-10-v10" });
  const foreignPending = put("rental_change_requests", { ...foreignBoundRequest, _id: undefined, status: "pending" });
  await assert.rejects(requests.review.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: foreignBoundBooking._id, id: foreignPending._id, decision: "approved", note: "Approved for cancellation." }), /no longer available/, "Admin cannot approve a different renter's offer");
  await assert.rejects(bookings.prepareCancellation.handler(ctx, { bookingId: foreignBoundBooking._id, expectedAccountId: owner._id, changeRequestId: foreignBoundRequest._id }), /does not belong/, "The offer must belong to the approved renter, even for an already-approved request");
  assert.equal(foreignBoundBooking.cancellationDecision, undefined);
  const expiredBoundBooking = makeBooking("expired-bound"), expiredBoundOffer = makeOffer(expiredBoundBooking, { expiresAt: Date.now() - 1 });
  const expiredBoundRequest = put("rental_change_requests", { bookingId: expiredBoundBooking._id, accountId: owner._id, kind: "cancel", status: "approved", creditOfferId: expiredBoundOffer._id, createdAt: Date.now(), cancellationKindAtRequest: "full_refund", cancellationTermsVersion: "2026-10-v10" });
  const expiredPendingRequest = put("rental_change_requests", { ...expiredBoundRequest, _id: undefined, status: "pending" });
  await assert.rejects(requests.review.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: expiredBoundBooking._id, id: expiredPendingRequest._id, decision: "approved", note: "Approved for cancellation." }), /no longer available/, "Expired offers cannot be approved");
  assert.equal(expiredPendingRequest.status, "pending", "An expired offer does not change the decision");
  await requests.review.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: expiredBoundBooking._id, id: expiredPendingRequest._id, decision: "declined", note: "The offer has expired." });
  assert.equal(expiredPendingRequest.status, "declined", "An expired offer can still be declined");
  assert.equal(expiredBoundBooking.cancellationDecision, undefined, "Declining does not start cancellation or settlement");
  const notOfferedBooking = makeBooking("not-offered"), notOfferedOffer = makeOffer(notOfferedBooking, { status: "accepted" });
  const notOfferedRequest = put("rental_change_requests", { bookingId: notOfferedBooking._id, accountId: owner._id, kind: "cancel", status: "pending", creditOfferId: notOfferedOffer._id, createdAt: Date.now(), cancellationKindAtRequest: "full_refund", cancellationTermsVersion: "2026-10-v10" });
  await assert.rejects(requests.review.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: notOfferedBooking._id, id: notOfferedRequest._id, decision: "approved", note: "Approved for cancellation." }), /no longer available/, "A previously settled offer cannot be approved again");
  const changedBooking = makeBooking("changed"), changedOffer = makeOffer(changedBooking);
  const changedRequest = put("rental_change_requests", { bookingId: changedBooking._id, accountId: owner._id, kind: "cancel", status: "pending", creditOfferId: changedOffer._id, createdAt: Date.now(), cancellationKindAtRequest: "full_refund", cancellationTermsVersion: "2026-10-v10" });
  await db.patch(changedBooking._id, { total: 130 });
  await assert.rejects(requests.review.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: changedBooking._id, id: changedRequest._id, decision: "approved", note: "Approved for cancellation." }), /no longer available/, "A changed booking price cannot reuse the previous offer");
  assert.equal(changedBooking.cancellationDecision, undefined);
  await assert.rejects(bookings.prepareCancellation.handler(ctx, { bookingId: expiredBoundBooking._id, expectedAccountId: owner._id, changeRequestId: expiredBoundRequest._id }), /no longer available/, "Expiry is rechecked atomically before a new cancellation starts");
  assert.equal(expiredBoundBooking.cancellationDecision, undefined);
  console.log("PASS credit-offer request identity: owner and booking binding, exact offer persistence/admin visibility, wrong-rental, foreign-owner, expired and stale-offer rejection, idempotency, and no pre-review financial or rental mutation.");
})().catch(error => { console.error(error); process.exitCode = 1; });
