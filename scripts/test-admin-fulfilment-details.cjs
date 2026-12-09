const assert = require("node:assert/strict");
const path = require("node:path");
const esbuild = require("esbuild");
const Module = require("node:module");

(async () => {
  const root = path.resolve(__dirname, "..");
  const built = await esbuild.build({ entryPoints: [path.join(root, "src/components/admin/AdminHandoverSummary.tsx")], bundle: true, platform: "node", format: "cjs", write: false, packages: "external", alias: { "@": path.join(root, "src") } });
  const fixture = new Module(path.join(root, "fulfilment-fixture.cjs"), module);
  fixture.filename = path.join(root, "fulfilment-fixture.cjs");
  fixture.paths = module.paths;
  fixture._compile(built.outputFiles[0].text, fixture.filename);
  const React = require("react");
  const { renderToStaticMarkup } = require("react-dom/server");
  const render = booking => renderToStaticMarkup(React.createElement(fixture.exports.AdminHandoverSummary, { booking, pickupAddress: "Collection depot fixture" }));
  const lineItems = [{ title: "Camera", start: Date.UTC(2026, 10, 6), end: Date.UTC(2026, 10, 7), pickupTime: "10:00", returnTime: "18:00" }, { title: "Lens", start: Date.UTC(2026, 10, 8), end: Date.UTC(2026, 10, 9), pickupTime: "12:00", returnTime: "16:00" }];
  const delivery = render({ fulfilment: "delivery", deliveryLegs: "one_way", address: "1 Test Street, London SW1A 1AA", lineItems });
  for (const value of ["One-way delivery", "Return address", "Collection depot fixture", "1 Test Street", "SW1A 1AA", "10:00", "18:00", "12:00", "16:00"]) assert(delivery.includes(value), value);
  assert(!delivery.includes(">Return collection<"), "One-way delivery must not claim courier collection");
  assert(render({ fulfilment: "delivery", deliveryLegs: "round_trip", address: "1 Test Street, London SW1A 1AA", lineItems }).includes(">Return collection<"));
  assert(render({ fulfilment: "delivery", lineItems }).includes("Delivery plan not recorded"));
  assert(render({ fulfilment: "delivery", address: "1 Street SW1A 1AA, W1A 1AA", lineItems }).includes("Check address"));
  assert(!render({ fulfilment: "pickup", address: "Private billing address", lineItems }).includes("Private billing address"));
  assert(render({ fulfilment: "pickup", lineItems: [{ ...lineItems[0], start: NaN, pickupTime: null }] }).includes("Dates need review"));
  console.log("Admin fulfilment details: real component rendering passed.");
})().catch(error => { console.error(error); process.exitCode = 1; });
