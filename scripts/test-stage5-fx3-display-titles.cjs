const assert = require("node:assert/strict");
const { displayListingTitle, displayListingCopy } = require("../shared/verifiedRentalCopy");

const cases = [
  ["Sony FX3 FX 3 4K Camera Full Frame A7S III Mirrorless Camera A7SIII Video FX III", "Sony FX3 4K Camera"],
  ["Sony FX3 FX 3 4K Camera Full Frame A7SIII A7S III Mirrorless Camera Video FX III", "Sony FX3 4K Camera"],
  ["Sony FX3 FX 3 4K Camera Full Frame Digital Cinema Camera A7SIII Video FX III", "Sony FX3 4K Camera"],
  ["Sony FX3 FX 3 4K Camera Full Frame A7S III DJI A7SIII Video FX III Sony Alpha", "Sony FX3 4K Camera"],
  ["Sony FX3 Alpha Camera Kit FX 3 4K Camera Full Frame A7S III Video Camera Package", "Sony FX3 4K Camera"],
  ["2x Sony FX3 Sony Alpha FX 3 4K Camera Full Frame A7S III Mirrorless Camera Video", "2× Sony FX3 4K Camera Kit"],
  ["3x Sony FX3 Sony Alpha FX 3 4K Camera Full Frame A7S III Mirrorless Camera Video", "3× Sony FX3 4K Camera Kit"],
  ["2x Sony FX3 FX 3 4K Camera Kit Full Frame A7S III Video FX III Camera Package", "2× Sony FX3 4K Camera Kit"],
  ["Sony FX 3 Cinema Camera Full Frame Mirrorless 4k Sony fx3 (same sensor as a7siii", "Sony FX3 4K Camera"],
  ["Sony fx 3 fx3 full frame + 24-70mm f2.8 zoom lens gmaster gm g-master + rode", "Sony FX3 + 24-70mm f2.8 zoom lens gmaster gm g-master + rode"],
  ["Sony FX3 Cinema Camera | A7SIII full frame camera rental", "Sony FX3 Cinema Camera"],
];
for (const [raw, expected] of cases) {
  assert.equal(displayListingTitle(raw), expected, raw);
  assert.doesNotMatch(displayListingTitle(raw), /a7/i, "visible FX3 name must not mention an A7 body or alias");
}

// Already readable names, real A7S III listings, FX30 and unlabelled suffixes stay unchanged.
for (const unchanged of [
  "Sony FX3 · 24–70mm GM, 70–200mm f/2.8 GM & RS 2 Kit",
  "Sony FX3 + 24–70mm GM Kit",
  "2x Sony Alpha A7SIII A7S III 4K Camera Kit Camera Package Video Digital Monitor",
  "Sony Alpha A7III A7 III 4K | Body Kit Mirrorless Camera 4K Camera Video Digital",
  "Sony FX30 FX 30 FX-30 Alpha 4K Camera APS-C | Mirrorless Camera Video Digital",
  "2x Canon 16–35mm f/2.8 & 24–105mm f/4 | RF mount",
  "TTArtisan Sony 11mm f/2.8 Fisheye / Ultra Wide Lens (Like Samyang / Laowa) –",
]) {
  assert.equal(displayListingTitle(unchanged), unchanged, unchanged);
}
assert.equal(displayListingTitle("Sony FX3  Cinema Camera | Search tags: FX 3, a7siii"), "Sony FX3 Cinema Camera");

const listing = { title: "Sony FX3 FX 3 4K Camera Full Frame A7S III Mirrorless Camera A7SIII Video FX III", description: "Full frame cinema camera." };
assert.equal(displayListingCopy(listing).title, "Sony FX3 4K Camera");
assert.equal(listing.title, "Sony FX3 FX 3 4K Camera Full Frame A7S III Mirrorless Camera A7SIII Video FX III", "stored title used by search stays unchanged");

console.log("PASS stage5 FX3 display titles hide the A7S alias and keep stored search titles");

// Stage 6A: the gear detail heading and the add-to-kit toast show the readable name too.
const fs = require("node:fs");
const path = require("node:path");
const detail = fs.readFileSync(path.join(__dirname, "../src/app/gear/[slug]/GearDetailClient.tsx"), "utf8");
assert.match(detail, /<h1[^>]*>\s*\{rentalTitle\(listing\.title\)\}/, "gear detail h1 uses the readable listing title");
const cart = fs.readFileSync(path.join(__dirname, "../src/components/cart/CartProvider.tsx"), "utf8");
assert.match(cart, /rentalTitle\(additions\[0\]\.title\)\.slice\(0, 40\)} added to your kit/, "add-to-kit toast uses the readable listing title");
console.log("PASS stage6a detail heading and kit toast use readable listing titles");
