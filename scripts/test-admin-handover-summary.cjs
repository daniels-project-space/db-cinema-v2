const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

const root = path.resolve(__dirname, "..");
function loadTs(filename) {
  const resolved = path.resolve(filename.endsWith(".ts") || filename.endsWith(".tsx") ? filename : `${filename}.ts`);
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(resolved, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;
  const localRequire = name => name.startsWith(".")
    ? loadTs(path.resolve(path.dirname(resolved), name))
    : require(name);
  new Function("require", "module", "exports", code)(localRequire, module, module.exports);
  return module.exports;
}

const { AdminHandoverSummary } = loadTs(path.join(root, "src/components/admin/AdminHandoverSummary.tsx"));
const rental = {
  fulfilment: "delivery",
  deliveryLegs: "round_trip",
  address: "12 North Road, London, WC2N 5EJ",
  pickupTime: "09:00",
  returnTime: "18:00",
  lineItems: [{ start: Date.UTC(2027, 0, 4), end: Date.UTC(2027, 0, 5), pickupTime: "09:00", returnTime: "18:00" }],
};
let html = renderToStaticMarkup(React.createElement(AdminHandoverSummary, { booking: rental }));
assert.match(html, /data-testid="admin-handover-summary" tabindex="-1"/, "Admin search can focus the handover summary without changing the rental");
assert.match(html, /Delivery \+ return collection/);
assert.match(html, /12 North Road/);
assert.match(html, /WC2N 5EJ/);
assert.match(html, /Delivery time/);
assert.match(html, /Return collection/);
assert.match(html, /4 Jan 2027 · 09:00/);
assert.match(html, /5 Jan 2027 · 18:00/);
assert.match(html, /London time/);
assert.doesNotMatch(html, /Handover schedule/, "a shared schedule should not repeat each item");

html = renderToStaticMarkup(React.createElement(AdminHandoverSummary, {
  booking: { ...rental, lineItems: [
    { ...rental.lineItems[0], title: "Camera", qty: 2 },
    { ...rental.lineItems[0], title: "Lens", returnTime: "16:00" },
    { ...rental.lineItems[0], title: "Tripod", pickupTime: null },
  ] },
}));
assert.match(html, /Handover schedule/);
assert.match(html, /Camera ×2/);
assert.match(html, /Lens/);
assert.match(html, /5 Jan 2027 · 16:00/);
assert.match(html, /Time to confirm/, "explicit unknown item time must not inherit the booking time");
assert.equal((html.match(/5 Jan 2027 · 18:00/g) ?? []).length, 1, "Camera and tripod share the same confirmed return time");
assert.equal((html.match(/4 Jan 2027 · 09:00/g) ?? []).length, 1, "Camera and lens share the same confirmed delivery time");

html = renderToStaticMarkup(React.createElement(AdminHandoverSummary, {
  booking: { fulfilment: "delivery", deliveryLegs: "one_way", address: "12 North Road, London, WC2N 5EJ", lineItems: rental.lineItems },
  pickupAddress: "The Grand Building, Trafalgar Square, London, WC2N 5EJ",
  pickupInstructions: "Meet outside Waterstones at the confirmed time.",
}));
assert.match(html, /One-way delivery/);
assert.match(html, /In-person return time/);
assert.match(html, /Return address/);
assert.match(html, /Meet outside Waterstones at the confirmed time/, "one-way returns retain the configured meeting instructions");
assert.match(html, /The Grand Building, Trafalgar Square, London, WC2N 5EJ/);
assert.match(html, /5 Jan 2027 · 18:00/);

html = renderToStaticMarkup(React.createElement(AdminHandoverSummary, {
  booking: { fulfilment: "delivery", address: "12 North Road, London, WC2N 5EJ", lineItems: rental.lineItems },
}));
assert.match(html, /Delivery plan not recorded/, "legacy delivery must not be silently presented as round-trip");
assert.match(html, /Confirm whether the return is in person or by courier/);

html = renderToStaticMarkup(React.createElement(AdminHandoverSummary, {
  booking: { fulfilment: "delivery", address: "", lineItems: rental.lineItems },
}));
assert.match(html, /Address not recorded/);
assert.match(html, /Not recorded/);

html = renderToStaticMarkup(React.createElement(AdminHandoverSummary, {
  booking: { fulfilment: "delivery", address: "12 North Road, WC2N 5EJ, formerly SW1A 1AA", lineItems: rental.lineItems },
}));
assert.match(html, /Check address/, "ambiguous postcodes must not select the first match");
assert.match(html, /Confirm the postcode with the renter before dispatch/);

html = renderToStaticMarkup(React.createElement(AdminHandoverSummary, {
  booking: { ...rental, address: "WC2N 5EJ" },
}));
assert.match(html, /Confirm the full street address before dispatch/);
assert.match(html, /Confirm the collection address before dispatch/);
assert.doesNotMatch(html, /Copy address|Same as the delivery address above/);

html = renderToStaticMarkup(React.createElement(AdminHandoverSummary, {
  booking: { fulfilment: "delivery", address: "12 North Road, London, wc2n5ej", lineItems: rental.lineItems },
}));
assert.match(html, /WC2N 5EJ/, "canonical postcode format is readable when entered without spaces");

html = renderToStaticMarkup(React.createElement(AdminHandoverSummary, {
  booking: { fulfilment: "pickup", lineItems: rental.lineItems },
  pickupAddress: "The Grand Building, Trafalgar Square, London, WC2N 5EJ\nPlease meet us outside the Waterstones bookstore.",
}));
assert.match(html, /Trafalgar Square/);
assert.match(html, /Waterstones bookstore/);
assert.doesNotMatch(html, /Delivery address/);

html = renderToStaticMarkup(React.createElement(AdminHandoverSummary, { booking: { fulfilment: "pickup", lineItems: rental.lineItems } }));
assert.match(html, /Address unavailable/, "missing authenticated settings must not expose a fallback address");
assert.doesNotMatch(html, /Grand Building|Waterstones|WC2N 5EJ/);

console.log("Admin handover summary: delivery mode, full address/postcode, per-leg times, one-way return and pickup display passed.");
