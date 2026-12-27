const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const h = require("./lib/rentalTestHarness.cjs");

const rootRobotsMetadata = h.load("src/lib/rootRobotsMetadata.ts").rootRobotsMetadata;
assert.deepEqual(rootRobotsMetadata(true), {}, "Live pages should use the robots default instead of emitting index, follow globally");
assert.deepEqual(rootRobotsMetadata(false), { robots: { index: false, follow: false } }, "Preview stays globally noindex");

const rootLayout = fs.readFileSync("src/app/layout.tsx", "utf8");
assert(rootLayout.includes("...rootRobotsMetadata(LIVE)"), "Root metadata must use the live-safe robots policy");
assert(!/robots:\s*LIVE\s*\?\s*\{\s*index:\s*true/.test(rootLayout), "Live root metadata must not conflict with Next's notFound() noindex directive");

const gearLayout = fs.readFileSync("src/app/gear/layout.tsx", "utf8");
assert(!gearLayout.includes("canonical"), "Missing product pages must not inherit the catalogue canonical");

let listing = { slug: "valid-kit", title: "Valid kit", bookable: true, pricing: { daily: 50 } };
const detailSource = fs.readFileSync("src/app/gear/[slug]/page.tsx", "utf8");
const detailCode = ts.transpileModule(detailSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
const detailModule = { exports: {} };
const imports = {
  "next/navigation": { notFound() {} },
  "@/lib/discovery": { publicListing: async () => listing },
  "./GearDetailClient": { default() { return null; } },
  "@/lib/site": { SITE_URL: "https://dbcinemarentals.com" },
  "@/../shared/rentalProductJsonLd": { rentalProductJsonLd() { return {}; } },
  "@/lib/pageMetadata": { DEFAULT_OG_IMAGE: { url: "/db-cinema-cover.png" } },
  "@/lib/seoTitles": require("./lib/rentalTestHarness.cjs").load("src/lib/seoTitles.ts"),
  "react/jsx-runtime": { jsx() {}, jsxs() {}, Fragment: Symbol("Fragment") },
};
new Function("require", "module", "exports", detailCode)(name => imports[name] ?? require(name), detailModule, detailModule.exports);

(async () => {
  const previousLive = process.env.NEXT_PUBLIC_SITE_LIVE;
  process.env.NEXT_PUBLIC_SITE_LIVE = "true";
  const valid = await detailModule.exports.generateMetadata({ params: Promise.resolve({ slug: "valid-kit" }) });
  assert.deepEqual(valid.robots, { index: true, follow: true }, "Live bookable products stay indexable");
  assert.equal(valid.alternates.canonical, "/gear/valid-kit", "A valid product keeps its self-canonical");
  listing = null;
  const missing = await detailModule.exports.generateMetadata({ params: Promise.resolve({ slug: "removed-kit" }) });
  assert.deepEqual(missing.robots, { index: false, follow: true }, "Missing products are noindex");
  assert.equal(missing.alternates, undefined, "Missing products do not receive a canonical from their route metadata");
  if (previousLive === undefined) delete process.env.NEXT_PUBLIC_SITE_LIVE;
  else process.env.NEXT_PUBLIC_SITE_LIVE = previousLive;
  console.log("PASS not-found robots directives and route-specific canonical metadata");
})().catch(error => { console.error(error); process.exitCode = 1; });
