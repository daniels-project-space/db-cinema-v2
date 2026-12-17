const assert = require("node:assert/strict");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");
const { groupOverlappingRentals } = load("src/lib/bookingDisplay.ts");
const { myBookings, myBookingsPage } = load("convex/accounts.ts");

const now = Date.now();
const day = 86_400_000;
const tomorrow = Math.floor(now / day) * day + day;
const personKey = "a".repeat(64);
const owner = put("accounts", {
  email: "renter@example.invalid", normalizedEmail: "renter@example.invalid",
  emailVerifiedAt: now - 60_000, renterPersonKey: personKey,
});
const other = put("accounts", { email: "other@example.invalid" });
put("normalized_account_email_migrations", { key: "accounts-v1", complete: true });
put("sessions", { token: "verified-renter", accountId: owner._id, expiresAt: now + 60_000 });
put("sessions", { token: "other-renter", accountId: other._id, expiresAt: now + 60_000 });
const listing = put("listings", { title: "Test camera" });
const line = (pickupTime, returnTime, start = tomorrow, end = start) => ({
  listingId: listing._id, title: "Test camera", start, end, qty: 1, lineTotal: 10, pickupTime, returnTime,
});
const rental = (id, lineItems, overrides = {}) => put("bookings", {
  _id: id, accountId: owner._id, guestEmail: owner.email, renterPersonKey: personKey,
  status: "confirmed", fulfilment: "pickup", lineItems, currency: "GBP",
  total: 10, subtotal: 10, depositAmount: 0,
  checkoutPaidAt: now - 2_000, paidConfirmedAt: now - 1_000, checkoutPaymentStatus: "paid",
  checkoutPaymentAmountPence: 1000, checkoutExpectedAmountPence: 1000, checkoutPaymentCurrency: "GBP",
  stripeCheckoutSessionId: `private-checkout-${id}`, stripePaymentIntentId: `private-intent-${id}`,
  idVerifyStatus: "verified", idVerifiedAt: now - 1_000, idVerificationSource: "didit",
  verificationProvider: "didit", diditSessionId: `private-didit-${id}`,
  verificationChecks: { identity: "approved", selfie: "approved", address: "approved" },
  ...overrides,
});

const first = rental("booking-first", [line("10:00", "12:00")]);
const second = rental("booking-second", [line("11:00", "13:00")], {
  idVerificationSource: "reused_didit",
  verificationReusedFrom: first._id, verificationReusedSourceSessionId: first.diditSessionId,
});
rental("booking-contiguous", [line("13:00", "15:00")]);
rental("booking-legacy-email", [line("11:00", "12:00")], { accountId: undefined });
rental("booking-different-person", [line("11:00", "12:00")], { renterPersonKey: "b".repeat(64) });
rental("booking-foreign", [line("11:00", "12:00")], { accountId: other._id });
rental("booking-no-receipt", [line("11:00", "12:00")], { checkoutPaymentAmountPence: 900 });
rental("booking-awaiting-verification", [line("11:00", "12:00")], {
  status: "pending_verification", idVerifyStatus: "required", idVerificationSource: undefined,
});
rental("booking-pending-unpaid", [line("11:00", "12:00")], {
  status: "pending_verification", idVerifyStatus: "required", idVerificationSource: undefined,
  checkoutPaymentStatus: "unpaid", checkoutPaymentAmountPence: 0, checkoutExpectedAmountPence: 1000,
  stripePaymentIntentId: undefined,
});
rental("booking-provider-update", [line("11:00", "12:00")], { diditProviderPendingRevision: 3 });
rental("booking-stale-source", [line("11:00", "12:00")], {
  idVerificationSource: "reused_didit",
  verificationReusedFrom: first._id, verificationReusedSourceSessionId: "different-source-session",
});
rental("booking-explicitly-unknown", [line(null, "12:00")], { pickupTime: "11:00" });
const creditOnly = rental("booking-credit-only", [line("10:30", "11:30")], {
  checkoutPaymentStatus: "no_payment_required", checkoutPaymentAmountPence: 0,
  checkoutExpectedAmountPence: 0, stripePaymentIntentId: undefined, total: 0, creditApplied: 10,
});

(async () => {
  const args = { token: "verified-renter", paginationOpts: { cursor: null, numItems: 30 } };
  for (const rows of [await myBookings.handler({ db }, args), (await myBookingsPage.handler({ db }, args)).page]) {
    const byId = Object.fromEntries(rows.map(row => [row._id, row]));
    assert.equal(byId[first._id].overlapDisplayEligible, true);
    assert.equal(byId[second._id].overlapDisplayEligible, true);
    assert.equal(byId[creditOnly._id].overlapDisplayEligible, true);
    assert.equal(byId["booking-awaiting-verification"].overlapDisplayEligible, true, "a paid Didit rental owned by this account can be grouped before verification finishes");
    for (const id of ["legacy-email", "different-person", "no-receipt", "pending-unpaid", "provider-update", "stale-source"]) {
      assert.equal(byId[`booking-${id}`].overlapDisplayEligible, false, id);
    }
    assert.equal(byId["booking-foreign"], undefined);
    assert.doesNotMatch(JSON.stringify(rows), /renterPersonKey|private-checkout|private-intent|private-didit/);
    const groups = groupOverlappingRentals(rows).filter(group => group.length > 1);
    assert.deepEqual(groups.map(group => group.map(row => row._id).sort()), [[creditOnly._id, first._id, second._id, byId["booking-awaiting-verification"]._id].sort()]);
    assert(groups[0].includes(byId[first._id]) && groups[0].includes(byId[second._id]), "Original objects, amounts and IDs remain distinct");
    assert(groups[0].includes(byId["booking-awaiting-verification"]), "the pending rental remains its own row in the same overlap group");
  }

  const display = (_id, lineItems) => ({ _id, status: "confirmed", overlapDisplayEligible: true, lineItems });
  const split = display("split", [line("09:00", "11:00"), line("15:00", "19:00")]);
  const midday = display("midday", [line("12:00", "14:00")]);
  const evening = display("evening", [line("17:00", "21:00")]);
  assert.deepEqual(groupOverlappingRentals([split, midday, evening]).map(g => g.map(b => b._id)), [["split", "evening"], ["midday"]]);

  const summerDay = Date.UTC(2027, 6, 8);
  const summer = display("summer", [line("09:00", "11:00", summerDay)]);
  const later = display("later", [line("10:30", "11:30", summerDay)]);
  const boundary = display("boundary", [line("11:30", "13:00", summerDay)]);
  assert.deepEqual(groupOverlappingRentals([summer, later, boundary]).map(g => g.map(b => b._id)), [["summer", "later"], ["boundary"]]);
  const dateOnly = display("date-only", [line(null, null, summerDay, summerDay + 2 * day)]);
  const firstDay = display("first-day", [line("10:00", "12:00", summerDay)]);
  const middleDay = display("middle-day", [line("10:00", "12:00", summerDay + day)]);
  const lastDay = display("last-day", [line("10:00", "12:00", summerDay + 2 * day)]);
  assert.deepEqual(groupOverlappingRentals([dateOnly, firstDay, middleDay, lastDay]).map(g => g.map(b => b._id)), [["date-only", "middle-day"], ["first-day"], ["last-day"]], "Date-only edges cannot establish overlap; a complete interior day can");
  const partialSchedule = display("partial-schedule", [line("bad-clock", "22:00", summerDay), line("10:45", "11:00", summerDay)]);
  assert.deepEqual(groupOverlappingRentals([partialSchedule, summer]).map(g => g.map(b => b._id)), [["partial-schedule", "summer"]], "A valid line can establish overlap independently of an invalid sibling line");
  console.log("PASS overlapping rental presentation: verified own receipts, shared Didit source, exact item windows, independent records and safe public projection.");
})().catch(error => { console.error(error); process.exitCode = 1; });
