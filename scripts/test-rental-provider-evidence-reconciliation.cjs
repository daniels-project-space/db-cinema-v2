const assert = require("node:assert/strict");
const { reconcile } = require("./reconcile-rental-provider-evidence.cjs");

const scope = { accountId: "acct_ABC", livemode: true, from: 1700000000, through: 1800000000 };
const timestamp = date => Date.parse(date) / 1000;
const provider = (overrides = {}) => ({ ...scope, transactionId: "txn_A", created: timestamp("2026-03-31T23:30:00Z"),
  currency: "gbp", amount: 15000, fee: 450, net: 14550, type: "charge", sourceId: "ch_A",
  paymentIntentId: "pi_A", evidenceState: "linked", ...overrides });
const allocation = (overrides = {}) => ({ ...scope, transactionId: "txn_A", type: "charge", sourceId: "ch_A",
  paymentIntentId: "pi_A", bookingId: "booking_A", evidenceRef: "signed checkout A",
  grossPence: 15000, rentalPence: 10000, nonRentalPence: 5000, ...overrides });
const input = (overrides = {}) => ({ scope, providerTransactions: [provider()], rentalAllocations: [allocation()], exclusions: [], ...overrides });
const codes = report => report.issues.map(issue => issue.code);

const refund = provider({ transactionId: "txn_B", sourceId: "re_B", type: "refund",
  created: timestamp("2026-04-01T00:30:00Z"), amount: -3000, fee: 0, net: -3000 });
const refunded = allocation({ transactionId: "txn_B", sourceId: "re_B", type: "refund",
  grossPence: 3000, rentalPence: 2000, nonRentalPence: 1000, evidenceRef: "settled refund B" });
const report = reconcile(input({ providerTransactions: [provider(), refund], rentalAllocations: [allocation(), refunded] }));
assert.equal(report.status, "provided_rows_match");
assert.equal(report.canonicalCoverageEstablished, false);
assert.deepEqual(report.months, [{ month: "2026-04", receivedPence: 10000, refundedPence: 2000, cashPence: 8000, count: 2 }],
  "London month, rental portion only, no processor fee or security");

for (const [changes, code] of [
  [{ providerTransactions: [] }, "empty_provider_evidence"],
  [{ providerTransactions: [provider({ livemode: false })] }, "invalid_provider_row"],
  [{ providerTransactions: [provider({ net: 15000 })] }, "invalid_provider_row"],
  [{ providerTransactions: [provider({ evidenceState: "unclassified" })] }, "provider_allocation_mismatch"],
  [{ providerTransactions: [provider({ paymentIntentId: "pi_other" })] }, "provider_allocation_mismatch"],
  [{ providerTransactions: [provider(), provider()] }, "duplicate_provider_transaction"],
  [{ providerTransactions: [provider(), provider({ transactionId: "txn_C" })] }, "duplicate_provider_source"],
  [{ rentalAllocations: [allocation({ rentalPence: 15000 })] }, "invalid_rental_allocation"],
  [{ rentalAllocations: [allocation(), allocation()] }, "duplicate_rental_allocation"],
  [{ rentalAllocations: [] }, "unmatched_provider_payment"],
  [{ rentalAllocations: [allocation({ transactionId: "txn_missing" })] }, "missing_provider_transaction"],
  [{ exclusions: [{ ...scope, transactionId: "txn_A", reason: "not rental", evidenceRef: "source" }] }, "allocation_exclusion_conflict"],
  [{ providerTransactions: [provider({ type: "adjustment" })], rentalAllocations: [] }, "unclassified_provider_movement"],
]) {
  const result = reconcile(input(changes));
  assert.equal(result.status, "review_required");
  assert(codes(result).includes(code), code);
}
const excluded = reconcile(input({ rentalAllocations: [], exclusions: [
  { ...scope, transactionId: "txn_A", reason: "Verified membership-only charge", evidenceRef: "membership invoice" },
] }));
assert.equal(excluded.status, "provided_rows_match");
assert.equal(excluded.excluded, 1);
assert.deepEqual(excluded.months, []);
assert.throws(() => reconcile({}), /Invalid/);
console.log("PASS offline provider/rental evidence reconciliation: scoped identities, gross allocations, London months, duplicates, exclusions and incomplete evidence.");
