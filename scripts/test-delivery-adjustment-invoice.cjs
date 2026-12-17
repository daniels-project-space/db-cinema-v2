const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), Module = require("node:module"), ts = require("typescript");
const { spawnSync } = require("node:child_process");
const { pathToFileURL } = require("node:url");
const { load, db, put, tables, setMock } = require("./lib/rentalTestHarness.cjs");

const sent = [];
const mailer = { sendBusinessMailTracked: async payload => { sent.push(payload); return { sent: true, ambiguous: false, resendEmailId: "synthetic" }; } };
setMock("./lib/mailer", mailer);
setMock("./mailer", mailer);
const deliveryInvoice = load("convex/deliveryInvoice.ts");
const invoice = load("convex/invoice.ts");
const emailInbox = load("convex/emailInbox.ts");
const handlers = { ...deliveryInvoice, ...invoice, ...emailInbox };
const scheduled = [];
const context = { db, scheduler: { runAfter: async (...args) => scheduled.push(args) }, runMutation: async (reference, args) => handlers[reference.split(".").at(-1)].handler(context, args), runQuery: async (reference, args) => handlers[reference.split(".").at(-1)].handler(context, args) };
const account = put("accounts", { email: "renter@example.invalid", emailVerifiedAt: Date.now() });
const foreignAccount = put("accounts", { email: account.email, emailVerifiedAt: Date.now(), blockedAt: Date.now() });
const booking = put("bookings", { accountId: account._id, guestEmail: account.email, status: "confirmed", fulfilment: "delivery" });
const quote = put("rental_delivery_quotes", { bookingId: booking._id, accountId: account._id, status: "paid", amountPence: 1800, cardPaidPence: 1100, creditAppliedPence: 700, deliveryLegs: "round_trip", checkoutSessionId: "cs_fixture_delivery_invoice", paymentIntentId: "pi_fixture_delivery_invoice" });
booking.deliveryQuoteId = quote._id;
const receipt = put("rental_delivery_receipts", { quoteId: quote._id, bookingId: booking._id, accountId: account._id, recipientEmail: account.email, originalInvoiceNumber: "DBC-ORIGINAL", issuedAt: Date.now(), deliveryLegs: "round_trip", amountPence: 1800, cardPaidPence: 1100, creditAppliedPence: 700, emailState: "pending", lastAttemptAt: 0 });
const previousFetch = global.fetch;
let afterPdfRead;
global.fetch = async (url, options) => {
  if (!String(url).includes("/api/invoice/")) return previousFetch(url, options);
  if (afterPdfRead) await afterPdfRead();
  return new Response(Buffer.from("%PDF-1.4\nsynthetic\n%%EOF"), { status: 200, headers: { "content-type": "application/pdf" } });
};
process.env.INVOICE_SECRET = "synthetic-key";
process.env.ADMIN_TOKEN = "synthetic-admin-token";
process.env.APP_URL = "https://example.invalid";
process.env.INBOUND_REPLY_ADDRESS = "support@resend-inbox.example.invalid";

async function customerDeliveryInvoiceChecks() {
  const { customerReceiptData, customerReceiptSummaries } = deliveryInvoice;
  const expiresAt = Date.now() + 60_000;
  put("sessions", { token: "renter", accountId: account._id, expiresAt });
  put("sessions", { token: "foreign", accountId: foreignAccount._id, expiresAt });
  put("sessions", { token: "expired", accountId: account._id, expiresAt: 1 });
  put("sessions", { token: "missing-expiry", accountId: account._id });
  const detail = (token, bookingId = booking._id) => customerReceiptData.handler(context, { token, receiptId: receipt._id, bookingId });
  const summaries = token => customerReceiptSummaries.handler(context, { token, bookingIds: [booking._id, booking._id, "others-booking"] });
  const expected = { bookingId: booking._id, receiptId: receipt._id, number: `DBC-D-${quote._id}`, issuedAt: receipt.issuedAt, originalInvoiceNumber: "DBC-ORIGINAL", deliveryLegs: "round_trip", amountPence: 1800, cardPaidPence: 1100, creditAppliedPence: 700 };
  assert.deepEqual(await summaries("renter"), [expected], "the listing excludes duplicate bookings and private worker data");
  assert.deepEqual(await detail("renter"), { ...expected, documentNumber: expected.number, customerName: null });
  foreignAccount.blockedAt = undefined;
  for (const token of ["foreign", "expired", "missing-expiry", "invalid", process.env.ADMIN_TOKEN]) {
    assert.equal(await detail(token), null);
    assert.deepEqual(await summaries(token), []);
  }
  foreignAccount.blockedAt = Date.now();
  for (const accountPatch of [{ blockedAt: Date.now() }, { emailVerificationRequired: true }]) {
    Object.assign(account, accountPatch);
    assert.equal(await detail("renter"), null);
    assert.deepEqual(await summaries("renter"), []);
    for (const key of Object.keys(accountPatch)) delete account[key];
  }
  assert.equal(await detail("renter", "different-booking"), null);
  for (const [field, tampered] of [["accountId", foreignAccount._id], ["status", "checkout_open"], ["deliveryLegs", "collection_only"], ["cardPaidPence", 1000]]) {
    const saved = quote[field];
    quote[field] = tampered;
    assert.equal(await detail("renter"), null);
    assert.deepEqual(await summaries("renter"), []);
    quote[field] = saved;
  }
  const zeroQuote = put("rental_delivery_quotes", { ...quote, _id: "customer-free-delivery-quote", deliveryLegs: "collection_only",
    amountPence: 0, cardPaidPence: 0, cardDuePence: 0, creditAppliedPence: 0, checkoutSessionId: undefined, paymentIntentId: undefined });
  const zeroReceipt = put("rental_delivery_receipts", { ...receipt, _id: "customer-free-delivery-receipt", quoteId: zeroQuote._id, deliveryLegs: "collection_only", amountPence: 0, cardPaidPence: 0, creditAppliedPence: 0 });
  booking.deliveryQuoteId = zeroQuote._id;
  receipt.emailState = "review";
  assert.equal((await detail("renter")).amountPence, 1800, "a later delivery quote and failed email preserve the original document");
  assert.deepEqual((await summaries("renter")).map(row => [row.receiptId, row.deliveryLegs, row.amountPence]), [[receipt._id, "round_trip", 1800], [zeroReceipt._id, "collection_only", 0]]);
  booking.deliveryQuoteId = quote._id;
  receipt.emailState = "pending";
  const receipts = tables.get("rental_delivery_receipts");
  receipts.splice(receipts.indexOf(zeroReceipt), 1);
}

async function customerDeliveryInvoiceRouteChecks() {
  const root = path.join(__dirname, "..");
  const temp = fs.mkdtempSync(path.join(root, ".tmp-delivery-invoice-route-"));
  const route = path.join(temp, "route.mjs");
  const fetchBeforeRoute = global.fetch;
  const previousBackend = process.env.NEXT_PUBLIC_CONVEX_URL;
  const requests = [];
  try {
    await require("esbuild").build({ entryPoints: [path.join(root, "src/app/api/invoice/[id]/route.ts")], outfile: route,
      bundle: true, format: "esm", platform: "node", packages: "external", jsx: "automatic", alias: { "@": path.join(root, "src") } });
    const { GET } = await import(pathToFileURL(route).href);
    process.env.NEXT_PUBLIC_CONVEX_URL = "https://invoice-fixture.invalid";
    global.fetch = async (target, options) => {
      assert.equal(target, "https://invoice-fixture.invalid/api/query");
      assert.equal(options.cache, "no-store");
      const request = JSON.parse(options.body);
      requests.push(request);
      if (request.path === "deliveryInvoice:staffDeliveryInvoiceData" && request.args.token === "d".repeat(64)) {
        assert.equal(options.headers.Authorization, "Bearer fixture.identity.token");
        assert.doesNotMatch(JSON.stringify(request), /fixture\.identity\.token/);
        return Response.json({ status: "success", value: await deliveryInvoice.staffDeliveryInvoiceData.handler(context, { ...request.args, token: process.env.ADMIN_TOKEN }) });
      }
      const handler = deliveryInvoice[request.path.split(":")[1]];
      return Response.json({ status: "success", value: await handler.handler(context, request.args) });
    };
    const download = (phase, headers = {}, bookingId = booking._id, suffix = "") => {
      const url = new URL(`https://test.invalid/api/invoice/${bookingId}?phase=${phase}&receiptId=${receipt._id}${suffix}`);
      return GET({ nextUrl: url, headers: new Headers(headers) }, { params: Promise.resolve({ id: bookingId }) });
    };
    const owner = { authorization: "Bearer renter" };
    const serviceKey = { "x-invoice-key": process.env.INVOICE_SECRET };
    assert.equal((await download("delivery-receipt")).status, 403);
    assert.equal((await download("delivery-receipt", {}, booking._id, "&token=renter")).status, 403);
    assert.equal((await download("delivery-receipt", serviceKey)).status, 403);
    assert.equal((await download("delivery-receipt", { ...owner, ...serviceKey })).status, 403);
    assert.equal((await download("delivery-receipt", { ...owner, "x-invoice-key": "" })).status, 403);
    assert.equal((await download("delivery-adjustment", owner)).status, 403);
    assert.equal(requests.length, 0, "an invalid credential path does not query document data");
    assert.equal((await download("delivery-receipt", { authorization: "Bearer foreign" })).status, 403);
    assert.equal((await download("delivery-receipt", owner, "wrong-booking")).status, 403);
    const response = await download("delivery-receipt", owner);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.equal(response.headers.get("content-type"), "application/pdf");
    assert.equal(requests.at(-1).path, "deliveryInvoice:customerReceiptData");
    assert.deepEqual(requests.at(-1).args, { receiptId: receipt._id, bookingId: booking._id, token: "renter" });
    const pdf = Buffer.from(await response.arrayBuffer());
    const extracted = spawnSync("pdftotext", ["-layout", "-", "-"], { input: pdf, encoding: "utf8" });
    assert.equal(extracted.status, 0);
    assert.match(extracted.stdout, /Delivery and collection\s+£18\.00/);
    assert.match(extracted.stdout, /Paid by card\s+£11\.00/);
    assert.match(extracted.stdout, /Account credit applied\s+£7\.00/);
    assert.equal((await download("delivery-adjustment", serviceKey)).status, 200);
    assert.equal(requests.at(-1).path, "deliveryInvoice:deliveryInvoiceData");
    const staff = { authorization: `Bearer ${process.env.ADMIN_TOKEN}` };
    const selected = `&expectedAccountId=${account._id}`;
    const staffPhase = "staff-delivery-receipt";
    assert.equal((await download(staffPhase, staff)).status, 403);
    assert.equal((await download(staffPhase, serviceKey, booking._id, selected)).status, 403);
    assert.equal((await download(staffPhase, staff, booking._id, `${selected}&token=renter`)).status, 403);
    assert.equal((await download(staffPhase, { ...staff, "x-invoice-key": "" }, booking._id, selected)).status, 403);
    assert.equal((await download(staffPhase, owner, booking._id, selected)).status, 403);
    assert.equal((await download(staffPhase, staff, "wrong-booking", selected)).status, 403);
    assert.equal((await download(staffPhase, staff, booking._id, `&expectedAccountId=${foreignAccount._id}`)).status, 403);
    const scopedSession = { authorization: "Bearer fixture.identity.token", "x-dbc-admin-session": "d".repeat(64) };
    assert.equal((await download("delivery-receipt", { ...owner, "x-dbc-admin-session": scopedSession["x-dbc-admin-session"] })).status, 403);
    assert.equal((await download(staffPhase, { ...scopedSession, authorization: "Bearer malformed" }, booking._id, selected)).status, 403);
    assert.equal((await download(staffPhase, scopedSession, booking._id, selected)).status, 200);
    const staffResponse = await download(staffPhase, staff, booking._id, selected);
    assert.equal(staffResponse.status, 200);
    assert.equal(staffResponse.headers.get("cache-control"), "private, no-store");
    assert.equal(requests.at(-1).path, "deliveryInvoice:staffDeliveryInvoiceData");
    assert.deepEqual(requests.at(-1).args, { receiptId: receipt._id, bookingId: booking._id, token: process.env.ADMIN_TOKEN, expectedAccountId: account._id });
    const staffPdf = spawnSync("pdftotext", ["-layout", "-", "-"], { input: Buffer.from(await staffResponse.arrayBuffer()), encoding: "utf8" });
    assert.equal(staffPdf.status, 0);
    assert.match(staffPdf.stdout, /Delivery and collection\s+£18\.00/);
    booking.accountId = foreignAccount._id;
    try {
      assert.equal((await download(staffPhase, staff, booking._id, selected)).status, 403);
      await assert.rejects(deliveryInvoice.selectedDeliveryInvoices.handler(context, { token: process.env.ADMIN_TOKEN, bookingId: booking._id, expectedAccountId: account._id }), /Conversation unavailable/);
    } finally { booking.accountId = account._id; }
    const docs = await deliveryInvoice.selectedDeliveryInvoices.handler(context, { token: process.env.ADMIN_TOKEN, bookingId: booking._id, expectedAccountId: account._id });
    assert.deepEqual(docs, { documents: [{ receiptId: receipt._id, deliveryLegs: "round_trip", issuedAt: receipt.issuedAt }], incomplete: false });

  } finally {
    global.fetch = fetchBeforeRoute;
    if (previousBackend === undefined) delete process.env.NEXT_PUBLIC_CONVEX_URL;
    else process.env.NEXT_PUBLIC_CONVEX_URL = previousBackend;
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

(async () => {
  await customerDeliveryInvoiceChecks();
  await customerDeliveryInvoiceRouteChecks();
  const args = { receiptId: receipt._id, bookingId: booking._id, key: process.env.INVOICE_SECRET };
  assert.equal(await deliveryInvoice.deliveryInvoiceData.handler(context, { ...args, key: "wrong" }), null);
  assert.equal(await deliveryInvoice.deliveryInvoiceData.handler(context, { ...args, bookingId: "other" }), null);
  const data = await deliveryInvoice.deliveryInvoiceData.handler(context, args);
  assert.equal(data.amountPence, 1800);
  assert.equal(data.cardPaidPence, 1100);
  assert.equal(data.creditAppliedPence, 700);
  assert.equal(data.originalInvoiceNumber, "DBC-ORIGINAL");
  booking.deliveryQuoteId = "later-delivery-quote";
  assert.ok(await deliveryInvoice.deliveryInvoiceData.handler(context, args), "a later delivery change cannot erase a settled historical invoice");
  booking.deliveryQuoteId = quote._id;
  booking.accountId = "other";
  assert.equal(await deliveryInvoice.claimDeliveryInvoiceEmail.handler(context, { receiptId: receipt._id }), null);
  assert.ok(receipt.lastAttemptAt > Date.now() - 1000, "ineligible receipts must leave the front of the bounded retry queue");
  assert.equal(await deliveryInvoice.deliveryInvoiceData.handler(context, args), null);
  booking.accountId = account._id;
  receipt.lastAttemptAt = 0;
  quote.cardPaidPence = 1000;
  assert.equal(await deliveryInvoice.claimDeliveryInvoiceEmail.handler(context, { receiptId: receipt._id }), null);
  quote.cardPaidPence = 1100;
  receipt.lastAttemptAt = 0;
  receipt.emailAttempts = 0;
  const claim = await deliveryInvoice.claimDeliveryInvoiceEmail.handler(context, { receiptId: receipt._id });
  assert.ok(claim, "the first worker obtains the receipt lease");
  assert.equal(await deliveryInvoice.claimDeliveryInvoiceEmail.handler(context, { receiptId: receipt._id }), null, "another worker cannot claim the active lease");
  await assert.rejects(deliveryInvoice.markDeliveryInvoiceEmailSent.handler(context, { receiptId: receipt._id, claimAt: claim.claimAt - 1 }), /claim expired/);
  receipt.lastAttemptAt = Date.now() - 5 * 60_000 - 1;
  account.email = "changed@example.invalid";
  assert.equal(await deliveryInvoice.claimDeliveryInvoiceEmail.handler(context, { receiptId: receipt._id }), null, "an unverified changed email cannot receive the invoice");
  account.email = receipt.recipientEmail;
  receipt.lastAttemptAt = 0;
  receipt.emailAttempts = 0;
  const transferredAccount = put("accounts", { email: account.email, emailVerifiedAt: Date.now(), blockedAt: Date.now() });
  afterPdfRead = async () => {
    assert.ok(await deliveryInvoice.deliveryInvoiceData.handler(context, args), "The original receipt is eligible when its private PDF is rendered");
    account.blockedAt = Date.now();
    transferredAccount.blockedAt = undefined;
    booking.accountId = transferredAccount._id;
  };
  assert.deepEqual(await invoice.deliveryAdjustmentEmail.handler(context, { receiptId: receipt._id }), { sent: false },
    "A different verified account at the same email cannot receive the former owner's rendered delivery invoice");
  assert.equal(sent.length, 0);
  assert.equal(receipt.emailState, "pending");
  assert.equal((tables.get("email_messages") ?? []).length, 0, "Ineligible invoice data must not be copied to the inbox");
  afterPdfRead = undefined;
  account.blockedAt = undefined;
  transferredAccount.blockedAt = Date.now();
  booking.accountId = account._id;
  receipt.lastAttemptAt = Date.now() - 5 * 60_000 - 1;
  receipt.emailAttempts = 0;
  afterPdfRead = async () => { quote.cardPaidPence = 1099; };
  assert.deepEqual(await invoice.deliveryAdjustmentEmail.handler(context, { receiptId: receipt._id }), { sent: false });
  assert.equal(sent.length, 0, "A receipt mismatch during rendering prevents sending the PDF");
  afterPdfRead = undefined;
  quote.cardPaidPence = 1100;
  receipt.lastAttemptAt = Date.now() - 5 * 60_000 - 1;
  const normalQuery = context.runQuery;
  context.runQuery = (reference, params) => {
    if (reference.endsWith(".beforeRentalDeliveryAdjustmentEmail")) receipt.originalInvoiceNumber = "DBC-CORRECTED";
    return normalQuery(reference, params);
  };
  assert.deepEqual(await invoice.deliveryAdjustmentEmail.handler(context, { receiptId: receipt._id }), { sent: false });
  assert.equal(sent.length, 0, "A correction after the outbox claim suppresses its obsolete PDF");
  context.runQuery = normalQuery;
  receipt.lastAttemptAt = Date.now() - 5 * 60_000 - 1;
  assert.deepEqual(await invoice.deliveryAdjustmentEmail.handler(context, { receiptId: receipt._id }), { sent: true });
  assert.equal(sent.length, 1);
  assert.match(sent[0].html, /£18\.00/);
  assert.match(sent[0].html, /£11\.00/);
  assert.match(sent[0].html, /£7\.00/);
  assert.equal(sent[0].deliveryKey, `rental-context:rental-invoice:delivery-${receipt._id}`);
  assert.equal(Buffer.from(sent[0].attachments[0].content, "base64").subarray(0, 5).toString(), "%PDF-");
  assert.deepEqual(await invoice.deliveryAdjustmentEmail.handler(context, { receiptId: receipt._id }), { sent: false, waiting: true });
  assert.equal(sent.length, 1);
  assert.equal(tables.get("email_messages").filter(row => row.providerId === sent[0].deliveryKey).length, 1);
  const reviewQuote = put("rental_delivery_quotes", { ...quote, _id: "rental_delivery_quotes-review" });
  const review = put("rental_delivery_receipts", { ...receipt, _id: "rental_delivery_receipts-review", quoteId: reviewQuote._id, emailState: "pending", lastAttemptAt: 0, emailAttempts: 3 });
  assert.equal(await deliveryInvoice.claimDeliveryInvoiceEmail.handler(context, { receiptId: review._id }), null);
  assert.equal(review.emailState, "review");
  assert.equal(tables.get("admin_notifications").filter(row => row.eventKey === `delivery-invoice-review:${review._id}:0`).length, 1);
  await assert.rejects(deliveryInvoice.adminReceiptReview.handler(context, { token: "wrong", bookingId: booking._id }), /unauthorized/);
  const reviewItems = await deliveryInvoice.adminReceiptReview.handler(context, { token: process.env.ADMIN_TOKEN, bookingId: booking._id });
  assert.equal(reviewItems.find(row => row.id === review._id).canRetry, true);
  account.emailVerificationRequired = true;
  assert.equal((await deliveryInvoice.adminReceiptReview.handler(context, { token: process.env.ADMIN_TOKEN, bookingId: booking._id })).find(row => row.id === review._id).canRetry, false);
  await assert.rejects(deliveryInvoice.retryReceiptEmail.handler(context, { token: process.env.ADMIN_TOKEN, receiptId: review._id }), /rental and recipient/);
  account.emailVerificationRequired = false;
  await assert.rejects(deliveryInvoice.retryReceiptEmail.handler(context, { token: "wrong", receiptId: review._id }), /unauthorized/);
  const uncertain = put("email_messages", { providerId: `rental-context:rental-invoice:delivery-${review._id}`, bookingId: booking._id, recipient: receipt.recipientEmail, state: "uncertain" });
  assert.equal((await deliveryInvoice.adminReceiptReview.handler(context, { token: process.env.ADMIN_TOKEN, bookingId: booking._id })).find(row => row.id === review._id).canRetry, false);
  await assert.rejects(deliveryInvoice.retryReceiptEmail.handler(context, { token: process.env.ADMIN_TOKEN, receiptId: review._id }), /existing email delivery/);
  uncertain.state = "failed";
  assert.deepEqual(await deliveryInvoice.retryReceiptEmail.handler(context, { token: process.env.ADMIN_TOKEN, receiptId: review._id }), { queued: true });
  assert.equal(review.emailState, "pending");
  assert.equal(review.emailAttempts, 0);
  assert.ok(scheduled.some(entry => entry[2]?.receiptId === review._id));
  const misconfiguredQuote = put("rental_delivery_quotes", { ...quote, _id: "rental_delivery_quotes-misconfigured" });
  const misconfigured = put("rental_delivery_receipts", { ...receipt, _id: "rental_delivery_receipts-misconfigured", quoteId: misconfiguredQuote._id, emailState: "pending", lastAttemptAt: 0, emailAttempts: 0 });
  delete process.env.INVOICE_SECRET;
  for (let attempt = 0; attempt < 3; attempt++) {
    await assert.rejects(invoice.deliveryAdjustmentEmail.handler(context, { receiptId: misconfigured._id }), /rendering is not configured/);
    misconfigured.lastAttemptAt = Date.now() - 5 * 60_000 - 1;
  }
  assert.deepEqual(await invoice.deliveryAdjustmentEmail.handler(context, { receiptId: misconfigured._id }), { sent: false, waiting: true });
  assert.equal(misconfigured.emailState, "review", "missing rendering configuration must eventually alert the team");
  assert.equal(tables.get("admin_notifications").filter(row => row.eventKey === `delivery-invoice-review:${misconfigured._id}:0`).length, 1);
  process.env.INVOICE_SECRET = "synthetic-key";
  const documentPath = path.join(__dirname, "../src/lib/invoice/DeliveryAdjustmentDocument.tsx");
  const compiled = ts.transpileModule(fs.readFileSync(documentPath, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const documentModule = new Module(documentPath, module);
  documentModule.filename = documentPath;
  documentModule.paths = Module._nodeModulePaths(path.dirname(documentPath));
  documentModule._compile(compiled, documentPath);
  const pdf = await require("@react-pdf/renderer").renderToBuffer(require("react").createElement(documentModule.exports.DeliveryAdjustmentDocument, { data }));
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  const extracted = spawnSync("pdftotext", ["-", "-"], { input: pdf, encoding: "utf8" });
  assert.equal(extracted.status, 0);
  assert.match(extracted.stdout, /DELIVERY SUPPLEMENTARY INVOICE/);
  assert.match(extracted.stdout, /DBC-ORIGINAL/);
  assert.match(extracted.stdout, /18\.00/);
  assert.doesNotMatch(extracted.stdout, /The Grand Building|Waterstones|WC2N\s*5EJ/i);
  console.log("PASS delivery supplementary invoice ownership, allocation, tracked email and replay");
})().finally(() => { global.fetch = previousFetch; }).catch(error => { console.error(error); process.exitCode = 1; });
