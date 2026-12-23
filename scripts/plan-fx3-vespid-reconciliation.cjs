#!/usr/bin/env node
// Offline review only. Input is an owner-verified Manager export, never a
// credential. This tool emits dry-run payloads and has no network/write code.
const fs = require("node:fs");
const PRODUCTS = [
  [958202, "16"], [958201, "25"], [958200, "50"], [958197, "75"], [958206, "125"],
  [958208, "100"], [958242, "25/50/75"], [958224, "six"],
  [1011771, "fx3x2"], [1011774, "fx3x2"], [1048266, "fx3x2"], [1093216, "fx3x3"],
];
const FOCALS = ["16", "25", "50", "75", "125"];
function focalLengths(name) {
  const lengths = new Set();
  for (const match of name.matchAll(/\b(\d{1,3}(?:\s*[/,+&-]\s*\d{1,3})*)\s?mm\b/gi))
    for (const n of match[1].split(/\s*[/,+&-]\s*/)) lengths.add(n);
  return lengths;
}
// A product ID is a lookup key, not proof that the current listing still
// describes the expected kit. Require the exported title before proposing a
// mapping, including every focal length in a set. A changed listing must be
// reviewed by the owner instead of silently inheriting the old mapping.
function matchesListingKind(title, kind) {
  if (typeof title !== "string" || !title.trim()) return false;
  if (kind.startsWith("fx3")) {
    if (!/\bSony\s+FX\s?3\b/i.test(title)) return false;
    const counts = [...title.matchAll(/\b([1-9]\d*)\s*[x×]\s*(?:Sony\s+)?FX\s?3\b/gi)].map(m => Number(m[1]));
    return counts.length === 1 && counts[0] === Number(kind.slice(4));
  }
  if (!/\bDZO\b/i.test(title) || !/\bVespid\b/i.test(title)) return false;
  // Accept both "25mm / 50mm / 75mm" and "25/50/75mm".
  const lengths = focalLengths(title);
  const expected = new Set(kind.split("/"));
  // A single focal length in a bundle title does not establish a single lens.
  if (expected.size === 1 && /\b(?:set|bundle|kit|pair|[2-9]\d*\s*[x×])\b/i.test(title)) return false;
  return lengths.size === expected.size && [...expected].every(mm => lengths.has(mm));
}
function plan(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.items) || !Array.isArray(snapshot.listings))
    throw Error("Provide an owner-verified items and listings export");
  const issues = [], payloads = [];
  function resolve(key) {
    // Explicit owner selection by real Manager ID. Names alone cannot establish
    // physical identity, particularly for a previously bundled lens pool.
    const id = snapshot.ownerSelectedIds?.[key];
    const matches = snapshot.items.filter(i => typeof id === "string" && String(i._id) === id);
    if (matches.length !== 1) { issues.push(`Missing or ambiguous owner-selected master: ${key}`); return null; }
    const item = matches[0];
    if (item.status !== "active" || item.is_marketing_only !== false || !Number.isSafeInteger(item.qty) || item.qty < 1) {
      issues.push(`Master is not active rentable stock: ${key}`); return null;
    }
    const name = String(item.name_canonical || "");
    const lengths = focalLengths(name);
    const match = key === "fx3" ? /\bSony\s+FX\s?3\b/i.test(name) &&
      !/\b(?:set|bundle|kit|pair|lens(?:es)?|tripods?)\b|\b\d+\s*[x×]\s*(?:Sony\s+)?FX\s?3\b|\b\d{1,3}\s*[-–—−]\s*\d{1,3}\s*mm\b/i.test(name) :
      /vespid/i.test(name) && lengths.size === 1 && lengths.has(key) &&
      !/\b(?:set|bundle|kit|pair)\b/i.test(name);
    if (!match) { issues.push(`Master identity needs review: ${key}`); return null; }
    return item;
  }
  const camera = resolve("fx3");
  const lenses = Object.fromEntries(FOCALS.map(mm => [mm, resolve(mm)]));
  if (camera && camera.qty !== 3) issues.push("FX3 master quantity must be reconciled to 3 by the owner; do not change it through this tool.");
  const selectedIds = [camera, ...Object.values(lenses)].filter(Boolean).map(item => String(item._id));
  if (new Set(selectedIds).size !== selectedIds.length)
    throw Error("A physical master cannot represent more than one selected item.");
  for (const [product_id, kind] of PRODUCTS) {
    const rows = snapshot.listings.filter(l => l.account_slug === "dbcinema" && l.product_id === product_id);
    if (rows.length !== 1 || typeof rows[0].revision !== "string" || !rows[0].revision.trim()) {
      issues.push(`Missing unique listing/revision: ${product_id}`); continue;
    }
    const row = rows[0];
    if (kind === "100") {
      if (row.bookable !== false) issues.push(`100mm listing ${product_id} needs owner-approved non-bookable status and sync verification.`);
      continue;
    }
    if (kind === "six") {
      issues.push(`Listing ${product_id}: confirm actual set contents and revise advertised 100mm before mapping; no automatic substitution.`);
      continue;
    }
    if (!matchesListingKind(row.title, kind)) {
      issues.push(`Listing ${product_id}: current title does not establish the expected ${kind} kit; review before mapping.`); continue;
    }
    if (kind.startsWith("fx3") && camera?.qty !== 3) {
      issues.push(`Listing ${product_id}: resolve the FX3 master quantity before proposing a mapping.`); continue;
    }
    const required = kind.startsWith("fx3") ? [[camera, kind === "fx3x3" ? 3 : 2]] :
      (kind === "25/50/75" ? ["25", "50", "75"] : [kind]).map(mm => [lenses[mm], 1]);
    // The operator must explicitly attest that this is the complete accessory
    // manifest for this exact listing revision; an empty array alone is not proof.
    if (kind.startsWith("fx3")) {
      if (!Array.isArray(row.otherVerifiedComponents) || row.verifiedComponentsComplete !== true || row.verifiedComponentsRevision !== row.revision) {
        issues.push(`Listing ${product_id}: other kit components require owner verification.`); continue;
      }
      const verifiedAccessoryNames = [];
      for (const c of row.otherVerifiedComponents) {
        const matches = snapshot.items.filter(i => typeof c?.item_id === "string" && String(i._id) === c.item_id);
        const item = matches.length === 1 ? matches[0] : null;
        if (!item || item._id === camera?._id || item.status !== "active" || item.is_marketing_only !== false || !Number.isSafeInteger(item.qty) || item.qty < 1 || !Number.isSafeInteger(c.qty) || c.qty < 1) {
          issues.push(`Listing ${product_id}: invalid accessory evidence.`); required.push([null, 1]); continue;
        }
        verifiedAccessoryNames.push(String(item.name_canonical || ""));
        required.push([item, c.qty]);
      }
      // An empty or incomplete manifest cannot account for accessories that the
      // current advertised title expressly promises. The revision attestation
      // and the physical master records are both required for a useful dry run.
      const hasAdvertisedLens = /\blens(?:es)?\b/i.test(row.title);
      const hasAdvertisedTripod = /\btripods?\b/i.test(row.title);
      const normalizeRange = text => text.toLowerCase().replace(/[–—−]/g, "-").replace(/\s+/g, "");
      const advertisedRanges = [...row.title.matchAll(/\b\d{1,3}\s*[-–—−]\s*\d{1,3}\s*mm\b/gi)].map(match => normalizeRange(match[0]));
      if ((hasAdvertisedLens && !verifiedAccessoryNames.some(name => /\blens(?:es)?\b|\d\s?mm\b/i.test(name))) ||
          (hasAdvertisedTripod && !verifiedAccessoryNames.some(name => /\btripods?\b/i.test(name))) ||
          advertisedRanges.some(range => !verifiedAccessoryNames.some(name => normalizeRange(name).includes(range)))) {
        issues.push(`Listing ${product_id}: verified components do not cover the advertised lenses or tripods.`); continue;
      }
    }
    // Components may appear more than once in an owner export. Capacity must
    // cover their combined quantity, and the override must contain one row per master.
    const combined = new Map();
    for (const [item, qty] of required) {
      if (!item) continue;
      const key = String(item._id), previous = combined.get(key);
      combined.set(key, [item, (previous?.[1] ?? 0) + qty]);
    }
    if (required.some(([item]) => !item) || [...combined.values()].some(([item, qty]) => !Number.isSafeInteger(qty) || item.qty < qty)) {
      issues.push(`Listing ${product_id}: physical evidence incomplete or insufficient.`); continue;
    }
    payloads.push({ function: "listing_overrides:setOverride", args: {
      account_slug: "dbcinema", product_id,
      components: [...combined.values()].map(([item, qty]) => ({ item_id: item._id, qty })),
      expected_revision: row.revision, dry_run: true,
    } });
  }
  return { mode: "offline-review-only", issues, payloads, applyAllowed: false };
}
module.exports = { plan };
if (require.main === module) {
  try { console.log(JSON.stringify(plan(JSON.parse(fs.readFileSync(process.argv[2], "utf8"))), null, 2)); }
  catch (e) { console.error(e.message); process.exitCode = 1; }
}
