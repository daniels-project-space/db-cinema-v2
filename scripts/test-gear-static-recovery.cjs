const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");

const source = fs.readFileSync("src/app/gear/[slug]/page.tsx", "utf8");
const code = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
let unavailable = false;
let listing = { slug: "fixture", title: "Fixture" };
const discovery = {
  async discoveryListings() {
    if (unavailable) throw Error("Provider unavailable");
    return [listing];
  },
  async publicListing() {
    if (unavailable) throw Error("Provider unavailable");
    return listing;
  },
};
const jsx = (type, props) => ({ type, props });
const dependencies = {
  "@/lib/discovery": discovery,
  "@/lib/site": { SITE_URL: "https://example.invalid" },
  "@/../shared/rentalProductJsonLd": { rentalProductJsonLd: () => null },
  "@/lib/pageMetadata": { DEFAULT_OG_IMAGE: { url: "/db-cinema-cover.png" } },
  "@/lib/seoTitles": require("./lib/rentalTestHarness.cjs").load("src/lib/seoTitles.ts"),
  "./GearDetailClient": { __esModule: true, default: "GearDetailClient" },
  "next/navigation": { notFound() { throw Error("NOT_FOUND"); } },
  "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
};
const mod = { exports: {} };
new Function("require", "module", "exports", code)((name) => {
  if (!(name in dependencies)) throw Error(`Unexpected dependency ${name}`);
  return dependencies[name];
}, mod, mod.exports);

(async () => {
  const page = mod.exports;
  assert.equal(page.dynamicParams, true);
  assert.ok(page.revalidate > 0, "A temporary failed render must be revalidated");
  assert.deepEqual(await page.generateStaticParams(), [{ slug: "fixture" }]);
  unavailable = true;
  assert.deepEqual(await page.generateStaticParams(), [], "Optional pre-rendering survives an outage");
  const fallback = await page.default({ params: Promise.resolve({ slug: "fixture" }) });
  assert.equal(fallback.props.initialReadFailed, true);
  assert.equal((await page.generateMetadata({ params: Promise.resolve({ slug: "fixture" }) })).robots.index, false);
  unavailable = false;
  assert.deepEqual(await page.generateStaticParams(), [{ slug: "fixture" }]);
  listing = null;
  await assert.rejects(() => page.default({ params: Promise.resolve({ slug: "missing" }) }), /NOT_FOUND/);
  console.log("PASS gear pre-render recovery, on-demand retry and missing listing handling.");
})().catch((error) => { console.error(error); process.exitCode = 1; });
