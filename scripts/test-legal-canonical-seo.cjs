const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const esbuild = require("esbuild");
const ts = require("typescript");
const h = require("./lib/rentalTestHarness.cjs");

const root = path.resolve(__dirname, "..");
const publicPageMetadata = h.load("src/lib/pageMetadata.ts").publicPageMetadata;
const legalDocs = h.load("shared/legalDocuments.ts").LEGAL_DOCS;

function transpile(file) {
  return ts.transpileModule(fs.readFileSync(path.join(root, file), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
}

function loadPage(file, extraImports = {}) {
  const module = { exports: {} };
  const imports = {
    "next/navigation": { notFound() {} },
    "next/link": { default() { return null; } },
    "@/components/SiteHeader": { SiteHeader() { return null; } },
    "@/components/EmailLink": { EmailLink() { return null; } },
    "@/components/CancellationPolicyQuickGuide": { CancellationPolicyQuickGuide() { return null; } },
    "@/components/legal/CancellationExplainerPage": { CancellationExplainerPage() { return null; } },
    "@/components/legal/LegalAlternate": { CheckoutAgreementClient() { return null; }, DataProcessingRedirect() { return null; }, LegalAlternate() { return null; } },
    "@/lib/pageMetadata": { publicPageMetadata },
    "@/lib/currentLegalVersion": { currentLegalVersion: async () => "2026-12-v37" },
    "@/lib/legal": h.load("src/lib/legal.ts"),
    "@/lib/membership": { MEMBERSHIP_TERMS_VERSION: "fixture" },
    "@/lib/dates": h.load("src/lib/dates.ts"),
    "../../../../shared/deliveryScope": h.load("shared/deliveryScope.ts"),
    "../../../../shared/membershipTermsDisclosure": h.load("shared/membershipTermsDisclosure.ts"),
    "@/lib/site": h.load("src/lib/site.ts"),
    "../../../../shared/legalDocuments": h.load("shared/legalDocuments.ts"),
    "../../../../shared/currentPrivacyNotice": h.load("shared/currentPrivacyNotice.ts"),
    "../../../../shared/rentalAgreement": h.load("shared/rentalAgreement.ts"),
    "../../../../shared/filmFund": { FILM_FUND_TERMS_VERSION: "fixture" },
    "../../../../shared/reviewPrize": { REVIEW_PRIZE_GBP: 100, REVIEW_PRIZE_TERMS: "fixture", REVIEW_SOCIAL: { handle: "dbcinema" } },
    "react/jsx-runtime": { jsx() {}, jsxs() {}, Fragment: Symbol("Fragment") },
    ...extraImports,
  };
  new Function("require", "module", "exports", transpile(file))((name) => imports[name] ?? require(name), module, module.exports);
  return module.exports;
}

(async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "legal-canonical-"));
  const entry = path.join(out, "worker.cjs");
  esbuild.buildSync({
    entryPoints: [path.join(root, "cloudflare-production-worker.ts")],
    outfile: entry,
    bundle: true,
    platform: "node",
    format: "cjs",
  });
  const worker = require(entry).default;
  const env = { ASSETS: { fetch: async () => new Response("missing", { status: 404 }) }, NEXT_PUBLIC_CONVEX_SITE_URL: "https://example.convex.site" };
  const redirected = await worker.fetch(new Request("https://www.dbcinemarentals.com/legal/terms?version=2026-12-v37&ref=gsc"), env);
  assert.equal(redirected.status, 301);
  assert.equal(redirected.headers.get("Location"), "https://dbcinemarentals.com/legal/terms?version=2026-12-v37&ref=gsc");
  const apex = await worker.fetch(new Request("https://dbcinemarentals.com/legal/terms?version=2026-12-v37"), env);
  assert.notEqual(apex.status, 301);

  const slugPage = loadPage("src/app/legal/[slug]/page.tsx");
  const publicSlugs = [...new Set([...Object.keys(legalDocs).filter((slug) => slug !== "data-processing" && slug !== "referrals"), "checkout", "delivery-disclaimer", "credit-funding"])];
  for (const slug of publicSlugs) {
    const metadata = await slugPage.generateMetadata({ params: Promise.resolve({ slug }) });
    assert.equal(metadata.alternates.canonical, `/legal/${slug}`, `${slug} canonical`);
    assert.equal(typeof metadata.title, "string");
    assert.ok(metadata.title.length > 0, `${slug} title`);
    assert.equal(typeof metadata.description, "string");
    assert.ok(metadata.description.length > 20, `${slug} description`);
  }
  const redirectedSlug = await slugPage.generateMetadata({ params: Promise.resolve({ slug: "data-processing" }) });
  assert.equal(redirectedSlug.alternates, undefined, "data-processing must not emit a conflicting canonical");
  assert.deepEqual(redirectedSlug.robots, { index: false, follow: true });

  const dedicated = {
    "src/app/legal/film-fund/page.tsx": "/legal/film-fund",
    "src/app/legal/membership/page.tsx": "/legal/membership",
    "src/app/legal/referrals/page.tsx": "/legal/referrals",
    "src/app/legal/review-prize/page.tsx": "/legal/review-prize",
    "src/app/legal/website-use/page.tsx": "/legal/website-use",
  };
  for (const [file, canonical] of Object.entries(dedicated)) {
    const metadata = loadPage(file).metadata;
    assert.equal(metadata.alternates.canonical, canonical, `${file} canonical`);
    assert.ok(metadata.title, `${file} title`);
    assert.ok(metadata.description, `${file} description`);
  }

  const wrangler = JSON.parse(fs.readFileSync(path.join(root, "wrangler.production.jsonc"), "utf8"));
  const workerFirst = wrangler.assets.run_worker_first;
  assert.equal(Array.isArray(workerFirst), true, "run_worker_first must be a scoped array, not true");
  assert.equal(workerFirst[0], "/*");
  for (const rule of ["!/_next/static/*", "!/images/*", "!/fonts/*", "!/*.js", "!/*.css", "!/*.woff2", "!/data/*"]) {
    assert.ok(workerFirst.includes(rule), `static assets must skip the worker: ${rule}`);
  }
  assert.ok(!workerFirst.includes("!/legal/*") && !workerFirst.includes("!/gear/*") && !workerFirst.includes("!/"), "HTML routes must still run the worker first");

  const legalDir = path.join(root, "src/app/legal");
  const pageFiles = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === "page.tsx") pageFiles.push(path.relative(root, full));
    }
  })(legalDir);
  assert.deepEqual(pageFiles.sort(), ["src/app/legal/[slug]/page.tsx", ...Object.keys(dedicated)].sort());
  console.log("PASS www canonical redirect and public legal canonical metadata");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
