/** DCW-38: header set-aware search, /gear pills + price range, /cart line dates + stock-capped stepper, Complete your kit. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { load } = require("./lib/rentalTestHarness.cjs");

const read = (file) => fs.readFileSync(file, "utf8");
let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log("ok -", name); };

// 1. Global header search
const { headerGearSearch, quickAddLine, canQuickAdd } = load("shared/headerGearSearch.ts");
const { quote } = load("shared/rentalPricing.ts");
const pricing = { daily: 50, day3: 120, day7: 250 };
const catalogue = [
  { _id: "fx3", slug: "sony-fx3", title: "Sony FX3 Cinema Camera", category: "Cameras", pricing, depositAmount: 300, minimumRentalDays: 1, bookable: true, heroImage: null },
  { _id: "blazar", slug: "blazar-remus", title: "Blazar Remus Anamorphic 4-Lens Set", category: "Lenses", pricing: { daily: 120 }, minimumRentalDays: 1, bookable: true, heroImage: null,
    inventoryFacts: { contents: ["Blazar Remus 33mm 1.5x", "Blazar Remus 65mm 1.5x", "Hard case"] } },
  { _id: "kit", slug: "doc-kit", title: "Documentary Package", category: "Packages", pricing: { daily: 90 }, minimumRentalDays: 2, bookable: true, heroImage: null,
    rentalContents: { included: ["Sennheiser MKE 600 shotgun mic", "Tilta Nucleus-M follow focus"] } },
  { _id: "promo", slug: "promo", title: "Sony FX6 (marketing)", category: "Cameras", pricing, marketingOnly: true, heroImage: null },
];
check("title match ranks first and is not flagged as a set match", () => {
  const hits = headerGearSearch("sony fx3", catalogue);
  assert.equal(hits[0].listing._id, "fx3");
  assert.equal(hits[0].via, "title");
  assert.equal(hits[0].setItem, null);
});
check("forgiving: one-letter typo, spacing and filler words", () => {
  assert.equal(headerGearSearch("blazr remus", catalogue)[0]?.listing._id, "blazar");
  assert.equal(headerGearSearch("fx 3", catalogue)[0]?.listing._id, "fx3");
  assert.equal(headerGearSearch("sony fx3 hire london", catalogue)[0]?.listing._id, "fx3");
  assert.deepEqual(headerGearSearch("   ", catalogue), []);
});
check("set-aware: matches items inside set contents with highlight flag", () => {
  const lens = headerGearSearch("65mm", catalogue);
  assert.equal(lens.length, 1);
  assert.equal(lens[0].listing._id, "blazar");
  assert.equal(lens[0].via, "set");
  assert.equal(lens[0].setItem, "Blazar Remus 65mm 1.5x");
  const mic = headerGearSearch("sennheiser mke", catalogue);
  assert.equal(mic[0].listing._id, "kit");
  assert.equal(mic[0].via, "set");
  assert.match(mic[0].setItem, /MKE 600/);
  assert.equal(headerGearSearch("blazar 65mm", catalogue)[0].via, "set", "title + one set item combine");
});
check("category chip narrows results", () => {
  assert.equal(headerGearSearch("sony", catalogue, { category: "Lenses" }).length, 0);
  assert.equal(headerGearSearch("sony", catalogue, { category: "Cameras" }).length, 2);
});
check("quick-add prices for the basket window and refuses unbookable/short windows", () => {
  const window = { start: "2027-01-10", end: "2027-01-12", days: 3, pickupTime: "10:00", returnTime: "18:00" };
  const line = quickAddLine(catalogue[0], window);
  assert.equal(line.listingId, "fx3");
  assert.equal(line.start, "2027-01-10");
  assert.equal(line.days, 3);
  assert.equal(line.total, quote(pricing, 3).total, "priced by the shared rental ladder");
  assert.equal(line.perDay, Math.round(quote(pricing, 3).total / 3 * 100) / 100);
  assert.equal(line.deposit, 300);
  assert.equal(line.pickupTime, "10:00");
  assert.equal(quickAddLine(catalogue[0], null), null, "no dates -> open listing instead");
  assert.equal(quickAddLine(catalogue[3], window), null, "marketing-only never quick-adds");
  assert.equal(canQuickAdd(catalogue[3]), false);
  assert.equal(quickAddLine(catalogue[2], { ...window, days: 1 }), null, "minimum rental days respected");
});
check("header search is wired into SiteHeader with badge + quick-add", () => {
  const header = read("src/components/SiteHeader.tsx");
  const search = read("src/components/HeaderGearSearch.tsx");
  assert.match(header, /<HeaderGearSearch \/>/);
  assert.match(search, /api\.catalog\.listListings, open \? \{\} : "skip"/, "catalogue loads only when opened");
  assert.match(search, /hit\.via === "set" && <span data-testid="search-set-match"/);
  assert.match(search, /Included in set/);
  assert.match(search, /quickAddLine\(listing, basketWindow\)/);
  assert.match(search, /cart\.addAsync\(line\)/);
  assert.match(search, /categoryPills\(categories \?\? \[\], category\)/);
});

// 2. /gear pills + price range
const { categoryPills, dailyPriceRange, withinDailyPrice, GEAR_CATEGORY_PILL_LIMIT } = load("shared/gearCatalogueFilters.ts");
const live = [["Cameras",204],["Packages",32],["Lighting",31],["Lenses",28],["Accessories",27],["Audio",26],["Sound & DJ",13],["Stabilizers",10],["Monitors",9],["Grip",8],["Power",8],["Drones",6],["Projectors",3],["Empty",0]].map(([name,count]) => ({ name, count }));
check("12 category pills with live counts, All total, overflow kept reachable", () => {
  assert.equal(GEAR_CATEGORY_PILL_LIMIT, 12);
  const { pills, more } = categoryPills(live);
  assert.equal(pills.length, 13, "All + 12 categories");
  assert.deepEqual(pills[0], { name: "All", count: 405 });
  assert.deepEqual(pills[1], { name: "Cameras", count: 204 });
  assert.deepEqual(pills.slice(10, 12).map(p => p.name), ["Grip", "Power"], "ties keep catalogue order");
  assert.deepEqual(more, [{ name: "Projectors", count: 3 }]);
  assert.ok(!pills.some(p => p.name === "Empty"), "empty categories hidden");
  assert.deepEqual(categoryPills([{ name: "Cameras", count: 1 }, { name: "Lenses", count: 2 }]).pills.map(p => p.name), ["All", "Cameras", "Lenses"], "catalogue order preserved");
  const active = categoryPills(live, "Projectors");
  assert.equal(active.pills.at(-1).name, "Projectors", "active overflow category stays visible");
  assert.deepEqual(active.more, []);
});
check("min/max daily price filter", () => {
  assert.deepEqual(dailyPriceRange("", ""), { min: null, max: null });
  assert.deepEqual(dailyPriceRange("20", "100"), { min: 20, max: 100 });
  assert.deepEqual(dailyPriceRange("100", "20"), { min: 20, max: 100 }, "reversed range swaps");
  assert.deepEqual(dailyPriceRange("abc", "-5"), { min: null, max: null });
  const range = dailyPriceRange("25", "60");
  assert.deepEqual([10, 25, 50, 60, 61].filter(d => withinDailyPrice(d, range)), [25, 50, 60]);
  assert.ok(withinDailyPrice(999, dailyPriceRange("", "")));
  assert.deepEqual([10, 30, 80].filter(d => withinDailyPrice(d, dailyPriceRange("30", ""))), [30, 80]);
});
check("/gear uses the shared pills + price range", () => {
  const gear = read("src/app/gear/GearCatalogueClient.tsx");
  assert.match(gear, /categoryPills\(cats, cat\)/);
  assert.match(gear, /withinDailyPrice\(listing\.pricing\.daily, priceRange\)/);
  assert.match(gear, /data-testid="gear-price-min"/);
  assert.match(gear, /data-testid="gear-price-max"/);
  assert.match(gear, /moreCategories\.map/);
  assert.equal((gear.match(/setMinDailyPrice\(""\)/g) || []).length, 2, "URL change and reset both clear min price");
});

// 3. /cart line dates + stock-capped stepper
const { cartLineQuantity } = load("shared/cartLineQuantity.ts");
const line = (key, extra = {}) => ({ key, listingId: "fx3", start: "2027-01-10", end: "2027-01-12", pickupTime: "10:00", returnTime: "18:00", ...extra });
const basket = [line("a"), line("b"), line("c", { start: "2027-02-01" }), line("d", { listingId: "other" })];
check("quantity groups identical lines only", () => {
  const q = cartLineQuantity(basket, 0, { available: 3, demanded: 2, ok: true });
  assert.equal(q.qty, 2);
  assert.equal(q.canIncrease, true);
  assert.equal(q.max, 3);
  assert.equal(q.canDecrease, true);
  assert.equal(q.decreaseKey, "b", "minus removes another identical line, not this one");
  assert.equal(cartLineQuantity(basket, 2, { available: 3, demanded: 1, ok: true }).qty, 1, "different dates are a separate line");
});
check("+ ceiling: disabled at max stock, when over-demanded, and when stock is unknown", () => {
  const atMax = cartLineQuantity(basket, 0, { available: 2, demanded: 2, ok: true });
  assert.equal(atMax.canIncrease, false);
  assert.equal(atMax.note, "Max 2 available for these dates");
  assert.equal(cartLineQuantity(basket, 0, { available: 3, demanded: 3, ok: true }).canIncrease, false, "other basket demand for the listing counts");
  assert.equal(cartLineQuantity(basket, 0, { available: 1, demanded: 2, ok: false }).canIncrease, false);
  const unknown = cartLineQuantity(basket, 0, { available: 0, demanded: 2, ok: null });
  assert.equal(unknown.canIncrease, false);
  assert.equal(unknown.max, null);
  assert.equal(cartLineQuantity(basket, 0, undefined).canIncrease, false);
  const single = cartLineQuantity(basket, 3, { available: 5, demanded: 1, ok: true });
  assert.equal(single.canDecrease, false);
  assert.equal(single.decreaseKey, null, "minus never deletes the last unit (remove button does)");
});
check("/cart renders per-line Change dates editor + stepper wired to stock", () => {
  const cart = read("src/app/cart/page.tsx");
  const dates = read("src/components/cart/CartItemDates.tsx");
  assert.match(cart, /const quantity = cartLineQuantity\(items, idx, a\);/);
  assert.match(cart, /<CartItemDates item=\{it\} quoteEnabled=\{checkoutAvailable\} \/>/);
  assert.match(dates, /\{open \? "Close date editor" : "Change dates"\}/);
  assert.match(dates, /updateDatesAsync|shiftItemDatesAsync/, "line editor saves that line's dates in place");
  assert.match(cart, /disabled=\{cartAction\.pending \|\| !quantity\.canIncrease\} onClick=\{\(\) => void cartAction\.run\(\(\) => duplicateItemAsync\(it\.key\)\)\}/);
  assert.match(cart, /removeAsync\(key\)/);
  assert.match(cart, /data-testid="cart-line-stock-cap"/);
  assert.doesNotMatch(cart, /\+ Add another of this item/, "unbounded duplicate button removed");
});

// 4. Complete your kit
const { initialKitSelection, toggleKitSelection, kitSelectionSummary, kitLinesToAdd } = load("shared/completeKit.ts");
const addOns = [
  { listingId: "lens", slug: "lens", title: "Sony 24-70 GM | Lens", heroImage: null, fromPerDay: 30, minimumRentalDays: 1, start: "2027-01-10", end: "2027-01-12", days: 3, perDay: 25, total: 75, deposit: 100 },
  { listingId: "card", slug: "card", title: "CFexpress A 160GB", heroImage: null, fromPerDay: 10, minimumRentalDays: 1, start: "2027-01-10", end: "2027-01-12", days: 3, perDay: 8, total: 24 },
  { listingId: "mic", slug: "mic", title: "Rode mic", heroImage: null, fromPerDay: 12, minimumRentalDays: 1, start: "2027-01-10", end: "2027-01-12", days: 3, perDay: 10, total: 30 },
];
const window = { start: "2027-01-10", end: "2027-01-12" };
check("all compatible add-ons start pre-ticked except basket duplicates", () => {
  const inBasket = new Set(["mic"]);
  assert.deepEqual([...initialKitSelection(addOns, inBasket)], ["lens", "card"]);
});
check("toggling recalculates the live combined total", () => {
  const none = new Set();
  let selected = initialKitSelection(addOns, none);
  assert.deepEqual(kitSelectionSummary(addOns, selected, none), { count: 3, perDay: 43, total: 129 });
  selected = toggleKitSelection(selected, "lens");
  assert.deepEqual(kitSelectionSummary(addOns, selected, none), { count: 2, perDay: 18, total: 54 });
  selected = toggleKitSelection(selected, "lens");
  assert.equal(kitSelectionSummary(addOns, selected, none).count, 3);
  const undated = addOns.map(({ listingId, slug, title, heroImage, fromPerDay, minimumRentalDays }) => ({ listingId, slug, title, heroImage, fromPerDay, minimumRentalDays }));
  assert.deepEqual(kitSelectionSummary(undated, initialKitSelection(undated, none), none), { count: 3, perDay: 52, total: null }, "undated shows from-prices");
});
check("1-click add-selected builds only ticked, priced, non-duplicate lines", () => {
  const inBasket = new Set(["mic"]);
  const selected = toggleKitSelection(initialKitSelection(addOns, inBasket), "card");
  const lines = kitLinesToAdd(addOns, selected, inBasket, window);
  assert.deepEqual(lines.map(l => l.listingId), ["lens"]);
  assert.deepEqual({ ...lines[0], imageSources: undefined }, { listingId: "lens", slug: "lens", title: "Sony 24-70 GM | Lens", heroImage: null, imageSources: undefined, start: "2027-01-10", end: "2027-01-12", days: 3, perDay: 25, total: 75, deposit: 100, minimumRentalDays: 1, marketingOnly: false });
  assert.deepEqual(kitLinesToAdd(addOns, selected, inBasket, null), [], "no dates -> nothing added, ask for dates");
});
check("listing page renders Complete your kit with pre-ticked checkboxes + one addManyAsync", () => {
  const box = read("src/components/booking/CompatibleAddOns.tsx");
  assert.match(read("src/app/gear/[slug]/GearDetailClient.tsx"), /<CompatibleAddOns /);
  assert.match(box, />Complete your kit</);
  assert.match(box, /setSelected\(initialKitSelection\(addOns, inBasket\)\)/);
  assert.match(box, /type="checkbox" data-testid="complete-kit-checkbox" checked=\{checked\}/);
  assert.match(box, /toggleKitSelection\(current, a\.listingId\)/);
  assert.match(box, /cart\.addManyAsync\(lines\)/);
  assert.match(box, /Add selected to basket/);
  assert.match(box, /fetch\(`\/api\/kit-check\?\$\{query\}`\)/, "uses existing compatibility + stock-checked kit endpoint");
});

// Rejected items stay out.
check("rejected items not added (no add-to-cart date pop-up, no WhatsApp cart button)", () => {
  const touched = ["src/components/HeaderGearSearch.tsx", "src/app/cart/page.tsx", "src/components/booking/CompatibleAddOns.tsx"].map(read).join("\n");
  assert.doesNotMatch(touched, /wa\.me|whatsapp/i);
});

console.log(`PASS DCW-38 competitor booking UX: ${passed} checks.`);
