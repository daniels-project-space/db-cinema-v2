const assert = require("node:assert/strict");
const { load } = require("./lib/rentalTestHarness.cjs");
const plan = load("convex/lib/rentalPaymentPlan.ts");
assert.throws(() => plan.confirmedRentalRefundPence([{ amountPence: 1000, status: "failed", parts: [{ status: "succeeded", amountPence: -1 }] }]), /invalid amounts/);
assert.throws(() => plan.confirmedRentalRefundPence([{ amountPence: 1000, status: "failed", parts: [{ status: "succeeded", amountPence: 1001 }] }]), /exceeds/);
assert.equal(plan.confirmedRentalRefundPence([{ amountPence: 1000, status: "failed", parts: [{ status: "succeeded", amountPence: 400 }, { status: "failed", amountPence: 600 }] }]), 400);
const duplicateReceipt = { status: "succeeded", amountPence: 400, stripeRefundId: "re_duplicate" };
assert.throws(() => plan.confirmedRentalRefundPence([{ amountPence: 800, status: "succeeded", parts: [duplicateReceipt, duplicateReceipt] }]), /duplicate or invalid provider receipts/);
assert.throws(() => plan.confirmedRentalRefundPence([{ amountPence: 400, status: "succeeded", parts: [duplicateReceipt] }, { amountPence: 400, status: "pending", parts: [{ ...duplicateReceipt, status: "pending" }] }]), /duplicate or invalid provider receipts/);
assert.throws(() => plan.confirmedRentalRefundPence([{ amountPence: 400, status: "succeeded", parts: [{ ...duplicateReceipt, stripeRefundId: " " }] }]), /duplicate or invalid provider receipts/);
assert.equal(plan.confirmedRentalRefundPence([{ amountPence: 800, status: "succeeded", parts: [duplicateReceipt, { ...duplicateReceipt, stripeRefundId: "re_second" }] }]), 800);
const payments = [
  {
    paymentIntentId: "pi_original",
    availablePence: 12000,
    securityPence: 2000,
  },
  { paymentIntentId: "pi_addition", availablePence: 7500, securityPence: 2500 },
];
assert.deepEqual(plan.rentalRefundPlan(payments, 13000), [
  { paymentIntentId: "pi_original", amountPence: 10000 },
  { paymentIntentId: "pi_addition", amountPence: 3000 },
]);
assert.throws(
  () => plan.rentalRefundPlan(payments, 15001),
  /available rental payment/,
);
const adminSplit = plan.adminCancellationPaymentPlan("split", payments, 3000, 7500, 7500);
assert.equal(adminSplit.rentalAvailablePence, 15000, "Admin cancellation amounts exclude refundable security");
assert.equal(adminSplit.securityRefundPence, 4500, "Admin cancellation returns captured refundable security separately");
assert.equal(adminSplit.refundPence, 12000, "Split cancellation includes security plus the requested rental card refund");
assert.equal(adminSplit.creditPence, 10500, "Split cancellation includes the requested rental credit and restored spent credit");
const adminNoRentalRefund = plan.adminCancellationPaymentPlan("no_refund", payments, 3000);
assert.equal(adminNoRentalRefund.rentalRefundPence, 0, "No-refund cancellation issues no rental-payment refund");
assert.equal(adminNoRentalRefund.securityRefundPence, 4500, "No-refund cancellation still returns separately refundable security");
assert.equal(adminNoRentalRefund.refundPence, 4500, "Only captured security is returned to the card");
assert.equal(adminNoRentalRefund.creditPence, 3000, "Previously spent account credit is restored without granting new credit");
assert.deepEqual(adminNoRentalRefund.allocations, [
  { paymentIntentId: "pi_original", amountPence: 2000 },
  { paymentIntentId: "pi_addition", amountPence: 2500 },
]);
assert.throws(
  () => plan.adminCancellationPaymentPlan("no_refund", payments, 0, 1),
  /amounts do not match/,
  "No-refund choice cannot carry a hidden card refund amount",
);
assert.deepEqual(plan.adminCancellationPaymentPlan("no_refund", [], 0), {
  allocations: [], securityRefundPence: 0, rentalAvailablePence: 0,
  rentalRefundPence: 0, refundPence: 0, cashCreditPence: 0, creditPence: 0,
});
assert.throws(
  () => plan.adminCancellationPaymentPlan("split", payments, 0, 10001, 5000),
  /exceed the captured rental balance/,
  "Admin cannot refund and credit more than the verified remaining rental balance",
);
assert.throws(
  () => plan.adminCancellationPaymentPlan("refund", payments, 0, 15001),
  /exceed the captured rental balance after refundable security/,
  "Admin card refunds cannot exceed captured rental value after security",
);
assert.throws(
  () => plan.adminCancellationPaymentPlan("split", payments, 0, 7500),
  /amounts do not match/,
  "A split settlement must provide both card refund and credit amounts",
);
assert.deepEqual(plan.cancellationPaymentPlan("store_credit", payments, 3000), {
  allocations: [
    { paymentIntentId: "pi_original", amountPence: 2000 },
    { paymentIntentId: "pi_addition", amountPence: 2500 },
  ],
  refundPence: 4500,
  creditPence: 18000,
});
assert.equal(
  plan.cancellationPaymentPlan("full_refund", payments, 3000).refundPence,
  19500,
);
assert.deepEqual(plan.cancellationPaymentPlan("no_refund", payments, 3000), {
  allocations: [
    { paymentIntentId: "pi_original", amountPence: 2000 },
    { paymentIntentId: "pi_addition", amountPence: 2500 },
  ],
  refundPence: 4500,
  creditPence: 0,
});
assert.deepEqual(plan.securityReturnPlan(payments, 3000), [
  { paymentIntentId: "pi_original", amountPence: 2000 },
  { paymentIntentId: "pi_addition", amountPence: 1000 },
]);
assert.throws(
  () => plan.securityReturnPlan(payments, 4501),
  /exceeds captured/,
);
assert.throws(
  () => plan.rentalRefundPlan([...payments, payments[0]], 1),
  /Invalid rental payment/,
);
assert.throws(() => plan.cancellationPaymentPlan("unknown", payments, 0), /Invalid cancellation settlement/);
const hugePayments = [
  { paymentIntentId: "pi_huge", availablePence: Number.MAX_SAFE_INTEGER, securityPence: 0 },
  { paymentIntentId: "pi_extra", availablePence: 1, securityPence: 0 },
];
for (const kind of ["full_refund", "store_credit", "no_refund"]) {
  assert.throws(() => plan.cancellationPaymentPlan(kind, hugePayments, 0), /Invalid rental payment balance/);
}
assert.throws(() => plan.cancellationPaymentPlan("store_credit", hugePayments.slice(0, 1), 1), /Invalid restored credit/);
assert.throws(() => plan.rentalRefundPlan(hugePayments, 1), /Invalid rental payment balance/);
assert.throws(() => plan.securityReturnPlan(hugePayments.map((payment) => ({ ...payment, securityPence: payment.availablePence })), 1), /Invalid rental payment balance/);
for (let i = 0; i < 100; i++) {
  const rows = Array.from({ length: 3 }, (_, j) => ({
    paymentIntentId: `pi_${j}`,
    availablePence: 1000 + i * 11 + j * 103,
    securityPence: j * 50,
  }));
  const total = rows.reduce((n, p) => n + p.availablePence, 0);
  const r = plan.cancellationPaymentPlan("store_credit", rows, 0);
  assert.equal(r.refundPence + r.creditPence, total);
  assert.ok(
    r.allocations.every(
      (p) =>
        p.amountPence <=
        rows.find((x) => x.paymentIntentId === p.paymentIntentId)
          .availablePence,
    ),
  );
}
console.log(
  "PASS split rental payments: cash/credit conservation; full and partial rental refunds preserve security; multi-payment security returns; invalid/duplicate sources and excess amounts rejected.",
);
