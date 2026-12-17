const assert = require("node:assert/strict");
const path = require("node:path");
const Module = require("node:module");
const esbuild = require("esbuild");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const root = path.resolve(__dirname, "..");

function load(entry) {
  const output = esbuild.buildSync({ entryPoints: [path.join(root, entry)], alias: { "@": path.join(root, "src") }, bundle: true, platform: "node", format: "cjs", packages: "external", write: false });
  const instance = new Module(path.join(root, "rental-title-test.cjs"), module);
  instance.filename = path.join(root, "rental-title-test.cjs");
  instance.paths = module.paths;
  instance._compile(output.outputFiles[0].text, instance.filename);
  return instance.exports;
}

const { rentalTitle } = load("src/lib/rentalPresentation.ts");
const { publicMarketingListingTitle } = load("src/lib/publicMarketingListingTitle.ts");
const { RentalKit } = load("src/components/rentals/RentalKit.tsx");
const canonical = "Sony FX3 + 24–70mm f/2.8 GM (with two batteries) | Search tags: filmcameraalias";
const expected = "Sony FX3 + 24–70mm f/2.8 GM (with two batteries)";
assert.equal(rentalTitle(canonical), expected, "only explicit search tags are removed");
assert.equal(rentalTitle("Canon 16–35mm + 24–105mm | RF mount (two lenses)"), "Canon 16–35mm + 24–105mm | RF mount (two lenses)", "real package contents remain intact");
for (const [imported, display] of [
  ["Sony Venice 6K Digital Cinema Camera | DZO Vespid 6x Prime Set Video", "Sony VENICE 6K with 6 DZO Vespid Primes"],
  ["RED Gemini 5K Digital Cinema Camera | XLR2 / V-Lock / SmallHD 703 Sony Video", "RED GEMINI 5K with XLR2, V-Lock & SmallHD 703"],
  ["Sony 24-70mm f2.8 GM Zoom Lens | E Mount Mirrorless Lens Aputure Nanlite Camera", "Sony 24–70mm f/2.8 GM Zoom Lens"],
  ["Sony Lens Set | 16-35mm 24-70mm GM 70-200mm G Zoom Lenses Mirrorless Lens Camera", "Sony Zoom Lens Set · 16–35mm, 24–70mm & 70–200mm"],
  ["JBL EON208P EON 208P PA Speakers | Powered Mixer / Stands Aputure Nanlite", "JBL EON208P PA System with Mixer & Stands"],
]) {
  assert.equal(rentalTitle(imported), display);
  assert.equal(publicMarketingListingTitle(imported), display);
}
const item = { title: canonical, qty: 1, imageSources: [], heroImage: null };
const html = renderToStaticMarkup(React.createElement(RentalKit, { items: [item], expanded: true }));
assert(html.includes(expected.replaceAll("&", "&amp;")), "the real rental item list keeps the meaningful kit name");
assert(!html.includes("filmcameraalias"), "search-only terms stay out of customer-visible text and image labels");
assert.equal(item.title, canonical, "display leaves the persisted input unchanged");
console.log("PASS rental display titles preserve package details and canonical inputs");
