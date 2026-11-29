const assert = require("node:assert/strict");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");
const account = put("accounts", { _id: "account-owner", email: "owner@example.invalid", emailVerifiedAt: 1 });
const other = put("accounts", { _id: "account-other", email: "other@example.invalid", emailVerifiedAt: 1 });
put("sessions", { token: "owner-token", accountId: account._id, expiresAt: Date.now() + 60000 });
put("sessions", { token: "other-token", accountId: other._id, expiresAt: Date.now() + 60000 });
const booking = put("bookings", { _id: "booking-owner", accountId: account._id, status: "confirmed", fulfilment: "pickup", lineItems: [] });
const url = "https://checkout.stripe.com/c/pay/cs_test_delivery";
const message = put("messages", { _id: "message-delivery", bookingId: booking._id, accountId: account._id, sender: "system", text: "Your accepted delivery quote is ready to pay.", meta: { kind: "paylink", url, title: "Delivery" }, at: Date.now() });
const unrelated = put("messages", { _id: "message-addition", bookingId: booking._id, accountId: account._id, sender: "system", text: "Addition", meta: { kind: "paylink", url: "https://checkout.stripe.com/c/pay/cs_addition", title: "Addition" }, at: Date.now() + 1 });
const marked = put("messages", { _id: "message-marked-delivery", bookingId: booking._id, accountId: account._id, sender: "system", text: "Delivery payment", meta: { kind: "paylink", deliveryQuoteId: "missing-quote", url }, at: Date.now() + 2 });
const quote = put("rental_delivery_quotes", { _id: "quote-delivery", bookingId: booking._id, accountId: account._id, paymentMessageId: message._id, status: "checkout_open", paymentUrl: url });
const rental = load("convex/rentalChat.ts");
const chat = load("convex/chat.ts");
const ctx = { db, storage: { getUrl: async () => null } };
const args = { token: "owner-token", bookingId: booking._id, paginationOpts: { numItems: 20, cursor: null } };
(async () => {
  for (const status of ["checkout_open", "paid", "expired"]) {
    quote.status = status;
    const result = await rental.messages.handler(ctx, args);
    const delivery = result.page.find(row => row._id === message._id);
    assert.equal(delivery.meta.url, undefined, `delivery ${status} never exposes a duplicate persistent payment link`);
    assert.equal(delivery.meta.deliveryPaymentCard, true);
    assert.equal(result.page.find(row => row._id === marked._id).meta.url, undefined, "a marked delivery link is suppressed even if its quote row is missing");
    assert.match(delivery.text, /delivery quote in this conversation/);
    assert.equal(result.page.find(row => row._id === unrelated._id).meta.url, unrelated.meta.url, "unrelated payment links remain unchanged");
    const botThread = await chat.myThread.handler(ctx, { token: "owner-token", bookingId: booking._id });
    assert.equal(botThread.find(row => row._id === message._id).meta.url, undefined, `bot thread suppresses delivery link when ${status}`);
    assert.equal(botThread.find(row => row._id === message._id).meta.deliveryPaymentCard, true);
    assert.equal(botThread.find(row => row._id === marked._id).meta.url, undefined, "the bot thread also suppresses orphaned marked links");
    assert.equal(botThread.find(row => row._id === unrelated._id).meta.url, unrelated.meta.url, "bot thread preserves unrelated links");
  }
  booking.pickupTime = "10:00";
  const additionUrl = "https://checkout.stripe.com/c/pay/cs_test_addition";
  const addition = put("rental_additions", { _id: "addition-current", bookingId: booking._id, status: "awaiting_payment", sessionId: "cs_test_addition", paymentUrl: additionUrl, createdAt: Date.now() });
  booking.activeAdditionId = addition._id;
  const additionMessage = put("messages", { _id: "message-current-addition", bookingId: booking._id, accountId: account._id, sender: "system", text: "Addition ready", meta: { kind: "paylink", url: additionUrl, amount: 12 }, at: Date.now() + 3 });
  for (const handler of [() => rental.messages.handler(ctx, args).then(result => result.page), () => chat.myThread.handler(ctx, { token: "owner-token", bookingId: booking._id })]) {
    const current = (await handler()).find(row => row._id === additionMessage._id);
    assert.equal(current.meta.url, undefined, "current addition checkout cannot bypass the equipment card's consent and verification checks");
    assert.equal(current.meta.additionPaymentCard, true);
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
  console.log("PASS delivery generic chat link is suppressed for open, paid and changed bookings without changing unrelated links");
})().catch(error => { console.error(error); process.exitCode = 1; });
