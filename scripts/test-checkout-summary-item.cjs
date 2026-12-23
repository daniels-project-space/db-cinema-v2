const assert = require("node:assert/strict");
const path = require("node:path");
const Module = require("node:module");
const esbuild = require("esbuild");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

const root = path.resolve(__dirname, "..");
const compiled = esbuild.buildSync({
  entryPoints: [path.join(root, "src/app/checkout/CheckoutSummaryItem.tsx")],
  alias: { "@": path.join(root, "src") },
  bundle: true,
  platform: "node",
  format: "cjs",
  packages: "external",
  write: false,
});
const moduleInstance = new Module(path.join(root, "summary-test.cjs"), module);
moduleInstance.filename = path.join(root, "summary-test.cjs");
moduleInstance.paths = module.paths;
moduleInstance._compile(compiled.outputFiles[0].text, moduleInstance.filename);
const { CheckoutSummaryItem, checkoutSummaryDateRange } = moduleInstance.exports;

const item = { title: "Sony FX3", heroImage: "https://example.test/real-fx3.jpg", imageSources: ["https://example.test/fallback.jpg"], start: "2026-11-06", end: "2026-11-07" };
const render = (overrides = {}) => renderToStaticMarkup(React.createElement(CheckoutSummaryItem, { item: { ...item, ...overrides }, price: "£123.00" }));
const html = render();
assert.match(html, /real-fx3\.jpg/);
assert.match(html, /Sony FX3/);
assert.match(html, /6\s*[–-]\s*7 Nov 2026/);
assert.match(html, /£123\.00/);
assert.doesNotMatch(html, /fallback\.jpg[^]*<img/, "fallbacks do not appear as independent listing images");
assert.match(render({ start: "2026-11-06", end: "2026-11-06" }), /6 Nov 2026/);
assert.match(render({ start: "2026-11-30", end: "2026-12-01" }), /30 Nov\s*[–-]\s*1 Dec 2026/);
assert.match(render({ pickupTime: "10:00", returnTime: "18:00" }), /10:00 → 18:00 · London time/);
assert.doesNotMatch(render({ pickupTime: "10:00" }), /checkout-summary-times/, "Incomplete handover times are not presented as confirmed");
assert.doesNotMatch(render({ start: "2026-11-06", end: "2026-11-06", pickupTime: "18:00", returnTime: "10:00" }), /checkout-summary-times/, "Invalid same-day times are not shown");
assert.doesNotMatch(render({ start: "2026-02-30" }), /30 Feb|Invalid Date/);
assert.match(render({ heroImage: null, imageSources: [] }), /Listing photo unavailable/);
assert.match(checkoutSummaryDateRange(item.start, item.end), /6\s*[–-]\s*7 Nov 2026/);
assert.equal(checkoutSummaryDateRange("2026-02-30", item.end), null);
assert.equal(checkoutSummaryDateRange(item.end, item.start), null);
const shared = renderToStaticMarkup(React.createElement(CheckoutSummaryItem, { item, price: "£123.00", dailyRate: "£100.00", sharedDates: true }));
assert.match(shared, /£100\.00 \/ day/);
assert.doesNotMatch(shared, /6\s*[–-]\s*7 Nov 2026/, "Shared dates are shown once in the summary header");
console.log("PASS checkout summary renders real basket data and leaves invalid dates unset");
