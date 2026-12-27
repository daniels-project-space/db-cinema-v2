// Stage 16: shared DST-safe London time, slim /gear card projection, and
// lazy-loaded chat/Gaffer/voice widgets.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execSync } = require("node:child_process");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");

const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
let passed = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); passed++; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); passed++; };
const at = iso => Date.parse(iso);
const H = 3600000;

// ---------- P1-A shared/londonTime.ts ----------
const t = load("shared/londonTime.ts");
eq(t.DAY_MS, 86400000, "one day constant");
ok(t.londonFormatter("en-GB", { day: "numeric" }) === t.londonFormatter("en-GB", { day: "numeric" }), "formatters are cached");
eq(t.londonFormatter("en-GB", { hour: "2-digit", hourCycle: "h23" }).resolvedOptions().timeZone, "Europe/London", "formatters are pinned to London");

// Spring forward: Sun 29 Mar 2026, 01:00 GMT -> 02:00 BST (a 23-hour day).
eq(t.toLondonDayKey(at("2026-03-29T00:00:00Z")), "2026-03-29", "spring: London midnight (GMT) is the 29th");
eq(t.toLondonDayKey(at("2026-03-29T22:59:59.999Z")), "2026-03-29", "spring: 23:59 BST is still the 29th");
eq(t.toLondonDayKey(at("2026-03-29T23:00:00Z")), "2026-03-30", "spring: 00:00 BST on the 30th is 23:00Z");
const satNoon = at("2026-03-28T12:00:00Z"), sunNoon = at("2026-03-29T11:00:00Z"); // both 12:00 London
eq(sunNoon - satNoon, 23 * H, "spring: noon to noon is only 23 hours");
eq(Math.floor((sunNoon - satNoon) / 86400000), 0, "spring: naive /86400000 floor loses the day (the bug)");
eq(t.diffLondonCalendarDays(satNoon, sunNoon), 1, "spring: calendar diff is 1 day");
eq(t.countLondonDaysInclusive(at("2026-03-27T09:00:00Z"), at("2026-03-31T21:00:00Z")), 5, "spring: Fri-Tue inclusive is 5 London days");
eq(t.countLondonDaysInclusive(at("2026-03-29T00:30:00Z"), at("2026-03-29T22:30:00Z")), 1, "spring: the short day counts once");
eq(t.labelDayKeys(at("2026-03-28T00:00:00Z"), at("2026-03-31T00:00:00Z")), ["2026-03-28", "2026-03-29", "2026-03-30", "2026-03-31"], "spring: day keys stay contiguous");

// Fall back: Sun 25 Oct 2026, 02:00 BST -> 01:00 GMT (a 25-hour day).
eq(t.toLondonDayKey(at("2026-10-24T22:59:59.999Z")), "2026-10-24", "fall: 23:59 BST is the 24th");
eq(t.toLondonDayKey(at("2026-10-24T23:00:00Z")), "2026-10-25", "fall: London midnight (BST) is 23:00Z on the 24th");
eq(t.toLondonDayKey(at("2026-10-25T23:59:59.999Z")), "2026-10-25", "fall: 23:59 GMT is still the 25th");
eq(t.toLondonDayKey(at("2026-10-26T00:00:00Z")), "2026-10-26", "fall: London midnight (GMT) on the 26th");
const earlyFallDay = at("2026-10-24T23:30:00Z"), lateFallDay = at("2026-10-25T23:30:00Z"); // 00:30 BST and 23:30 GMT, both on the 25th
eq(lateFallDay - earlyFallDay, 24 * H, "fall: both instants are 24 hours apart");
eq(Math.floor((lateFallDay - earlyFallDay) / 86400000), 1, "fall: naive /86400000 adds a phantom day (the bug)");
eq(t.diffLondonCalendarDays(earlyFallDay, lateFallDay), 0, "fall: same London calendar day");
eq(t.countLondonDaysInclusive(earlyFallDay, lateFallDay), 1, "fall: the long day counts once");
eq(t.countLondonDaysInclusive(at("2026-10-23T08:00:00Z"), at("2026-10-27T21:00:00Z")), 5, "fall: Fri-Tue inclusive is 5 London days");
eq(t.labelDayKeys(at("2026-10-24T00:00:00Z"), at("2026-10-26T00:00:00Z")), ["2026-10-24", "2026-10-25", "2026-10-26"], "fall: day keys stay contiguous");

eq(t.dayKeyToLabel("2026-03-29"), at("2026-03-29T00:00:00Z"), "day key -> UTC-midnight label");
eq(t.labelToDayKey(at("2026-10-25T00:00:00Z")), "2026-10-25", "label -> day key");
eq(t.londonDayLabel(at("2026-10-24T23:30:00Z")), at("2026-10-25T00:00:00Z"), "instant -> London day label");
eq(t.diffLabelDays(t.dayKeyToLabel("2026-03-01"), t.dayKeyToLabel("2026-11-01")), 245, "label diffs are exact across both DST changes");
eq([t.DEFAULT_PICKUP_TIME, t.DEFAULT_RETURN_TIME, t.OPENING_HOURS_RANGE], ["09:00", "22:00", "09:00–22:00"], "single default opening hours");

// Callers now share the module and keep their behaviour.
const rw = load("shared/rentalWindow.ts");
eq([rw.HOURS_LABEL, rw.HOURS_SENTENCE, rw.STOCK_DAY], ["09:00–22:00, daily", "09:00–22:00, every day", 86400000], "rentalWindow copy unchanged");
ok(rw.HOURS_WINDOWS === t.DEFAULT_OPENING_HOURS, "rentalWindow hours come from londonTime");
eq(rw.RENTAL_TIME_SLOTS.length, 14, "hourly slots 09:00-22:00 unchanged");
eq(rw.londonRentalInstant(at("2026-03-30T00:00:00Z"), "09:00"), at("2026-03-30T08:00:00Z"), "BST pickup instant unchanged");
const { rentalPricingDays } = load("shared/rentalDuration.ts");
eq(rentalPricingDays(at("2026-03-28T00:00:00Z"), at("2026-03-30T00:00:00Z")), 3, "date-only pricing days across spring forward");
eq(rentalPricingDays(at("2026-10-24T00:00:00Z"), at("2026-10-26T00:00:00Z")), 3, "date-only pricing days across fall back");
eq(load("shared/sameDayRentalFee.ts").londonDateKey(at("2026-10-24T23:30:00Z")), "2026-10-25", "same-day fee uses the London day key");
const availability = load("convex/availability.ts");
eq(availability.dayRange(at("2026-03-28T00:00:00Z"), at("2026-03-30T00:00:00Z")), ["2026-03-28", "2026-03-29", "2026-03-30"], "availability dayRange via londonTime");
const cancel = load("src/lib/cancellationPolicy.ts");
eq(cancel.londonStartOfDay(at("2026-10-24T23:30:00Z")), at("2026-10-25T00:00:00Z"), "cancellation day start is the London label");
const display = load("src/lib/bookingDisplay.ts");
eq(display.rentalDays(at("2026-03-28T00:00:00Z"), at("2026-03-30T00:00:00Z")), 3, "booking tile inclusive days");
eq(display.countdown(at("2026-03-30T00:00:00Z"), at("2026-03-29T22:30:00Z")), display.countdown(at("2026-03-30T00:00:00Z"), at("2026-03-29T01:00:00Z")), "countdown is per London day across spring forward");
const dates = load("src/lib/dates.ts");
eq(dates.londonDateIso(new Date("2026-10-24T23:30:00Z")), "2026-10-25", "client London date key");
eq(dates.daysInclusive("2026-10-24", "2026-10-26"), 3, "client inclusive days across fall back");

for (const file of ["convex/availability.ts", "src/lib/cancellationPolicy.ts", "src/lib/bookingDisplay.ts", "src/lib/dates.ts"])
  ok(!/\/\s*86400000|\/\s*STOCK_DAY\)/.test(read(file)), file + " has no hand-rolled /86400000 day count");
ok(/return Math\.max\(1, diffLabelDays\(first, last\) \+ 1\);/.test(read("shared/rentalDuration.ts")), "date-only pricing days count labels (24h billing of timed rentals is intentionally elapsed-time)");
ok(!/Europe\/London|"09:00"|"22:00"/.test(read("convex/availability.ts")), "availability has no inline London formatter or hours");
ok(/const deliveryDate = londonFormatter\("en-GB"/.test(read("convex/lib/checkoutHelpers.ts")), "checkout uses the cached London formatter (via convex/lib/checkoutHelpers.ts)");
ok(execSync("git diff HEAD --stat -- shared/rentalPricing.ts", { cwd: root }).toString().trim() === "", "pricing math untouched");

// ---------- P1-B slim /gear card projection ----------
const { gearGridCard } = load("shared/gearGridCard.ts");
const fullCard = {
  _id: "l1", slug: "fx3", title: "Sony FX3", category: "Cameras", itemType: "camera-body", isPackage: false,
  specs: { mount: "E" }, inventoryFacts: { version: 1, contents: ["Body"], optionalContents: ["Cage"], reviewRequired: false, owned: true },
  rentalContents: { included: ["Body", "2 batteries"], optional: [], excluded: [], notes: ["long note"], status: "documented",
    sources: [{ account: "dbcinema", productId: 9, url: "https://hygglo.example/9", checkedAt: 1767000000000, excerpt: "x".repeat(2000) }] },
  verifiedComponentContents: [{ unit: "FX3", contents: ["Body"] }], components: [{ inventoryUnitId: "u1", qty: 1, note: "x" }],
  tip: "A long knowledge summary ".repeat(40), heroImage: "/fx3.jpg", imageSources: ["/fx3.jpg", "/fx3b.jpg"],
  pricing: { daily: 60, day3: 150 }, depositAmount: 0, minimumRentalDays: 1, demandScore: 42, marketingOnly: false, bookable: true, displayOnly: false,
};
const slim = gearGridCard(fullCard);
eq(Object.keys(slim).sort(), ["_id", "bookable", "category", "components", "depositAmount", "displayOnly", "heroImage", "imageSources", "inventoryFacts",
  "isPackage", "itemType", "marketingOnly", "minimumRentalDays", "pricing", "rentalContents", "slug", "specs", "title"], "slim card has exactly the grid fields");
for (const key of ["tip", "verifiedComponentContents", "demandScore"]) ok(!(key in slim), "slim card omits " + key);
eq(slim.rentalContents, { included: ["Body", "2 batteries"] }, "rental contents keep only included (no sources/checkedAt/excerpts)");
eq(slim.inventoryFacts, { contents: ["Body"], reviewRequired: false, owned: true }, "inventory facts keep only what kit assembly reads");
eq(slim.components, [{ inventoryUnitId: "u1", qty: 1 }], "components keep unit and qty");
for (const key of ["_id", "slug", "title", "category", "heroImage", "imageSources", "pricing", "depositAmount", "minimumRentalDays", "bookable", "displayOnly", "marketingOnly", "specs", "itemType", "isPackage"])
  eq(slim[key], fullCard[key], "slim card preserves " + key);
const resynced = { ...fullCard, demandScore: 99, tip: "new", rentalContents: { ...fullCard.rentalContents, sources: [{ ...fullCard.rentalContents.sources[0], checkedAt: 1768000000000 }] } };
eq(gearGridCard(resynced), slim, "sync/demand-only changes produce an identical grid result (no client push)");
const fullBytes = JSON.stringify(fullCard).length, slimBytes = JSON.stringify(slim).length;
ok(slimBytes < fullBytes / 3, "slim card is much smaller (" + slimBytes + " vs " + fullBytes + " bytes)");

(async () => {
const catalog = load("convex/catalog.ts");
const unitId = put("inventory_units", { name: "FX3", quantityOwned: 2, active: true });
for (const [title, demandScore] of [["Sony FX3 Body", 5], ["Sony A7S III Body", 9], ["Aputure 600d", 1]])
  put("listings", { title, slug: title.toLowerCase().replace(/\W+/g, "-"), category: title.startsWith("Aputure") ? "Lighting" : "Cameras", active: true,
    components: [{ inventoryUnitId: unitId, qty: 1 }], unavailableDates: [], pricing: { daily: 50 }, depositAmount: 0, demandScore,
    knowledge: { summary: "Long tip" }, verifiedComponentContents: [] });
const ctx = { db };
for (const args of [{}, { category: "Cameras" }, { search: "sony" }]) {
  const full = await catalog.listListings.handler(ctx, args), cards = await catalog.listListingCards.handler(ctx, args);
  eq(cards.map(c => c._id), full.map(c => c._id), "same rows and order for " + JSON.stringify(args));
  eq(cards, full.map(gearGridCard), "listListingCards is the slim projection of listListings for " + JSON.stringify(args));
  ok(cards.every(c => !("demandScore" in c) && !("tip" in c)), "no volatile/heavy fields over the wire");
}
ok(/useOptionalConvexQuery\(api\.catalog\.listListingCards, \{/.test(read("src/app/gear/GearCatalogueClient.tsx")), "/gear grid subscribes to the slim projection");
ok(/prewarmQuery\(\{ query: api\.catalog\.listListingCards, args: \{\}/.test(read("src/components/HomeApertureTransition.tsx")), "home prewarm matches the /gear subscription");

// ---------- P1-C deferred chat/Gaffer/voice widgets ----------
const layout = read("src/app/layout.tsx"), widgets = read("src/components/DeferredSiteWidgets.tsx");
ok(/^"use client";/.test(widgets), "deferred widgets are a client boundary");
for (const [name, mod] of [["BotBubble", "@/components/BotBubble"], ["GafferDock", "@/components/gaffer/GafferDock"], ["MicPermission", "@/components/gaffer/MicPermission"]]) {
  ok(new RegExp("const " + name + " = dynamic\\(\\(\\) => import\\(\"" + mod.replace(/\//g, "\\/") + "\"\\)\\.then\\(m => m\\." + name + "\\), \\{ ssr: false \\}\\);").test(widgets), name + " is next/dynamic with ssr:false");
  ok(widgets.includes('<WidgetErrorBoundary name="' + name + '"><' + name + " /></WidgetErrorBoundary>"), name + " stays isolated in WidgetErrorBoundary");
  ok(!new RegExp("import \\{ " + name + " \\}").test(layout), "layout no longer imports " + name + " eagerly");
}
ok(/<GafferSessionProvider>[\s\S]*<DeferredSiteWidgets \/>[\s\S]*<\/GafferSessionProvider>/.test(layout), "widgets still mount inside Gaffer/Cart/Account providers");
const eager = execSync("grep -rlE 'from \"@/components/(BotBubble|gaffer/GafferDock|gaffer/MicPermission)\"' src || true", { cwd: root }).toString().trim();
eq(eager, "", "nothing imports the widgets statically, so they split out of the shared chunk");

console.log("stage16 P1 speed & structure: " + passed + " checks passed");
})().catch(error => { console.error(error); process.exit(1); });
