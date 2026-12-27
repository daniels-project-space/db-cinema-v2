const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");

process.env.ADMIN_TOKEN = "fixture-stage13-admin";
const ADMIN = process.env.ADMIN_TOKEN;
const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

const holiday = load("src/lib/holidayHours.ts");
const hours = load("shared/gafferHours.ts");
const settings = load("convex/settings.ts");
const catalogAdmin = load("convex/catalogAdmin.ts");
const marketing = load("convex/marketingAdmin.ts");
const sync = load("convex/sync.ts");
const catalog = load("convex/catalog.ts");
const ctx = { db };

(async () => {
  // 1. Closed-day notice helper: detects closed days inside a range, builds friendly copy.
  const defaults = holiday.resolveHolidayHours(null, new Date("2026-12-20T12:00:00Z"));
  assert.deepEqual(defaults.closedDates, [...holiday.HOLIDAY_CLOSED_DATES]);
  assert.equal(defaults.visible, true, "built-in banner shows before 2 Jan 2027");
  assert.equal(holiday.resolveHolidayHours(null, new Date("2027-01-02T12:00:00Z")).visible, false, "built-in banner hides from 2 Jan 2027");
  assert.deepEqual(holiday.closedDaysInRange("2026-12-22", "2026-12-26", defaults.closedDates), ["2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26"]);
  assert.deepEqual(holiday.closedDaysInRange("2026-12-28", "2026-12-30", defaults.closedDates), []);
  assert.deepEqual(holiday.closedDaysInRange("2027-01-01", "2027-01-01", defaults.closedDates), ["2027-01-01"]);
  const notice = holiday.closedDayNoticeText(["2026-12-25", "2026-12-26"]);
  assert.match(notice, /closed on Fri 25 Dec and Sat 26 Dec/);
  assert.match(notice, /still book/);
  assert.match(holiday.closedDayNoticeText(["2026-12-25"], "Custom closed copy."), /Custom closed copy\./);

  // 2. Closed days never disable checkout or date selection: notices are informational only.
  for (const file of [
    "src/components/booking/BookingPanel.tsx",
    "src/app/cart/page.tsx",
    "src/app/checkout/page.tsx",
    "src/components/cart/CartItemDates.tsx",
    "src/components/rentals/RenterRentalTools.tsx",
    "src/components/account/ChangeRequest.tsx",
    "src/components/cart/EmailedCart.tsx",
  ]) assert.match(read(file), /<ClosedDayNotice /, file + " shows the closed-day notice");
  const noticeSource = read("src/components/HolidayHours.tsx");
  assert.doesNotMatch(noticeSource, /disabled|pointer-events-none/, "notice never disables controls");
  assert.match(read("src/app/checkout/page.tsx"), /data-testid="checkout-pay-button"/);
  assert.doesNotMatch(read("src/components/booking/Calendar.tsx"), /holiday|closedDay/i, "calendar does not block holiday dates");

  // 3. Admin holiday hours read/write + auth.
  assert.deepEqual(await settings.adminHolidayHours.handler(ctx, { token: "wrong" }), { authorized: false });
  const before = await settings.get.handler(ctx, {});
  assert.equal(before.holidayHours.bannerText, null, "unset settings fall back");
  const saveArgs = { bannerEnabled: true, bannerText: "Festive hours: closed 24–26 Dec.", closedDates: ["2026-12-26", "2026-12-24", "2026-12-24", "2026-12-25"], autoHideAfter: "2026-12-28", checkoutNotice: "We reopen on 28 Dec." };
  await assert.rejects(settings.adminSaveHolidayHours.handler(ctx, { token: "wrong", ...saveArgs }), /unauthorized/);
  await assert.rejects(settings.adminSaveHolidayHours.handler(ctx, { token: ADMIN, ...saveArgs, closedDates: ["2026-02-30"] }), /Invalid closed date/);
  const saved = await settings.adminSaveHolidayHours.handler(ctx, { token: ADMIN, ...saveArgs });
  assert.deepEqual(saved.stored.closedDates, ["2026-12-24", "2026-12-25", "2026-12-26"]);
  const adminRead = await settings.adminHolidayHours.handler(ctx, { token: ADMIN });
  assert.equal(adminRead.stored.bannerText, "Festive hours: closed 24–26 Dec.");
  const publicRead = await settings.get.handler(ctx, {});
  assert.deepEqual(publicRead.holidayHours.closedDates, ["2026-12-24", "2026-12-25", "2026-12-26"], "public settings expose saved closed dates");
  const resolved = holiday.resolveHolidayHours(publicRead.holidayHours, new Date("2026-12-27T12:00:00Z"));
  assert.equal(resolved.bannerText, "Festive hours: closed 24–26 Dec.");
  assert.equal(resolved.autoHideAfter, "2026-12-28T00:00:00");
  assert.equal(resolved.visible, true);
  assert.equal(holiday.resolveHolidayHours(publicRead.holidayHours, new Date("2026-12-28T00:30:00Z")).visible, false, "auto-hide date hides banner");
  assert.deepEqual(holiday.closedDaysInRange("2026-12-23", "2026-12-23", resolved.closedDates), [], "removed closed date no longer flagged");

  // Banner off hides it; configured banner with empty auto-hide stays on past the built-in end.
  await settings.adminSaveHolidayHours.handler(ctx, { token: ADMIN, ...saveArgs, bannerEnabled: false });
  assert.equal(holiday.gafferHolidayHours((await settings.get.handler(ctx, {})).holidayHours, new Date("2026-12-20T12:00:00Z")), null);
  await settings.adminSaveHolidayHours.handler(ctx, { token: ADMIN, ...saveArgs, autoHideAfter: "" });
  assert.equal(holiday.resolveHolidayHours((await settings.get.handler(ctx, {})).holidayHours, new Date("2027-06-01T12:00:00Z")).visible, true);

  // 4. Gaffer uses the configured holiday text.
  await settings.adminSaveHolidayHours.handler(ctx, { token: ADMIN, ...saveArgs, autoHideAfter: "2030-01-01" });
  const stored = (await settings.get.handler(ctx, {})).holidayHours;
  const gafferText = holiday.gafferHolidayHours(stored, new Date("2026-12-20T12:00:00Z"));
  assert.equal(gafferText, "Festive hours: closed 24–26 Dec.");
  const answer = hours.safeOpeningHours({ hours: "09:00–22:00, daily", hoursVerified: true, holidayHours: gafferText, expectedHolidayHours: holiday.resolveHolidayHours(stored).bannerText });
  assert.match(answer, /Festive hours: closed 24–26 Dec\./);
  assert.match(hours.safeOpeningHours({ hours: "09:00–22:00, daily", hoursVerified: true, holidayHours: holiday.HOLIDAY_HOURS_TEXT }), /Holiday hours: collect by 22 Dec/);
  assert.match(hours.safeOpeningHours({ hours: "09:00–22:00, daily", hoursVerified: true, holidayHours: "Injected text" }), /can’t confirm/);
  assert.match(read("src/components/ShootBundles.tsx"), /defaultWindow\(first, closedDates\)/, "Shoot Kits default dates use configured closed dates");

  // 5. Catalog admin: listing + item edits, marketing-only toggle, auth, sync survival.
  const unit = put("inventory_units", { name: "DZOFilm Vespid", sku: "mi-vespid", rmv2ItemId: "vespid", quantityOwned: 1, replacementCost: 3000, active: true });
  const listing = put("listings", { title: "DZOFilm Vespid Prime Kit", slug: "vespid", category: "Lenses", active: true, depositAmount: 3000, pricing: { daily: 60 }, components: [{ inventoryUnitId: unit._id, qty: 1 }], stockMappingStatus: "complete" });
  assert.equal((await catalogAdmin.list.handler(ctx, { token: "wrong" })).authorized, false);
  await assert.rejects(catalogAdmin.updateListing.handler(ctx, { token: "wrong", listingId: listing._id, title: "x" }), /unauthorized/);
  await assert.rejects(catalogAdmin.updateUnit.handler(ctx, { token: "wrong", unitId: unit._id, quantityOwned: 2 }), /unauthorized/);
  await assert.rejects(catalogAdmin.updateUnit.handler(ctx, { token: ADMIN, unitId: unit._id, quantityOwned: -1 }), /Quantity/);
  await assert.rejects(catalogAdmin.updateListing.handler(ctx, { token: ADMIN, listingId: listing._id, pricing: { daily: 0 } }), /Daily rate/);

  const revisionBefore = await catalog.publicRevision.handler(ctx, {});
  await catalogAdmin.updateListing.handler(ctx, { token: ADMIN, listingId: listing._id, title: "DZOFilm Vespid Cine Primes", category: "Cinema lenses", description: "Seven primes.", included: ["Vespid 25mm", "Vespid 50mm"], mount: "PL", pricing: { daily: 55, day3Total: 140 }, depositAmount: 2500 });
  assert.notEqual(await catalog.publicRevision.handler(ctx, {}), revisionBefore, "listing edit bumps the public catalog revision");
  assert.equal(listing.title, "DZOFilm Vespid Cine Primes");
  assert.equal(listing.pricing.daily, 55);
  assert.deepEqual(listing.inventoryFacts.contents, ["Vespid 25mm", "Vespid 50mm"]);
  assert.equal(listing.specs.mount, "PL");
  await catalogAdmin.updateListing.handler(ctx, { token: ADMIN, listingId: listing._id, active: false });
  assert.equal(listing.active, false);
  await catalogAdmin.updateUnit.handler(ctx, { token: ADMIN, unitId: unit._id, quantityOwned: 3, replacementCost: 2800, notes: "Two more arriving", category: "Lenses" });
  assert.equal(unit.quantityOwned, 3);
  assert.equal(unit.notes, "Two more arriving");

  // Marketing-only toggle uses the existing audited marketing mutation.
  await marketing.save.handler(ctx, { token: ADMIN, changes: [{ listingId: listing._id, marketingOnly: true, expectedUpdatedAt: listing.marketingOnlyUpdatedAt }] });
  let listed = await catalogAdmin.list.handler(ctx, { token: ADMIN });
  assert.equal(listed.listings.find((l) => l._id === listing._id).marketingOnly, true);
  await marketing.save.handler(ctx, { token: ADMIN, changes: [{ listingId: listing._id, marketingOnly: false, expectedUpdatedAt: listing.marketingOnlyUpdatedAt }] });
  listed = await catalogAdmin.list.handler(ctx, { token: ADMIN });
  const row = listed.listings.find((l) => l._id === listing._id);
  assert.equal(row.marketingOnly, false);
  assert.equal(row.units[0].quantityOwned, 3);
  assert.deepEqual(listed.units.find((u) => u._id === unit._id).listings.map((l) => l.id), [String(listing._id)]);

  // Sync must not undo staff edits.
  await catalogAdmin.updateListing.handler(ctx, { token: ADMIN, listingId: listing._id, active: true });
  const importItem = { hyggloProductId: 77, stockMappingStatus: "complete", stockComponents: [{ masterItemId: "vespid", name: "DZOFilm Vespid", qty: 1, quantityOwned: 1, active: true, replacementCost: 3000 }], slug: "vespid", title: "DZOFilm Vespid Prime Kit", category: "Lenses", itemType: "lens", sizeScore: 1, weightKg: 1, sourceImages: [], pricing: { daily: 60 }, depositAmount: 3000, minimumRentalDays: 1, unavailableDates: [] };
  listing.hyggloProductId = 77;
  await sync.applyCatalog.handler(ctx, { items: [importItem] });
  assert.equal(listing.title, "DZOFilm Vespid Cine Primes", "admin title survives catalog sync");
  assert.equal(listing.pricing.daily, 55, "admin price survives catalog sync");
  assert.equal(listing.depositAmount, 2500);
  assert.equal(unit.quantityOwned, 3, "admin quantity survives catalog sync");

  console.log("stage13 holiday hours + catalog admin ok");
})().catch((error) => { console.error(error); process.exit(1); });
