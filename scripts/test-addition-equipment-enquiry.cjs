const assert = require("node:assert/strict");
const { load, db, put, tables, putFreshSharedStock } = require("./lib/rentalTestHarness.cjs");

process.env.ADMIN_TOKEN = "equipment-enquiry-staff";
delete process.env.ADDITION_QUOTE_ACCEPTANCE_ENABLED;
const state = load("convex/rentalAdditionState.ts");
const actions = load("convex/rentalAdditions.ts");
const adminAuth = load("convex/adminAuth.ts");
const ctx = { db, scheduler: { runAfter: async () => {} } };
const account = put("accounts", { email: "renter@example.invalid" });
put("sessions", { token: "renter", accountId: account._id, expiresAt: Date.now() + 86400000 });
const start = load("src/lib/cancellationPolicy.ts").londonStartOfDay(Date.now()) + 3 * 86400000;
const end = start + 86400000;
const unit = put("inventory_units", { name: "Lens", quantityOwned: 5 });
const listing = put("listings", {
  title: "Sony 24–70mm lens", active: true, pricing: { daily: 30 }, depositAmount: 100,
  components: [{ inventoryUnitId: unit._id, qty: 1 }],
});
const booking = put("bookings", {
  accountId: account._id, guestEmail: account.email, status: "pending_verification",
  pickupTime: "10:00", returnTime: "18:00", protection: "verify",
  total: 60, subtotal: 60, depositAmount: 0, depositHoldAmount: 0,
  depositHoldExpiresAt: Date.now() + 7 * 86400000, stripePaymentIntentId: "pi_fixture_original",
  lineItems: [{ listingId: listing._id, title: listing.title, qty: 1, start, end, lineTotal: 60 }],
});
const message = put("messages", {
  accountId: account._id, bookingId: booking._id, sender: "renter",
  text: "Can I add a second and third lens?", at: Date.now(),
  meta: { kind: "equipment_addition_enquiry", items: [[listing._id, start, end], [listing._id, start, end]] },
});
const review = { token: process.env.ADMIN_TOKEN, bookingId: booking._id, messageId: message._id };
const base = {
  token: review.token, bookingId: booking._id, enquiryMessageId: message._id,
  listingId: listing._id, qty: 2, start, end, reason: "Equipment requested in the rental chat.",
};
const auth = async ({ token, fn }) => adminAuth.assertAdmin(ctx, token, fn);
const calls = [];
const actionCtx = {
  runQuery: async (ref, args) => {
    calls.push(ref);
    if (ref === "rentalOperations.refundContext") return db.get(args.bookingId);
    if (ref === "rentalAdditionState.existing") return state.existing.handler(ctx, args);
    if (ref === "rentalAdditionState.customerState") return state.customerState.handler(ctx, args);
    if (ref === "rentalAdditionState.context") return state.context.handler(ctx, args);
    throw Error(`Unexpected query ${ref}`);
  },
  runMutation: async (ref, args) => {
    calls.push(ref);
    if (ref === "adminAuth.assertAdminInternal") return auth(args);
    if (ref === "rentalAdditionState.prepare") return state.prepare.handler(ctx, args);
    throw Error(`Unexpected mutation ${ref}`);
  },
};

(async () => {
  putFreshSharedStock();
  await assert.rejects(() => state.enquiryDraft.handler(ctx, { ...review, token: "renter" }), /unauthorized/i);
  assert.equal((await state.enquiryDraft.handler(ctx, review)).ready, false);
  assert.equal((await state.preview.handler(ctx, base)).ok, false);
  await assert.rejects(() => actions.start.handler(actionCtx, {
    ...base, requestId: "different-pending-enquiry", expectedSnapshot: "forged", expectedQuote: "forged",
  }), /cannot accept items|verification/i);
  assert.equal(tables.get("rental_additions"), undefined);
  const foreignBooking = put("bookings", { ...booking, _id: "bookings-other" });
  await assert.rejects(() => state.enquiryDraft.handler(ctx, { ...review, bookingId: foreignBooking._id }), /does not belong/);
  const now = Date.now();
  Object.assign(booking, {
    status: "confirmed", verificationProvider: "didit", idVerificationSource: "didit", idVerifyStatus: "verified",
    idVerifiedAt: now - 1000, paidConfirmedAt: now - 1000, diditSessionId: "fixture-didit",
    verificationChecks: { identity: "approved", selfie: "approved", address: "approved" },
  });
  const draft = await state.enquiryDraft.handler(ctx, review);
  assert.equal(draft.ready, true);
  assert.deepEqual(draft.items.map(({ listingId, qty, start, end }) => [listingId, qty, start, end]), [[listing._id, 2, start, end]]);
  assert.equal(draft.items[0].availableToReview, true);
  const latePickup = start + 90 * 86400000;
  const longRental = put("bookings", { ...booking, _id: "bookings-long", lineItems: [{ ...booking.lineItems[0], end: latePickup }] });
  const lateMessage = put("messages", { ...message, _id: "messages-late", bookingId: longRental._id,
    meta: { kind: "equipment_addition_enquiry", items: [[listing._id, latePickup, latePickup]] } });
  const late = await state.enquiryDraft.handler(ctx, { ...review, bookingId: longRental._id, messageId: lateMessage._id });
  assert.equal(late.ready, true, "The original rental pickup is covered");
  assert.equal(late.items[0].pickupCovered, false);
  assert.equal(late.items[0].availableToReview, false);
  const lateQuote = await state.preview.handler(ctx, { ...base, bookingId: longRental._id, enquiryMessageId: lateMessage._id, qty: 1, start: latePickup, end: latePickup });
  assert.equal(lateQuote.ok, false);
  assert.match(lateQuote.reason, /verification must cover the requested pickup/i);
  const { enquiryMessageId: _enquiry, ...direct } = base;
  const lateDirect = { ...direct, bookingId: longRental._id, qty: 1, start: latePickup, end: latePickup };
  const directQuote = await state.preview.handler(ctx, lateDirect);
  assert.equal(directQuote.ok, false, "A direct staff addition must also have Didit coverage at its pickup");
  assert.match(directQuote.reason, /verification must cover the requested pickup/i);
  await assert.rejects(() => state.prepare.handler(ctx, { ...lateDirect, requestId: "direct-uncovered-pickup" }), /verification must cover the requested pickup/i);
  const { londonRentalInstant } = load("shared/rentalWindow.ts");
  longRental.status = "active";
  const activePickup = start + 5 * 86400000;
  const exactExpiry = londonRentalInstant(activePickup, longRental.pickupTime);
  longRental.idVerifiedAt = exactExpiry - 90 * 86400000;
  const activeAddition = { ...lateDirect, start: activePickup, end: activePickup };
  assert.equal((await state.preview.handler(ctx, activeAddition)).ok, false, "Pickup exactly at 90 days must not be offered");
  longRental.idVerifiedAt++;
  assert.equal((await state.preview.handler(ctx, activeAddition)).ok, true, "A new pickup in an active rental remains eligible when it is covered");

  assert.equal((await state.preview.handler(ctx, { ...base, qty: 1 })).ok, false, "Cannot silently reduce the requested quantity");
  assert.equal((await state.preview.handler(ctx, { ...base, end: end + 86400000 })).ok, false, "Cannot change the requested return date");
  assert.equal((await state.preview.handler(ctx, { ...base, complimentary: true })).ok, false, "An enquiry cannot trigger a free addition");
  unit.quantityOwned = 1;
  assert.equal((await state.preview.handler(ctx, base)).ok, false, "Live stock qualification stays in effect");
  unit.quantityOwned = 5;
  const quote = await state.preview.handler(ctx, base);
  assert.equal(quote.ok, true, quote.reason);
  const command = { ...base, requestId: "user-chosen-quote-request", expectedSnapshot: quote.snapshot, expectedQuote: quote.quoteSnapshot };
  listing.pricing.daily = 35;
  await assert.rejects(() => actions.start.handler(actionCtx, command), /quote changed/i);
  assert.equal(tables.get("rental_additions"), undefined);
  listing.pricing.daily = 30;
  const first = await actions.start.handler(actionCtx, command);
  const second = await actions.start.handler(actionCtx, { ...command, requestId: "other-random-browser-id" });
  assert.equal(first.id, second.id, "The same enquiry selection has one proposal across retries and browsers");
  assert.equal(first.awaitingAcceptance, true);
  assert.equal(first.url, "");
  assert.equal(booking.lineItems.length, 1);
  const quoteMessages = tables.get("messages").filter(row => row.meta?.kind === "equipment_enquiry_quote");
  assert.equal(quoteMessages.length, 1);
  assert.equal(tables.get("renter_notifications").find(row => row.messageId === quoteMessages[0]._id).notice, "equipment_quote_ready");
  assert.equal(tables.get("reservations").filter(row => row.externalRef === `addition:${first.id}`).length, 1);
  assert.equal(calls.filter(ref => ref === "rentalAdditionState.prepare").length, 3, "Pending and stale attempts were rejected; replay did not call prepare again");
  const duplicate = await state.enquiryDraft.handler(ctx, review);
  assert.equal(duplicate.items[0].availableToReview, false);
  const view = await state.customerState.handler(ctx, { token: "renter", bookingId: booking._id });
  assert.equal(view.quoteAcceptanceRequired, true, "Explicit acceptance is required even with the ordinary rollout disabled");
  const acceptance = { token: "renter", bookingId: booking._id, additionId: first.id, expectedSnapshot: view.quoteAcceptanceSnapshot, confirmed: true };
  await assert.rejects(() => actions.continueAcceptedQuote.handler(actionCtx, acceptance), /Review/);
  await state.acceptAdditionQuote.handler(ctx, acceptance);
  unit.quantityOwned = 1;
  await assert.rejects(() => state.markSessionCreation.handler(ctx, { id: first.id, creditOptIn: false, creditAppliedPence: 0 }),
    { name: "RentalCapacityConflictError", message: /already reserved for those dates/ });
  unit.quantityOwned = 5;
  booking.diditProviderPendingRevision = 1;
  await assert.rejects(() => actions.continueAcceptedQuote.handler(actionCtx, acceptance), /Review|verification/);
  assert.equal(booking.lineItems.length, 1, "Quote and approval do not modify the agreed rental");
  console.log("PASS exact staff enquiry: admin/same-booking access, paid Didit gate, quote identity, quantity/date, fresh stock and price, one pending quote and explicit renter approval without provider calls.");
})().catch(error => { console.error(error); process.exitCode = 1; });
