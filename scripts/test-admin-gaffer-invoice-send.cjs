const assert = require("node:assert/strict");
const { load, db, put, setMock } = require("./lib/rentalTestHarness.cjs");
const previousToken = process.env.ADMIN_TOKEN;
const previousSecret = process.env.INVOICE_SECRET;
process.env.ADMIN_TOKEN = "test-admin-invoice";
process.env.INVOICE_SECRET = "test-invoice-secret";
const { preview, authorize } = load("convex/adminGafferInvoiceState.ts");
const email = "renter@example.invalid";
const account = put("accounts", { _id: "account-a", email, normalizedEmail: email, emailVerifiedAt: Date.now() - 1000 });
put("normalized_account_email_migrations", { key: "accounts-v1", complete: true });
const bookingId = "booking-12345678";
const booking = put("bookings", {
  _id: bookingId, accountId: account._id, status: "confirmed", verificationProvider: "legacy",
  idVerifyStatus: "verified", paidConfirmedAt: Date.now() - 1000, total: 100,
  invoiceSnapshot: { number: "DBC-12345678", email, currency: "GBP", total: 100 },
});
const scope = { token: "test-admin-invoice", accountId: account._id, bookingId };
let sends = 0, currentHook = async () => {};
setMock("./lib/fetchInvoicePdf", { fetchInvoicePdf: async () => Buffer.from("%PDF-test") });
// The action still executes its authorization and recipient recheck.
setMock("./lib/rentalContextEmail", { sendRentalContextEmail: async (_ctx, _id, key, mail, expectedAccountId, _fence, recheck) => {
  assert.match(key, /^rental-invoice:admin-resend-/);
  assert.equal(expectedAccountId, account._id);
  assert.equal(mail.to, email);
  assert.equal(Buffer.from(mail.attachments[0].content, "base64").toString(), "%PDF-test");
  await currentHook();
  if (!await recheck()) return { sent: false, state: "untracked" };
  sends++;
  return { sent: true, state: "sent" };
} });
const { send } = load("convex/adminGafferInvoice.ts");
const ctx = {
  runQuery: async (ref, args) => { assert.equal(ref, "adminGafferInvoiceState.preview"); return preview.handler({ db }, args); },
  runMutation: async (ref, args) => { assert.equal(ref, "adminGafferInvoiceState.authorize"); return authorize.handler({ db }, args); },
};
const request = { ...scope, expectedEmail: email, requestId: "12345678-1234-4234-8234-123456789abc", confirmed: true };
(async () => {
  assert.deepEqual(await preview.handler({ db }, scope), { email, number: "DBC-12345678" });
  await assert.rejects(() => preview.handler({ db }, { ...scope, token: "bad" }), /unauthorized/);
  await assert.rejects(() => send.handler(ctx, { ...request, confirmed: false }), /Confirm/);
  await assert.rejects(() => send.handler(ctx, { ...request, requestId: "bad" }), /Confirm/);
  await assert.rejects(() => send.handler(ctx, { ...request, expectedEmail: "other@example.invalid" }), /changed/);
  const other = put("accounts", { _id: "account-b", email: "other@example.invalid", normalizedEmail: "other@example.invalid", emailVerifiedAt: Date.now() - 1000 });
  assert.equal(await preview.handler({ db }, { ...scope, accountId: other._id }), null);
  await db.patch(bookingId, { paidConfirmedAt: undefined });
  assert.equal(await preview.handler({ db }, scope), null);
  await db.patch(bookingId, { paidConfirmedAt: Date.now() - 1000 });
  await db.patch(account._id, { blockedAt: Date.now() });
  assert.equal(await preview.handler({ db }, scope), null);
  await db.patch(account._id, { blockedAt: undefined });
  currentHook = async () => { await db.patch(account._id, { emailVerificationRequired: true }); };
  assert.deepEqual(await send.handler(ctx, request), { sent: false, state: "untracked" });
  assert.equal(sends, 0, "recipient changed before dispatch");
  await db.patch(account._id, { emailVerificationRequired: false });
  currentHook = async () => {};
  assert.deepEqual(await send.handler(ctx, request), { sent: true, state: "sent" });
  assert.equal(sends, 1);
  console.log("PASS Gaffer invoice send: authorization, ownership, paid/verified evidence, confirmation, PDF and recipient recheck; synthetic transport only.");
})().finally(() => {
  if (previousToken === undefined) delete process.env.ADMIN_TOKEN; else process.env.ADMIN_TOKEN = previousToken;
  if (previousSecret === undefined) delete process.env.INVOICE_SECRET; else process.env.INVOICE_SECRET = previousSecret;
}).catch(error => { console.error(error); process.exitCode = 1; });
