const assert = require("node:assert/strict");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");
const { rentalDeliveryBookingFingerprint } = load("shared/rentalDeliveryQuote.ts");
process.env.ADMIN_TOKEN = "admin-delivery-fixture";
const account = put("accounts", { _id: "account-owner", email: "owner@example.invalid", emailVerifiedAt: 1 });
const other = put("accounts", { _id: "account-other", email: "other@example.invalid", emailVerifiedAt: 1 });
put("sessions", { token: "owner-token", accountId: account._id, expiresAt: Date.now() + 60000 });
put("sessions", { token: "other-token", accountId: other._id, expiresAt: Date.now() + 60000 });
const booking = put("bookings", {
  _id: "booking-owner", accountId: account._id, status: "confirmed", fulfilment: "pickup", pickupTime: "10:00", returnTime: "17:00",
  lineItems: [{ listingId: "listing-camera", start: Date.UTC(2026, 12, 1), end: Date.UTC(2026, 12, 2), qty: 1 }],
  paidConfirmedAt: Date.now() - 1000, verificationProvider: "didit", idVerificationSource: "didit",
  idVerifyStatus: "verified", idVerifiedAt: Date.now() - 1000, verificationChecks: { identity: "approved", selfie: "approved", address: "approved" },
});
const url = "https://checkout.stripe.com/c/pay/cs_test_delivery";
const message = put("messages", { _id: "message-delivery", bookingId: booking._id, accountId: account._id, sender: "system", text: "Your accepted delivery quote is ready to pay.", meta: { kind: "paylink", url, title: "Delivery" }, at: Date.now() });
const unrelated = put("messages", { _id: "message-addition", bookingId: booking._id, accountId: account._id, sender: "system", text: "Addition", meta: { kind: "paylink", url: "https://checkout.stripe.com/c/pay/cs_addition", title: "Addition" }, at: Date.now() + 1 });
const marked = put("messages", { _id: "message-marked-delivery", bookingId: booking._id, accountId: account._id, sender: "system", text: "Delivery payment", meta: { kind: "paylink", deliveryQuoteId: "missing-quote", deliveryPaymentActionQuoteId: "invalid-action", url }, at: Date.now() + 2 });
const quote = put("rental_delivery_quotes", {
  bookingId: booking._id, accountId: account._id, paymentMessageId: message._id, status: "checkout_open", paymentUrl: url,
  bookingFingerprint: rentalDeliveryBookingFingerprint(booking), deliveryLegs: "round_trip",
  checkoutSessionId: "cs_test_delivery", acceptedAt: Date.now() - 1000, checkoutExpiresAt: Date.now() + 60000, amountPence: 2500,
});
const receipt = put("messages", {
  bookingId: booking._id, accountId: account._id, sender: "system", text: "Delivery payment received. Delivery and courier collection are now confirmed for this rental.",
  meta: { kind: "delivery_paid", deliveryQuoteId: quote._id }, at: Date.now() + 3,
});
booking.activeDeliveryQuoteId = quote._id;
const rental = load("convex/rentalChat.ts");
const chat = load("convex/chat.ts");
const delivery = load("convex/rentalDeliveryState.ts");
const ctx = { db, storage: { getUrl: async () => null } };
const args = { token: "owner-token", bookingId: booking._id, paginationOpts: { numItems: 20, cursor: null } };
(async () => {
  const legacyTerms = "Return to The Grand Building, Trafalgar Square, London, WC2N 5EJ.";
  quote.termsText = legacyTerms;
  quote.deliveryAddress = "12 Private Street, London, SW1A 1AA";
  quote.status = "awaiting_acceptance";
  const confirmedQuote = await delivery.customerQuote.handler(ctx, { token: "owner-token", id: quote._id, bookingId: booking._id });
  assert.equal(confirmedQuote?.termsText, legacyTerms, "An authorised confirmed rental can read its signed quote");
  booking.status = "active";
  assert.equal(await delivery.customerQuote.handler(ctx, { token: "owner-token", id: quote._id, bookingId: booking._id }), null,
    "An active rental without reliable handover receipts cannot expose historical exact pickup terms");
  quote.status = "paid";
  const historicalQuote = await delivery.customerQuote.handler(ctx, { token: "owner-token", id: quote._id, bookingId: booking._id });
  assert.equal(historicalQuote?.historical, true);
  assert.equal(historicalQuote?.termsText, undefined, "A historical paid quote retains status without disclosing protected terms");
  assert.equal(quote.termsText, legacyTerms, "The original signed quote remains unchanged");
  booking.status = "confirmed";
  const handlers = [
    () => rental.messages.handler(ctx, args).then(result => result.page),
    () => chat.myThread.handler(ctx, { token: "owner-token", bookingId: booking._id }),
  ];
  for (const status of ["checkout_open", "paid", "expired"]) {
    quote.status = status;
    for (const handler of handlers) {
      const result = await handler();
      const delivery = result.find(row => row._id === message._id);
      assert.equal(delivery.meta.url, undefined, `delivery ${status} never exposes a duplicate persistent payment link`);
      assert.equal(delivery.meta.deliveryPaymentCard, true);
      assert.equal(delivery.meta.deliveryPaymentActionQuoteId, status === "checkout_open" ? quote._id : undefined);
      assert.match(delivery.text, { checkout_open: /delivery quote in this conversation/, paid: /check this delivery payment/, expired: /no longer active/ }[status]);
      const orphan = result.find(row => row._id === marked._id);
      assert.equal(orphan.meta.url, undefined);
      assert.equal(orphan.meta.deliveryPaymentActionQuoteId, undefined);
      assert.match(orphan.text, /no longer active/);
      assert.equal(result.find(row => row._id === unrelated._id).meta.url, unrelated.meta.url);
      assert.match(result.find(row => row._id === receipt._id).text, /Earlier delivery update/);
    }
  }
  for (const handler of handlers) {
    const textOf = async messageId => (await handler()).find(row => row._id === messageId).text;
    quote.status = "checkout_open";
    booking.activeDeliveryQuoteId = undefined;
    assert.match(await textOf(message._id), /no longer active/, "superseded checkout cannot invite payment");
    booking.activeDeliveryQuoteId = quote._id;
    quote.checkoutExpiresAt = Date.now() - 1000;
    assert.match(await textOf(message._id), /no longer active/, "elapsed deadline supersedes an open checkout");
    quote.checkoutExpiresAt = Date.now() + 60000;
    booking.returnTime = "18:00";
    assert.match(await textOf(message._id), /no longer active/, "rental changes prevent the old checkout prompt");
    booking.returnTime = "17:00";
    booking.diditProviderPendingRevision = 1;
    assert.match(await textOf(message._id), /no longer active/, "verification review prevents the payment prompt");
    delete booking.diditProviderPendingRevision;
    quote.status = "paid";
    quote.accountId = other._id;
    assert.match(await textOf(message._id), /no longer active/, "foreign quote cannot disclose payment status");
    quote.accountId = account._id;
    booking.fulfilment = "delivery";
    booking.deliveryQuoteId = quote._id;
    assert.match(await textOf(receipt._id), /check this delivery payment.*don’t pay again/i);
    const outcomeOf = async messageId => (await handler()).find(row => row._id === messageId).meta.deliveryOutcome;
    assert.equal(await outcomeOf(receipt._id), undefined);
    quote.creditAppliedPence = 1000;
    quote.cardPaidPence = 1500;
    quote.paymentIntentId = "pi_fixture_delivery";
    let settlement = await db.query("rental_delivery_receipts").withIndex("by_quote", q => q.eq("quoteId", quote._id)).first();
    if (!settlement) settlement = put("rental_delivery_receipts", { quoteId: quote._id, bookingId: booking._id, accountId: account._id,
      issuedAt: Date.now(), deliveryLegs: "round_trip", amountPence: 2500, creditAppliedPence: 1000, cardPaidPence: 1500 });
    assert.equal(await textOf(receipt._id), receipt.text, "a matching receipt restores confirmation");
    assert.deepEqual(await outcomeOf(receipt._id), { status: "confirmed", receiptId: settlement._id, legs: "round_trip", amountPence: 2500, creditAppliedPence: 1000, cardPaidPence: 1500 });
    settlement.accountId = other._id;
    assert.equal(await outcomeOf(receipt._id), undefined, "a mismatched receipt cannot confirm settlement");
    settlement.accountId = account._id;
    delete quote.paymentIntentId;
    assert.equal(await outcomeOf(receipt._id), undefined, "a receipt cannot attest card payment without the matching checkout payment");
    quote.paymentIntentId = "pi_fixture_delivery";
    booking.status = "returned";
    assert.match(await textOf(receipt._id), /Earlier delivery receipt/);
    assert.deepEqual(await outcomeOf(receipt._id), { status: "historical_receipt", receiptId: settlement._id, legs: "round_trip", amountPence: 2500, creditAppliedPence: 1000, cardPaidPence: 1500 });
    booking.status = "confirmed";
    booking.deliveryQuoteId = undefined;
    assert.equal((await outcomeOf(receipt._id)).status, "historical_receipt", "a later delivery quote does not erase the earlier paid receipt");
    booking.deliveryQuoteId = quote._id;
    quote.creditAppliedPence = 0;
    quote.cardPaidPence = 2500;
    Object.assign(settlement, { creditAppliedPence: 0, cardPaidPence: 2500 });
    assert.deepEqual(await outcomeOf(receipt._id), { status: "confirmed", receiptId: settlement._id, legs: "round_trip", amountPence: 2500, creditAppliedPence: 0, cardPaidPence: 2500 });
    Object.assign(settlement, { creditAppliedPence: 1000, cardPaidPence: 1500 });
    delete quote.creditAppliedPence;
    delete quote.cardPaidPence;
    delete quote.paymentIntentId;
    booking.status = "returned";
    assert.match(await textOf(receipt._id), /Earlier delivery update/, "closed rental avoids current delivery claims");
    assert.equal(await outcomeOf(receipt._id), undefined);
    booking.status = "confirmed";
    booking.deliveryQuoteId = undefined;
    assert.match(await textOf(receipt._id), /Earlier delivery update/, "previous receipt is historical after a delivery change");
    booking.fulfilment = "pickup";
  }
  const deliveryState = load("convex/rentalDeliveryState.ts");
  assert.equal(await deliveryState.customerQuote.handler(ctx, { token: args.token, id: quote._id, bookingId: "wrong-rental" }), null);
  const adminHistory = await rental.messages.handler(ctx, { ...args, admin: true, token: process.env.ADMIN_TOKEN });
  assert.equal(adminHistory.page.find(row => row._id === receipt._id).text, receipt.text, "admin can read the original historical receipt");
  booking.pickupTime = "10:00";
  const additionUrl = "https://checkout.stripe.com/c/pay/cs_test_addition";
  const addition = put("rental_additions", { _id: "addition-current", bookingId: booking._id, status: "awaiting_payment", sessionId: "cs_test_addition", paymentUrl: additionUrl, createdAt: Date.now() });
  booking.activeAdditionId = addition._id;
  const additionMessage = put("messages", { _id: "message-current-addition", bookingId: booking._id, accountId: account._id, sender: "system", text: "Addition ready", meta: { kind: "paylink", url: additionUrl, amount: 12 }, at: Date.now() + 3 });
  for (const handler of handlers) {
    const current = (await handler()).find(row => row._id === additionMessage._id);
    assert.equal(current.meta.url, undefined, "current addition checkout cannot bypass the equipment card's consent and verification checks");
    assert.equal(current.meta.additionPaymentCard, true);
    assert.equal(current.meta.additionPaymentActionId, addition._id, "legacy links resolve to the checked, booking-owned addition");
    addition.managerCreditSwitchSessionId = addition.sessionId;
    assert.equal((await handler()).find(row => row._id === additionMessage._id).meta.additionPaymentActionId, undefined);
    delete addition.managerCreditSwitchSessionId;
    assert.match(current.text, /equipment update in this conversation/);
    for (const status of ["applied", "refunded", "expired"]) {
      addition.status = status;
      const projected = (await handler()).find(row => row._id === additionMessage._id);
      assert.equal(projected.meta.url, undefined, `${status} addition no longer offers payment`);
      assert.equal(projected.meta.additionPaymentClosed, true);
    }
    addition.status = "awaiting_payment";
    addition.withdrawalRequestedAt = Date.now();
    assert.equal((await handler()).find(row => row._id === additionMessage._id).meta.url, undefined, "withdrawn addition has no payment link");
    delete addition.withdrawalRequestedAt;
    addition.createdAt = Date.now() - 25 * 3600000;
    assert.equal((await handler()).find(row => row._id === additionMessage._id).meta.url, undefined, "expired addition has no payment link");
    addition.createdAt = Date.now();
    addition.previousPaymentSessionId = addition.sessionId;
    addition.sessionId = "cs_test_new";
    addition.paymentUrl = "https://checkout.stripe.com/c/pay/cs_test_new";
    assert.equal((await handler()).find(row => row._id === additionMessage._id).meta.url, undefined, "replaced checkout has no stale payment link");
    addition.sessionId = "cs_test_addition";
    addition.paymentUrl = additionUrl;
  }
  assert.equal((await rental.messages.handler(ctx, args)).page.find(row => row._id === message._id).meta.url, undefined, "a changed booking cannot revive its old message link");
  await assert.rejects(rental.messages.handler(ctx, { ...args, token: "other-token" }), /not found|not available|access|unauthor/i);
  await assert.rejects(chat.myThread.handler(ctx, { token: "other-token", bookingId: booking._id }), /not found|not available|access|unauthor/i);
  console.log("PASS both renter chats project current delivery payment, historical receipts and expired links without changing unrelated links");
})().catch(error => { console.error(error); process.exitCode = 1; });
