#!/usr/bin/env node
// Offline comparison only. Inputs must be independently exported and reviewed.
// This tool never calls a provider or writes application records.
const fs = require("node:fs");

const isId = (value, prefix) => typeof value === "string" &&
  new RegExp(`^${prefix}_[A-Za-z0-9]+$`).test(value);
const minor = value => Number.isSafeInteger(value) && value >= 0;
const ref = value => typeof value === "string" && value.trim().length > 0 && value.length <= 200;
const monthFormat = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", year: "numeric", month: "2-digit" });
function londonMonth(seconds) {
  const parts = Object.fromEntries(monthFormat.formatToParts(new Date(seconds * 1000)).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}`;
}

/**
 * Compare one Stripe account/mode/window against independently established
 * rental allocations. Matching processor cash is not proof of complete
 * booking coverage, nor is the processor net amount rental revenue.
 */
function reconcile(input) {
  const scope = input?.scope;
  if (!scope || !isId(scope.accountId, "acct") || typeof scope.livemode !== "boolean" ||
      !Number.isSafeInteger(scope.from) || scope.from <= 0 ||
      !Number.isSafeInteger(scope.through) || scope.through < scope.from ||
      scope.through > 253402300799 ||
      !Array.isArray(input.providerTransactions) || !Array.isArray(input.rentalAllocations) ||
      !Array.isArray(input.exclusions)) throw Error("Invalid account, mode, time window or evidence lists");
  const issues = [], months = new Map(), provider = new Map(), sources = new Map(), allocations = new Map(), exclusions = new Map();
  const issue = (code, id) => issues.push({ code, ...(ref(id) ? { id } : {}) });
  const inScope = row => row.accountId === scope.accountId && row.livemode === scope.livemode;
  for (const row of input.providerTransactions) {
    if (!row || !inScope(row) || !isId(row.transactionId, "txn") ||
        !Number.isSafeInteger(row.created) || row.created < scope.from || row.created > scope.through ||
        typeof row.currency !== "string" || !/^[a-z]{3}$/.test(row.currency) ||
        ![row.amount, row.fee, row.net].every(Number.isSafeInteger) ||
        !Number.isSafeInteger(row.amount - row.fee) || row.amount - row.fee !== row.net ||
        !ref(row.type)) { issue("invalid_provider_row", row?.transactionId); continue; }
    if (provider.has(row.transactionId)) { provider.set(row.transactionId, null); issue("duplicate_provider_transaction", row.transactionId); continue; }
    provider.set(row.transactionId, row);
    if (["charge", "refund"].includes(row.type) && row.evidenceState === "linked" &&
        isId(row.sourceId, row.type === "charge" ? "ch" : "re") && isId(row.paymentIntentId, "pi")) {
      const key = `${row.type}:${row.sourceId}`;
      if (sources.has(key)) { sources.set(key, null); issue("duplicate_provider_source", row.sourceId); }
      else sources.set(key, row.transactionId);
    }
  }
  for (const row of input.rentalAllocations) {
    if (!row || !inScope(row) || !isId(row.transactionId, "txn") ||
        !["charge", "refund"].includes(row.type) || !isId(row.sourceId, row.type === "charge" ? "ch" : "re") ||
        !isId(row.paymentIntentId, "pi") || !ref(row.bookingId) || !ref(row.evidenceRef) ||
        ![row.grossPence, row.rentalPence, row.nonRentalPence].every(minor) ||
        row.grossPence === 0 || !Number.isSafeInteger(row.rentalPence + row.nonRentalPence) ||
        row.rentalPence + row.nonRentalPence !== row.grossPence) {
      issue("invalid_rental_allocation", row?.transactionId); continue;
    }
    if (allocations.has(row.transactionId)) { allocations.set(row.transactionId, null); issue("duplicate_rental_allocation", row.transactionId); }
    else allocations.set(row.transactionId, row);
  }
  for (const row of input.exclusions) {
    if (!row || !inScope(row) || !isId(row.transactionId, "txn") || !ref(row.reason) || !ref(row.evidenceRef)) {
      issue("invalid_exclusion", row?.transactionId); continue;
    }
    if (exclusions.has(row.transactionId)) { exclusions.set(row.transactionId, null); issue("duplicate_exclusion", row.transactionId); }
    else exclusions.set(row.transactionId, row);
  }
  if (!input.providerTransactions.length) issue("empty_provider_evidence");
  let matched = 0, excluded = 0;
  for (const [id, row] of provider) {
    if (!row) continue;
    const allocation = allocations.get(id), exclusion = exclusions.get(id);
    if (allocations.has(id) && exclusions.has(id)) { issue("allocation_exclusion_conflict", id); continue; }
    if (exclusion) { excluded++; continue; }
    if (!["charge", "refund"].includes(row.type)) {
      if (allocation) issue("non_payment_allocation", id);
      else issue("unclassified_provider_movement", id);
      continue;
    }
    if (!allocation) { issue("unmatched_provider_payment", id); continue; }
    const key = `${row.type}:${row.sourceId}`;
    const signedGross = row.type === "charge" ? allocation.grossPence : -allocation.grossPence;
    if (row.currency !== "gbp" || row.evidenceState !== "linked" || row.type !== allocation.type ||
        row.sourceId !== allocation.sourceId || row.paymentIntentId !== allocation.paymentIntentId ||
        sources.get(key) !== id || row.amount !== signedGross) { issue("provider_allocation_mismatch", id); continue; }
    const month = londonMonth(row.created);
    const totals = months.get(month) ?? { month, receivedPence: 0, refundedPence: 0, count: 0 };
    const field = row.type === "charge" ? "receivedPence" : "refundedPence";
    if (!Number.isSafeInteger(totals[field] + allocation.rentalPence)) { issue("unsafe_total", id); continue; }
    totals[field] += allocation.rentalPence; totals.count++;
    months.set(month, totals); matched++;
  }
  for (const id of allocations.keys()) if (!provider.has(id)) issue("missing_provider_transaction", id);
  for (const id of exclusions.keys()) if (!provider.has(id)) issue("missing_excluded_transaction", id);
  return {
    scope: { accountId: scope.accountId, livemode: scope.livemode, from: scope.from, through: scope.through },
    status: issues.length ? "review_required" : "provided_rows_match",
    canonicalCoverageEstablished: false,
    basis: "Rental allocations by Stripe balance transaction creation month (London); excludes processor fees and non-rental amounts",
    matched, excluded, issues,
    months: [...months.values()].sort((a, b) => a.month.localeCompare(b.month))
      .map(row => ({ ...row, cashPence: row.receivedPence - row.refundedPence })),
  };
}
module.exports = { reconcile };
if (require.main === module) {
  try {
    const report = reconcile(JSON.parse(fs.readFileSync(process.argv[2], "utf8")));
    console.log(JSON.stringify(report, null, 2));
    if (report.status !== "provided_rows_match") process.exitCode = 2;
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
