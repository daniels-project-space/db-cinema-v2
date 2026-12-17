const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const esbuild = require("esbuild");

const output = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-rental-duration-"));
try {
  const build = (entry, outfile) => esbuild.buildSync({
    entryPoints: [entry], outfile: path.join(output, outfile), bundle: true, platform: "node", format: "cjs",
  });
  build("shared/rentalDuration.ts", "rentalDuration.cjs");
  build("shared/rentalPricing.ts", "shared-pricing.cjs");
  build("shared/sameDayRentalFee.ts", "same-day-fee.cjs");
  build("convex/lib/pricing.ts", "pricing.cjs");
  build("src/lib/pricing.ts", "storefront-pricing.cjs");
  build("convex/lib/websitePricing.ts", "website-pricing.cjs");
  const { rentalPricingDays } = require(path.join(output, "rentalDuration.cjs"));
  const { quote, toPence } = require(path.join(output, "pricing.cjs"));
  const { quote: storefrontQuote, formatRate } = require(path.join(output, "storefront-pricing.cjs"));
  const sharedQuote = require(path.join(output, "shared-pricing.cjs")).quote;
  const { sameDayRentalFeePence } = require(path.join(output, "same-day-fee.cjs"));
  const websitePricing = require(path.join(output, "website-pricing.cjs"));
  const day = (value) => Date.parse(`${value}T00:00:00.000Z`);

  const sameDayNow = Date.parse("2026-06-10T23:30:00.000Z");
  assert.equal(sameDayRentalFeePence([
    { pickupAt: Date.parse("2026-06-10T23:45:00.000Z"), discountedEquipmentAmount: 72.4 },
    { pickupAt: Date.parse("2026-06-11T22:00:00.000Z"), discountedEquipmentAmount: 27.6 },
    { pickupAt: Date.parse("2026-06-11T23:15:00.000Z"), discountedEquipmentAmount: 900 },
  ], sameDayNow), 1000, "the 10% surcharge applies to discounted equipment picked up today in London, and not tomorrow");

  assert.equal(rentalPricingDays(day("2026-06-10"), day("2026-06-10"), "09:00", "13:00"), 1, "same-day rentals bill one day");
  assert.equal(rentalPricingDays(day("2026-06-10"), day("2026-06-11"), "09:00", "08:59"), 1, "23h59 across dates bills one day");
  assert.equal(rentalPricingDays(day("2026-06-10"), day("2026-06-11"), "09:00", "09:00"), 1, "exactly 24 hours bills one day");
  assert.equal(rentalPricingDays(day("2026-06-10"), day("2026-06-11"), "09:00", "09:01"), 2, "a started second 24-hour period bills a second day");
  assert.equal(rentalPricingDays(day("2026-06-10"), day("2026-06-12"), "09:00", "09:00"), 2, "exactly 48 hours bills two days");
  assert.equal(rentalPricingDays(day("2026-06-10"), day("2026-06-11")), 2, "date-only legacy baskets keep inclusive-day pricing");
  assert.throws(() => rentalPricingDays(day("2026-06-10"), day("2026-06-11"), "invalid", undefined), /Invalid rental time/, "a malformed pickup time must not silently become a date-only quote");
  assert.throws(() => rentalPricingDays(day("2026-06-10"), day("2026-06-11"), undefined, "invalid"), /Invalid rental time/, "a malformed return time must not silently become a date-only quote");
  assert.equal(rentalPricingDays(day("2026-06-10"), day("2026-06-11"), "09:00", undefined), 2, "a valid partial time still gives the date-only preview");
  assert.throws(() => rentalPricingDays(day("2026-03-29"), day("2026-03-30"), "01:30", undefined), /ambiguous or does not exist/, "a nonexistent London pickup cannot become a date-only quote");
  assert.equal(rentalPricingDays(day("2026-03-28"), day("2026-03-29"), "09:00", "09:00"), 1, "London spring clock change uses elapsed time");
  assert.equal(rentalPricingDays(day("2026-10-24"), day("2026-10-25"), "09:00", "09:00"), 2, "London autumn clock change uses elapsed time");
  assert.equal(rentalPricingDays(day("2027-03-26"), day("2027-03-27"), "10:00", "11:00"), 2, "A 25-hour rental uses two billable days");
  assert.equal(rentalPricingDays(day("2027-03-26"), day("2027-03-28"), "10:00", "11:00"), 2, "Extending across the spring change can add a calendar day without adding a billable day");
  assert.throws(() => rentalPricingDays(day("2026-06-10"), day("2026-06-10"), "09:00", "09:00"), /after pickup/);
  assert.equal(quote({ daily: 120, day3: 270 }, rentalPricingDays(day("2026-06-10"), day("2026-06-11"), "09:00", "09:00")).total, 120, "authoritative price tier uses the one-day duration");
  assert.equal(quote({ daily: 120, day3: 270 }, rentalPricingDays(day("2026-06-10"), day("2026-06-11"), "09:00", "09:01")).total, 240, "crossing 24 hours triggers authoritative two-day pricing");

  const pennyPricing = { daily: 28.22, day3: 25.11, day7: 22.09 };
  assert.equal(formatRate(pennyPricing.daily), "29", "catalogue display rounds fractional daily rates up to match checkout");
  assert.equal(formatRate(pennyPricing.day7), "23", "multi-day display also rounds fractional rates up");
  assert.equal(formatRate(storefrontQuote({ daily: 10, day7: 15 }, 7).perDay), "7", "explicit source prices cannot override the requested 30% weekly discount");
  const fallbackTiers = [3, 7, 14, 30].map(days => sharedQuote({ daily: 100 }, days).perDay);
  assert.deepEqual(fallbackTiers, [90, 70, 65, 60], "missing listing duration prices use the current 10/30/35/40 percent total-discount ladder");
  const conflictingSourceTiers = [1, 3, 7, 14, 30].map(days => sharedQuote({ daily: 100, day3: 99, day7: 105, day14: 95, day30: 100 }, days).perDay);
  assert.deepEqual(conflictingSourceTiers, [100, 90, 70, 65, 60], "explicit Rental Manager rates cannot bypass the authoritative duration discount policy");
  const sourcePrice = { daily: 47.25 };
  const currentV9VisiblePrice = { daily: 54, day3: 49, day3Total: 144, day7: 38, day14: 36, day30: 33 };
  const newListingFactors = websitePricing.websitePriceFactorsForPolicy(sourcePrice);
  const newListingPrice = websitePricing.applyWebsitePriceFactors(sourcePrice, newListingFactors);
  assert.equal(newListingPrice.daily, 52, "new listings begin 5% below today's renter-visible daily price, rounded up to whole pounds");
  assert.equal(sharedQuote(newListingPrice, 3).total, Math.ceil(sharedQuote(currentV9VisiblePrice, 3).total * 0.9), "new listings begin 10% below the established renter-visible 3-day total");
  assert.equal(sharedQuote(newListingPrice, 7).total, Math.ceil(sharedQuote(currentV9VisiblePrice, 7).total * 0.7), "new listings begin 30% below the established renter-visible 7-day total");
  assert.deepEqual([1, 3, 7, 14, 30].map(days => sharedQuote(newListingPrice, days).total), [52, 130, 186, 474, 936], "daily, exact 3-day and exact 7-day reductions preserve existing 14/30-day tiers with whole-pound upward rounding");
  assert.deepEqual([1, 3, 7, 14, 30].map(days => sharedQuote(newListingPrice, days).perDay), [52, 43.33, 26.57, 33.86, 31.2], "per-day averages derive from the final rounded duration totals");
  const migrationFactors = websitePricing.websitePriceFactorsForPolicy(sourcePrice, websitePricing.websitePriceFactors(sourcePrice), 9, currentV9VisiblePrice);
  const migratedPrice = websitePricing.applyWebsitePriceFactors(sourcePrice, migrationFactors);
  assert.deepEqual(migratedPrice, { daily: 52, day3: 47, day3Total: 130, day7: 37, day7Total: 186, day14: 34, day30: 32 }, "a policy migration lowers the current daily price 5%, exact 3-day total 10%, and exact 7-day total 30%");
  assert.equal(sharedQuote(migratedPrice, 3).total, 130, "the migrated 3-day checkout total is 10% below the current visible 3-day total, rounded upward");
  assert.equal(sharedQuote(migratedPrice, 7).total, 186, "the migrated 7-day checkout total is 30% below the current visible 7-day total, rounded upward");
  assert.deepEqual([1, 3, 7, 14, 30].map(days => sharedQuote(migratedPrice, days).total), [52, 130, 186, 474, 936], "migration applies the approved reductions and preserves 14/30-day tiers");
  assert.equal(sharedQuote(migratedPrice, 1).next.total, 130, "the daily quote's 3-day upsell uses the independently migrated total");
  assert.equal(sharedQuote(migratedPrice, 3).next.total, sharedQuote(migratedPrice, 7).total, "the 3-day quote's weekly upsell uses the exact migrated 7-day total");
  const savedIndependent3DayFactors = { daily: 1.25, day3Total: 1.5 };
  const migratedWithoutVisibleBaseline = websitePricing.applyWebsitePriceFactors(
    { daily: 40 },
    websitePricing.websitePriceFactorsForPolicy({ daily: 40 }, savedIndependent3DayFactors, 9),
  );
  assert.deepEqual(migratedWithoutVisibleBaseline, { daily: 48, day3: 44, day3Total: 146, day7: 34, day7Total: 172, day14: 32, day30: 29 }, "migration without stored visible prices preserves saved independent 3-day and 7-day totals before applying their reductions");
  const stableFactors = websitePricing.websitePriceFactorsForPolicy(sourcePrice, migrationFactors, websitePricing.WEBSITE_PRICE_POLICY_VERSION, migratedPrice);
  assert.deepEqual(websitePricing.applyWebsitePriceFactors(sourcePrice, stableFactors), migratedPrice, "subsequent catalogue syncs do not compound the approved price reductions");
  const visibleV10 = { daily: 50, day3: 45, day3Total: 135, day7: 35, day7Total: 245, day14: 33, day30: 30 };
  const migratedV10Factors = websitePricing.websitePriceFactorsForPolicy(
    { daily: 40 },
    websitePricing.websitePriceFactors({ daily: 40 }),
    10,
    visibleV10,
  );
  const migratedV10 = websitePricing.applyWebsitePriceFactors({ daily: 40 }, migratedV10Factors);
  assert.deepEqual(migratedV10, { daily: 48, day3: 44, day3Total: 122, day7: 34, day7Total: 172, day14: 32, day30: 29 }, "the v11 migration lowers the current visible daily price 5%, exact 3-day total 10%, and exact 7-day total 30%");
  assert.deepEqual(
    websitePricing.applyWebsitePriceFactors(
      { daily: 40 },
      websitePricing.websitePriceFactorsForPolicy({ daily: 40 }, migratedV10Factors, websitePricing.WEBSITE_PRICE_POLICY_VERSION, migratedV10),
    ),
    migratedV10,
    "the new price policy is idempotent on later catalogue syncs",
  );
  const gearCard = fs.readFileSync("src/components/GearCard.tsx", "utf8");
  const livePrice = fs.readFileSync("src/components/LivePriceAmount.tsx", "utf8");
  assert.match(gearCard, /<LivePriceAmount[^]*withWeekly/, "the catalogue card shows the seven-day teaser only from the live price");
  assert.match(livePrice, /quote\(price,\s*7\)\.total/, "the catalogue seven-day teaser uses the exact authoritative weekly total");
  const backendGaffer = fs.readFileSync("convex/gaffer.ts", "utf8");
  const frontendGaffer = fs.readFileSync("src/lib/gaffer.ts", "utf8");
  const extensions = fs.readFileSync("convex/rentalExtensions.ts", "utf8");
  const backendPricing = fs.readFileSync("convex/lib/pricing.ts", "utf8");
  assert.match(backendGaffer, /import \{ quote \} from "\.\/lib\/pricing"/, "server Gaffer imports the authoritative backend quote");
  assert.match(backendGaffer, /quote\(listing\.pricing,\s*rentalDays\)/, "server Gaffer recommendation prices use the shared duration quote");
  assert.match(frontendGaffer, /import \{ quote \} from "@\/lib\/pricing"/, "client Gaffer imports the authoritative storefront quote");
  assert.match(frontendGaffer, /quote\(l\.pricing,\s*days\)/, "client Gaffer listing quotes use the shared duration quote");
  assert.match(extensions, /import \{ quote as pricingQuote \} from "\.\/lib\/pricing"/, "extension and admin late quotes import the backend quote");
  assert.match(extensions, /pricingQuote\(listing\.pricing,\s*chargeDays\)/, "extension and late-fee duration totals use the same pricing tiers");
  assert.match(backendPricing, /export \{ buildTiers, quote, type Pricing, type Tier, type Quote, type NextTier \} from "\.\.\/\.\.\/shared\/rentalPricing"/, "backend pricing re-exports the shared source of truth");
  const expected = [
    { days: 1, total: 29, dailyBaseline: 29, saved: 0, discountPercent: 0, nextTotal: 79, nextSaved: 8 },
    { days: 3, total: 79, dailyBaseline: 87, saved: 8, discountPercent: 10, nextTotal: 143, nextSaved: 60 },
    { days: 7, total: 143, dailyBaseline: 203, saved: 60, discountPercent: 30, nextTotal: 264, nextSaved: 142 },
  ];
  for (const row of expected) {
    const backend = quote(pennyPricing, row.days);
    const frontend = storefrontQuote(pennyPricing, row.days);
    assert.deepEqual(backend, sharedQuote(pennyPricing, row.days), `${row.days}-day server quote delegates to shared pricing`);
    assert.deepEqual(frontend, sharedQuote(pennyPricing, row.days), `${row.days}-day storefront quote delegates to shared pricing`);
    assert.deepEqual(frontend, backend, `storefront and Convex quote match for ${row.days}-day rentals`);
    assert.equal(backend.total, row.total, `${row.days}-day total remains penny accurate`);
    assert.equal(backend.dailyBaseline, row.dailyBaseline, `${row.days}-day daily baseline remains penny accurate`);
    assert.equal(backend.saved, row.saved, `${row.days}-day saving remains penny accurate`);
    assert.equal(backend.discountPercent, row.discountPercent, `${row.days}-day quote applies the policy discount to the full rental total`);
    assert.equal(backend.perDay, Math.round((backend.total / row.days) * 100) / 100, `${row.days}-day average derives from its final total`);
    assert.equal(backend.next?.total, row.nextTotal, `${row.days}-day next-tier total remains penny accurate`);
    assert.equal(backend.next?.saved, row.nextSaved, `${row.days}-day next-tier saving remains penny accurate`);
    const stripePence = toPence(backend.total);
    assert.equal(stripePence, Math.round(row.total * 100), `${row.days}-day quote converts to exact Stripe pence`);
    assert.equal(toPence(stripePence / 100), stripePence, `${row.days}-day Stripe pence conversion is idempotent`);
  }

  // Keep the remaining published duration tiers on the same calculator as
  // catalogue cards, checkout and Gaffer's quoted totals.
  for (const days of [1, 3, 7, 14, 30]) {
    const backend = quote(pennyPricing, days);
    const frontend = storefrontQuote(pennyPricing, days);
    const shared = sharedQuote(pennyPricing, days);
    assert.deepEqual(backend, shared, `${days}-day backend quote matches the shared duration policy`);
    assert.deepEqual(frontend, shared, `${days}-day storefront quote matches the shared duration policy`);
    assert.equal(Number.isInteger(backend.total), true, `${days}-day final total rounds up to whole pounds`);
  }

  const increasedLadder = { daily: 29, day3: 25, day7: 20 };
  assert.deepEqual([1, 3, 7].map(days => sharedQuote(increasedLadder, days).total), [29, 79, 143], "whole-pound base rates apply the approved total duration discounts even when source tiers conflict");
  assert.deepEqual([1, 3, 7].map(days => sharedQuote(increasedLadder, days).perDay), [29, 26.33, 20.43], "average per-day rates derive from each final whole-pound rental total");
  const bookingPanel = fs.readFileSync("src/components/booking/BookingPanel.tsx", "utf8");
  assert.match(bookingPanel, /formatRate\(tier\.total\)\} total/, "duration ladder labels show the exact period total rather than a rounded average that cannot multiply back");
  assert.match(bookingPanel, /q\.days === 7 && listing\.pricing\.day7Total !== undefined/, "an independently migrated 7-day quote does not claim the nominal daily-based discount percentage");
  assert.match(bookingPanel, /q\.days === 3 && listing\.pricing\.day3Total !== undefined/, "an independently migrated 3-day quote does not claim the nominal daily-based discount percentage");
  assert.doesNotMatch(bookingPanel, /formatRate\(q\.perDay\)\/day × \{days\}/, "selected total does not imply a rounded per-day multiplication");

  const catalog = fs.readFileSync("convex/catalog.ts", "utf8");
  const catalogPricing = fs.readFileSync("convex/lib/catalogPricing.ts", "utf8");
  const pricing = fs.readFileSync("convex/lib/rentalPrice.ts", "utf8");
  const checkout = fs.readFileSync("src/app/checkout/page.tsx", "utf8");
  const dateEditor = fs.readFileSync("src/components/cart/CartItemDates.tsx", "utf8");
  const timeEditor = fs.readFileSync("src/components/cart/CartItemTimes.tsx", "utf8");
  const cartPage = fs.readFileSync("src/app/cart/page.tsx", "utf8");
  const cartDrawer = fs.readFileSync("src/components/cart/CartDrawer.tsx", "utf8");
  const durationOffer = fs.readFileSync("src/components/cart/CartThirdDayOffer.tsx", "utf8");
  assert.match(catalog, /repriceRentalLines\(ctx,\s*items\)/, "catalogue repricing delegates to the shared authoritative helper");
  assert.match(catalogPricing, /rentalPricingDays\(item\.start,\s*item\.end,\s*item\.pickupTime,\s*item\.returnTime\)/, "the shared server repricer uses selected clocks");
  assert.match(pricing, /pickupTime:\s*i\.pickupTime,\s*returnTime:\s*i\.returnTime/, "checkout forwards selected clocks to authoritative repricing");
  assert.match(checkout, /pickupTime:\s*i\.pickupTime,\s*returnTime:\s*i\.returnTime/, "checkout price quote uses each rental line's selected clocks");
  assert.match(checkout, /<CartItemTimes\b/, "exact pickup and return clocks are selected at checkout");
  assert.doesNotMatch(cartPage, /<CartItemTimes\b/, "adding or editing basket dates does not prompt for exact times");
  assert.doesNotMatch(cartDrawer, /<CartItemTimes\b/, "the basket drawer does not prompt for exact times before checkout");
  assert.doesNotMatch(checkout, /pickupTime:\s*i\.pickupTime\s*\|\|\s*effectivePickupTime/, "checkout does not reuse a global clock across rental lines");
  assert.match(dateEditor, /const keepTimes = !editing \|\| \(start === line\.start && end === line\.end\)/, "cart date edits clear clocks only for the line with changed dates");
  assert.match(dateEditor, /pickupTime:\s*keepTimes \? pickupTime : undefined,\s*returnTime:\s*keepTimes \? returnTime : undefined/, "cart repricing preserves valid clocks for unchanged lines");
  assert.match(dateEditor, /priceQuote\(\{\s*items: quotedLines,/, "cart reprices the clock-checked rental lines");
  assert.match(timeEditor, /isFirstBasketItem\s*\?\s*"[^"\n]*Each started 24 hours adds a day\. Your total updates with your times\./, "checkout explains additional-day repricing once without repeating the warning per basket line");
  assert.match(cartPage, /<CartThirdDayOffer\s+item=\{it\}/, "full cart exposes the authoritative third-day offer");
  assert.match(cartDrawer, /<CartThirdDayOffer\s+item=\{it\}[^>]*currentTotal=\{quote\?\.items\[i\]\?\.total\s*\?\?\s*it\.total\}/, "cart drawer exposes the same authoritative third-day offer and current quote");
  assert.match(durationOffer, /const saving = Math\.max\(0, Math\.round\(\(pricedLine\.dailyRate \* billableDays - total\) \* 100\) \/ 100\)/, "duration savings derive from the server-quoted total and daily baseline");
  assert.match(durationOffer, /Unavailable for these dates/, "stock failures identify the proposed dates");
  assert.doesNotMatch(durationOffer, /extra day is not available in this kit|full kit isn’t available for the extra day/i, "duration availability copy does not use misleading kit-level wording");
  assert.match(durationOffer, /save \$\{formatGbp\(applied\.saving\)\} total vs daily rates/, "the applied duration keeps its calculated saving visible");
  const quotedThreeDay = sharedQuote({ daily: 100, day3Total: 270 }, 3);
  assert.equal(Math.round((quotedThreeDay.dailyBaseline - quotedThreeDay.total) * 100) / 100, 30, "a real £270 three-day quote reports £30 saved versus three daily rentals");
  console.log("Rental duration pricing: PASS");
} finally {
  fs.rmSync(output, { recursive: true, force: true });
}
