const assert = require("node:assert/strict");
const { load, db, put, tables } = require("./lib/rentalTestHarness.cjs");

const { checkoutOverlap, requestAdditionReview } = load("convex/rentalRequests.ts");
process.env.ADMIN_TOKEN = "equipment-enquiry-fixture-admin";
const { messages } = load("convex/rentalChat.ts");
const { londonStartOfDay } = load("src/lib/cancellationPolicy.ts");
const day = 86400000;
const now = Date.now();
const today = londonStartOfDay(now);
const target = today + 5 * day;
const account = put("accounts", { email: "renter@example.invalid" });
const otherAccount = put("accounts", { email: account.email });
const blockedAccount = put("accounts", { email: "blocked@example.invalid", blockedAt: now - 1000 });
const session = (token, owner, expiresAt = now + 600000) =>
  put("sessions", { token, accountId: owner._id, expiresAt });
session("renter", account);
session("other", otherAccount);
session("blocked", blockedAccount);
session("expired", account, now - 1000);
session("no-expiry", account, undefined).expiresAt = undefined;

const line = (start, end = start) => ({ start, end });
const actualPayment = {
  checkoutPaidAt: now - 2000, checkoutExpectedAmountPence: 7000,
  checkoutPaymentAmountPence: 7000, checkoutPaymentCurrency: "GBP",
  checkoutPaymentStatus: "paid", stripePaymentIntentId: "pi_overlap_fixture", currency: "GBP",
};
const add = override => put("bookings", {
  accountId: account._id, guestEmail: account.email, status: "confirmed",
  paidConfirmedAt: now - 2000, lineItems: [line(target)],
  deliveryAddress: "Never return this field", diditSessionId: "Never return this field",
  ...override,
});
const confirmed = add({ lineItems: [line(target - day + 3600000, target + 3600000), line(target + 3 * day)] });
const pending = add({ status: "pending_verification", paidConfirmedAt: undefined, ...actualPayment });
const activeOverdue = add({ status: "active", lineItems: [line(today - 3 * day, today - day)] });
const creditDay = target + 10 * day;
const creditPending = add({
  status: "pending_verification", paidConfirmedAt: undefined, currency: "GBP",
  checkoutPaidAt: now - 2000, checkoutExpectedAmountPence: 0, checkoutPaymentAmountPence: 0,
  checkoutPaymentCurrency: "GBP", checkoutPaymentStatus: "no_payment_required",
  subtotal: 70, creditApplied: 70, checkoutCreditState: "spent", lineItems: [line(creditDay)],
});
add({ status: "pending_payment", ...actualPayment });
add({ status: "pending_verification", paidConfirmedAt: undefined });
add({ status: "pending_verification", paidConfirmedAt: undefined, ...actualPayment, checkoutLocalStockStatus: "capacity_conflict" });
add({ status: "pending_verification", paidConfirmedAt: undefined, ...actualPayment, checkoutPaymentAmountPence: 6000 });
add({ status: "confirmed", paidConfirmedAt: undefined });
add({ status: "cancelled" });
add({ status: "returned" });
add({ accountAccessRequired: true });
add({ returnDecision: {} });
add({ cancellationDecision: {} });
add({ noHandoverClosureFence: {} });
add({ accountId: undefined });
add({ accountId: otherAccount._id });
add({ accountId: blockedAccount._id });
add({ lineItems: [line(target - day, target - day), line(target + day, target + day)] });

const lookup = (token, lines = [line(target)]) => checkoutOverlap.handler({ db }, { token, lines });

(async () => {
  assert.deepEqual(await lookup("renter"), { rentals: [
    { bookingId: confirmed._id, status: "confirmed", start: target - day, end: target, enquiryLineIndexes: [0] },
    { bookingId: pending._id, status: "pending_verification", start: target, end: target, enquiryLineIndexes: [0] },
  ] });
  assert.deepEqual(await lookup("renter", [line(today)]), { rentals: [
    { bookingId: activeOverdue._id, status: "active", start: today - 3 * day, end: today, enquiryLineIndexes: [0] },
  ] });
  assert.deepEqual(await lookup("renter", [line(creditDay)]), { rentals: [
    { bookingId: creditPending._id, status: "pending_verification", start: creditDay, end: creditDay, enquiryLineIndexes: [0] },
  ] });
  assert.deepEqual(await lookup("renter", [line(target + 2 * day)]), { rentals: [] }, "Gaps between rental periods do not overlap");
  assert.deepEqual(await lookup("renter", [line(target + day, target)]), { rentals: [] });
  assert.deepEqual(await lookup("renter", [line(target + 1)]), { rentals: [] });
  assert.deepEqual(await lookup("renter", Array.from({ length: 101 }, () => line(target))), { rentals: [] });
  for (const token of ["missing", "expired", "no-expiry", "blocked"]) {
    assert.deepEqual(await lookup(token), { rentals: [] });
  }
  const foreign = await lookup("other");
  assert.equal(foreign.rentals.length, 1, "Identical email cannot expose a separate account's rentals");
  assert.notEqual(foreign.rentals[0].bookingId, pending._id);
  assert.notEqual(foreign.rentals[0].bookingId, confirmed._id);
  for (let index = 0; index < 8; index += 1) add({ lineItems: [line(target)] });
  assert.equal((await lookup("renter")).rentals.length, 5, "Advisory response is bounded");
  const before = JSON.stringify([...tables]);
  await lookup("renter");
  assert.equal(JSON.stringify([...tables]), before, "Lookup never mutates booking, payment or verification state");
  assert.deepEqual((await lookup("renter", [line(target), line(target + day), line(target)])).rentals
    .find(row => row.bookingId === pending._id).enquiryLineIndexes, [0, 2], "Only exact overlapping cart periods are offered for enquiries");
  const camera = put("listings", { title: "Sony FX3 Camera", active: true, reviewedImageUrls: ["/camera-reviewed.jpg"], sourceImages: ["/camera-retired.jpg"] });
  const lens = put("listings", { title: "Sony 24–70mm Lens", active: true, r2Images: ["/lens-real.jpg"] });
  const notBookable = put("listings", { title: "Unbookable", active: true, marketingOnly: true });
  const ctx = { db, scheduler: { runAfter: async () => {} } };
  const enquiry = {
    token: "renter", bookingId: pending._id, requestId: "enquiry_test_attempt_1",
    lines: [{ listingId: camera._id, ...line(target) }, { listingId: lens._id, ...line(target, target + day) }, { listingId: camera._id, ...line(target) }],
  };
  const attempt = override => requestAdditionReview.handler(ctx, { ...enquiry, ...override });
  const read = (token, bookingId = pending._id) => messages.handler(ctx, { token, bookingId, paginationOpts: { cursor: null, numItems: 10 } });
  await assert.rejects(() => attempt({ token: "other" }), /not available to your account/);
  await assert.rejects(() => attempt({ token: "expired" }), /sign in/);
  await assert.rejects(() => attempt({ bookingId: add({ status: "pending_payment" })._id }), /dates no longer match/);
  await assert.rejects(() => attempt({ bookingId: add({ status: "pending_verification", paidConfirmedAt: undefined, ...actualPayment,
    lineItems: [line(today - day, target)], pickupTime: "10:00" })._id }), /dates no longer match/);
  await assert.rejects(() => attempt({ lines: [...enquiry.lines, { listingId: camera._id, ...line(target + 2 * day) }] }), /dates no longer match/);
  await assert.rejects(() => attempt({ lines: [{ listingId: notBookable._id, ...line(target) }] }), /review your basket/i);
  assert.equal((tables.get("messages") ?? []).length, 0, "Invalid requests write no message");
  const { chatUpdatedAt, chatUnreadOwner, chatUnreadRenter, ...bookingBefore } = pending;
  const receipt = await attempt({});
  const { chatUpdatedAt: afterAt, chatUnreadOwner: afterOwner, chatUnreadRenter: afterRenter, ...bookingAfter } = pending;
  assert.deepEqual(bookingAfter, bookingBefore, "Enquiry leaves booking, verification and checkout evidence intact");
  assert.equal(afterOwner, 1);
  assert.deepEqual((tables.get("chat_threads") ?? []).map(row => [row.bookingId, row.escalated]), [[pending._id, true]]);
  assert.deepEqual((tables.get("admin_notifications") ?? []).map(row => [row.bookingId, row.title]),
    [[pending._id, "Rental request · Equipment enquiry"]]);
  assert.equal((tables.get("rental_change_requests") ?? []).length, 0, "No financial or operational request row");
  const inbox = await read("renter");
  assert.equal(inbox.page[0]._id, receipt.messageId);
  assert.equal(inbox.page[0].text.match(/Sony FX3 Camera/g).length, 2, "Two units keep two lines in the enquiry");
  assert.match(inbox.page[0].text, /Sony 24–70mm Lens/);
  assert.deepEqual(inbox.page[0].meta.gear, [
    { title: "Sony FX3 Camera", qty: 2, start: target, end: target, imageSources: ["/camera-reviewed.jpg"] },
    { title: "Sony 24–70mm Lens", qty: 1, start: target, end: target + day, imageSources: ["/lens-real.jpg"] },
  ]);
  assert.equal(inbox.page[0].meta.gearCount, 2);
  assert.equal(inbox.page[0].meta.items.length, 3, "The compact photo preview leaves each exact selected quantity row available to the quote handler");
  const adminInbox = await messages.handler(ctx, { token: process.env.ADMIN_TOKEN, admin: true, bookingId: pending._id, paginationOpts: { cursor: null, numItems: 10 } });
  assert.equal(adminInbox.page[0]._id, receipt.messageId, "The staff view sees the same message in this rental");
  assert.equal((await read("renter", confirmed._id)).page.length, 0, "A sibling rental does not see the enquiry");
  await assert.rejects(() => read("other"), /not available to your account/);
  assert.deepEqual(await attempt({}), receipt, "Exact retry reuses the saved message");
  await assert.rejects(() => attempt({ bookingId: confirmed._id }), /no longer matches/);
  await assert.rejects(() => attempt({ lines: [enquiry.lines[0]] }), /no longer matches/);
  pending.status = "returned";
  assert.deepEqual(await attempt({}), receipt, "Receipt recovery works after closure");
  await assert.rejects(() => attempt({ requestId: "enquiry_test_attempt_2" }), /dates no longer match/);
  assert.equal((tables.get("messages") ?? []).length, 1);
  assert.equal((tables.get("admin_notifications") ?? []).length, 1);
  for (let index = 0; index < 5; index += 1) put("messages", { accountId: account._id, sender: "renter", at: Date.now() });
  await assert.rejects(() => attempt({ bookingId: confirmed._id, requestId: "enquiry_rate_limit_1", lines: [enquiry.lines[0]] }), /too fast/);
  assert.equal((tables.get("admin_notifications") ?? []).length, 1);
  console.log("PASS equipment enquiry: exact checkout rows, paid pending booking, private chat visibility, rate-limited staff handoff, invalid lines and idempotent retry, no payment or stock writes.");
  console.log("PASS checkout overlap query: paid pending, confirmed, overdue active, date gaps, cancelled and unpaid exclusion, invalid input, strict session and linked-account ownership, minimal read-only response.");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
