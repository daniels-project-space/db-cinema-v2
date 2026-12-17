const assert = require("node:assert/strict");
const { load, db, put, tables } = require("./lib/rentalTestHarness.cjs");

process.env.ADMIN_TOKEN = "active-replacement-fixture-admin";
const { requestActiveReplacement, activeReplacementReview, resolveActiveReplacement, context } = load("convex/rentalRequests.ts");
const { publicItemSelectionKey } = load("convex/lib/rentalRequestItems.ts");
const { priorityUnread } = load("convex/adminNotifications.ts");
const { adminPushPresentation } = load("shared/adminNotificationPresentation.ts");
const { messages } = load("convex/rentalChat.ts");
const { availableRenterRequestActions } = load("shared/renterChatAction.ts");
const now = Date.now();
const account = put("accounts", { email: "renter@example.invalid" });
const other = put("accounts", { email: account.email });
put("sessions", { token: "renter", accountId: account._id, expiresAt: now + 60_000 });
put("sessions", { token: "other", accountId: other._id, expiresAt: now + 60_000 });

const camera = put("listings", { title: "Sony FX3 Camera", reviewedImageUrls: ["/fx3-real.jpg"] });
const lens = put("listings", { title: "Sony 24–70mm Lens", reviewedImageUrls: ["/lens-real.jpg"] });
const start = Date.UTC(2030, 0, 2), end = Date.UTC(2030, 0, 4);
const lines = [
  { listingId: camera._id, lineInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", title: camera.title, qty: 1, start, end, lineTotal: 75 },
  { listingId: lens._id, lineInstanceId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", title: lens.title, qty: 2, start, end, lineTotal: 50 },
];
const makeBooking = (override = {}) => put("bookings", {
  accountId: account._id, guestEmail: account.email, status: "active", fulfilment: "pickup",
  paidConfirmedAt: now - 2000, pickedUpAt: now - 1000, stripePaymentIntentId: "pi_original",
  idVerifyStatus: "verified", idVerificationSource: "didit", verificationProvider: "didit", idVerifiedAt: now - 3000,
  verificationChecks: { identity: "approved", selfie: "approved", address: "approved" },
  lineItems: lines.map(line => ({ ...line })), subtotal: 125, invoiceSnapshot: { number: "original" },
  ...override,
});
const rental = makeBooking();
const sibling = makeBooking();
const reservation = put("reservations", { bookingId: rental._id, status: "active", lineInstanceId: lines[0].lineInstanceId, start, end, qty: 1 });
const handover = put("rental_handover_receipts", { bookingId: rental._id, items: lines.map(line => ({ lineInstanceId: line.lineInstanceId, quantity: 1 })) });
const scheduled = [];
const ctx = { db, scheduler: { runAfter: async (...entry) => scheduled.push(entry) } };
const bookingValues = () => {
  const { chatUpdatedAt, chatUnreadOwner, chatUnreadRenter, ...booking } = rental;
  return structuredClone(booking);
};
const untouched = () => structuredClone([reservation, handover, ...["active_exchange_proposals", "rental_change_requests", "rental_refunds", "active_exchange_checkout_attempts"]
  .map(table => tables.get(table) ?? [])]);

(async () => {
  const payload = {
    token: "renter", requestId: "active-replacement-fixture-1", bookingId: rental._id, lineIndex: 0,
    selectionKey: await publicItemSelectionKey(lines[0]), detail: "Please replace the camera; its display won’t turn on.",
  };
  const submit = override => requestActiveReplacement.handler(ctx, { ...payload, ...override });
  const visibility = await context.handler(ctx, { token: "renter", bookingId: rental._id });
  assert.deepEqual(visibility.activeReplacementLineIndexes, [0], "A partially collected line may not be requested");
  assert(availableRenterRequestActions(visibility).some(action => action.kind === "replacement"));
  assert(!availableRenterRequestActions(visibility).some(action => action.kind === "items"));
  await assert.rejects(() => submit({ token: "other" }), /not available to your account/);
  await assert.rejects(() => submit({ bookingId: sibling._id }), /no longer available/);
  await assert.rejects(() => submit({ selectionKey: "sha256:" + "f".repeat(64) }), /no longer available/);
  await assert.rejects(async () => submit({ lineIndex: 1, selectionKey: await publicItemSelectionKey(lines[1]) }), /no longer available/);
  assert.equal((tables.get("messages") ?? []).length, 0);
  const originalBooking = bookingValues(), originalFinancialStock = untouched();
  const receipt = await submit({});
  const review = override => activeReplacementReview.handler(ctx, {
    token: process.env.ADMIN_TOKEN, messageId: receipt.messageId, bookingId: rental._id, ...override,
  });
  assert.deepEqual(bookingValues(), originalBooking, "Enquiry only changes chat metadata");
  assert.deepEqual(untouched(), originalFinancialStock, "Enquiry cannot create a draft, settle funds or change stock/custody");
  assert.deepEqual(await review({}), { state: "open", lineIndex: 0, detail: payload.detail });
  assert.equal(await review({ bookingId: sibling._id }), null);
  await assert.rejects(() => review({ token: "renter" }), /unauthorized/);
  const conversation = await messages.handler(ctx, { token: "renter", bookingId: rental._id, paginationOpts: { cursor: null, numItems: 10 } });
  assert.deepEqual(conversation.page[0].meta.gear, [{ title: camera.title, qty: 1, start, end, imageSources: ["/fx3-real.jpg"] }]);
  assert.equal(rental.chatUnreadOwner, 1);
  assert.deepEqual(tables.get("admin_notifications").map(n => [n.bookingId, n.title]),
    [[rental._id, "Rental request · Equipment replacement"]]);
  const priority = () => priorityUnread.handler(ctx, { token: process.env.ADMIN_TOKEN });
  const firstAlert = tables.get("admin_notifications")[0];
  assert.deepEqual(adminPushPresentation(firstAlert), { notice: "request_equipment_replacement" });
  assert((await priority()).some(alert => alert._id === firstAlert._id), "New enquiry reaches active staff queue");
  const firstSchedule = scheduled.length;
  assert.deepEqual(await submit({ detail: "  " + payload.detail + "  " }), receipt);
  await assert.rejects(() => submit({ detail: "A different replacement request." }), /no longer matches/);
  await assert.rejects(() => submit({ bookingId: sibling._id }), /no longer matches/);
  rental.lineItems.reverse();
  assert.deepEqual(await review({}), { state: "open", lineIndex: 1, detail: payload.detail }, "Reordering follows the exact original item");
  rental.lineItems[1].lineTotal -= 1;
  assert.equal(await review({}), null, "A changed line can’t be selected using old evidence");
  assert(!(await priority()).some(alert => alert._id === firstAlert._id), "Stale selection leaves the review queue");
  rental.lineItems[1].lineTotal += 1;
  assert.deepEqual(await submit({}), receipt, "Earlier exact receipt remains recoverable");
  rental.status = "returned";
  assert.deepEqual(await submit({}), receipt);
  assert.equal(await review({}), null);
  await assert.rejects(() => submit({ requestId: "active-replacement-fixture-2" }), /no longer available/);
  assert.equal(tables.get("messages").length, 1);
  assert.equal(tables.get("admin_notifications").length, 1);
  assert.equal(scheduled.length, firstSchedule);
  rental.lineItems.reverse();
  rental.status = "active";
  await assert.rejects(() => submit({ requestId: "active-replacement-fixture-2" }), /already open/);
  const close = override => resolveActiveReplacement.handler(ctx, {
    token: process.env.ADMIN_TOKEN, messageId: receipt.messageId, bookingId: rental._id,
    decision: "declined", note: "We don't have a spare today. Please call us so we can help.", ...override,
  });
  await assert.rejects(() => close({ bookingId: sibling._id }), /not available for this rental/);
  await assert.rejects(() => close({ token: "renter" }), /unauthorized/);
  await assert.rejects(() => close({ note: "No" }), /short reply/);
  const outcome = await close({});
  assert.equal((await db.get(outcome.messageId)).sender, "owner");
  assert.match((await db.get(outcome.messageId)).text, /^Replacement request declined/);
  assert.deepEqual(await review({}), { state: "declined" });
  assert(!(await priority()).some(alert => alert._id === firstAlert._id), "Explicit outcome removes the alert");
  assert.deepEqual(await close({}), outcome, "Repeated staff submission reuses the original reply");
  await assert.rejects(() => close({ decision: "closed" }), /already has a response/);
  assert.equal(tables.get("messages").length, 2);
  assert.deepEqual(untouched(), originalFinancialStock, "Explicit decline has no settlement or stock side effects");
  const newEnquiry = await submit({ requestId: "active-replacement-fixture-2", detail: "Do you have stock again today?" });
  assert.notEqual(newEnquiry.messageId, receipt.messageId, "A new request can open after the previous enquiry is resolved");
  assert.equal(tables.get("admin_notifications").length, 2);
  console.log("PASS active replacement request: exact fully collected line and photo, owner/staff boundaries, no payment or stock writes, fresh duplicate blocked, exact renter/staff replay and new request after decline.");
})().catch(error => { console.error(error); process.exitCode = 1; });
