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
  assert.equal(checkoutDurationNudgeDays(3, true, false, false, false), 3, "an eligible three-day offer shows its nudge");
  assert.equal(checkoutDurationNudgeDays(7, true, false, false, false), 7, "an eligible seven-day offer shows its nudge");
  assert.equal(checkoutDurationNudgeDays(null, true, false, false, false), null, "an ineligible duration does not show a nudge");
  assert.equal(checkoutDurationNudgeDays(3, false, false, false, false), null, "paused checkout never promises an unavailable offer");
  assert.equal(checkoutDurationNudgeDays(3, true, true, false, false), null, "the nudge disappears once a quote preview is shown");
  assert.equal(checkoutDurationNudgeDays(3, true, false, true, false), null, "the nudge disappears while the offer is checking");
  assert.equal(checkoutDurationNudgeDays(3, true, false, false, true), null, "the nudge does not hide a pricing error");

  const component = fs.readFileSync("src/components/cart/CartThirdDayOffer.tsx", "utf8");
  assert.match(component, /checkoutDurationNudgeDays\(upsellDays,\s*quoteEnabled,\s*!!activePreview,\s*busy,\s*!!error\)/, "the rendered cart, drawer and checkout offer use the tested visibility rule");
  assert.match(component, /nudgeDays !== null && <div[^>]*data-testid="cart-duration-nudge"/, "the upsell nudge renders only when the shared rule permits it");
  console.log("Checkout duration offer state: PASS");
} finally {
  fs.rmSync(output, { recursive: true, force: true });
}
