const assert = require("node:assert/strict");
const { load, put, db } = require("./lib/rentalTestHarness.cjs");

const { selectHomeFeaturedListings } = load("shared/homeFeaturedListings.ts");
const ranked = [
  { slug: "popular-sony", title: "Sony FX3 Camera", category: "Cameras", itemType: "camera-body" },
  { slug: "venice-one", title: "Sony Venice Cinema Camera", category: "Cameras", itemType: "camera-body" },
  { slug: "red-one", title: "RED Komodo Camera Set", category: "Packages", itemType: "camera-body" },
  { slug: "audio", title: "Wireless interview microphone", category: "Audio", itemType: "wireless-mic" },
  { slug: "orion-one", title: "Atlas Orion 32mm Lens", category: "Lenses", itemType: "lens" },
  { slug: "venice-two", title: "Sony Venice 2 Camera Kit", category: "Packages", itemType: "camera-body" },
  { slug: "red-two", title: "RED V-Raptor Camera Package", category: "Packages", itemType: "camera-body" },
  { slug: "orion-two", title: "Atlas Orion 50mm Lens", category: "Lenses", itemType: "lens" },
  { slug: "popular-blackmagic", title: "Blackmagic Cinema Camera", category: "Cameras", itemType: "camera-body" },
];

const featured = selectHomeFeaturedListings(ranked, 8);
assert.equal(featured.length, 8);
assert.deepEqual(featured.slice(0, 6).map(listing => listing.slug), [
  "venice-one", "orion-one", "red-one", "venice-two", "orion-two", "red-two",
]);
assert.deepEqual(featured.slice(6).map(listing => listing.slug), ["popular-sony", "audio"]);
assert.deepEqual(selectHomeFeaturedListings(ranked, 0), []);
assert.deepEqual(selectHomeFeaturedListings(ranked, 3).map(listing => listing.slug), ["venice-one", "orion-one", "red-one"]);
assert.deepEqual(selectHomeFeaturedListings(ranked.slice(0, 1), 8).map(listing => listing.slug), ["popular-sony"]);
const packagedLens = { slug: "orion-kit", title: "Atlas Orion Anamorphic Lens Set", category: "Packages" };
const cameraWithLens = { slug: "camera-with-orion", title: "Camera with Orion Lens", category: "Packages", itemType: "camera-body" };
assert.deepEqual(selectHomeFeaturedListings([cameraWithLens, packagedLens], 1).map(listing => listing.slug), ["orion-kit"], "A lens set in Packages is featured without misclassifying camera bundles");
async function verifyPublicShowcase() {
  const { bestSellers } = load("convex/catalog.ts");
  const ctx = { db };
  const make = (slug, title, hyggloProductId, extra = {}) => put("listings", {
    slug, title, hyggloProductId, active: true, category: "Cameras", itemType: "camera-body",
    demandScore: 0, pricing: { daily: 100 }, marketingOnly: true,
    sourceImages: [`https://example.com/${slug}.jpg`], ...extra,
  });
  const venice = make("sony-venice-947433", "Sony Venice 6K Full Frame Digital Cinema Camera", 947433);
  const orion = make("atlas-orion-1029181", "Atlas Orion 40mm 65mm 100mm 2x Anamorphic Cine Cinema Prime Lens Set PL Camera", 1029181);
  const red = make("red-komodo-1029213", "RED Komodo X 6K Digital Cinema Camera", 1029213);
  const popular = make("popular", "Sony FX3 Camera", 200, { demandScore: 1000 });
  const alternate = make("orion-alternate", "Atlas Orion 32mm Lens", 201, { category: "Lenses", itemType: "lens", demandScore: 80 });
  const unrelated = make("camera-with-orion", "Camera with Orion Lens", 202, { demandScore: 40 });
  const hidden = make("hidden", "Sony Venice Camera", 203, { suppressed: true, demandScore: 2000 });
  const withdrawn = make("withdrawn", "RED Gemini Camera", 204, { reviewedImageUrls: [], demandScore: 900 });

  const cards = await bestSellers.handler(ctx, { homeShowcase: true, limit: 6 });
  assert.deepEqual(cards.map(card => card._id), [venice._id, orion._id, red._id, alternate._id, popular._id, unrelated._id]);
  assert.equal(cards[1].slug, orion.slug);
  assert.equal(cards[1].title, "Atlas Orion Anamorphic Set");
  assert.equal(cards[1].category, "Lenses");
  const actual = await db.get(orion._id);
  assert.equal(actual.title, orion.title);
  assert.equal(actual.category, "Cameras", "The home card copy preserves the canonical row for sync repair");
  assert.equal(cards[1].heroImage, orion.sourceImages[0]);
  assert.equal(cards[1].marketingOnly, true);
  assert.equal(cards[1].bookable, false, "A featured listing still enforces the real booking boundary");
  assert(!cards.some(card => [hidden._id, withdrawn._id].includes(card._id)));

  const general = await bestSellers.handler(ctx, { limit: 3 });
  assert.deepEqual(general.map(card => card._id), [popular._id, withdrawn._id, alternate._id],
    "Other recommendation callers keep their demand ordering and existing visibility rules");

  const duplicate = make("duplicate-atlas-orion", orion.title, orion.hyggloProductId, { demandScore: 500 });
  const ambiguous = await bestSellers.handler(ctx, { homeShowcase: true, limit: 6 });
  assert.equal(ambiguous[1]._id, alternate._id);
  assert(!ambiguous.some(card => [orion._id, duplicate._id].includes(card._id)), "The showcase skips ambiguous identities");
  await db.delete(duplicate._id);

  await db.patch(orion._id, { suppressed: true });
  const fallback = await bestSellers.handler(ctx, { homeShowcase: true, limit: 3 });
  assert.deepEqual(fallback.map(card => card._id), [venice._id, alternate._id, red._id]);
  await db.patch(orion._id, { suppressed: false, reviewedImageUrls: [] });
  assert.deepEqual((await bestSellers.handler(ctx, { homeShowcase: true, limit: 3 })).map(card => card._id),
    [venice._id, alternate._id, red._id], "An expressly withdrawn photo disqualifies a featured card");
}

verifyPublicShowcase().then(() => {
  console.log("PASS public homepage showcase pins the verified Venice, Orion and RED gear, even with legacy Orion taxonomy");
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
