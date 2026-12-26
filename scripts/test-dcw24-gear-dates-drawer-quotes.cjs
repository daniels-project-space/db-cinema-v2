/** DCW-24: /gear shoot dates bar, slide-out cart drawer, and /cart shareable link + PDF quote. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load, put, setMock, db } = require("./lib/rentalTestHarness.cjs");

const root = path.resolve(__dirname, "..");
const src = (file) => fs.readFileSync(path.join(root, file), "utf8");
let checks = 0;
const check = (name, fn) => { fn(); checks++; console.log("ok -", name); };

const shoot = load("src/lib/shootDates.ts");
const { quote } = load("shared/rentalPricing.ts");
const { londonDateIso } = load("src/lib/dates.ts");
const pdfLib = load("src/lib/quotePdf.ts");
const share = load("src/lib/basketShareLink.ts");

const iso = (offset) => { const d = new Date(londonDateIso() + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + offset); return d.toISOString().slice(0, 10); };
const today = londonDateIso();
const window3 = { start: iso(10), end: iso(12) };

check("shoot dates state: valid future windows persist, malformed or past ones are dropped", () => {
  assert.deepEqual(shoot.normalizeShootDates(window3, today), window3);
  assert.deepEqual(shoot.parseShootDates(JSON.stringify(window3), today), window3);
  assert.equal(shoot.normalizeShootDates({ start: iso(-1), end: iso(2) }, today), null);
  assert.equal(shoot.normalizeShootDates({ start: iso(5), end: iso(4) }, today), null);
  assert.equal(shoot.normalizeShootDates({ start: "2027-02-30", end: "2027-03-01" }, today), null);
  assert.equal(shoot.normalizeShootDates({ start: iso(1), end: iso(900) }, today), null);
  assert.equal(shoot.parseShootDates("{not json", today), null);
  assert.equal(shoot.parseShootDates(null, today), null);
  assert.equal(shoot.SHOOT_DATES_STORAGE_KEY, "dbc.shootDates.v1");
});

check("multi-day total is the shared rental price ladder, unchanged", () => {
  const pricing = { daily: 55, day3Total: 129, day7Total: 260 };
  assert.equal(shoot.shootDatesDays(window3), 3);
  const priced = shoot.shootDatesQuote(pricing, window3, 1);
  assert.equal(priced.belowMinimum, false);
  assert.equal(priced.total, quote(pricing, 3).total);
  assert.equal(priced.total, 129);
  for (const days of [1, 2, 4, 7, 10]) {
    const dates = { start: iso(3), end: iso(3 + days - 1) };
    assert.equal(shoot.shootDatesQuote(pricing, dates).total, quote(pricing, days).total, days + " days");
    assert.equal(shoot.shootDatesQuote(pricing, dates).perDay, quote(pricing, days).perDay);
  }
  assert.deepEqual(shoot.shootDatesQuote(pricing, { start: iso(3), end: iso(3) }, 2), { days: 1, belowMinimum: true, minimumRentalDays: 2 });
  assert.equal(shoot.shootDatesQuote(null, window3), null);
  assert.equal(shoot.shootDatesQuote({ daily: 0 }, window3), null);
});

check("availability state comes only from the live stock result", () => {
  const l = { _id: "a", minimumRentalDays: 1 };
  assert.equal(shoot.shootDateStock(l, window3, undefined), "checking");
  assert.equal(shoot.shootDateStock(l, window3, { available: 2, owned: 2 }), "available");
  assert.equal(shoot.shootDateStock(l, window3, { available: 0, owned: 1 }), "unavailable");
  assert.equal(shoot.shootDateStock(l, window3, { available: 0, owned: 0, stockStatus: "refresh_required" }), "unknown");
  assert.equal(shoot.shootDateStock(l, window3, new Error("x")), "unknown");
  assert.equal(shoot.shootDateStock({ ...l, minimumRentalDays: 5 }, window3, { available: 3 }), "min-days");
  assert.equal(shoot.shootDateStock({ ...l, marketingOnly: true }, window3, undefined), "request-only");
  assert.equal(shoot.shootDateStock({ ...l, bookable: false }, window3, undefined), "request-only");
  assert.equal(shoot.needsShootDateStock(l, window3), true);
  assert.equal(shoot.needsShootDateStock({ ...l, marketingOnly: true }, window3), false);
  assert.equal(shoot.needsShootDateStock({ ...l, minimumRentalDays: 4 }, window3), false);
});

check("Available only hides gear that cannot be booked and keeps unresolved checks", () => {
  const listings = ["ok", "booked", "short", "req", "checking", "unknown"].map((_id) => ({ _id }));
  const stock = { ok: "available", booked: "unavailable", short: "min-days", req: "request-only", checking: "checking", unknown: "unknown" };
  assert.deepEqual(shoot.filterAvailableOnly(listings, stock, true).map((l) => l._id), ["ok", "checking", "unknown"]);
  assert.equal(shoot.filterAvailableOnly(listings, stock, false).length, 6);
});

check("/gear wiring: sticky bar, live forListing stock, priced cards, dated listing links", () => {
  const catalogue = src("src/app/gear/GearCatalogueClient.tsx");
  assert.match(catalogue, /<ShootDatesBar[\s\S]*availableOnly=\{availableOnly\}/);
  assert.match(catalogue, /useShootDateStock\(refinedListings, shootDates\)/);
  assert.match(catalogue, /filterAvailableOnly\(refinedListings, shootStock, availableOnly\)/);
  assert.match(catalogue, /shootDates=\{shootDates \? \{ \.\.\.shootDates, stock: shootStock\[l\._id\]/);
  assert.match(catalogue, /setAvailableOnly\(false\);\n\s*setShowMobileFilters\(false\)/);
  const bar = src("src/components/gear/ShootDatesBar.tsx");
  assert.match(bar, /className="sticky top-16/);
  assert.match(bar, /aria-pressed=\{availableOnly\}/);
  assert.match(bar, /Available only/);
  assert.match(bar, /normalizeShootDates\(/);
  const stockHook = src("src/components/gear/useShootDateStock.ts");
  assert.match(stockHook, /query: api\.availability\.forListing/);
  assert.match(stockHook, /useQueries\(requests\)/);
  const card = src("src/components/GearCard.tsx");
  assert.match(card, /shootDatesQuote\(liveRead\.data\?\.pricing, shootDates, listing\.minimumRentalDays\)/);
  assert.match(card, /datedListingHref\(slug, shootDates\.start, shootDates\.end\)/);
  assert.match(card, /data-testid="shoot-dates-total"/);
  const detail = src("src/app/gear/[slug]/GearDetailClient.tsx");
  assert.match(detail, /readStoredShootDates\(\)/);
  const hook = src("src/lib/useShootDates.ts");
  assert.match(hook, /useSyncExternalStore\(subscribe, readRaw, \(\) => null\)/);
  assert.doesNotMatch(src("src/components/booking/BookingPanel.tsx"), /ShootDates/);
});

check("cart drawer: accessible dialog, Escape/backdrop close, basket + checkout actions", () => {
  const drawer = src("src/components/cart/CartDrawer.tsx");
  assert.match(drawer, /role="dialog"/);
  assert.match(drawer, /aria-modal="true"/);
  assert.match(drawer, /aria-labelledby="cart-drawer-title"/);
  assert.match(drawer, /id="cart-drawer-title"/);
  assert.match(drawer, /event\.key === "Escape"\) closeRef\.current\(\)/);
  assert.match(drawer, /<div\s+onClick=\{close\}/);
  assert.match(drawer, /closeButton\.current\?\.focus/);
  assert.match(drawer, /View Basket/);
  assert.match(drawer, /href="\/checkout"[\s\S]*Proceed to Checkout/);
  assert.match(drawer, /removeAsync/);
  assert.match(drawer, /Rental subtotal/);
  assert.match(src("src/app/layout.tsx"), /<CartDrawer \/>/);
  assert.match(src("src/components/SiteHeader.tsx"), /onClick=\{open\}[\s\S]{0,300}aria-label="Open kit"/);
  assert.match(src("src/app/gear/[slug]/GearDetailClient.tsx"), /onAdded=\{cart\.open\}/);
  assert.match(src("src/app/gear/GearCatalogueClient.tsx"), /<ShootBundles onAdded=\{cart\.open\} \/>/);
  assert.match(src("src/components/ShootBundles.tsx"), /if \(onAdded\) onAdded\(\);\n\s*else router\.push\("\/cart"\)/);
});

check("shareable basket lines and key format", () => {
  const lines = share.shareLinkLines([
    { listingId: "l1", start: window3.start, end: window3.end },
    { listingId: "l1", start: window3.start, end: window3.end },
    { listingId: "l2", start: window3.start, end: window3.end, pickupTime: "10:00", returnTime: "18:00" },
  ]);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].qty, 2);
  assert.equal(lines[1].pickupTime, "10:00");
  assert.equal(share.shareLinkLines([{ listingId: "l1", start: iso(1), end: iso(1) }, { listingId: "l1", start: iso(2), end: iso(2) }]), null);
  assert.equal(share.shareLinkLines([]), null);
  const key = share.newBasketShareKey();
  assert.match(key, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(key, share.newBasketShareKey());
});

const pdfInput = {
  quoteDate: today,
  subtotal: 384,
  lines: [
    { title: "Sony FX3 (Kit) – RØDE mic", start: window3.start, end: window3.end, days: 3, perDay: 43, total: 129 },
    { title: "Aputure 600d", start: window3.start, end: window3.end, days: 3, perDay: 85, total: 255 },
  ],
};
const latin1 = (bytes) => Buffer.from(bytes).toString("latin1");

check("PDF quote: valid structure, branding, dates, lines, disclaimer", () => {
  const bytes = pdfLib.buildQuotePdf(pdfInput);
  const text = latin1(bytes);
  assert.ok(text.startsWith("%PDF-1.4\n"));
  assert.ok(text.endsWith("%%EOF\n"));
  for (const needle of ["DB CINEMA RENTALS", "Trafalgar Square, London", "RENTAL QUOTE", "Quote date", "Shoot dates", "Aputure 600d", "3-day hire", "Rental subtotal", "Stock is held only once your booking is confirmed"])
    assert.ok(text.includes(needle), needle);
  assert.ok(text.includes("\xa3129") && text.includes("\xa3384"), "pound totals in WinAnsi");
  assert.ok(text.includes("Sony FX3 \\(Kit\\) \x96 R\xd8DE mic"), "escaped and WinAnsi-mapped title");
  assert.match(text, /\/Count 1 /);
  const startxref = Number(text.match(/startxref\n(\d+)\n%%EOF/)[1]);
  assert.equal(text.slice(startxref, startxref + 4), "xref");
  const size = Number(text.match(/\/Size (\d+)/)[1]);
  const offsets = text.slice(startxref).split("\n").slice(3, 2 + size).map((row) => Number(row.slice(0, 10)));
  offsets.forEach((offset, index) => assert.ok(text.startsWith((index + 1) + " 0 obj\n", offset), "xref offset " + (index + 1)));
  for (const match of text.matchAll(/<< \/Length (\d+) >>\nstream\n/g)) {
    const begin = match.index + match[0].length;
    assert.equal(text.slice(begin + Number(match[1]), begin + Number(match[1]) + 9), "endstream");
  }
});

check("PDF quote paginates long kits", () => {
  const lines = Array.from({ length: 40 }, (_, i) => ({ ...pdfInput.lines[1], title: "Item " + i }));
  const text = latin1(pdfLib.buildQuotePdf({ ...pdfInput, lines }));
  const pages = Number(text.match(/\/Count (\d+)/)[1]);
  assert.ok(pages >= 2);
  assert.ok(text.includes("Page " + pages + " of " + pages));
  assert.ok(text.includes("Item 39"));
  assert.equal(pdfLib.pdfText("a(b)c\\"), "a\\(b\\)c\\\\");
  assert.equal(pdfLib.pdfText("日本"), "??");
});

check("/cart action bar wiring", () => {
  const actions = src("src/components/cart/CartQuoteActions.tsx");
  assert.match(actions, /api\.checkoutCartData\.createLink/);
  assert.match(actions, /\/cart\/quote\/\$\{shareKey\}/);
  assert.match(actions, /navigator\.clipboard/);
  assert.match(actions, /Link copied!/);
  assert.match(actions, /Download PDF quote/);
  assert.match(actions, /buildQuotePdf\(/);
  assert.match(actions, /type: "application\/pdf"/);
  const page = src("src/app/cart/page.tsx");
  assert.match(page, /<CartQuoteActions\s+items=\{items\}\s+lineTotals=\{items\.map\(\(item, index\) => quote\?\.items\[index\]\?\.total \?\? item\.total\)\}/);
  assert.doesNotMatch(src("package.json"), /"(jspdf|pdfkit|pdf-lib|html2canvas)"/);
});

(async () => {
  setMock("./rateLimit", { bump: async () => ({ allowed: true }) });
  setMock("./lib/rentalInventory", { assertRentalInventory: async () => {} });
  setMock("./lib/pricing", { quote: (_pricing, days) => ({ total: days * 100, perDay: 100 }) });
  setMock("./lib/catalogImages", { listingImages: (listing) => listing.imageSources ?? [] });
  setMock("./lib/rentalChat", { accountForToken: async () => null, postRentalMessage: async () => null });
  const data = load("convex/checkoutCartData.ts");
  const listing = put("listings", {
    title: "Sony FX3 camera", slug: "sony-fx3-camera", active: true, stockMappingStatus: "complete",
    components: [{ inventoryUnitId: "fx3-body-1", qty: 1 }], pricing: { daily: 100 }, depositAmount: 50,
    imageSources: ["https://images.example.invalid/sony-fx3.jpg"],
  });
  const ctx = { db };
  const start = Date.parse(window3.start + "T00:00:00Z"), end = Date.parse(window3.end + "T00:00:00Z");
  const shareKey = "b".repeat(43);
  const lines = [{ listingId: listing._id, qty: 2, start, end }];
  const first = await data.createLink.handler(ctx, { shareKey, lines });
  assert.equal(first.shareKey, shareKey);
  const again = await data.createLink.handler(ctx, { shareKey, lines });
  assert.equal(again.expiresAt, first.expiresAt, "idempotent retry");
  await assert.rejects(data.createLink.handler(ctx, { shareKey, lines: [{ ...lines[0], qty: 1 }] }), /already in use/);
  await assert.rejects(data.createLink.handler(ctx, { shareKey: "short", lines }), /secure cart link/);
  await assert.rejects(data.createLink.handler(ctx, { shareKey: "c".repeat(43), lines: [{ listingId: listing._id }] }), /Add dates/);
  const saved = await data.get.handler(ctx, { shareKey });
  assert.ok(saved && saved.items.length === 2, "shared basket opens at /cart/quote with both copies");
  checks++;
  console.log("ok - createLink saves an anonymous /cart/quote basket");
  console.log("DCW-24 checks passed: " + checks);
})().catch((error) => { console.error(error); process.exit(1); });
