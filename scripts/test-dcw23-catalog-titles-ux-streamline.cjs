#!/usr/bin/env node
// Clean display titles + homepage/product/checkout streamlining.
// Run: node scripts/test-dcw23-catalog-titles-ux-streamline.cjs
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const esbuild = require("esbuild");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log("ok -", name); };

function load(entry) {
  const output = esbuild.buildSync({ entryPoints: [path.join(root, entry)], alias: { "@": path.join(root, "src") }, bundle: true, platform: "node", format: "cjs", packages: "external", jsx: "automatic", loader: { ".css": "empty" }, write: false });
  const instance = new Module(path.join(root, "dcw23-test.cjs"), module);
  instance.filename = path.join(root, "dcw23-test.cjs");
  instance.paths = module.paths;
  instance._compile(output.outputFiles[0].text, instance.filename);
  return instance.exports;
}

const { displayTitle, displayTitleParts } = load("shared/displayTitle.ts");
const { publicMarketingListingTitle } = load("src/lib/publicMarketingListingTitle.ts");
const { displayListingTitle } = require(path.join(root, "shared/verifiedRentalCopy.js"));

check("noisy Hygglo titles become crisp cinema-house names", () => {
  for (const [raw, title, detail = null] of [
    ["Sony FX3 Full-Frame Cinema Camera + Accessories | London Hire", "Sony FX3 Full-Frame Cinema Camera", "Accessories included"],
    ["SONY FE 24-70MM F2.8 GM II ZOOM LENS | London Hire / Sony E Mount /", "Sony FE 24–70mm f/2.8 GM II Zoom Lens"],
    ["Sony FE 24-70mm f2.8 GM II Lens London Hire", "Sony FE 24–70mm f/2.8 GM II Lens"],
    ["Sony 24-70mm f4 Zeiss Lens + Accessories", "Sony 24–70mm f/4 Zeiss Lens", "Accessories included"],
    ["Sony 70-200mm f2.8 GM OSS II Tele Lens for hire! |", "Sony 70–200mm f/2.8 GM OSS II Tele Lens"],
    ["Aputure 600x Pro Light + Softbox aputure", "Aputure 600x Pro Light + Softbox"],
    ["DJI Ronin RS 4 Pro Gimbal Combo (like Zhiyun Crane) –", "DJI Ronin RS 4 Pro Gimbal Combo"],
    ["Canon 16-35mm f2.8 L III USM Lens with accessories | EF Mount", "Canon 16–35mm f/2.8 L III USM Lens", "Accessories included"],
    ["2x HOLLYLAND MARS 4K WIRELESS VIDEO TRANSMISSION – Dual Kit (2×TX + 2×RX) | HDMI", "2x Hollyland Mars 4K Wireless Video Transmission – Dual Kit (2×TX + 2×RX)"],
    ["Anker 555 Power station Battery like ecoflow", "Anker 555 Power station Battery"],
  ]) {
    assert.deepEqual(displayTitleParts(raw), { title, detail }, raw);
    assert.equal(displayTitle(raw), title);
    assert.equal(publicMarketingListingTitle(raw), title, "cards and carousels share the same helper");
  }
});

check("model, lens and variant markers are never stripped", () => {
  for (const [raw, title] of [
    ["Rode Video Mic Pro Plus", "Rode Video Mic Pro Plus"],
    ["Blackmagic Pocket Cinema Camera 6K Pro", "Blackmagic Pocket Cinema Camera 6K Pro"],
    ["Sony 70-200mm lens f4 OSS II Macro Tele", "Sony 70–200mm lens f/4 OSS II Macro Tele"],
    ["Zoom F6 Field Recorder + XLR Cables | Professional 6-Channel Audio Recorder,", "Zoom F6 Field Recorder + XLR Cables"],
    ["RED Gemini 5K Digital Cinema Camera | XLR2 / V-Lock / SmallHD 703 Sony Video", "RED GEMINI 5K with XLR2, V-Lock & SmallHD 703"],
    ["Sony Venice 6K Digital Cinema Camera | DZO Vespid 6x Prime Set Video", "Sony VENICE 6K with 6 DZO Vespid Primes"],
  ]) assert.equal(displayTitle(raw), title, raw);
  assert.notEqual(displayTitle("Sony 24-70mm f2.8 GM II"), displayTitle("Sony 24-70mm f4 G"), "f/2.8 GM II and f/4 G stay distinct");
  const markers = (text) => (String(text).toLowerCase().replace(/[–—]/g, "-").replace(/\bf\/(?=\d)/g, "f").replace(/(\d)\s+mm\b/g, "$1mm")
    .match(/\bf\d+(?:\.\d)?\b|\bt\d(?:\.\d)?\b|\b\d+(?:-\d+)?mm\b|\bgm\b|\bii\b|\biii\b|\biv\b|\bmk\s?\w+\b|\b\d+k\b/g) ?? []);
  const titles = [...new Set([...read("data/rental-contents.json").matchAll(/"title":\s*"((?:[^"\\]|\\.)*)"/g)].map((m) => JSON.parse('"' + m[1] + '"')))];
  assert(titles.length > 200, "exercise the real imported catalogue titles");
  for (const raw of titles) {
    const primary = String(displayListingTitle(raw)).split(/\s*\|\s*/)[0]
      .replace(/\(\s*(?:like|similar to|compatible with)\b[^)]*\)?/gi, "").replace(/\s+\blike\b(?:\s+[^\s,|()]+){1,4}$/i, "");
    const kept = markers(displayTitle(raw));
    for (const marker of markers(primary)) assert(kept.includes(marker), raw + " lost marker " + marker + " -> " + displayTitle(raw));
  }
});

check("display titles only subtract, so search against full titles still finds what renters read", () => {
  const words = (text) => String(text).toLowerCase().replace(/[–—]/g, "-").replace(/\bf\//g, "f").replace(/(\d)\s+mm\b/g, "$1mm").match(/[a-z0-9×.+&-]+/g) ?? [];
  const titles = [...new Set([...read("data/rental-contents.json").matchAll(/"title":\s*"((?:[^"\\]|\\.)*)"/g)].map((m) => JSON.parse('"' + m[1] + '"')))];
  for (const raw of titles) {
    const source = new Set(words(displayListingTitle(raw)));
    for (const word of words(displayTitle(raw))) if (word !== "…") assert(source.has(word) || source.has(word.replace(/\.$/, "")), raw + ": display word " + word + " is not in the catalogue title");
    const before = raw;
    displayTitle(raw);
    assert.equal(raw, before);
  }
  assert.equal(displayTitle(null), "Equipment listing");
  assert.equal(displayTitle("x".repeat(120)), "Equipment listing", "a corrupt unbroken token never dominates a card");
  const detailPage = read("src/app/gear/[slug]/page.tsx");
  assert(detailPage.includes("const title = " + String.fromCharCode(96) + "Rent $" + "{l.title} in London" + String.fromCharCode(96)), "SEO <title> keeps the full raw catalogue title");
  assert(detailPage.includes("rentalProductJsonLd(l, BASE)"), "JSON-LD keeps the raw listing record");
  for (const file of ["convex/catalog.ts", "src/lib/gearSearchIntent.ts", "src/app/gear/GearCatalogueClient.tsx"]) assert(!read(file).includes("shared/displayTitle"), file + " searches full titles, not display titles");
});

check("clean titles are wired across cards, carousels, basket, checkout and listing pages", () => {
  assert.match(read("src/components/GearCard.tsx"), /displayTitle \|\| cleanDisplayTitle\(title\)/);
  assert.match(read("src/components/HomeGearSearch.tsx"), /publicMarketingListingTitle\(l\.title\)/);
  assert.match(read("src/components/ShootBundles.tsx"), /const cleanTitle = \(title: string\) => displayTitle\(title, title\)/);
  assert.match(read("src/app/cart/page.tsx"), /\{displayTitle\(it\.title\)\}/);
  assert.match(read("src/app/cart/page.tsx"), /data-testid="cart-item-title-detail"/);
  assert.match(read("src/components/cart/CartDrawer.tsx"), /\{displayTitle\(it\.title\)\}/);
  const checkout = read("src/app/checkout/page.tsx") + read("src/components/checkout/CheckoutEquipmentEnquiry.tsx");
  assert(checkout.includes("{displayTitle(line.title)}") && checkout.includes("{displayTitle(pricedItem?.title ?? item.title)}") && !checkout.includes("displayListingTitle("));
  const detail = read("src/app/gear/[slug]/GearDetailClient.tsx");
  assert(detail.includes("{displayTitleParts(listing.title).title}") && detail.includes('data-testid="gear-title-detail"'));
  assert(detail.includes("<ShareButton title={listing.title} />"), "sharing keeps the full title");
});

check("homepage swaps the featured rail for the one Ready-to-shoot kits carousel", () => {
  const home = read("src/app/page.tsx");
  assert(!/fight over/i.test(home) && !home.includes("featured={featured}") && !home.includes("homeBest"), "the old featured section and its data read are gone");
  assert.equal(home.split("<ShootBundles />").length - 1, 1, "exactly one kit section on the homepage");
  const search = home.indexOf('aria-label="Find and book rental gear"'), deconstruct = home.indexOf("<CameraDeconstruct />"), kits = home.indexOf('aria-label="Ready-to-shoot kits"'), departments = home.indexOf("<HomeCategoryGrid categories={categories} />");
  assert(search >= 0 && search < deconstruct && deconstruct < kits && kits < departments, "kits take the old featured slot, before departments");
  assert(read("src/components/ShootBundles.tsx").includes('aria-roledescription="carousel"'), "the kit rail is a carousel");
  assert(!/py-20|sm:py-20/.test(home), "no 20-unit vertical sprawl remains on homepage sections");
});

check("homepage departments render as clean separate cards with generous touch targets", () => {
  const { HomeCategoryGrid } = load("src/components/HomeCategoryGrid.tsx");
  const categories = [{ name: "Cameras", count: 41 }, { name: "Lenses", count: 52 }, { name: "Lighting", count: 30 }];
  const html = renderToStaticMarkup(React.createElement(HomeCategoryGrid, { categories }));
  assert.equal((html.match(/<li/g) ?? []).length, categories.length + 1, "one card per department plus View everything");
  assert.equal((html.match(/data-testid="home-category-select"/g) ?? []).length, 3);
  assert((html.match(/min-h-\[7\.5rem\]/g) ?? []).length >= 4, "every card has a tall touch target");
  assert(html.includes("bg-[#0c0c0f]") && html.includes("border-accent-400/35"), "dark obsidian cards with an amber View everything card");
  assert(html.includes("123 items") && html.includes('href="/gear"'));
  assert(!/font-poster/.test(html), "decorative index numbers are gone");
});

check("product page and checkout trims keep every required legal, refund and holiday cue", () => {
  const panel = read("src/components/booking/BookingPanel.tsx");
  assert(panel.includes("Exact pickup and return times are chosen at checkout. Discounts and fees are confirmed there too."));
  assert.equal(panel.split("Discounts and fees are confirmed").length - 1, 1, "one checkout cue, not two stacked notes");
  assert(panel.includes("See the rental security terms at checkout before you pay.") && panel.includes("<ClosedDayNotice ranges={[{ start, end }]} />"));
  const checkout = read("src/app/checkout/page.tsx") + read("src/components/checkout/CheckoutEquipmentEnquiry.tsx");
  assert(checkout.includes("<ClosedDayNotice ranges={items}"), "closed-day holiday notice stays in checkout");
  for (const cue of ["Refundable deposit", "Temporary card hold · not charged", "This checkbox does not authorise later off-session charges.", "The rest of your basket stays in place.", "Replacement suggestions appear under the affected item above."]) assert(checkout.includes(cue), cue);
  assert(!checkout.includes("Your other basket items stay in place."), "the duplicated reassurance is gone");
  for (const step of ['openStep === "01"', 'openStep === "02"', 'openStep === "03"']) assert(checkout.includes(step), "checkout stages stay intact");
});

console.log("PASS dcw23 catalog titles + UX streamline (" + passed + " checks)");
