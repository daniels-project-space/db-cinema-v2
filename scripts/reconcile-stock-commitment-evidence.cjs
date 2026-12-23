#!/usr/bin/env node
// Offline comparison of independently exported physical counts and commitments.
// No network calls, inventory changes or release decisions are made here.
const fs = require("node:fs");
const text = value => typeof value === "string" && value.trim().length > 0 && value.length <= 200;
const positive = value => Number.isSafeInteger(value) && value > 0;
const instant = value => positive(value) && value <= 253402300799999;

function reconcileStock(input) {
  if (!input || !Array.isArray(input.units) || !Array.isArray(input.commitments) ||
      !input.coverage || !instant(input.coverage.start) || !instant(input.coverage.end) ||
      input.coverage.start >= input.coverage.end) throw Error("Invalid stock evidence or coverage window");
  const { start, end } = input.coverage;
  const issues = [], units = new Map(), claims = new Map(), bookings = new Map();
  const issue = (code, id) => issues.push({ code, ...(text(id) ? { id } : {}) });
  // Coverage is a statement by the exporter, not proof of completeness.
  for (const source of ["website", "manager", "hygglo"]) {
    const evidence = input.coverage.sources?.[source];
    if (!evidence || evidence.complete !== true || !text(evidence.evidenceRef)) issue("source_coverage_unverified", source);
  }
  for (const unit of input.units) {
    if (!unit || !text(unit.unitId) || !text(unit.evidenceRef) || !Number.isSafeInteger(unit.capacity) || unit.capacity < 0) {
      issue("invalid_physical_count", unit?.unitId); continue;
    }
    if (units.has(unit.unitId)) { units.set(unit.unitId, null); issue("duplicate_physical_unit", unit.unitId); }
    else units.set(unit.unitId, unit);
  }
  if (!units.size) issue("empty_physical_inventory");
  for (const claim of input.commitments) {
    if (!claim || !["website", "manager", "hygglo"].includes(claim.source) || !text(claim.bookingKey) ||
        !text(claim.unitId) || !text(claim.evidenceRef) || !positive(claim.qty) ||
        !instant(claim.start) || !instant(claim.end) || claim.start >= claim.end ||
        claim.start < start || claim.end > end ||
        !["confirmed", "active", "paid_pending_verification", "external_reserved"].includes(claim.state) ||
        claim.source === "hygglo" && claim.state !== "external_reserved" ||
        claim.source !== "hygglo" && claim.state === "external_reserved") {
      issue("invalid_commitment", claim?.bookingKey); continue;
    }
    if (!units.get(claim.unitId)) { issue("unknown_physical_unit", claim.unitId); continue; }
    const key = JSON.stringify([claim.source, claim.bookingKey, claim.unitId, claim.start, claim.end]);
    if (claims.has(key)) { claims.set(key, null); issue("duplicate_commitment", claim.bookingKey); continue; }
    claims.set(key, claim);
  }
  // The same website rental and Manager mirror represent one physical claim.
  // Only an exact match is deduplicated. Divergent mirrors remain unproven.
  for (const claim of claims.values()) {
    if (!claim) continue;
    const key = JSON.stringify([claim.bookingKey, claim.unitId, claim.start, claim.end]);
    const entry = bookings.get(key) ?? { claim, sources: new Map() };
    entry.sources.set(claim.source, { qty: claim.qty, state: claim.state });
    bookings.set(key, entry);
  }
  const events = new Map();
  for (const { claim, sources } of bookings.values()) {
    const external = sources.has("hygglo");
    if (external && sources.size !== 1 || !external &&
        (!sources.has("website") || !sources.has("manager") ||
         sources.get("website").qty !== sources.get("manager").qty ||
         sources.get("website").state !== sources.get("manager").state)) {
      issue("commitment_mirror_mismatch", claim.bookingKey); continue;
    }
    const qty = (external ? sources.get("hygglo") : sources.get("website")).qty;
    const timeline = events.get(claim.unitId) ?? [];
    timeline.push({ at: claim.start, delta: qty }, { at: claim.end, delta: -qty });
    events.set(claim.unitId, timeline);
  }
  const peaks = [];
  for (const [unitId, timeline] of events) {
    // End before start at an identical instant, matching half-open reservations.
    timeline.sort((a, b) => a.at - b.at || a.delta - b.delta);
    let active = 0, peak = 0, peakAt = null;
    for (const event of timeline) {
      active += event.delta;
      if (!Number.isSafeInteger(active) || active < 0) { issue("unsafe_quantity", unitId); break; }
      if (active > peak) { peak = active; peakAt = event.at; }
    }
    const capacity = units.get(unitId).capacity;
    if (peak > capacity) issue("over_capacity", unitId);
    peaks.push({ unitId, capacity, provenMatchedPeak: peak, peakAt });
  }
  return { status: issues.length ? "review_required" : "provided_rows_match",
    physicalInventoryEstablished: false, coverage: { start, end }, issues, peaks };
}
module.exports = { reconcileStock };
if (require.main === module) {
  try {
    const result = reconcileStock(JSON.parse(fs.readFileSync(process.argv[2], "utf8")));
    console.log(JSON.stringify(result, null, 2));
    if (result.status !== "provided_rows_match") process.exitCode = 2;
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
