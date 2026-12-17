const assert = require("node:assert/strict");
const { load, db, put, setMock } = require("./lib/rentalTestHarness.cjs");

const account = put("accounts", { email: "refund-renter@example.invalid", name: "Refund Renter" });
const line = { title: "Sony FX3", start: Date.UTC(2030, 0, 2), end: Date.UTC(2030, 0, 4), qty: 1, lineTotal: 80 };
const booking = put("bookings", { accountId: account._id, guestEmail: account.email, status: "confirmed", idVerifyStatus: "verified", checkoutPaidAt: Date.now(), stripePaymentIntentId: "pi_original", paidConfirmedAt: Date.now(), lineItems: [line], subtotal: 80, discount: 0, deliveryFee: 0, creditApplied: 0, total: 80 });
const posted = [], scheduled = [];
setMock("./lib/rentalChat", { ...load("convex/lib/rentalChat.ts"), postRentalMessage: async (_ctx, message) => posted.push(message) });
setMock("./lib/mailer", { sendMail: async () => { throw Error("This test must never send mail"); }, OWNER_EMAIL: () => "owner@example.invalid" });
process.env.ADMIN_TOKEN = "refund-invoice-test-admin";
const operations = load("convex/rentalOperations.ts");
const ctx = { db, scheduler: { runAfter: async (...args) => scheduled.push(args) } };
const refundRows = () => db.query("rental_email_deliveries").collect().then(rows => rows.filter(row => row.kind === "refund_invoice"));

function refundFixture(requestId, status = "prepared") {
  return put("rental_refunds", {
    bookingId: booking._id,
    expectedAccountId: account._id,
    expectedRecipientEmail: account.email,
    requestId,
    amountPence: 1500,
    reason: "Rental adjustment after return",
    status,
    allocations: [{ paymentIntentId: `pi_${requestId}`, amountPence: 1500 }],
  });
}

function callCtx(refund, bookingRecord = booking, sameDayFee = 0) {
  const invoiceSnapshot = {
    number: `DBC-${String(booking._id).slice(-8).toUpperCase()}`,
    issuedAt: Date.now(),
    supplierName: "DB CINEMA RENTALS LTD",
    status: "confirmed",
    customerName: account.name,
    email: account.email,
    fulfilment: "pickup",
    address: null,
    currency: "GBP",
    lineItems: [line],
    subtotal: 80,
    discount: 0,
    deliveryFee: 0,
    creditApplied: 0,
    depositAmount: 0,
    sameDayFee,
    total: 80 + sameDayFee,
    promoCode: null,
  };
  const reference = `DBC-R-${String(refund._id).slice(-8).toUpperCase()}`;
  const view = { ...invoiceSnapshot, rentalRefunds: [{ reference, amount: 15, status: refund.status, reason: refund.reason }], rentalRefunded: refund.status === "succeeded" ? 15 : 0 };
  return {
    runQuery: async (ref, args) => {
      if (ref === "bookings.receiptContext") return { ...bookingRecord, guestEmail: account.email, invoiceSnapshot };
      if (ref === "rentalOperations.refundJob") return refund;
      if (ref === "rentalOperations.changeRecipient") return { email: account.email, bookingId: booking._id };
      if (ref === "bookings.invoiceData") return view;
      throw Error(`Unexpected query: ${ref}`);
    },
    runMutation: async () => null,
  };
}

(async () => {
  const pending = refundFixture("refund-pending-001");
  await operations.recordRefundPart.handler(ctx, { id: pending._id, paymentIntentId: "pi_refund-pending-001", stripeRefundId: "re_pending", status: "pending" });
  assert.deepEqual(posted.at(-1).meta, { refundId: pending._id, kind: "rental_refund_status", status: "processing", amountPence: 1500 });
  assert.equal((await refundRows()).length, 0, "pending provider status creates no updated-invoice email");

  const failed = refundFixture("refund-failed-001");
  await operations.recordRefundPart.handler(ctx, { id: failed._id, paymentIntentId: "pi_refund-failed-001", stripeRefundId: "re_failed", status: "failed" });
  assert.deepEqual(posted.at(-1).meta, { refundId: failed._id, kind: "rental_refund_status", status: "failed", amountPence: 1500 });
  assert.equal((await refundRows()).length, 0, "failed provider status creates no updated-invoice email");

  const successful = refundFixture("refund-success-001");
  await operations.recordRefundPart.handler(ctx, { id: successful._id, paymentIntentId: "pi_refund-success-001", stripeRefundId: "re_success", status: "succeeded" });
  assert.deepEqual(posted.at(-1).meta, { refundId: successful._id, kind: "rental_refund_status", status: "provider_confirmed", amountPence: 1500 });
  const queued = await refundRows();
  assert.equal(queued.length, 1, "a fully confirmed, renter-bound refund queues one replacement invoice");
  assert.equal(queued[0].refundId, successful._id);
  assert.equal(queued[0].key, `${booking._id}:refund_invoice:${successful._id}`, "the delivery key is stable for provider retries");
  await operations.recordRefundPart.handler(ctx, { id: successful._id, paymentIntentId: "pi_refund-success-001", stripeRefundId: "re_success", status: "succeeded" });
  assert.equal((await refundRows()).length, 1, "a repeated Stripe success event cannot duplicate the invoice email");

  const single = refundFixture("refund-single-001");
  single.allocations = undefined;
  await operations.recordRefund.handler(ctx, { id: single._id, stripeRefundId: "re_single", status: "pending" });
  assert.deepEqual(posted.at(-1).meta, { refundId: single._id, kind: "rental_refund_status", status: "processing", amountPence: 1500 });
  assert.equal((await refundRows()).length, 1, "the single-payment pending webhook creates no invoice email");
  await operations.recordRefund.handler(ctx, { id: single._id, stripeRefundId: "re_single", status: "succeeded" });
  assert.deepEqual(posted.at(-1).meta, { refundId: single._id, kind: "rental_refund_status", status: "provider_confirmed", amountPence: 1500 });
  assert.equal((await refundRows()).length, 2, "the single-payment success webhook queues its updated invoice");
  await operations.recordRefund.handler(ctx, { id: single._id, stripeRefundId: "re_single", status: "succeeded" });
  assert.equal((await refundRows()).length, 2, "replayed single-payment success remains idempotent");
  const conflict = { id: single._id, stripeRefundId: "re_single", status: "failed", expectedPaymentIntentId: booking.stripePaymentIntentId, expectedAmountPence: 1500, verifiedProviderFailure: true };
  await operations.recordRefund.handler(ctx, conflict);
  assert.deepEqual(posted.at(-1).meta, { refundId: single._id, kind: "rental_refund_status", status: "needs_review", amountPence: 1500 });
  const conflictMessageCount = posted.length;
  await operations.recordRefund.handler(ctx, conflict);
  assert.equal(posted.length, conflictMessageCount, "a verified reversal replay publishes the review status once");
  const changedContact = refundFixture("refund-contact-changed", "succeeded");
  Object.assign(changedContact, { allocations: undefined, expectedRecipientEmail: "old-owner@example.invalid", stripeRefundId: "re_previous_contact" });
  await operations.recordRefund.handler(ctx, { ...conflict, id: changedContact._id, stripeRefundId: changedContact.stripeRefundId });
  assert.equal((await db.get(changedContact._id)).refundStatusConflict, true, "the team's review fence still records the provider contradiction");
  assert.equal(posted.length, conflictMessageCount, "a changed recipient cannot receive a prior renter's refund review");

  const split = refundFixture("refund-split-001");
  split.allocations = [{ paymentIntentId: "pi_split_one", amountPence: 800 }, { paymentIntentId: "pi_split_two", amountPence: 700 }];
  const beforeSplit = posted.length;
  await operations.recordRefundPart.handler(ctx, { id: split._id, paymentIntentId: "pi_split_one", stripeRefundId: "re_split_one", status: "succeeded" });
  assert.equal(posted.length, beforeSplit, "settling one split cannot announce a completed refund");
  await operations.recordRefundPart.handler(ctx, { id: split._id, paymentIntentId: "pi_split_two", stripeRefundId: "re_split_two", status: "pending" });
  assert.deepEqual(posted.at(-1).meta, { refundId: split._id, kind: "rental_refund_status", status: "processing", amountPence: 1500, settledAmountPence: 800 });
  await operations.recordRefundPart.handler(ctx, { id: split._id, paymentIntentId: "pi_split_two", stripeRefundId: "re_split_two", status: "failed" });
  assert.deepEqual(posted.at(-1).meta, { refundId: split._id, kind: "rental_refund_status", status: "needs_review", amountPence: 1500, settledAmountPence: 800 });
  assert.equal((await refundRows()).length, 2, "a partial refund never queues the full refund invoice");

  const progressing = refundFixture("refund-progress-001");
  progressing.allocations = [
    { paymentIntentId: "pi_progress_one", amountPence: 400 },
    { paymentIntentId: "pi_progress_two", amountPence: 500 },
    { paymentIntentId: "pi_progress_three", amountPence: 600 },
  ];
  const observe = (part, status) => operations.recordRefundPart.handler(ctx, {
    id: progressing._id, paymentIntentId: `pi_progress_${part}`, stripeRefundId: `re_progress_${part}`, status,
  });
  const progressBefore = posted.length;
  await observe("one", "succeeded");
  await observe("two", "pending");
  await observe("three", "pending");
  assert.deepEqual(posted.at(-1).meta, { refundId: progressing._id, kind: "rental_refund_status", status: "processing", amountPence: 1500, settledAmountPence: 400 });
  const emailCountBeforeProgress = scheduled.filter(([, operation]) => operation === "notify.changeEmail").length;
  await observe("two", "succeeded");
  assert.equal((await db.get(progressing._id)).status, "pending");
  assert.deepEqual(posted.at(-1).meta, { refundId: progressing._id, kind: "rental_refund_status", status: "processing", amountPence: 1500, settledAmountPence: 900 }, "a partial receipt must refresh chat even while the aggregate refund stays pending");
  assert.match(posted.at(-1).text, /confirmed £9\.00 of your £15\.00.*remaining amount is still processing/i);
  assert.equal(scheduled.filter(([, operation]) => operation === "notify.changeEmail").length, emailCountBeforeProgress, "progress-only updates are chat-only");
  assert.equal((await refundRows()).length, 2, "a further partial receipt does not issue the final invoice");
  await observe("two", "succeeded");
  await observe("two", "pending");
  assert.equal(posted.length, progressBefore + 2, "duplicate and older pending receipts cannot repeat or reverse a progress message");
  await observe("three", "succeeded");
  assert.deepEqual(posted.at(-1).meta, { refundId: progressing._id, kind: "rental_refund_status", status: "provider_confirmed", amountPence: 1500 });
  assert.equal((await refundRows()).length, 3, "the terminal receipt sends the confirmed refund invoice once");

  const invoice = load("convex/invoice.ts");
  process.env.INVOICE_SECRET = "synthetic-invoice-secret";
  const priorFetch = global.fetch;
  let fetches = 0;
  global.fetch = async url => {
    fetches++;
    assert.match(String(url), /\/api\/invoice\/bookings-/);
    return new Response(Buffer.from("%PDF-refund-test"), { status: 200, headers: { "content-type": "application/pdf" } });
  };
  try {
    const pendingVerification = await invoice.invoiceEmail.handler(callCtx(successful, { ...booking, status: "pending_verification", idVerifyStatus: "requires_input" }), { bookingId: booking._id, refundId: successful._id, prepareOnly: true });
    assert.equal(pendingVerification, null, "Even a provider-confirmed refund cannot email an invoice before renter verification passes");
    assert.equal(fetches, 0, "A pending-verification refund invoice cannot fetch a PDF containing pickup details");

    successful.refundStatusConflict = true;
    await assert.rejects(invoice.invoiceEmail.handler(callCtx(successful), {bookingId:booking._id,refundId:successful._id,prepareOnly:true}), /provider-confirmed rental refund/i, 'a conflicting refund cannot produce an updated invoice');
    assert.equal(fetches,0,'no invoice PDF is requested while refund status is conflicted');
    delete successful.refundStatusConflict;

    const changedEmail = "current-renter@example.invalid";
    const changedEmailCtx = callCtx(successful);
    const defaultRunQuery = changedEmailCtx.runQuery;
    changedEmailCtx.runQuery = async (ref, args) => {
      const value = await defaultRunQuery(ref, args);
      return ref === "bookings.receiptContext" ? { ...value, guestEmail: changedEmail } : value;
    };
    const originalInvoice = await invoice.invoiceEmail.handler(changedEmailCtx, { bookingId: booking._id, prepareOnly: true });
    assert.equal(originalInvoice.to, changedEmail, "a historical invoice is delivered to the verified rental contact supplied by receiptContext");
    assert.equal(originalInvoice.attachments.length, 1, "the current email still receives the original invoice PDF");
    const payload = await invoice.invoiceEmail.handler(callCtx(successful), { bookingId: booking._id, refundId: successful._id, deliveryKey: queued[0].key, prepareOnly: true });
    const reference = `DBC-R-${String(successful._id).slice(-8).toUpperCase()}`;
    assert.equal(payload.to, account.email);
    assert.equal(payload.deliveryKey, queued[0].key);
    assert.match(payload.subject, new RegExp(reference));
    assert.match(payload.html, /Sony FX3/);
    assert.match(payload.html, /Total paid/);
    assert.match(payload.html, /£80\.00/, "the original invoice amount remains intact");
    assert.match(payload.html, /Confirmed rental refund/);
    assert.match(payload.html, /−£15\.00/);
    assert.match(payload.html, /Rental adjustment after return/);
    assert.match(payload.html, /href="https:\/\/[^"]+\/account#invoices"[^>]*>View invoice<\/a>/, "The updated invoice button opens authorized account invoices");
    assert.equal(Buffer.from(payload.attachments[0].content, "base64").toString(), "%PDF-refund-test");
    const feePayload = await invoice.invoiceEmail.handler(callCtx(successful, booking, 8), { bookingId: booking._id, refundId: successful._id, prepareOnly: true });
    assert.match(feePayload.html, /Same-day booking fee/, 'The email breaks out the fee included in the original paid amount');
    assert.match(feePayload.html, /£8\.00/);
    assert.match(feePayload.html, /£88\.00/);
    assert.match(feePayload.html, /href="https:\/\/[^"]+\/account#invoices"[^>]*>View invoice<\/a>/, "The original paid invoice uses the same documents destination");

    const fetchesBeforeUnsettled = fetches;
    for (const status of ["pending", "failed"]) {
      const unsettled = { ...successful, status };
      await assert.rejects(invoice.invoiceEmail.handler(callCtx(unsettled), { bookingId: booking._id, refundId: successful._id, prepareOnly: true }), /provider-confirmed/);
    }
    assert.equal(fetches, fetchesBeforeUnsettled, "unsettled refunds cannot render or deliver an invoice");

    const bookings = load("convex/bookings.ts");
    const listing = put("listings", { title: "Sony FX3 body" });
    const lens = put("listings", { title: "24–70mm lens" });
    const item = { ...line, listingId: lens._id, title: lens.title, lineTotal: 20 };
    const paidLines = [{ ...line, listingId: listing._id }, item];
    const itemBooking = put("bookings", {
      accountId: account._id, guestEmail: account.email, status: "confirmed", idVerifyStatus: "verified", checkoutPaidAt: Date.now(),
      stripePaymentIntentId: "pi_item_invoice", paidConfirmedAt: Date.now(), lineItems: paidLines,
      checkoutLineFunding: paidLines.map(entry => ({listingId: entry.listingId, qty: entry.qty, card: entry.lineTotal})),
      subtotal: 100, discount: 0, deliveryFee: 0, creditApplied: 0, depositAmount: 0, total: 100,
    });
    const invoiceArgs = { bookingId: itemBooking._id, key: process.env.INVOICE_SECRET };
    const initialInvoiceData = await bookings.invoiceData.handler(ctx, invoiceArgs);
    await db.patch(itemBooking._id, { invoiceSnapshot: initialInvoiceData });
    const refundArgs = { token: process.env.ADMIN_TOKEN, bookingId: itemBooking._id, lineIndex: 1, reason: "Agreed item refund" };
    await assert.rejects(operations.prepareRefund.handler(ctx, { ...refundArgs, requestId: "item-invoice-too-high", amountPence: 2001 }), /exceeds the amount charged to this item/);
    const itemRefund = await operations.prepareRefund.handler(ctx, { ...refundArgs, requestId: "item-invoice-settle", amountPence: 1200 });
    assert.equal(itemRefund.lineAllocation.listingId, lens._id);
    assert.equal(itemRefund.lineAllocation.amountPence, 1200);
    await operations.bindRefundAllocations.handler(ctx, { id: itemRefund._id, allocations: [{paymentIntentId: "pi_item_invoice", amountPence: 1200}] });
    const itemEmailCtx = {
      runQuery: async (ref, args) => {
        if (ref === "bookings.receiptContext") return db.get(itemBooking._id);
        if (ref === "bookings.invoiceData") return bookings.invoiceData.handler(ctx, args);
        if (ref === "rentalOperations.refundJob") return operations.refundJob.handler(ctx, args);
        if (ref === "rentalOperations.changeRecipient") return operations.changeRecipient.handler(ctx, args);
        throw Error(`Unexpected query: ${ref}`);
      },
    };
    const itemEmailArgs = { bookingId: itemBooking._id, refundId: itemRefund._id, prepareOnly: true };
    const queuedBeforeItem = (await refundRows()).length;
    await operations.recordRefundPart.handler(ctx, { id: itemRefund._id, paymentIntentId: "pi_item_invoice", stripeRefundId: "re_item_invoice", status: "pending" });
    assert.equal((await refundRows()).length, queuedBeforeItem, "Pending refund cannot queue a settled invoice");
    await assert.rejects(invoice.invoiceEmail.handler(itemEmailCtx, itemEmailArgs), /provider-confirmed/);
    await operations.recordRefundPart.handler(ctx, { id: itemRefund._id, paymentIntentId: "pi_item_invoice", stripeRefundId: "re_item_invoice", status: "succeeded" });
    await db.patch(itemBooking._id, { lineItems: [paidLines[0], { ...item, title: "Current replacement kit" }] });
    const itemInvoice = await bookings.invoiceData.handler(ctx, invoiceArgs);
    assert.equal(itemInvoice.total, 100, "Original payment stays intact");
    assert.equal(itemInvoice.rentalRefunded, 12);
    const itemReference = `DBC-R-${String(itemRefund._id).slice(-8).toUpperCase()}`;
    assert.deepEqual(itemInvoice.rentalRefunds, [{reference: itemReference, amount: 12, status: "succeeded", reason: "Agreed item refund", itemTitle: item.title}]);
    const updatedEmail = await invoice.invoiceEmail.handler(itemEmailCtx, itemEmailArgs);
    assert.match(updatedEmail.html, /Refunded item[^\n]*24–70mm lens/);
    assert.match(updatedEmail.html, /−£12\.00/);
    assert.equal(updatedEmail.attachments[0].filename, `DbCinema-invoice-${itemReference}.pdf`);
  } finally {
    global.fetch = priorFetch;
    delete process.env.INVOICE_SECRET;
    delete process.env.ADMIN_TOKEN;
  }
  console.log("PASS rental refund invoice email: provider-confirmed only, bound renter, stable retries, original invoice totals, refund reference/reason and PDF; synthetic data only.");
})().catch(error => {
  delete process.env.INVOICE_SECRET;
  delete process.env.ADMIN_TOKEN;
  console.error(error);
  process.exitCode = 1;
});
