const assert = require("node:assert/strict");
const { load, db, put, setMock, tables } = require("./lib/rentalTestHarness.cjs");

const bankPayments = new Map(), bankRefunds = new Map();
let providerWrites = 0;
class SyntheticStripe {
  paymentIntents = { retrieve: async id => bankPayments.get(id) };
  refunds = {
    list: ({ payment_intent }) => ({ async *[Symbol.asyncIterator]() {
      for (const refund of bankRefunds.values()) if (refund.payment_intent === payment_intent) yield refund;
    } }),
    retrieve: async id => [...bankRefunds.values()].find(refund => refund.id === id),
    create: async (args, { idempotencyKey }) => {
      if (bankRefunds.has(idempotencyKey)) return bankRefunds.get(idempotencyKey);
      providerWrites++;
      const refund = { id: `re_exchange_${providerWrites}`, ...args, status: "succeeded", currency: "gbp" };
      bankRefunds.set(idempotencyKey, refund);
      return refund;
    },
  };
}
setMock("stripe", { default: SyntheticStripe });
process.env.STRIPE_SECRET_KEY = "sk_test_fixture";
process.env.ADMIN_TOKEN = "exchange-audit-owner";
const ops = load("convex/rentalOperations.ts");
const checkout = load("convex/checkout.ts");
const { bookingRentalRevenueBreakdown } = load("convex/lib/rentalRevenue.ts");
const ctx = {
  db,
  scheduler: { runAfter: async () => {} },
  runQuery: async (ref, args) => ref === "accountCredits.rentalItemCreditsForBooking"
    ? load("convex/accountCredits.ts").rentalItemCreditsForBooking.handler(ctx, args) : ops[ref.split(".")[1]].handler(ctx, args),
  runMutation: async (ref, args) => ops[ref.split(".")[1]].handler(ctx, args),
};

function rental(label) {
  const account = put("accounts", { email: `${label}@example.invalid` });
  const start = Date.UTC(2030, 0, 1), end = Date.UTC(2030, 0, 2);
  const oldLineInstanceId = "11111111-1111-4111-8111-111111111111";
  const line = { listingId: "replacement-body", title: "Replacement body", lineInstanceId: "22222222-2222-4222-8222-222222222222", start, end, qty: 1, lineTotal: 110 };
  const originalId = `pi_${label.replace(/[^A-Za-z0-9]/g, "")}Original`, exchangeId = `pi_${label.replace(/[^A-Za-z0-9]/g, "")}Exchange`;
  const cardSources = [{ paymentIntentId: originalId, amountPence: 8000 }, { paymentIntentId: exchangeId, amountPence: 3000 }];
  const originalInvoice = Object.freeze({ number: `original-${label}`, total: 80 });
  const booking = put("bookings", {
    accountId: account._id, guestEmail: account.email, status: "active", total: 110, depositAmount: 0,
    checkoutPaymentStatus: "paid", checkoutPaymentCurrency: "GBP", checkoutPaymentAmountPence: 8000,
    stripePaymentIntentId: originalId, rentalPaidPence: 8000, invoiceSnapshot: originalInvoice,
    lineItems: [line], checkoutLineFunding: [{ ...line, card: 110 }], itemPaymentLedgerVersion: 1,
    itemPaymentLedger: [{ listingId: line.listingId, qty: 1, sources: cardSources }],
    retiredLineInstanceIds: [oldLineInstanceId], exchangeRetiredLineSnapshots: [{ lineInstanceId: oldLineInstanceId, qty: 1 }],
  });
  const oldLine = { ...line, lineInstanceId: oldLineInstanceId, title: "Original body", lineTotal: 80 };
  const proposal = put("active_exchange_proposals", { bookingId: booking._id, accountId: account._id, status: "accepted", oldLine, newLine: line, replacementLineInstanceId: line.lineInstanceId });
  const consent = put("active_exchange_settlement_consents", { proposalId: proposal._id, bookingId: booking._id, accountId: account._id, deltaPence: 3000 });
  const payment = put("active_exchange_checkout_attempts", { bookingId: booking._id, accountId: account._id, proposalId: proposal._id, consentId: consent._id, state: "paid", settlementDecision: "apply", paymentIntentId: exchangeId, amountPence: 3000, sessionId: `cs_test_${label}` });
  const settlement = put("active_exchange_settlement_operations", { bookingId: booking._id, proposalId: proposal._id, consentId: consent._id, state: "applied", checkoutAttemptId: payment._id, paymentIntentId: exchangeId, deltaPence: 3000, restoredPence: 0, paymentSessionId: payment.sessionId, managerConversionReceipt: `conversion-${label}` });
  const receipt = put("active_exchange_adjustment_receipts", { accountId: account._id, bookingId: booking._id, proposalId: proposal._id, settlementId: settlement._id, originalInvoiceNumber: originalInvoice.number, currency: "GBP", cardChargePence: 3000, managerConversionReceipt: settlement.managerConversionReceipt });
  const metadata = { bookingId: booking._id, activeExchangeAttemptId: payment._id, activeExchangeProposalId: proposal._id, amountPence: "3000" };
  bankPayments.set(originalId, { id: originalId, status: "succeeded", currency: "gbp", amount_received: 8000 });
  bankPayments.set(exchangeId, { id: exchangeId, status: "succeeded", currency: "gbp", amount_received: 3000, metadata });
  const args = { token: process.env.ADMIN_TOKEN, bookingId: booking._id, requestId: `exchange-item-refund-${label}`, lineIndex: 0, reason: "Refund the replacement body." };
  return { booking, originalInvoice, cardSources, exchangeId, receipt, settlement, payment, args, metadata };
}

(async () => {
  const revenue = ({ booking }) => bookingRentalRevenueBreakdown(ctx, booking);
  const exact = rental("captured");
  assert.deepEqual(await revenue(exact), { complete: true, cashPence: 11000, creditPence: 0 });
  assert.deepEqual(await revenue(exact), { complete: true, cashPence: 11000, creditPence: 0 }, "receipt replay cannot double-count the exchange");
  const { bookingRentalCashLedger } = load("convex/lib/rentalRevenue.ts");
  const evidence = load("convex/activeExchangeRevenueEvidence.ts").record;
  const occurredAt = Math.ceil(exact.payment._creationTime / 1000) * 1000;
  const proof = { attemptId: exact.payment._id, sessionId: exact.payment.sessionId, paymentIntentId: exact.exchangeId,
    sourceId: "ch_exchange", transactionId: "txn_exchange", amountPence: 3000, occurredAt, livemode: false };
  await evidence.handler(ctx, proof);
  await evidence.handler(ctx, proof);
  let ledger = await bookingRentalCashLedger(ctx, exact.booking);
  assert.equal(ledger.events.find(event => event.paymentIntentId === exact.exchangeId).occurredAt, occurredAt,
    "an applied exchange is dated by its exact provider balance transaction");
  await assert.rejects(evidence.handler(ctx, { ...proof, amountPence: 2999 }), /needs review/);
  const balance = tables.get("rental_provider_balance_receipts").find(row => row.transactionId === proof.transactionId);
  balance.sessionId = "cs_test_other";
  ledger = await bookingRentalCashLedger(ctx, exact.booking);
  assert.equal(ledger.events.find(event => event.paymentIntentId === exact.exchangeId).occurredAt, null,
    "another session cannot date exchange cash");
  balance.sessionId = proof.sessionId;
  const pending = put("active_exchange_proposals", { bookingId: exact.booking._id, accountId: exact.booking.accountId, status: "accepted" });
  const pendingPayment = put("active_exchange_checkout_attempts", { bookingId: exact.booking._id, accountId: exact.booking.accountId, proposalId: pending._id, state: "paid", paymentIntentId: "pi_unapplied", sessionId: "cs_unapplied", amountPence: 5500 });
  put("active_exchange_settlement_operations", { bookingId: exact.booking._id, proposalId: pending._id, state: "prepared", paymentIntentId: "pi_unapplied", deltaPence: 5500 });
  assert.deepEqual(await revenue(exact), { complete: false }, "an unsettled paid exchange is not complete revenue");
  Object.assign(pendingPayment, { settlementDecision: "compensate", compensationFenceReceipt: "manager-compensation-proof",
    compensationRefund: { paymentIntentId: pendingPayment.paymentIntentId, amountPence: pendingPayment.amountPence, status: "succeeded", stripeRefundId: "re_unapplied" } });
  assert.deepEqual(await revenue(exact), { complete: true, cashPence: 11000, creditPence: 0 }, "an exactly compensated, unapplied exchange adds no net revenue");
  assert.deepEqual((await ops.prepareRefund.handler(ctx, exact.args)).lineAllocation.sourceCaps, exact.cardSources);
  assert.deepEqual((await ops.paymentSources.handler(ctx, exact.args)).map(source => source.paymentIntentId), exact.cardSources.map(source => source.paymentIntentId), "unapplied funds cannot be borrowed by another refund");
  assert.equal((await checkout.refundRental.handler(ctx, exact.args)).status, "succeeded");
  assert.equal(providerWrites, 2);
  assert.equal((await checkout.refundRental.handler(ctx, exact.args)).status, "succeeded");
  assert.equal(providerWrites, 2, "replay must not submit another automatic refund");
  assert.equal(exact.booking.invoiceSnapshot, exact.originalInvoice);
  assert.equal(exact.booking.total, 110);
  const paidJob = tables.get("rental_refunds").find(row => row.bookingId === exact.booking._id);
  assert.deepEqual(paidJob.allocations, exact.cardSources);
  assert.deepEqual(await revenue(exact), { complete: true, cashPence: 0, creditPence: 0 }, "a full split refund deducts both captured sources exactly once");
  pendingPayment.compensationRefund.stripeRefundId = paidJob.parts[0].stripeRefundId;
  assert.deepEqual(await revenue(exact), { complete: false }, "an exchange compensation cannot reuse a settled rental refund ID");
  pendingPayment.compensationRefund.stripeRefundId = "re_unapplied";

  const missingConversion = rental("no-conversion");
  delete missingConversion.settlement.managerConversionReceipt;
  assert.deepEqual(await revenue(missingConversion), { complete: false }, "legacy records without conversion evidence cannot be treated as complete");
  await assert.rejects(ops.prepareRefund.handler(ctx, missingConversion.args), /exchange payment needs review/);
  await assert.rejects(ops.paymentSources.handler(ctx, missingConversion.args), /exchange payment needs review/);
  const wrongAccount = rental("wrong-owner");
  wrongAccount.payment.accountId = exact.booking.accountId;
  await assert.rejects(ops.prepareRefund.handler(ctx, wrongAccount.args), /exchange payment needs review/);
  assert.deepEqual(await revenue(wrongAccount), { complete: false });
  const compensated = rental("already-compensated");
  compensated.payment.compensationRefund = { status: "succeeded" };
  await assert.rejects(ops.prepareRefund.handler(ctx, compensated.args), /exchange payment needs review/);
  assert.equal(tables.get("rental_refunds").length, 1, "invalid ownership and receipts are rejected before creating requests");

  const downgrade = rental("downgrade");
  const proposed = put("active_exchange_proposals", { bookingId: downgrade.booking._id, accountId: downgrade.booking.accountId });
  const downgradeOperation = put("active_exchange_downgrade_operations", { proposalId: proposed._id, bookingId: downgrade.booking._id, state: "prepared" });
  assert.deepEqual(await revenue(downgrade), { complete: true, cashPence: 11000, creditPence: 0 }, "a downgrade proposal has no financial effect");
  downgradeOperation.refundAttempts = [{ status: "unknown", paymentIntentId: downgrade.exchangeId, amountPence: 500 }];
  assert.deepEqual(await revenue(downgrade), { complete: false }, "an armed downgrade refund must be reconciled before calculating revenue");
  Object.assign(downgradeOperation.refundAttempts[0], { status: "succeeded", stripeRefundId: "re_unapplied_downgrade" });
  assert.deepEqual(await revenue(downgrade), { complete: false }, "a provider refund without a finalized downgrade ledger is unresolved");

  const providerMismatch = rental("provider-mismatch");
  bankPayments.get(providerMismatch.exchangeId).metadata = { ...providerMismatch.metadata, activeExchangeAttemptId: "other-attempt" };
  await assert.rejects(checkout.refundRental.handler(ctx, providerMismatch.args), /does not match its saved receipt/);
  const job = tables.get("rental_refunds").find(row => row.bookingId === providerMismatch.booking._id);
  assert.equal(job.allocations, undefined, "a provider mismatch is detected before binding any source");
  assert.equal(providerWrites, 2, "a mismatched source does not trigger a partial refund");
  bankPayments.get(providerMismatch.exchangeId).metadata = providerMismatch.metadata;
  assert.equal((await checkout.refundRental.handler(ctx, providerMismatch.args)).status, "succeeded");
  assert.equal(providerWrites, 4);
  console.log("PASS active exchange refunds use both owned payment sources, preserve original invoice and replay frozen receipts. Synthetic Stripe only.");
})().catch(error => { console.error(error); process.exitCode = 1; });
