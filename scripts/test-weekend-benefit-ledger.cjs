const assert = require("node:assert/strict");
const { load } = require("./lib/rentalTestHarness.cjs");
const { weekendCapAtCheckout, weekendCapRemainingPence, weekendCapAfterSaving, weekendCapAfterSwap } = load("convex/lib/weekendBenefitLedger.ts");

assert.equal(weekendCapAtCheckout("weekend", 90), 9000);
assert.equal(weekendCapAtCheckout("encore", 0), 0);
assert.throws(() => weekendCapAtCheckout("weekend", undefined));
assert.throws(() => weekendCapAtCheckout("weekend", 100.01));
assert.equal(weekendCapRemainingPence({ weekendCapUsedPence: 9000 }), 1000);
assert.equal(weekendCapRemainingPence({}), null);
assert.equal(weekendCapRemainingPence({ weekendCapUsedPence: 10001 }), null);
assert.equal(weekendCapAfterSaving({ weekendCapUsedPence: 9000 }, "weekend", 1000), 10000);
assert.throws(() => weekendCapAfterSaving({ weekendCapUsedPence: 9000 }, "weekend", 1001));
assert.throws(() => weekendCapAfterSaving({}, "weekend", 1));
assert.equal(weekendCapAfterSaving({}, "encore", 100), null);
assert.equal(weekendCapAfterSwap({ weekendCapUsedPence: 9000, weekendSaving: 90 }, 80), 8000);
assert.throws(() => weekendCapAfterSwap({ weekendCapUsedPence: 9500, weekendSaving: 90 }, 80));
assert.throws(() => weekendCapAfterSwap({ weekendSaving: 90 }, 80));
console.log("PASS weekend ledger: pence validation, checkout initialization, cap exhaustion, unknown legacy and conservative swap reallocation.");
