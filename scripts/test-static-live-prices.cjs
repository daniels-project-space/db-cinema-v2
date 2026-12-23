const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const esbuild = require("esbuild");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(root, ".tmp-live-price-"));
const entry = path.join(out, "price.cjs");
esbuild.buildSync({
  entryPoints: [path.join(root, "src/components/LivePriceAmount.tsx")],
  outfile: entry,
  bundle: true,
  platform: "node",
  format: "cjs",
  jsx: "automatic",
  external: ["react", "react/jsx-runtime"],
});
const { LivePriceAmount } = require(entry);
const pending = renderToStaticMarkup(React.createElement(LivePriceAmount, { quote: undefined }));
assert.equal(pending.includes("£"), false, "A pending live price renders no amount");
assert.match(pending, /data-state="pending"/);
const ready = renderToStaticMarkup(React.createElement(LivePriceAmount, { quote: { daily: 48 } }));
assert.match(ready, /data-state="ready"/);
assert.match(ready, /£48/);
const gearCard = fs.readFileSync(path.join(root, "src/components/GearCard.tsx"), "utf8");
assert.ok(gearCard.includes('!displayOnly && (listing.marketingOnly || listing.bookable !== false) ? "Choose dates" : "View details"'));

function visibleText(html) {
  return html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ");
}
const assets = path.resolve(root, process.env.CF_ASSETS_DIR || "");
if (process.env.CF_ASSETS_DIR && fs.existsSync(path.join(assets, "index.html"))) {
  // Gear detail routes use the public client shell and load prices live.
  const gearShell = path.join("cf-shell", "gear.html");
  assert.ok(fs.existsSync(path.join(assets, gearShell)), "expected the public gear detail shell");
  for (const file of ["index.html", gearShell, path.join("hire", "camera-hire-london.html")]) {
    const html = fs.readFileSync(path.join(assets, file), "utf8");
    assert.doesNotMatch(visibleText(html), /£\s*\d/, `${file} rendered a price before the live query`);
  }
  console.log("PASS built HTML has no visible prices outside JSON-LD");
}
console.log("PASS live prices render only after the query resolves");
fs.rmSync(out, { recursive: true, force: true });
