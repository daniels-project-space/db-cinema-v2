const assert = require("node:assert/strict");
const { load } = require("./lib/rentalTestHarness.cjs");
const { parseAlternativeBudgetCap, alternativeQuoteWithinBudget, alternativesAllowedInConversation } = load("shared/gafferEmailQuote.ts");

assert.deepEqual(parseAlternativeBudgetCap("Alternatives under £30 per day"), { amountPence: 3000, basis: "per_day", inclusive: false });
assert.deepEqual(parseAlternativeBudgetCap("At most £30.05 for the whole rental"), { amountPence: 3005, basis: "rental_total", inclusive: true });
assert.deepEqual(parseAlternativeBudgetCap("Maximum £1.5 a day"), { amountPence: 150, basis: "per_day", inclusive: true });
assert.deepEqual(parseAlternativeBudgetCap("under £30 per item"), { amountPence: 3000, basis: "per_item", inclusive: false });
for (const text of ["under £30", "under £30 per item per day", "£30 per day", "under £30 or £40 per day", "under £30 per day and 40 pounds total", "between £20 and £30 per day", "under £30 per day for the whole rental", "under £-30 per day", "under £30.999 per day", "under £0 per day", "under £9999999999999999 per day", "above £30 per day"]) {
  assert.equal(parseAlternativeBudgetCap(text), null, `ambiguous or invalid cap must not be accepted: ${text}`);
}
assert.equal(alternativesAllowedInConversation([{ role: "user", content: "Alternatives are fine if they cost under £30 per day." }]), false, "parsing alone must not enable an unchecked alternative");
const verifiedQuote = { timed: true, stockVerified: true, complete: true, total: 60, days: 2, requests: [{ lines: [] }] };
const itemQuote = { ...verifiedQuote, requests: [{ lines: [{ alternative: true, quantity: 2, total: 60 }] }] };
assert.equal(alternativeQuoteWithinBudget(itemQuote, parseAlternativeBudgetCap("at most £30 per item")), true);
assert.equal(alternativeQuoteWithinBudget(itemQuote, parseAlternativeBudgetCap("under £30 per item")), false);
assert.equal(alternativeQuoteWithinBudget({ ...itemQuote, sameDayFee: 6 }, parseAlternativeBudgetCap("at most £30 per item")), false);
assert.equal(alternativeQuoteWithinBudget(verifiedQuote, parseAlternativeBudgetCap("under £30 per day")), false, "strict boundaries reject an equal final total");
assert.equal(alternativeQuoteWithinBudget(verifiedQuote, parseAlternativeBudgetCap("at most £30 per day")), true, "inclusive daily caps use the whole final total over all days");
assert.equal(alternativeQuoteWithinBudget({ ...verifiedQuote, total: 60.01 }, parseAlternativeBudgetCap("at most £30 per day")), false, "a same-day charge or any other extra in the final total counts against the cap");
assert.equal(alternativeQuoteWithinBudget({ ...verifiedQuote, timed: false }, parseAlternativeBudgetCap("at most £60 for the whole rental")), false, "date-only prices may change after a window is chosen");
assert.equal(alternativeQuoteWithinBudget({ ...verifiedQuote, stockVerified: false }, parseAlternativeBudgetCap("at most £60 for the whole rental")), false, "unverified stock cannot support a budget match");
assert.equal(alternativeQuoteWithinBudget({ ...verifiedQuote, complete: false }, parseAlternativeBudgetCap("at most £60 for the whole rental")), false, "an incomplete multi-item quote cannot support a budget match");
assert.equal(alternativeQuoteWithinBudget({ ...verifiedQuote, total: null }, parseAlternativeBudgetCap("at most £60 for the whole rental")), false, "a missing final total cannot support a budget match");
assert.equal(alternativeQuoteWithinBudget({ ...verifiedQuote, requests: [{ minimumRentalOffer: { alternative: true }, lines: [] }] }, parseAlternativeBudgetCap("at most £60 for the whole rental")), false, "minimum-period offers require their own final-price check");
const longerOffer = { listingId: "alternative", end: "2030-01-03", returnTime: "18:00", rentalDays: 2, quantity: 2, providedUnits: 2, total: 36, sameDayFee: 3.6, alternative: true, availability: "available" };
const longerQuote = { timed: true, estimated: false, requirementsComplete: true, stockVerified: false, complete: false, total: null, days: 1, requests: [{ quantity: 2, fulfilled: 0, lines: [], minimumRentalOffer: longerOffer }] };
assert.equal(alternativeQuoteWithinBudget(longerQuote, parseAlternativeBudgetCap("at most £39.60 for the whole rental")), true, "checked longer alternatives include their full price and fee");
assert.equal(alternativeQuoteWithinBudget(longerQuote, parseAlternativeBudgetCap("under £39.60 for the whole rental")), false);
assert.equal(alternativeQuoteWithinBudget(longerQuote, parseAlternativeBudgetCap("at most £19.80 per item")), true);
assert.equal(alternativeQuoteWithinBudget(longerQuote, parseAlternativeBudgetCap("at most £19.79 per item")), false);
assert.equal(alternativeQuoteWithinBudget({ ...longerQuote, requests: [{ ...longerQuote.requests[0], minimumRentalOffer: { ...longerOffer, availability: "unverified" } }] }, parseAlternativeBudgetCap("at most £50 for the whole rental")), false);
assert.equal(alternativeQuoteWithinBudget({ ...longerQuote, requests: [{ ...longerQuote.requests[0], minimumRentalOffer: { ...longerOffer, providedUnits: 1 } }] }, parseAlternativeBudgetCap("at most £50 for the whole rental")), false);
process.stdout.write("PASS Gaffer budget-cap normalization and verified-quote safety checks; unsupported cases remain closed.\n");
