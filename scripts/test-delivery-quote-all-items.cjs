const assert = require("node:assert/strict");
const { load, db, put, setMock, tables } = require("./lib/rentalTestHarness.cjs");

setMock("./lib/rentalChat", {
  accountForToken: async (_ctx, token) => tables.get("accounts").find(account => account.sessionToken === token) ?? null,
  ownedBooking: async (_ctx, account, bookingId) => {
    const booking = await db.get(bookingId);
    if (!booking || booking.accountId !== account._id) throw Error("not owned");
    return booking;
  },
});

(async () => {
  const account = put("accounts", { sessionToken: "test-renter", email: "renter@example.invalid" });
  const start = Math.floor(Date.now() / 86400000) * 86400000 + 2 * 86400000;
  const listings = Array.from({ length: 13 }, (_, index) => put("listings", {
    title: `Item ${index + 1}`,
    reviewedImageUrls: [`https://cdn.example.invalid/item-${index + 1}.webp`],
  }));
  const booking = put("bookings", {
    accountId: account._id, status: "confirmed", fulfilment: "pickup", paidConfirmedAt: Date.now(),
    idVerifyStatus: "verified", verificationProvider: "didit", idVerificationSource: "didit", idVerifiedAt: Date.now(),
    verificationChecks: { identity: "approved", selfie: "approved", address: "approved" }, pickupTime: "10:00",
    lineItems: listings.map(listing => ({ listingId: listing._id, start, end: start + 86400000, qty: 1 })),
  });
  const quote = put("rental_delivery_quotes", { accountId: account._id, bookingId: booking._id, status: "paid", amountPence: 0 });
  const state = load("convex/rentalDeliveryState.ts");
  const result = await state.customerQuote.handler({ db }, { token: "test-renter", id: quote._id });
  assert.equal(result.items.length, 13, "delivery quotes include every booked listing");
  assert.equal(result.items[12].title, "Item 13");
  assert.deepEqual(result.items[12].imageSources, ["https://cdn.example.invalid/item-13.webp"]);
  assert.equal(await state.customerQuote.handler({ db }, { token: "another-renter", id: quote._id }), null);
  console.log("Delivery quote all-items and ownership regression passed.");
})().catch(error => { console.error(error); process.exitCode = 1; });
