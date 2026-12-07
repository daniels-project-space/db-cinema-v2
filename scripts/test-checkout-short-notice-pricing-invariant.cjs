const assert = require("node:assert/strict");
const harness = require("./lib/rentalTestHarness.cjs");
const { calculateRentalPrice } = harness.load("convex/lib/rentalPrice.ts");
const catalog = harness.load("convex/catalog.ts");
const { sameDayRentalFeePence, isSameLondonRentalDay, nextLondonDay, londonDateKey } = harness.load("shared/sameDayRentalFee.ts");
const { checkoutLineAllocation } = harness.load("shared/checkoutLineAllocation.ts");
const { issueCheckoutQuoteProof, checkoutQuoteProofMatches } = harness.load("convex/lib/checkoutQuoteProof.ts");

const dayMs = 86400000;
const sameDayStart = Date.UTC(2030, 0, 1);
const nextDayStart = sameDayStart + dayMs;
const unit = harness.put("inventory_units", { active: true, quantityOwned: 1 });
const listing = harness.put("listings", {
  title: "Short-notice pricing fixture",
  active: true,
  stockMappingStatus: "complete",
  pricing: { daily: 100 },
  depositAmount: 0,
  components: [{ inventoryUnitId: unit._id, qty: 1 }],
});

const context = {
  db: harness.db,
  runQuery: async (reference, args) => {
    if (reference === "settings.get") return { rentalCheckoutEnabled: true };
    if (reference === "accounts._byEmail") return null;
    if (reference === "catalog.repriceLines") return catalog.repriceLines.handler(context, args);
    throw Error(`Unexpected query ${reference}`);
  },
};

function input(start, end = start, targetListing = listing) {
  return {
    items: [{
      listingId: targetListing._id,
      title: targetListing.title,
      start,
      end,
      qty: 1,
      total: 1,
      deposit: 0,
      pickupTime: "10:00",
      returnTime: "18:00",
    }],
    customer: { email: "short-notice@example.invalid" },
    fulfilment: "pickup",
  };
}

(async () => {
  for (const amount of [-1, NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => sameDayRentalFeePence([{ pickupAt: nextDayStart, discountedEquipmentAmount: amount }], sameDayStart), /Invalid same-day rental amount/, "all amounts must be valid even when pickup is not today");
  }
  const roundUpUnit = harness.put("inventory_units", { active: true, quantityOwned: 2 });
  const roundUpListing = harness.put("listings", {
    title: "Whole-pound total fixture",
    active: true,
    stockMappingStatus: "complete",
    pricing: { daily: 29 },
    depositAmount: 0,
    components: [{ inventoryUnitId: roundUpUnit._id, qty: 1 }],
  });
  const weeklyUnit = harness.put("inventory_units", { active: true, quantityOwned: 2 });
  const weeklyListing = harness.put("listings", {
    title: "Independent weekly-total fixture",
    active: true,
    stockMappingStatus: "complete",
    pricing: { daily: 100, day3Total: 270, day7Total: 343 },
    depositAmount: 0,
    components: [{ inventoryUnitId: weeklyUnit._id, qty: 1 }],
  });
  const realNow = Date.now;
  let sameDayQuote, nextDayQuote, multiDayQuote, roundUpQuote;
  try {
    Date.now = () => Date.UTC(2030, 0, 1, 8);
    sameDayQuote = await calculateRentalPrice(context, input(sameDayStart));
    nextDayQuote = await calculateRentalPrice(context, input(nextDayStart));
    multiDayQuote = await calculateRentalPrice(context, input(sameDayStart, sameDayStart + 2 * dayMs));
    roundUpQuote = await calculateRentalPrice(context, input(sameDayStart, sameDayStart + 2 * dayMs, roundUpListing));
  } finally {
    Date.now = realNow;
  }

  assert.equal(sameDayQuote.items[0].total, 100, "same-day booking uses the current one-day listing rate");
  assert.equal(nextDayQuote.items[0].total, 100, "next-day booking uses the current one-day listing rate");
  assert.equal(sameDayQuote.sameDayFee, 10, "same-day fee is 10% of discounted equipment only");
  assert.equal(nextDayQuote.sameDayFee, 0, "tomorrow's pickup does not receive the same-day fee");
  assert.equal(sameDayQuote.totalDue, 110, "server total includes the same-day fee exactly once");
  assert.equal(nextDayQuote.totalDue, 100, "tomorrow's total has no same-day fee");
  const proofInput = input(nextDayStart);
  const nextMidnight = nextDayStart;
  const proof = issueCheckoutQuoteProof(nextDayQuote, proofInput, 'synthetic-test-secret', nextMidnight - 1);
  const realNowForProof = Date.now;
  let changedAtMidnight;
  try {
    Date.now = () => nextMidnight;
    changedAtMidnight = await calculateRentalPrice(context, proofInput);
  } finally { Date.now = realNowForProof; }
  assert.equal(changedAtMidnight.sameDayFee, 10, 'the new London day changes the authoritative checkout price');
  assert.equal(checkoutQuoteProofMatches(proof, changedAtMidnight, proofInput, 'synthetic-test-secret', nextMidnight), false, 'the pre-midnight signed quote cannot authorize the post-midnight same-day fee');
  assert.equal(multiDayQuote.items[0].total, 270, "three-day synthetic tier applies its 10% duration discount");
  assert.equal(multiDayQuote.sameDayFee, 27, "same-day fee uses the discounted three-day equipment price");
  assert.equal(multiDayQuote.totalDue, 297, "discounted rental and same-day fee compose once");
  assert.equal(roundUpQuote.items[0].total, 79, "checkout applies 10% to the £87 three-day base and rounds the resulting £78.30 rental total up once");
  assert.equal(roundUpQuote.sameDayFee, 7.9, "the same-day surcharge is exactly 10% of the rounded equipment rate");
  assert.equal(roundUpQuote.totalDue, 86.9, "checkout adds the exact fee without rounding the total up again");
  const originalNowForLadder=Date.now;
  try {
    Date.now=()=>Date.UTC(2030,0,1,8);
    for(const [days,equipment] of [[1,100],[3,270],[7,490],[14,910],[30,1800]]) {
      const sameDay=await calculateRentalPrice(context,input(sameDayStart,sameDayStart+(days-1)*dayMs));
      const tomorrow=await calculateRentalPrice(context,input(nextDayStart,nextDayStart+(days-1)*dayMs));
      assert.equal(sameDay.items[0].total,equipment,`${days}-day checkout uses today's daily price and the requested duration ladder`);
      assert.equal(tomorrow.items[0].total,equipment,`${days}-day tomorrow equipment rate matches same day without repricing`);
      assert.equal(sameDay.sameDayFee,equipment/10,`${days}-day same-day fee uses discounted equipment`);
      assert.equal(tomorrow.sameDayFee,0,`${days}-day tomorrow has no short-notice fee`);
      assert.equal(sameDay.totalDue,equipment+equipment/10,`${days}-day total adds the fee once`);
    }
  } finally { Date.now=originalNowForLadder; }

  const mixedFee = sameDayRentalFeePence([
    { pickupAt: sameDayStart, discountedEquipmentAmount: 90 },
    { pickupAt: nextDayStart, discountedEquipmentAmount: 100 },
  ], Date.UTC(2030, 0, 1, 8));
  assert.equal(mixedFee, 900, "mixed-date basket charges only the same-day discounted equipment line");
  const member = { _id: "fixture-member", email: "short-notice@example.invalid", adminEncoreLevel: 3, loyaltyEligible: true, loyaltyPercent: 10 };
  const memberContext = { ...context, runQuery: async (reference, args) => {
    if (reference === "accounts._byToken" || reference === "accounts._byEmail") return member;
    if (reference === "bookings.availableCheckoutCredit") return 0;
    if (reference === "bookings.depositWaiverEligibility") return null;
    return context.runQuery(reference, args);
  } };
  const memberInput = { ...input(sameDayStart), token: "fixture-member", customerEmail: member.email };
  delete memberInput.customer;
  memberInput.items.push(...input(nextDayStart).items);
  const checkoutForMember = harness.load("convex/checkout.ts");
  let mixedMemberQuote, reversedMemberQuote;
  try {
    Date.now = () => Date.UTC(2030, 0, 1, 8);
    mixedMemberQuote = await checkoutForMember.priceQuote.handler(memberContext, memberInput);
    reversedMemberQuote = await checkoutForMember.priceQuote.handler(memberContext, { ...memberInput, items: [...memberInput.items].reverse() });
  } finally { Date.now = realNow; }
  assert.equal(mixedMemberQuote.subtotal, 200, "mixed-day gear starts at £200 before membership benefits");
  assert.equal(mixedMemberQuote.totalReduction, 20, "the selected Encore benefit is applied once to both lines");
  assert.equal(mixedMemberQuote.sameDayFee, 8, "the quote charges 10% of the £80 same-day line after its allocated Encore saving, not tomorrow's line");
  assert.equal(mixedMemberQuote.totalDue, 188, "the quote adds the same-day fee exactly once after the discount");
  assert.equal(reversedMemberQuote.sameDayFee, mixedMemberQuote.sameDayFee, "basket order cannot change the same-day fee");
  assert.equal(reversedMemberQuote.totalDue, mixedMemberQuote.totalDue, "basket order cannot change the checkout total");
  assert.equal(sameDayRentalFeePence([
    { pickupAt: sameDayStart, discountedEquipmentAmount: 90 },
    { pickupAt: nextDayStart, discountedEquipmentAmount: 100 },
  ], Date.UTC(2030, 0, 1, 8)), mixedFee, "repeated quote calculation cannot compound the fee");

  assert.equal(isSameLondonRentalDay(Date.UTC(2030, 6, 2, 0), Date.UTC(2030, 6, 1, 23, 30)), true,
    "London midnight follows BST, not UTC midnight");
  assert.equal(isSameLondonRentalDay(Date.UTC(2030, 6, 1, 23), Date.UTC(2030, 6, 1, 22, 30)), false,
    "a pickup after London midnight is not same-day before midnight");
  const originalNowForDst=Date.now;
  try {
    for (const [label, pickupDate, londonMidnight] of [
      ["spring clock-change day", Date.UTC(2030, 2, 31), Date.UTC(2030, 2, 31)],
      ["day after spring clock change", Date.UTC(2030, 3, 1), Date.UTC(2030, 2, 31, 23)],
      ["autumn clock-change day", Date.UTC(2030, 9, 27), Date.UTC(2030, 9, 26, 23)],
      ["day after autumn clock change", Date.UTC(2030, 9, 28), Date.UTC(2030, 9, 28)],
    ]) {
      Date.now=()=>londonMidnight-1;
      const before=await calculateRentalPrice(context,input(pickupDate));
      Date.now=()=>londonMidnight;
      const after=await calculateRentalPrice(context,input(pickupDate));
      assert.equal(before.sameDayFee,0,`${label}: no surcharge one millisecond before London midnight`);
      assert.equal(after.sameDayFee,10,`${label}: 10% surcharge begins at London midnight`);
      assert.equal(before.totalDue,100,`${label}: prior-day checkout has no surcharge`);
      assert.equal(after.totalDue,110,`${label}: same-day checkout adds the surcharge once`);
    }
  } finally { Date.now=originalNowForDst; }
  for (const [now, midnight] of [
    [Date.UTC(2030, 0, 1, 12), Date.UTC(2030, 0, 2)],
    [Date.UTC(2030, 6, 1, 12), Date.UTC(2030, 6, 1, 23)],
    [Date.UTC(2030, 2, 31, 0), Date.UTC(2030, 2, 31, 23)],
    [Date.UTC(2030, 9, 27, 0), Date.UTC(2030, 9, 28)],
  ]) {
    assert.equal(nextLondonDay(now), midnight, "refresh occurs at London midnight, including DST change days");
    assert.notEqual(londonDateKey(midnight - 1), londonDateKey(midnight));
  }
  assert.equal(sameDayRentalFeePence([{ pickupAt: sameDayStart, discountedEquipmentAmount: 79 }], Date.UTC(2030, 0, 1, 8)), 790,
    "the same-day surcharge is 10% of £79");
  assert.equal(sameDayRentalFeePence([{ pickupAt: sameDayStart, discountedEquipmentAmount: 79.05 }], Date.UTC(2030, 0, 1, 8)), 791,
    "the same-day surcharge rounds half a penny up to the nearest penny");

  const funding = checkoutLineAllocation([100], [], 0, 0, 0, [sameDayQuote.sameDayFee]);
  assert.equal(funding.reduce((sum, line) => sum + line.card, 0), sameDayQuote.totalDue,
    "Stripe line allocation matches the authoritative quote total");
  const fundedByCredit = checkoutLineAllocation([100], [], 0, 0, 5, [sameDayQuote.sameDayFee]);
  assert.equal(fundedByCredit.reduce((sum, line) => sum + line.card, 0), sameDayQuote.totalDue - 5,
    "account credit can fund the fee without discounting or duplicating it");

  const checkout = harness.load("convex/checkout.ts");
  const minimumListing = harness.put("listings", { ...listing, _id: undefined, title: "Two-day lens", minimumRentalDays: 2 });
  const underMinimum = { ...input(nextDayStart, nextDayStart + dayMs, minimumListing), customerEmail: "minimum@example.invalid" };
  delete underMinimum.customer;
  underMinimum.items[0].pickupTime = "10:00";
  underMinimum.items[0].returnTime = "10:00";
  await assert.rejects(checkout.priceQuote.handler(context, underMinimum), /Two-day lens requires at least 2 rental days/, "exactly 24 hours cannot bypass a two-day minimum");
  underMinimum.items[0].returnTime = "11:00";
  const eligibleMinimum = await checkout.priceQuote.handler(context, underMinimum);
  assert.equal(eligibleMinimum.items[0].total, 200, "a started second day satisfies the minimum and is priced as two days");
  const globalWindow = { ...input(nextDayStart, nextDayStart + dayMs), customerEmail: "window@example.invalid", pickupTime: "10:00", returnTime: "10:00" };
  delete globalWindow.customer;
  delete globalWindow.items[0].pickupTime;
  delete globalWindow.items[0].returnTime;
  const globalQuote = await checkout.priceQuote.handler(context, globalWindow);
  assert.equal(globalQuote.items[0].total, 100, "the quote prices the accepted global 24-hour period as one day");
  const finalPrice = await calculateRentalPrice(context, { ...globalWindow, customer: { email: globalWindow.customerEmail } });
  assert.equal(finalPrice.items[0].total, globalQuote.items[0].total, "final checkout uses the same price as the quote");
  assert.equal(finalPrice.items[0].pickupTime, "10:00");
  assert.equal(finalPrice.items[0].returnTime, "10:00");
  const laterLine = { ...globalWindow, items: [{ ...globalWindow.items[0], returnTime: "11:00" }] };
  assert.equal((await checkout.priceQuote.handler(context, laterLine)).items[0].total, 200, "a per-line clock takes precedence over the global clock");
  const dateOnly = { ...globalWindow, pickupTime: undefined, returnTime: undefined };
  assert.equal((await checkout.priceQuote.handler(context, dateOnly)).items[0].total, 200, "a prior timed quote must not mutate the basket or change the later date-only preview");
  const minimumGlobal = { ...globalWindow, items: [{ ...globalWindow.items[0], listingId: minimumListing._id, title: minimumListing.title }] };
  await assert.rejects(checkout.priceQuote.handler(context, minimumGlobal), /requires at least 2 rental days/, "global clocks cannot bypass a listing minimum");
  const { rentalWindow } = harness.load("shared/rentalWindow.ts");
  const window = rentalWindow(finalPrice.items[0]);
  assert.equal(window.end - window.start, dayMs, "stock uses the same exact normalized window that pricing returns");
  const quoteArgs = { ...input(sameDayStart), customerEmail: "short-notice@example.invalid" };
  delete quoteArgs.customer;
  const realNowForQuote = Date.now;
  let firstQuote, repeatedQuote;
  try {
    Date.now = () => Date.UTC(2030, 0, 1, 8);
    firstQuote = await checkout.priceQuote.handler(context, quoteArgs);
    repeatedQuote = await checkout.priceQuote.handler(context, quoteArgs);
  } finally {
    Date.now = realNowForQuote;
  }
  assert.equal(firstQuote.sameDayFee, 10, "customer price quote exposes same-day fee");
  assert.equal(firstQuote.totalDue, 110, "customer price quote matches checkout's authoritative total");
  assert.equal(repeatedQuote.totalDue, firstQuote.totalDue, "retrying a quote does not add the fee a second time");
  const roundUpArgs = { ...input(sameDayStart, sameDayStart + 2 * dayMs, roundUpListing), customerEmail: "short-notice@example.invalid" };
  delete roundUpArgs.customer;
  let roundUpCheckoutQuote;
  try {
    Date.now = () => Date.UTC(2030, 0, 1, 8);
    roundUpCheckoutQuote = await checkout.priceQuote.handler(context, roundUpArgs);
  } finally {
    Date.now = realNowForQuote;
  }
  assert.equal(roundUpCheckoutQuote.items[0].total, 79, "the checkout price-quote endpoint shares the whole-pound duration calculation");
  assert.equal(roundUpCheckoutQuote.totalDue, 86.9, "the checkout price-quote endpoint matches the exact same-day total");
  const weeklyArgs = { ...input(sameDayStart, sameDayStart + 6 * dayMs, weeklyListing), customerEmail: "weekly-pricing@example.invalid" };
  delete weeklyArgs.customer;
  let threeDayCheckoutQuote, weeklyCheckoutQuote, weeklyTomorrowQuote, weeklyFinalPrice;
  try {
    Date.now = () => Date.UTC(2030, 0, 1, 8);
    threeDayCheckoutQuote = await checkout.priceQuote.handler(context, { ...weeklyArgs, items: [{ ...weeklyArgs.items[0], end: sameDayStart + 2 * dayMs }] });
    weeklyCheckoutQuote = await checkout.priceQuote.handler(context, weeklyArgs);
    weeklyTomorrowQuote = await checkout.priceQuote.handler(context, { ...weeklyArgs, items: [{ ...weeklyArgs.items[0], start: nextDayStart, end: nextDayStart + 6 * dayMs }] });
    weeklyFinalPrice = await calculateRentalPrice(context, { ...weeklyArgs, customer: { email: weeklyArgs.customerEmail } });
  } finally {
    Date.now = realNowForQuote;
  }
  assert.equal(threeDayCheckoutQuote.items[0].total, 270, "the checkout quote uses the independently reduced exact 3-day total");
  assert.equal(threeDayCheckoutQuote.sameDayFee, 27, "same-day surcharge is calculated from the exact discounted 3-day total");
  assert.equal(threeDayCheckoutQuote.totalDue, 297, "three-day checkout total adds the same-day surcharge exactly once");
  assert.equal(weeklyCheckoutQuote.items[0].total, 343, "the checkout quote uses the independently reduced exact 7-day total");
  assert.equal(weeklyFinalPrice.items[0].total, weeklyCheckoutQuote.items[0].total, "final payment pricing matches the previewed exact weekly price");
  assert.equal(weeklyCheckoutQuote.sameDayFee, 34.3, "same-day surcharge is calculated from the exact discounted weekly total");
  assert.equal(weeklyCheckoutQuote.totalDue, 377.3, "weekly checkout total adds the same-day surcharge exactly once");
  assert.equal(weeklyTomorrowQuote.items[0].total, 343, "the weekly equipment total is stable for tomorrow pickup");
  assert.equal(weeklyTomorrowQuote.sameDayFee, 0, "tomorrow pickup has no same-day surcharge on an exact weekly total");

  console.log("PASS same-day checkout surcharge: London cutoff, discounted/mixed-date gear, quote parity and one-time Stripe allocation.");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
