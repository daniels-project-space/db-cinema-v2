const assert = require("node:assert/strict");
const esbuild = require("esbuild");
const { load, db, put, setMock } = require("./lib/rentalTestHarness.cjs");
process.env.ADMIN_TOKEN = "qa-price-invoice-owner";
process.env.INVOICE_SECRET = "qa-price-invoice-server-key";
process.env.GMAIL_TRANSACTIONAL_ENABLED = "false";
process.env.INBOUND_REPLY_ADDRESS = "support@reply.example.invalid";
const sentMail = [];
setMock("./mailer", { sendBusinessMailTracked: async mail => {
  sentMail.push(mail);
  return { sent:true, resendEmailId:`receipt-${sentMail.length}` };
} });

const state = load("convex/rentalPriceState.ts");
const notifications = load("convex/adminNotifications.ts");
const jobs = [];
const ctx = { db, scheduler: { runAfter: async (...args) => jobs.push(args) } };
const now = Date.now();
const owner = put("accounts", { email: "renter@example.invalid", name: "Renter Fixture", emailVerifiedAt: now - 1000 });
const outsider = put("accounts", { email: "outsider@example.invalid" });
for (const [token, account] of [["owner-session", owner], ["outsider-session", outsider]]) {
  put("sessions", { token, accountId: account._id, expiresAt: now + 60000 });
}

function rental(label, withOriginal = true) {
  const stripeSuffix = label.replaceAll("-", "_");
  const line = { listingId: "camera", title: "Camera", qty: 1, start: 1893456000000, end: 1893542400000, lineTotal: 80 };
  const initialInvoice = Object.freeze({ number: `DBC-ORIGINAL-${label}`, total: 80, customerName: owner.name, lineItems: [line] });
  const booking = put("bookings", {
    accountId: owner._id, guestEmail: owner.email, guestName: owner.name, status: "confirmed", currency: "GBP",
    total: 80, subtotal: 80, depositAmount: 0, lineItems: [line], ...(withOriginal ? { invoiceSnapshot: initialInvoice } : {}),
  });
  const adjustment = put("rental_price_adjustments", {
    bookingId: booking._id, accountId: owner._id, status: "awaiting_payment", currentTotal: 80, newTotal: 105,
    delta: 25, acceptedAt: now - 100, acceptedEmail: owner.email, acceptanceText: "I accept an additional payment of £25.00.",
    note: "Agreed extra service", sessionId: `cs_${stripeSuffix}`,
  });
  booking.activePriceAdjustmentId = adjustment._id;
  return { booking, adjustment, initialInvoice, args: { id: adjustment._id, sessionId: adjustment.sessionId, paymentIntentId: `pi_${stripeSuffix}`, amountPence: 2500 } };
}

function attachOriginalEvidence(booking) {
  const signedAt = now - 10000;
  const signed = {
    format: 1, version: "fixture-legacy-v1", acceptedAt: signedAt, signer: owner.name,
    documents: [{ kind: "rental-agreement", version: "fixture-legacy-v1", text: { sections: [] } }],
    particulars: {
      customerName: owner.name, email: owner.email, timeZone: "Europe/London",
      fulfilment: "pickup", address: null, pickupTime: "10:00", returnTime: "18:00",
      lineItems: booking.lineItems, subtotal: booking.subtotal, discount: 0,
      deliveryFee: 0, creditApplied: booking.creditApplied ?? 0, securityPayment: 0, securityHold: 0,
      total: booking.total, currency: "GBP",
    },
  };
  Object.assign(booking, {
    fulfilment: "pickup", pickupTime: "10:00", returnTime: "18:00",
    agreementName: owner.name, agreementSignedAt: signedAt, agreementSnapshot: JSON.stringify(signed),
    stripePaymentIntentId: "pi_historical_original", checkoutPaidAt: signedAt + 1000,
    checkoutPaymentAmountPence: 8000, checkoutPaymentCurrency: "GBP", checkoutPaymentStatus: "paid",
  });
}

(async () => {
  const paid = rental("paid");
  await assert.rejects(state.applyPaid.handler(ctx, { ...paid.args, amountPence: 2499 }), /receipt mismatch/);
  assert.equal(paid.booking.priceAdjustmentCharges, undefined);
  assert.equal((await state.applyPaid.handler(ctx, paid.args)).applied, true);
  const document = paid.booking.priceAdjustmentCharges?.[0]?.invoice;
  assert.ok(document, "an exact applied extra payment must issue its own supplementary invoice");
  assert.equal(document.originalInvoiceNumber, paid.initialInvoice.number);
  assert.equal(document.amountPence, 2500);
  assert.equal(document.issuedAt, paid.adjustment.paidAt);
  assert.equal(paid.booking.invoiceSnapshot, paid.initialInvoice, "original rental invoice stays immutable");
  assert.equal(paid.booking.total, 105);
  assert.equal((await state.applyPaid.handler(ctx, paid.args)).already, true);
  assert.equal(paid.booking.priceAdjustmentCharges.length, 1, "provider replay cannot issue another document");
  await assert.rejects(state.applyPaid.handler(ctx, { ...paid.args, paymentIntentId: "pi_wrong" }), /receipt mismatch/);
  const [delivery] = await db.query("rental_email_deliveries").collect();
  assert.equal(delivery.kind, "price_adjustment_invoice");
  assert.equal(delivery.recipientEmail, owner.email);
  assert.equal(delivery.priceAdjustmentId, paid.adjustment._id);
  assert.equal(delivery.key, `${paid.booking._id}:price_adjustment_invoice:${paid.adjustment._id}`);
  assert.equal((await db.query("rental_email_deliveries").collect()).length, 1);

  const { priceAdjustmentInvoiceData } = load("convex/priceAdjustmentInvoice.ts");
  const details = args => priceAdjustmentInvoiceData.handler(ctx, { bookingId: paid.booking._id, adjustmentId: paid.adjustment._id, ...args });
  const renter = await details({ token: "owner-session" });
  assert.equal(renter?.number, document.number);
  assert.equal(renter?.originalInvoiceNumber, paid.initialInvoice.number);
  assert.equal(renter?.amountPence, 2500);
  assert.equal(renter?.customerName, owner.name);
  assert.doesNotMatch(JSON.stringify(renter), /cs_paid|pi_paid|owner-session|qa-price-invoice-server-key/);
  assert.deepEqual(await details({ token: process.env.ADMIN_TOKEN }), renter);
  assert.deepEqual(await details({ token: process.env.ADMIN_TOKEN, expectedAccountId: owner._id }), renter);
  assert.equal(await details({ token: process.env.ADMIN_TOKEN, expectedAccountId: outsider._id }), null);
  assert.equal(await details({ token: "owner-session", expectedAccountId: owner._id }), null);
  assert.equal(await details({ key: process.env.INVOICE_SECRET, expectedAccountId: owner._id }), null);
  assert.deepEqual(await details({ key: process.env.INVOICE_SECRET }), renter);
  assert.equal(await details({ token: "outsider-session" }), null);
  assert.equal(await details({}), null);
  assert.equal(await details({ key: "unauthorized" }), null);
  process.env.ADMIN_SESSION_BILLING_PORTAL_V2 = "enabled";
  assert.equal(await details({ token: process.env.ADMIN_TOKEN }), null, "billing-session migration cannot be bypassed with the legacy admin token");
  assert.equal(await details({ token: process.env.ADMIN_TOKEN, expectedAccountId: owner._id }), null);
  assert.deepEqual(await details({ token: "owner-session" }), renter, "a renter retains scoped access when billing-session migration is enabled");
  delete process.env.ADMIN_SESSION_BILLING_PORTAL_V2;
  const pending = rental("pending");
  assert.equal(await details({ token: "owner-session", bookingId: pending.booking._id }), null);
  assert.equal(await details({ token: "owner-session", bookingId: pending.booking._id, adjustmentId: pending.adjustment._id }), null);
  paid.booking.status = "returned";
  assert.deepEqual(await details({ token: "owner-session" }), renter, "ownership survives a normal return");
  paid.adjustment.accountId = outsider._id;
  assert.equal(await details({ token: process.env.ADMIN_TOKEN }), null, "an inconsistent receipt cannot be downloaded even by an admin");
  paid.adjustment.accountId = owner._id;
  const { selectedPriceAdjustmentInvoices } = load("convex/adminGafferPayment.ts");
  const listArgs = { bookingId: paid.booking._id, accountId: owner._id, token: process.env.ADMIN_TOKEN };
  assert.deepEqual(await selectedPriceAdjustmentInvoices.handler(ctx, listArgs), {
    documents: [{ adjustmentId: paid.adjustment._id, number: document.number }], incomplete: false,
  });
  await assert.rejects(selectedPriceAdjustmentInvoices.handler(ctx, { ...listArgs, accountId: outsider._id }), /Conversation unavailable/);
  await assert.rejects(selectedPriceAdjustmentInvoices.handler(ctx, { ...listArgs, token: "owner-session" }), /unauthorized/);
  paid.adjustment.paymentIntentId = undefined;
  assert.deepEqual(await selectedPriceAdjustmentInvoices.handler(ctx, listArgs), { documents: [], incomplete: true });
  paid.adjustment.paymentIntentId = paid.args.paymentIntentId;

  const expectedSummary = [{ adjustmentId: paid.adjustment._id, number: document.number, issuedAt: document.issuedAt, amountPence: document.amountPence }];
  const renterPage = await load("convex/accounts.ts").myBookingsPage.handler(ctx, { token: "owner-session", paginationOpts: { cursor: null, numItems: 10 } });
  const adminPage = await load("convex/bookings.ts").adminInvoicePage.handler(ctx, { token: process.env.ADMIN_TOKEN, paginationOpts: { cursor: null, numItems: 10 } });
  for (const result of [renterPage, adminPage]) {
    const row = result.page.find(entry => entry._id === paid.booking._id);
    assert.equal(row.receiptTotal, 80, "the original document row must still show the original paid total");
    assert.deepEqual(row.priceAdjustmentDocuments, expectedSummary, "the supplementary entry contains only its safe summary");
  }
  const pages = () => Promise.all([
    load("convex/accounts.ts").myBookingsPage.handler(ctx, { token:"owner-session", paginationOpts:{cursor:null,numItems:10} }),
    load("convex/bookings.ts").adminInvoicePage.handler(ctx, { token:process.env.ADMIN_TOKEN, paginationOpts:{cursor:null,numItems:10} }),
  ]);
  for (const invalidPayment of [undefined, "pi-invalid"]) {
    paid.adjustment.paymentIntentId = invalidPayment;
    for (const result of await pages()) {
      const row = result.page.find(entry => entry._id === paid.booking._id);
      assert.deepEqual(row.priceAdjustmentDocuments, [], "the library does not offer a PDF whose payment evidence is missing or invalid");
      assert.equal(row.receiptTotal, 80);
    }
  }
  paid.adjustment.paymentIntentId = paid.args.paymentIntentId;

  const built = esbuild.buildSync({
    entryPoints: ["src/app/api/invoice/[id]/route.ts"], bundle: true, write: false,
    format: "cjs", platform: "node", packages: "external",
  });
  const route = { exports: {} };
  new Function("require", "module", "exports", built.outputFiles[0].text)(require, route, route.exports);
  const fetchBefore = global.fetch, urlBefore = process.env.NEXT_PUBLIC_CONVEX_URL, appBefore = process.env.APP_URL;
  process.env.NEXT_PUBLIC_CONVEX_URL = "http://price-invoice-fixture.invalid";
  process.env.APP_URL = process.env.NEXT_PUBLIC_CONVEX_URL;
  let onFetchedDocument;
  global.fetch = async (url, options) => {
    const target = new URL(url);
    if (target.pathname.startsWith("/api/invoice/")) {
      assert.equal(target.origin, process.env.APP_URL);
      assert.equal(options.headers["x-invoice-key"], process.env.INVOICE_SECRET);
      const pdf = await route.exports.GET(
        { nextUrl: target, headers: new Headers(options.headers) },
        { params: Promise.resolve({ id: target.pathname.split("/").at(-1) }) },
      );
      onFetchedDocument?.();
      return pdf;
    }
    assert.equal(url, "http://price-invoice-fixture.invalid/api/query");
    assert.equal(options.cache, "no-store");
    const request = JSON.parse(options.body);
    assert.equal(request.path, "priceAdjustmentInvoice:priceAdjustmentInvoiceData");
    const value = await priceAdjustmentInvoiceData.handler(ctx, request.args);
    return Response.json({ status: "success", value });
  };
  try {
    const url = new URL(`https://www.example.invalid/api/invoice/${paid.booking._id}?phase=price-adjustment&adjustmentId=${paid.adjustment._id}`);
    const request = (token, bookingId = paid.booking._id) => route.exports.GET(
      { nextUrl: url, headers: new Headers(token ? { Authorization: `Bearer ${token}` } : {}) },
      { params: Promise.resolve({ id: bookingId }) },
    );
    for (const token of ["owner-session", process.env.ADMIN_TOKEN]) {
      const pdf = await request(token);
      assert.equal(pdf.status, 200);
      assert.equal(pdf.headers.get("content-type"), "application/pdf");
      assert.equal(pdf.headers.get("cache-control"), "private, no-store");
      assert.match(pdf.headers.get("content-disposition"), new RegExp(document.number));
      assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString(), "%PDF");
    }
    assert.equal((await request("outsider-session")).status, 403);
    assert.equal((await request("owner-session", pending.booking._id)).status, 403);
    url.searchParams.set("expectedAccountId", owner._id);
    assert.equal((await request(process.env.ADMIN_TOKEN)).status, 200);
    assert.equal((await request("owner-session")).status, 403);
    url.searchParams.set("expectedAccountId", outsider._id);
    assert.equal((await request(process.env.ADMIN_TOKEN)).status, 403);
    url.searchParams.delete("expectedAccountId");
    url.searchParams.set("token", "owner-session");
    assert.equal((await request()).status, 403, "this download cannot take a session token in its URL");

    const sent = [], blobs = new Map();
    setMock("./lib/mailer", { sendBusinessMailTracked: async payload => {
      sent.push(payload);
      return { sent: true, resendEmailId: "fixture-mail" };
    } });
    const mail = load("convex/rentalEmailMail.ts");
    const mailPreparation = load("convex/invoice.ts");
    const deliveries = load("convex/rentalEmailDelivery.ts");
    const invoiceQueries = load("convex/priceAdjustmentInvoice.ts");
    const modules = { rentalEmailDelivery: deliveries, invoice: mailPreparation, priceAdjustmentInvoice: invoiceQueries };
    const mailCtx = {
      ...ctx,
      storage: {
        async store(blob) { const id = `blob-${blobs.size + 1}`; blobs.set(id, blob); return id; },
        async get(id) { return blobs.get(id) ?? null; },
        async delete(id) { blobs.delete(id); },
      },
    };
    const call = (ref, args) => {
      if (ref === "emailInbox.prepareRentalEmailThread") return { ok: true, tracked: false };
      const [id, fn] = ref.split(".");
      return modules[id][fn].handler(mailCtx, args);
    };
    Object.assign(mailCtx, { runQuery: call, runMutation: call, runAction: call });
    async function dispatch(row) {
      assert.equal(await deliveries.dispatchOne.handler(mailCtx, { deliveryId: row._id }), true);
      await mail.deliver.handler(mailCtx, { deliveryId: row._id, generation: row.generation });
    }
    await dispatch(delivery);
    assert.equal(delivery.state, "sent");
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, owner.email);
    assert.equal(sent[0].deliveryKey, delivery.key);
    assert.equal(sent[0].attachments[0].filename, `${document.number}.pdf`);
    assert.equal(Buffer.from(sent[0].attachments[0].content, "base64").subarray(0, 5).toString(), "%PDF-");
    assert.match(sent[0].html, /#invoices/);
    await mail.deliver.handler(mailCtx, { deliveryId: delivery._id, generation: delivery.generation });
    assert.equal(sent.length, 1, "a repeated worker invocation cannot re-send");

    const queuedBeforeEmailChange = rental("mail-race");
    await state.applyPaid.handler(ctx, queuedBeforeEmailChange.args);
    const stale = (await db.query("rental_email_deliveries").collect()).find(row => row.bookingId === queuedBeforeEmailChange.booking._id);
    const oldRecipient = owner.email;
    onFetchedDocument = () => { owner.email = "changed@example.invalid"; };
    await dispatch(stale);
    assert.equal(stale.state, "skipped");
    assert.equal(sent.length, 1, "a contact change during PDF rendering prevents dispatch");
    owner.email = oldRecipient;
    onFetchedDocument = undefined;
  } finally {
    global.fetch = fetchBefore;
    if (urlBefore === undefined) delete process.env.NEXT_PUBLIC_CONVEX_URL;
    else process.env.NEXT_PUBLIC_CONVEX_URL = urlBefore;
    if (appBefore === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = appBefore;
  }

  const legacy = rental("missing-original", false);
  assert.equal((await state.applyPaid.handler(ctx, legacy.args)).applied, true, "an inherited payment does not fail because legacy invoice evidence is missing");
  assert.equal(legacy.booking.total, 105);
  assert.equal(legacy.booking.priceAdjustmentCharges[0].invoice, undefined, "missing original evidence must not fabricate a document");
  assert.equal(await details({ token: "owner-session", bookingId: legacy.booking._id, adjustmentId: legacy.adjustment._id }), null);
  assert.equal((await state.applyPaid.handler(ctx, legacy.args)).already, true);
  const adminArgs = { bookingId: legacy.booking._id, token: process.env.ADMIN_TOKEN, admin: true };
  const [adminRow] = await state.list.handler(ctx, adminArgs);
  assert.equal(adminRow.invoiceReview, "Original invoice evidence unavailable.");
  const history = await state.adminHistory.handler(ctx, { ...adminArgs, paginationOpts: { cursor: null, numItems: 10 } });
  assert.equal(history.page[0].invoiceReview, adminRow.invoiceReview);
  const [renterRow] = await state.list.handler(ctx, { bookingId: legacy.booking._id, token: "owner-session" });
  assert.equal(Object.hasOwn(renterRow, "invoiceReview"), false, "invoice incident details stay admin-only");
  assert.equal(renterRow.invoiceReady, false);
  for (let i=0;i<32;i++) put("rental_price_adjustments", { bookingId:paid.booking._id, accountId:owner._id, status:"withdrawn" });
  const historical = await state.list.handler(ctx, { bookingId:paid.booking._id, token:"owner-session", adjustmentId:paid.adjustment._id });
  assert.deepEqual(historical.map(row=>[row.id,row.invoiceReady]),[[paid.adjustment._id,true]]);
  assert.deepEqual(await state.list.handler(ctx, { bookingId:legacy.booking._id, token:"owner-session", adjustmentId:paid.adjustment._id }),[]);
  assert.equal(renterRow.settlementNeedsReview, false, "missing original invoice is not a ledger mismatch");
  const legacyCharges = legacy.booking.priceAdjustmentCharges;
  await db.patch(legacy.booking._id, { priceAdjustmentCharges: [] });
  const [unpostedRenterRow] = await state.list.handler(ctx, { bookingId: legacy.booking._id, token: "owner-session" });
  assert.equal(unpostedRenterRow.settlementNeedsReview, true);
  assert.equal(Object.hasOwn(unpostedRenterRow, "settlementPaymentReference"), false);
  const unpostedHistory = await state.adminHistory.handler(ctx, { ...adminArgs, paginationOpts: { cursor: null, numItems: 10 } });
  assert.equal(unpostedHistory.page[0].settlementNeedsReview, true);
  assert.equal(unpostedHistory.page[0].settlementPaymentReference, legacy.args.paymentIntentId);
  assert.equal(unpostedHistory.page[0].invoiceReview, undefined, "a missing charge creates a payment review before any invoice review");
  await db.patch(legacy.booking._id, { priceAdjustmentCharges: legacyCharges });
  const notices = await db.query("admin_notifications").withIndex("by_event", q => q.eq("eventKey", `price-adjustment-invoice-review:${legacy.adjustment._id}`)).collect();
  assert.equal(notices.length, 1, "provider replay creates no second invoice review alert");
  assert.equal(notices[0].bookingId, legacy.booking._id);
  assert.equal(notices[0].kind, "rental_invoice_review");
  assert.doesNotMatch(JSON.stringify(notices[0]), /pi_missing_original|owner-session|Renter Fixture/);
  assert(await notifications.currentAdminNotification(ctx, notices[0]), "The settled adjustment with missing evidence remains actionable");

  const atProposal = rental("before-proposal", false);
  attachOriginalEvidence(atProposal.booking);
  atProposal.booking.activePriceAdjustmentId = undefined;
  await db.delete(atProposal.adjustment._id);
  const preview = await state.preview.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: atProposal.booking._id, newTotal: 105 });
  assert.equal(atProposal.booking.invoiceSnapshot, undefined, "viewing the price preview makes no invoice writes");
  const proposal = { token: process.env.ADMIN_TOKEN, bookingId: atProposal.booking._id, requestId: "fixture-proposal-snapshot", confirmed: true, newTotal: 105, expectedSnapshot: preview.snapshot };
  const proposedId = await state.propose.handler(ctx, proposal);
  assert.equal(atProposal.booking.invoiceSnapshot.total, 80, "the original is frozen before the proposal is published");
  const proposalOriginal = atProposal.booking.invoiceSnapshot;
  assert.equal(await state.propose.handler(ctx, proposal), proposedId);
  assert.equal(atProposal.booking.invoiceSnapshot, proposalOriginal, "the proposed-payment retry leaves the original intact");
  await state.accept.handler(ctx, { token: "owner-session", id: proposedId, expectedNewTotal: 105, expectedDelta: 25 });
  await state.bindSession.handler(ctx, { id: proposedId, sessionId: "cs_test_legacy_proposal", url: "https://checkout.stripe.com/c/pay/cs_test_legacy_proposal" });
  await state.applyPaid.handler(ctx, { id: proposedId, sessionId: "cs_test_legacy_proposal", paymentIntentId: "pi_legacy_proposal", amountPence: 2500 });
  assert.equal(atProposal.booking.invoiceSnapshot, proposalOriginal);
  assert.equal(atProposal.booking.priceAdjustmentCharges[0].invoice.originalInvoiceNumber, proposalOriginal.number);

  const inFlight = rental("already-proposed", false);
  attachOriginalEvidence(inFlight.booking);
  assert.equal((await state.applyPaid.handler(ctx, inFlight.args)).applied, true);
  assert.equal(inFlight.booking.total, 105);
  assert.equal(inFlight.booking.invoiceSnapshot.total, 80, "an already-accepted legacy proposal freezes the pre-change value at settlement");
  assert.equal(inFlight.booking.invoiceSnapshot.lineItems.length, 1, "the original must exclude the paid adjustment");
  assert.equal(inFlight.booking.priceAdjustmentCharges[0].invoice.amountPence, 2500);
  const recoveredDetails = await details({ token: "owner-session", bookingId: inFlight.booking._id, adjustmentId: inFlight.adjustment._id });
  assert.equal(recoveredDetails?.originalInvoiceNumber, inFlight.booking.invoiceSnapshot.number);
  assert.equal((await db.query("rental_email_deliveries").collect()).filter(row => row.bookingId === inFlight.booking._id && row.kind === "price_adjustment_invoice").length, 1);
  const issued = await state.list.handler(ctx, { ...adminArgs, bookingId: inFlight.booking._id });
  assert.equal(issued[0].invoiceReview, undefined);
  // Use the trusted fields from a real issued document to model backfilled evidence
  // for the original incident, including its own immutable adjustment ID and receipt time.
  const recoveredOriginal = inFlight.booking.invoiceSnapshot;
  const charge = legacy.booking.priceAdjustmentCharges[0];
  const recoveredInvoice = {
    ...inFlight.booking.priceAdjustmentCharges[0].invoice,
    number: load("shared/priceAdjustmentInvoice.ts").priceAdjustmentInvoiceNumber(legacy.adjustment._id),
    issuedAt: legacy.adjustment.paidAt,
  };
  await db.patch(legacy.booking._id, { invoiceSnapshot: recoveredOriginal, priceAdjustmentCharges: [{ ...charge, invoice: { ...recoveredInvoice, amountPence: 2501 } }] });
  assert(await notifications.currentAdminNotification(ctx, notices[0]), "A mismatching invoice amount cannot clear payment review");
  await db.patch(legacy.booking._id, { priceAdjustmentCharges: [{ ...charge, invoice: recoveredInvoice }] });
  assert(await details({ token: "owner-session", bookingId: legacy.booking._id, adjustmentId: legacy.adjustment._id }), "Recovered invoice passes the renter's actual invoice read");
  assert.equal(await notifications.currentAdminNotification(ctx, notices[0]), null, "Exact recovered invoice retires the earlier review alert");
  assert(await db.get(notices[0]._id), "Payment review history is retained");

  const olderReceipt = rental("historical-receipt", false);
  attachOriginalEvidence(olderReceipt.booking);
  olderReceipt.booking.paidConfirmedAt = olderReceipt.booking.checkoutPaidAt;
  for (const field of ["checkoutPaidAt", "checkoutPaymentAmountPence", "checkoutPaymentCurrency", "checkoutPaymentStatus"]) delete olderReceipt.booking[field];
  assert.equal((await state.applyPaid.handler(ctx, olderReceipt.args)).applied, true);
  assert.equal(olderReceipt.booking.invoiceSnapshot.total, 80);

  const coveredByCredit = rental("original-paid-by-credit", false);
  coveredByCredit.booking.total = 0;
  coveredByCredit.booking.creditApplied = 80;
  attachOriginalEvidence(coveredByCredit.booking);
  delete coveredByCredit.booking.stripePaymentIntentId;
  Object.assign(coveredByCredit.booking, { checkoutPaymentAmountPence: 0, checkoutPaymentStatus: "no_payment_required", checkoutCreditState: "spent" });
  Object.assign(coveredByCredit.adjustment, { currentTotal: 0, newTotal: 25 });
  assert.equal((await state.applyPaid.handler(ctx, coveredByCredit.args)).applied, true);
  assert.equal(coveredByCredit.booking.invoiceSnapshot.total, 0, "an independently settled credit checkout keeps its zero original card payment");
  assert.equal(coveredByCredit.booking.invoiceSnapshot.creditApplied, 80);
  assert.equal(coveredByCredit.booking.priceAdjustmentCharges[0].invoice.amountPence, 2500);

  const edited = rental("legacy-edited", false);
  attachOriginalEvidence(edited.booking);
  edited.booking.lineItems[0].title = "Edited after checkout";
  const changedHistory = rental("prior-change", false);
  attachOriginalEvidence(changedHistory.booking);
  put("rental_additions", { bookingId: changedHistory.booking._id, status: "applied" });
  const projectionMissing = rental("prior-price-projection-missing", false);
  attachOriginalEvidence(projectionMissing.booking);
  put("rental_price_adjustments", { bookingId: projectionMissing.booking._id, status: "applied" });
  const receiptMismatch = rental("receipt-mismatch", false);
  attachOriginalEvidence(receiptMismatch.booking);
  receiptMismatch.booking.checkoutPaymentAmountPence = 7900;
  const feeMismatch = rental("legacy-fee-mismatch", false);
  attachOriginalEvidence(feeMismatch.booking);
  feeMismatch.booking.sameDayFee = 8;
  const depositReturned = rental("legacy-refunded-deposit", false);
  attachOriginalEvidence(depositReturned.booking);
  Object.assign(depositReturned.booking, { depositRefunded: true, depositRefundAmount: 50 });
  const cancellationRefund = rental("legacy-cancellation-refund", false);
  attachOriginalEvidence(cancellationRefund.booking);
  cancellationRefund.booking.refundAmount = 20;
  for (const unsafe of [edited, changedHistory, projectionMissing, receiptMismatch, feeMismatch, depositReturned, cancellationRefund]) {
    assert.equal((await state.applyPaid.handler(ctx, unsafe.args)).applied, true, "a known paid adjustment still settles when original evidence conflicts");
    assert.equal(unsafe.booking.total, 105);
    assert.equal(unsafe.booking.invoiceSnapshot, undefined);
    assert.equal(unsafe.booking.priceAdjustmentCharges[0].invoice, undefined);
  }
  const inbox = load("convex/emailInbox.ts");
  const notify = load("convex/notify.ts");
  const operations = load("convex/rentalOperations.ts");
  const emailCtx = {
    ...ctx,
    runQuery: (ref, args) => ref === "rentalPriceState.context" ? state.context.handler(ctx, args)
      : operations.changeRecipient.handler(ctx, args),
    runMutation: (ref, args) => inbox[ref.split(".").at(-1)].handler(ctx, args),
  };
  const receiptJob = fixture => jobs.find(([, ref, args]) =>
    ref === "notify.priceAdjustmentReceipt" && args.adjustmentId === fixture.adjustment._id)?.[2];
  assert.ok(receiptJob(edited), "An applied adjustment with no original invoice queues an explicit payment receipt");
  await notify.priceAdjustmentReceipt.handler(emailCtx, receiptJob(edited));
  await notify.priceAdjustmentReceipt.handler(emailCtx, receiptJob(edited));
  assert.equal(sentMail.length, 1, "The same adjustment cannot send two plain receipts");
  assert.equal(sentMail[0].to, owner.email);
  assert.match(sentMail[0].text, /additional payment is confirmed/i);
  assert.match(sentMail[0].text, /£25\.00/);
  assert.match(sentMail[0].text, new RegExp(`rental=${edited.booking._id}#chat`));
  assert.equal(sentMail[0].attachments, undefined, "A plain receipt does not fabricate a supplementary invoice");
  await db.patch(changedHistory.booking._id, { accountId: outsider._id, guestEmail: outsider.email });
  await notify.priceAdjustmentReceipt.handler(emailCtx, receiptJob(changedHistory));
  await notify.priceAdjustmentReceipt.handler(emailCtx, { ...receiptJob(edited), bookingId: feeMismatch.booking._id });
  await notify.priceAdjustmentReceipt.handler(emailCtx, { bookingId: paid.booking._id, adjustmentId: paid.adjustment._id });
  assert.equal(sentMail.length, 1, "Reassignment, cross-booking IDs and an existing invoice all suppress the fallback");
  console.log("PASS paid price adjustments preserve or recover signed unchanged originals, issue private supplementary PDFs once, and flag unprovable originals to the team without blocking settlement. Synthetic only.");
})().catch(error => { console.error(error); process.exitCode = 1; });
