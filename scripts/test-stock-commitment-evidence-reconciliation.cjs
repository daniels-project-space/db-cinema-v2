const assert = require("node:assert/strict");
const { reconcileStock } = require("./reconcile-stock-commitment-evidence.cjs");
const coverage = { start: 1000, end: 10000, sources: Object.fromEntries(
  ["website", "manager", "hygglo"].map(source => [source, { complete: true, evidenceRef: source + "-export" }])) };
const unit = { unitId: "fx3", capacity: 3, evidenceRef: "physical-count" };
const claim = (source, bookingKey, start, end, qty, overrides = {}) => ({ source, bookingKey, unitId: "fx3",
  start, end, qty, state: source === "hygglo" ? "external_reserved" : "confirmed", evidenceRef: source + "-receipt", ...overrides });
const pair = (key, start, end, qty, state = "confirmed") => ["website", "manager"].map(source => claim(source, key, start, end, qty, { state }));
const baseline = { coverage, units: [unit], commitments: [
  ...pair("A", 2000, 4000, 2, "paid_pending_verification"),
  ...pair("B", 4000, 6000, 2), claim("hygglo", "H", 3000, 4000, 1),
] };
const result = reconcileStock(baseline);
assert.equal(result.status, "provided_rows_match");
assert.equal(result.physicalInventoryEstablished, false);
assert.deepEqual(result.peaks, [{ unitId: "fx3", capacity: 3, provenMatchedPeak: 3, peakAt: 3000 }]);
const codes = value => reconcileStock(value).issues.map(i => i.code);
for (const [changes, code] of [
  [{ units: [] }, "empty_physical_inventory"],
  [{ units: [unit, unit] }, "duplicate_physical_unit"],
  [{ coverage: { ...coverage, sources: {} } }, "source_coverage_unverified"],
  [{ commitments: [claim("website", "A", 2000, 4000, 2)] }, "commitment_mirror_mismatch"],
  [{ commitments: [claim("website", "A", 2000, 4000, 2), claim("manager", "A", 3000, 4000, 2)] }, "commitment_mirror_mismatch"],
  [{ commitments: [claim("website", "A", 2000, 4000, 2, { state: "paid_pending_verification" }), claim("manager", "A", 2000, 4000, 2)] }, "commitment_mirror_mismatch"],
  [{ commitments: [...pair("A", 2000, 4000, 2), ...pair("B", 3000, 5000, 2)] }, "over_capacity"],
  [{ commitments: [...pair("A", 2000, 4000, 2), claim("website", "A", 2000, 4000, 2)] }, "duplicate_commitment"],
  [{ commitments: [claim("website", "cart", 2000, 4000, 1, { state: "basket" })] }, "invalid_commitment"],
  [{ commitments: [claim("manager", "A", 500, 4000, 1)] }, "invalid_commitment"],
  [{ commitments: [claim("hygglo", "H", 2000, 4000, 1, { unitId: "unknown" })] }, "unknown_physical_unit"],
]) assert(codes({ ...baseline, ...changes }).includes(code), code);
assert.equal(reconcileStock({ ...baseline, commitments: [...pair("A", 2000, 4000, 3), ...pair("B", 4000, 6000, 3)] }).status, "provided_rows_match");
assert.throws(() => reconcileStock({}), /Invalid/);
console.log("PASS offline stock commitment evidence: half-open windows, paid holds, exact mirrors, external claims, capacity and missing evidence.");
