const assert = require("node:assert/strict");
const { load, db, put, setMock } = require("./lib/rentalTestHarness.cjs");
const { STOCK_DAY, londonRentalInstant } = load("shared/rentalWindow.ts");

const account = put("accounts", { email: "extension-time@qa.invalid", sessionToken: "extension-time-renter" });
const start = Date.UTC(2031, 0, 1);
const end = start + STOCK_DAY;
const unit = put("inventory_units", { name: "Single camera", quantityOwned: 1 });
const listing = put("listings", {
  active: true,
  title: "Single camera",
  depositAmount: 1000,
  pricing: { daily: 25 },
  components: [{ inventoryUnitId: unit._id, qty: 1 }],
});
const booking = put("bookings", {
  accountId: account._id,
  guestEmail: account.email,
  status: "active",
  paidConfirmedAt: Date.now(),
  verificationProvider: "didit",
  idVerifyStatus: "verified",
  idVerificationSource: "didit",
  idVerifiedAt: Date.now(),
  verificationChecks: { identity: "approved", selfie: "approved", address: "approved" },
  pickupTime: "10:00",
  returnTime: "17:00",
  lineItems: [{ listingId: listing._id, title: listing.title, qty: 1, start, end, pickupTime: "10:00", returnTime: "17:00", lineTotal: 50 }],
});
put("reservations", {
  bookingId: booking._id,
  listingId: listing._id,
  inventoryUnitId: unit._id,
  qty: 1,
  start: londonRentalInstant(start, "10:00"),
  end: londonRentalInstant(end, "17:00"),
  endExclusive: true,
  turnaroundBufferMinutes: 60,
  status: "active",
  source: "site",
});
const extraReturnDay = end + STOCK_DAY;
const nextReservation = put("reservations", {
  bookingId: "another-confirmed-rental",
  listingId: listing._id,
  inventoryUnitId: unit._id,
  qty: 1,
  start: londonRentalInstant(extraReturnDay, "18:00"),
  end: londonRentalInstant(extraReturnDay + STOCK_DAY, "10:00"),
  endExclusive: true,
  turnaroundBufferMinutes: 60,
  status: "confirmed",
  source: "site",
});
const stockSync = put("rmv2_sync_state", {
  key: "shared-stock-v1",
  status: "ok",
  lastSyncedAt: Date.now(),
  cursor: JSON.stringify({ version: 2, turnaroundBufferMinutes: 60, checkedAt: Date.now() }),
});

setMock("./lib/rentalChat", {
  accountForToken: async (_ctx, token) => token === account.sessionToken ? account : null,
  ownedBooking: async (_ctx, owner, bookingId) => {
    if (!owner || bookingId !== booking._id) throw Error("not available");
    return booking;
  },
  postRentalMessage: async () => "message-fixture",
  rentalThread: async () => null,
  scheduleGafferAutoResume: async () => {},
});
setMock("./lib/swapStockFence", { assertSwapStockReconciled: async () => {} });
setMock("./lib/rentalAllocation", { assertRentalAllocation: async () => "precise" });
setMock("./lib/lateFee", { lateFeeQuote: () => ({ breakdown: [] }) });
setMock("./lib/catalogImages", { listingRentalImages: () => [] });
setMock("./lib/rentalBenefitAccount", { rentalBenefitAccount: async owner => owner });
setMock("./lib/rentalCreditFunding", { availableRentalCreditPence: async () => 0 });
setMock("./lib/marketingInventory", { rentalUnavailable: () => false });

const extensions = load("convex/rentalExtensions.ts");
const context = { db, scheduler: { runAfter: async () => {} } };

(async () => {
  const early = await extensions.quote.handler(context, {
    token: account.sessionToken,
    bookingId: booking._id,
    extraDays: 1,
    lineItemIndexes: [0],
    requestedReturnTime: "17:00",
  });
  assert.equal(early.available, true, "returning before the next confirmed pickup remains available");
  const earlyCard = await extensions.renterAlternatives.handler(context, {
    token: account.sessionToken, bookingId: booking._id, extraDays: 1, lineItemIndexes: [0], requestedReturnTime: "16:00",
  });
  assert.equal(earlyCard.items[0].originalReturnTime, "17:00", "the original deadline is retained separately");
  assert.equal(earlyCard.items[0].proposedEnd, extraReturnDay, "the preview has the checked ending date");
  assert.equal(earlyCard.items[0].returnTime, "16:00", "the preview carries the exact checked return clock");


  const late = await extensions.quote.handler(context, {
    token: account.sessionToken,
    bookingId: booking._id,
    extraDays: 1,
    lineItemIndexes: [0],
    requestedReturnTime: "19:00",
  });
  assert.equal(late.available, false, "the selected 19:00 return overlaps the next confirmed pickup after the one-hour turnaround buffer");
  assert.match(late.reason, /reserved|unavailable|inventory capacity/i);

  await assert.rejects(extensions.request.handler(context, {
    token: account.sessionToken,
    bookingId: booking._id,
    requestKey: "extension-time-conflict-001",
    extraDays: 1,
    lineItemIndexes: [0],
    expectedAmount: late.priceDelta,
    expectedBase: late.baseLines,
    requestedReturnTime: "19:00",
  }), /reserved|unavailable|inventory capacity/i, "the authoritative renter request boundary rechecks the selected return time");
  assert.equal((await db.query("booking_change_requests").collect()).length, 0, "an unavailable selected time creates no pending request");
  await db.patch(nextReservation._id, {
    start: londonRentalInstant(extraReturnDay + STOCK_DAY, "18:00"),
    end: londonRentalInstant(extraReturnDay + 2 * STOCK_DAY, "10:00"),
  });
  const laterReturn = { token: account.sessionToken, bookingId: booking._id, extraDays: 1, lineItemIndexes: [0], requestedReturnTime: "19:00" };
  const laterQuote = await extensions.quote.handler(context, laterReturn);
  assert.equal(laterQuote.available, true);
  assert.equal(laterQuote.priceDelta, 50, "26 hours on a £25 daily rate price as two days");
  assert.equal(laterQuote.chargeDaysByLine?.[0], 2, "the renter quote explains the chargeable duration");
  const laterPreview = await extensions.renterAlternatives.handler(context, laterReturn);
  assert.equal(laterPreview.items[0].days, 1, "the preview preserves the requested return date offset");
  assert.equal(laterPreview.items[0].chargeDays, 2, "the preview also carries the priced duration");
  const realNow = Date.now;
  const now = Date.UTC(2031, 0, 2, 19);
  Date.now = () => now;
  try {
    await db.patch(stockSync._id, { lastSyncedAt: now, cursor: JSON.stringify({ version: 2, turnaroundBufferMinutes: 60, checkedAt: now }) });
    await db.patch(booking._id, { idVerifiedAt: now, returnTime: undefined, lineItems: [{ ...booking.lineItems[0], returnTime: undefined }] });
    const unknownDeadline = await extensions.quote.handler(context, { token: account.sessionToken, bookingId: booking._id, extraDays: 1, lineItemIndexes: [0] });
    assert.equal(unknownDeadline.available, false, "a same-day return without an agreed time must not be treated as not overdue");
    assert.match(unknownDeadline.reason, /return time needs a team check/i);
    await assert.rejects(extensions.request.handler(context, { token: account.sessionToken, bookingId: booking._id, requestKey: "extension-unknown-return-001", extraDays: 1, lineItemIndexes: [0], expectedAmount: 0, expectedBase: unknownDeadline.baseLines, requestedReturnTime: "17:00" }), /return time needs a team check/i);
    assert.equal((await db.query("booking_change_requests").collect()).length, 0, "an unknown deadline cannot create an extension request");
  } finally {
    Date.now = realNow;
  }
  console.log("PASS extension availability uses selected return time at quote and request boundaries.");
})().catch(error => { console.error(error); process.exitCode = 1; });
