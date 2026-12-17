const assert = require("node:assert/strict");
const harness = require("./lib/rentalTestHarness.cjs");

const bundles = harness.load("src/lib/checkoutAgreementBundles.ts");
const resolver = harness.load("src/lib/checkoutAgreementBundle.server.ts");
const legal = harness.load("src/lib/legal.ts");
const documents = legal.AGREEMENTS.map(item => ({
  kind: item.kind,
  version: item.version === legal.LEGAL_VERSION ? legal.IMMEDIATE_CLAIM_LEGAL_VERSION : item.version,
}));

assert.equal(bundles.CHECKOUT_AGREEMENT_GROUPS.length, 4, "Checkout presents four agreement bundles");
const allKinds = [];
for (const group of bundles.CHECKOUT_AGREEMENT_GROUPS) {
  const groupDocuments = documents.filter(document => group.kinds.includes(document.kind));
  const href = bundles.checkoutAgreementBundleHref(group.id, groupDocuments);
  assert(href?.startsWith("/legal/checkout?"), `${group.id} has a full-document bundle link`);
  const url = new URL(href, "https://dbcinemarentals.com");
  const bundle = resolver.loadCheckoutAgreementBundle(url.searchParams.get("group"), url.searchParams.get("documents"));
  assert(bundle, `${group.id} resolves only with its complete versioned document set`);
  assert.equal(bundle.documents.length, group.kinds.length);
  assert.deepEqual(bundle.documents.map(document => document.kind), [...group.kinds]);
  for (const document of bundle.documents) {
    allKinds.push(document.kind);
    assert(document.document.title, `${document.kind} has its complete document title`);
    assert(document.document.sections.length > 0, `${document.kind} exposes full legal sections`);
    assert.equal(document.version, groupDocuments.find(item => item.kind === document.kind).version);
  }
}
assert.equal(allKinds.length, 9);
assert.equal(new Set(allKinds).size, 9, "Every accepted document remains represented exactly once");

const claimBundle = resolver.loadCheckoutAgreementBundle(
  "equipment",
  new URL(bundles.checkoutAgreementBundleHref("equipment", documents.filter(document => ["rental-terms", "insurance", "deposit-agreement"].includes(document.kind))), "https://dbcinemarentals.com").searchParams.get("documents"),
);
const claimDocument = claimBundle.documents.find(document => document.kind === "deposit-agreement").document;
const claimText = claimDocument.sections.map(section => `${section.h} ${section.p}`).join("\n");
assert.match(claimText, /£50 below £1,000[\s\S]*£100 from £1,000 to below £4,000[\s\S]*£200 at £4,000/);
assert.match(claimText, /increases continuously by £100 for each additional £1,000[\s\S]*calculated proportionally to the penny/);
assert.match(claimText, /each commenced 24-hour period[\s\S]*reasonable evidenced repair cost[\s\S]*depreciation[\s\S]*Recovered items, deposits, insurance proceeds/);
const repeatedCapDetails = claimBundle.documents.filter(document => document.kind !== "deposit-agreement").some(document => document.document.sections.some(section => /£50 below £1,000|increases continuously by £100/.test(section.p)));
assert.equal(repeatedCapDetails, false, "The detailed scaled cap is stated in one linked saved-card agreement");
assert.equal(resolver.loadCheckoutAgreementBundle("equipment", "deposit-agreement@unknown-version"), null, "Unknown legal versions fail closed");
assert.equal(resolver.loadCheckoutAgreementBundle("rental", "terms@2026-12-v35"), null, "A bundle missing any accepted document fails closed");
console.log("PASS checkout agreement bundles: four links resolve all nine accepted, versioned documents; scaled cap and full claim calculation stay in one linked agreement.");
