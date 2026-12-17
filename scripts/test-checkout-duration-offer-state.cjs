const assert = require("node:assert/strict");
const esbuild = require("esbuild");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const output = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-duration-offer-state-"));
try {
  esbuild.buildSync({
    entryPoints: ["shared/checkoutDurationOffers.ts"],
    outfile: path.join(output, "duration-offers.cjs"),
    bundle: true,
    platform: "node",
    format: "cjs",
  });
  const { checkoutDurationNudgeDays } = require(path.join(output, "duration-offers.cjs"));
  assert.equal(checkoutDurationNudgeDays(3, true, true, false, false, false), 3, "an eligible three-day offer shows its nudge after the current quote resolves");
  assert.equal(checkoutDurationNudgeDays(7, true, true, false, false, false), 7, "an eligible seven-day offer shows its nudge after the current quote resolves");
  assert.equal(checkoutDurationNudgeDays(3, true, false, false, false, false), null, "a pending current quote cannot show savings against a persisted basket total");
  assert.equal(checkoutDurationNudgeDays(null, true, true, false, false, false), null, "an ineligible duration does not show a nudge");
  assert.equal(checkoutDurationNudgeDays(3, false, true, false, false, false), null, "paused checkout never promises an unavailable offer");
  assert.equal(checkoutDurationNudgeDays(3, true, true, true, false, false), null, "the nudge disappears once a quote preview is shown");
  assert.equal(checkoutDurationNudgeDays(3, true, true, false, true, false), null, "the nudge disappears while the offer is checking");
  assert.equal(checkoutDurationNudgeDays(3, true, true, false, false, true), null, "the nudge does not hide a pricing error");

  const component = fs.readFileSync("src/components/cart/CartThirdDayOffer.tsx", "utf8");
  assert.match(component, /checkoutDurationNudgeDays\(upsellDays,\s*quoteEnabled,\s*canCompareDuration,\s*!!activePreview,\s*busy,\s*!!error\)/, "the rendered offer requires a current quote except for a minimum repair");
  assert.match(component, /const canRepairThreeDayMinimum = item\.days === 2 && item\.minimumRentalDays === 3 && extendedDays === 3/, "only a two-day line with a recorded three-day minimum can repair an unavailable baseline quote");
  assert.match(component, /if \(!quoteEnabled \|\| !canCompareDuration \|\| upsellDays === null \|\| busy \|\| activePreview\) return;/, "the automatic quote waits for a current quote or the narrowly scoped minimum repair");
  assert.match(component, /disabled=\{!quoteEnabled \|\| !canCompareDuration \|\| busy \|\| !canExtend\}/, "manual duration comparisons remain gated by the current quote or minimum repair");
  assert.match(component, /const extra = baselineQuoteReady \? Math\.round\(\(total - currentTotal\) \* 100\) \/ 100 : null/, "a minimum repair never compares against a stale persisted total");
  assert.match(component, /items: nextItems,/, "minimum repair still quotes the full basket authoritatively");
  assert.match(component, /const stock = await withCheckoutReadDeadline\(refreshStock\(\{/, "minimum repair still waits for a bounded stock refresh before application");
  for (const file of ["src/app/cart/page.tsx", "src/components/cart/CartDrawer.tsx", "src/app/checkout/page.tsx"]) {
    assert.match(fs.readFileSync(file, "utf8"), /currentQuoteReady=\{!!(?:quote|currentQuote)\}/, `${file} only enables comparisons from its current quote`);
  }
  assert.match(component, /nudgeDays !== null && <div[^>]*data-testid="cart-duration-nudge"/, "the upsell nudge renders only when the shared rule permits it");
  console.log("Checkout duration offer state: PASS");
} finally {
  fs.rmSync(output, { recursive: true, force: true });
}
