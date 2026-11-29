const assert = require("node:assert/strict");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");
const { quoteSwapFunding, quoteSwapBasketFunding } = load("convex/lib/rentalSwapFunding.ts");
const line = { listingId: "old", start: 100, end: 200, qty: 1, lineTotal: 100 };
const replacement = amount => ({ ...line, listingId: "new", lineTotal: amount });
const fixture = percent => ({
  pricingVersion: "single-benefit-v1", benefitKind: "loyalty", swapBenefitRule: { version: "encore-percent-v1", percent },
  subtotal: 100, discount: percent, lineItems: [line],
  checkoutLineFunding: [{ ...line, gross: 100, discount: percent, membershipCredit: 0, accountCredit: 0, card: 100 - percent }],
  checkoutLineCreditSources: [], creditAllocations: [],
});

(async () => {
  for (const percent of [2, 4, 10]) {
    const booking = fixture(percent);
    const upgrade = await quoteSwapFunding({ db }, booking, 0, replacement(120));
    assert.equal(upgrade.deltaPence, Math.round(2000 * (100 - percent) / 100));
    assert.equal(upgrade.nextFunding.discount, 120 * percent / 100);
    const downgrade = await quoteSwapFunding({ db }, booking, 0, replacement(50));
    assert.equal(downgrade.deltaPence, -Math.round(5000 * (100 - percent) / 100));
    const after = { ...booking, subtotal: 50, discount: downgrade.nextFunding.discount, lineItems: [replacement(50)], checkoutLineFunding: [downgrade.nextFunding] };
    const second = await quoteSwapFunding({ db }, after, 0, replacement(75));
    assert.equal(second.deltaPence, Math.round(2500 * (100 - percent) / 100));
  }
  const pennies = await quoteSwapFunding({ db }, fixture(2), 0, replacement(0.26));
  assert.equal(pennies.nextFunding.discount, 0.01, "Percentage is rounded to a whole penny");
  assert.equal(pennies.nextFunding.card, 0.25);
  const later = { ...line, listingId: "later", start: 200, end: 300 }, earlier = { ...line, listingId: "earlier" };
  const reversedBooking = { ...fixture(10), discountAllocationVersion: "pickup-order-v1", subtotal: 200, discount: 20, lineItems: [later, earlier], checkoutLineFunding: [
    { ...later, gross: 100, discount: 0, membershipCredit: 0, accountCredit: 0, card: 100 },
    { ...earlier, gross: 100, discount: 20, membershipCredit: 0, accountCredit: 0, card: 80 },
  ] };
  const swappedEarlier = { ...earlier, listingId: "replacement", lineTotal: 120 };
  const identified = { ...reversedBooking, fundingIdentityVersion: "line-id-v1", lineItems: reversedBooking.lineItems.map((item, index) => ({ ...item, lineInstanceId: `line-${index}` })), checkoutLineFunding: reversedBooking.checkoutLineFunding.map((item, index) => ({ ...item, lineInstanceId: `line-${index}` })) };
  await quoteSwapFunding({ db }, identified, 1, swappedEarlier);
  await quoteSwapBasketFunding({ db }, identified, [{ lineIndex: 1, oldLine: identified.lineItems[1], newLine: swappedEarlier }]);
  for (const badFunding of [[identified.checkoutLineFunding[1], identified.checkoutLineFunding[0]], [{ ...identified.checkoutLineFunding[0], lineInstanceId: undefined }, identified.checkoutLineFunding[1]]]) {
    const invalid = { ...identified, checkoutLineFunding: badFunding };
    await assert.rejects(quoteSwapFunding({ db }, invalid, 1, swappedEarlier), /funding identity/);
    await assert.rejects(quoteSwapBasketFunding({ db }, invalid, [{ lineIndex: 1, oldLine: identified.lineItems[1], newLine: swappedEarlier }]), /funding identity/);
  }
  const newSingle = await quoteSwapFunding({ db }, reversedBooking, 1, swappedEarlier);
  assert.equal(newSingle.nextAllFunding[1].discount, 22, "new booking swaps preserve pickup-order discount allocation");
  const newBasket = await quoteSwapBasketFunding({ db }, reversedBooking, [{ lineIndex: 1, oldLine: earlier, newLine: swappedEarlier }]);
  assert.equal(newBasket.nextAllFunding[1].discount, 22, "basket swaps preserve the same versioned allocation");
  await assert.rejects(quoteSwapFunding({ db }, { ...reversedBooking, discountAllocationVersion: undefined }, 1, swappedEarlier), /allocation cannot be verified/, "legacy bookings retain their historical sequential allocation");
  for (const changedLine of [{ ...earlier, start: 300, end: 400 }, { ...earlier, end: 250 }]) {
    const changed = { ...reversedBooking, lineItems: [later, changedLine] };
    const replacementAfterChange = { ...changedLine, listingId: "replacement", lineTotal: 120 };
    const originalFunding = structuredClone(changed.checkoutLineFunding);
    await assert.rejects(quoteSwapFunding({ db }, changed, 1, replacementAfterChange), /funding snapshot/i, "changed rental dates cannot be matched to historical funding by position alone");
    assert.deepEqual(changed.checkoutLineFunding, originalFunding, "failed reconciliation does not rewrite recorded card or credit allocations");
  }
  const duplicateChanged = {
    ...reversedBooking,
    lineItems: [{ ...later, listingId: "same" }, { ...earlier, listingId: "same", end: 250 }],
    checkoutLineFunding: reversedBooking.checkoutLineFunding.map((funding) => ({ ...funding, listingId: "same" })),
  };
  const duplicateSnapshot = structuredClone(duplicateChanged);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await assert.rejects(
      quoteSwapFunding({ db }, duplicateChanged, 1, { ...duplicateChanged.lineItems[1], listingId: "replacement", lineTotal: 120 }),
      /funding snapshot/i,
      "duplicate listings with changed dates must not be matched by position, including on retry",
    );
    assert.deepEqual(duplicateChanged, duplicateSnapshot, "failed retries preserve historical payment and credit sources");
  }
  const account = put("accounts", { email: "encore-credit@example.invalid" });
  const credit = put("credits", { accountId: account._id, kind: "refund", currency: "GBP", amount: 20, remaining: 0 });
  const credited = { ...fixture(10), accountId: account._id, creditAllocations: [{ creditId: credit._id, amount: 20, kind: "refund" }], checkoutLineCreditSources: [{ lineIndex: 0, creditId: credit._id, amount: 20, kind: "refund" }], checkoutLineFunding: [{ ...fixture(10).checkoutLineFunding[0], accountCredit: 20, card: 70 }] };
  const creditedDowngrade = await quoteSwapFunding({ db }, credited, 0, replacement(10));
  assert.equal(creditedDowngrade.deltaPence, -7000);
  assert.equal(creditedDowngrade.nextFunding.discount, 1);
  assert.equal(creditedDowngrade.nextFunding.accountCredit, 9);
  assert.equal(creditedDowngrade.restore[0].amountPence, 1100);
  await assert.rejects(quoteSwapFunding({ db }, { ...fixture(10), swapBenefitRule: undefined }, 0, replacement(50)), /cannot be safely repriced/);
  await assert.rejects(quoteSwapFunding({ db }, { ...fixture(10), swapBenefitRule: { version: "encore-percent-v1", percent: 9 } }, 0, replacement(50)), /cannot be safely repriced/);
  await assert.rejects(quoteSwapFunding({ db }, { ...fixture(10), membershipSignupOfferSaving: 1 }, 0, replacement(50)), /cannot be safely repriced/);
  await assert.rejects(quoteSwapFunding({ db }, { ...fixture(10), discount: 9 }, 0, replacement(50)), /cannot be safely repriced/);
  await assert.rejects(quoteSwapFunding({ db }, { ...fixture(10), lineItems: [line, line], checkoutLineFunding: [fixture(10).checkoutLineFunding[0], fixture(10).checkoutLineFunding[0]] }, 0, replacement(50)), /does not balance/);
  const weekendStart = Date.UTC(2026, 10, 20), weekendEnd = Date.UTC(2026, 10, 21);
  const listings = new Map([
    ["weekend-old", { _id: "weekend-old", pricing: { daily: 20 } }],
    ["weekend-new", { _id: "weekend-new", pricing: { daily: 40 } }],
    ["weekend-second", { _id: "weekend-second", pricing: { daily: 30 } }],
  ]);
  const weekendDb = { ...db, get: async id => listings.get(String(id)) ?? db.get(id) };
  const oldWeekendLine = { listingId: "weekend-old", start: weekendStart, end: weekendEnd, qty: 1, lineTotal: 40 };
  const newWeekendLine = { ...oldWeekendLine, listingId: "weekend-new", lineTotal: 80 };
  const weekendBooking = {
    pricingVersion: "single-benefit-v1", benefitKind: "weekend", weekendSaving: 20,
    subtotal: 40, discount: 20, lineItems: [oldWeekendLine],
    checkoutLineFunding: [{ ...oldWeekendLine, gross: 40, discount: 20, membershipCredit: 0, accountCredit: 0, card: 20 }],
    creditAllocations: [], checkoutLineCreditSources: [],
  };
  const weekendUpgrade = await quoteSwapFunding({ db: weekendDb }, weekendBooking, 0, newWeekendLine);
  assert.equal(weekendUpgrade.nextFunding.discount, 40, "a Pro/Studio weekend benefit is recalculated from the replacement's current duration price");
  assert.equal(weekendUpgrade.deltaPence, 2000, "the item-change payment link reflects only the net amount after the same selected weekend benefit");
  const weekendSecondLine = { listingId: "weekend-second", start: weekendStart, end: weekendEnd, qty: 1, lineTotal: 60 };
  const weekendBasket = {
    ...weekendBooking, subtotal: 100, discount: 50, weekendSaving: 50,
    lineItems: [oldWeekendLine, weekendSecondLine],
    checkoutLineFunding: [
      { ...oldWeekendLine, gross: 40, discount: 40, membershipCredit: 0, accountCredit: 0, card: 0 },
      { ...weekendSecondLine, gross: 60, discount: 10, membershipCredit: 0, accountCredit: 0, card: 50 },
    ],
  };
  const weekendBasketUpgrade = await quoteSwapBasketFunding({ db: weekendDb }, weekendBasket, [{ lineIndex: 0, oldLine: oldWeekendLine, newLine: newWeekendLine }]);
  assert.equal(weekendBasketUpgrade.nextDiscount, 70, "the basket keeps one aggregate weekend benefit and recomputes it for the changed line");
  assert.equal(weekendBasketUpgrade.deltaPence, 2000, "multi-item changes deduct only the larger selected benefit rather than stacking one");
  await assert.rejects(quoteSwapFunding({ db: weekendDb }, { ...weekendBooking, weekendSaving: 19 }, 0, newWeekendLine), /weekend benefit cannot be safely repriced/);
  const changedPriceDb = { ...weekendDb, get: async id => id === "weekend-old" ? { _id: id, pricing: { daily: 21 } } : weekendDb.get(id) };
  await assert.rejects(quoteSwapFunding({ db: changedPriceDb }, weekendBooking, 0, newWeekendLine), /catalog price changed/);
  console.log("PASS swap Encore discount: frozen percentage, rounding, repeats and unsafe historical cases");
})().catch(error => { console.error(error); process.exitCode = 1; });
