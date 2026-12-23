const assert = require("node:assert/strict");
const { load } = require("./lib/rentalTestHarness.cjs");
const { gafferMembershipReply: reply } = load("shared/gafferMembershipGuidance.ts");
const { buildGafferMembershipContext } = load("shared/gafferBookingContext.ts");
const starter = buildGafferMembershipContext({
  membershipActive: true, membershipTier: "plus", membershipStatus: "active",
  firstCleanRentalCompletedAt: Date.now() - 1000,
  loyaltyEligible: true, loyaltyLevel: 2, loyaltyPercent: 4, loyaltyAdminAssigned: true,
});
assert.match(reply("What is my membership plan?", starter), /Starter.*£20\.90.*10% off delivery/);
assert.match(reply("What is my Encore level?", starter), /level 2.*4%.*assigned/);
assert.match(reply("Is my membership active?", { active: true, rentalBenefitsActive: false, tier: { name: "Pro" } }), /not currently eligible/);
assert.doesNotMatch(reply("Is my membership active?", { active: true, rentalBenefitsActive: false, tier: { name: "Pro", monthlyRentalCredit: 58.8 } }), /58\.80/);
assert.match(reply("What is my membership?", { active: false, rentalBenefitsActive: false }), /does not currently show/);
assert.match(reply("What is my Encore level?", null), /can’t confirm/);
assert.match(reply("What is my Encore discount?", { encore: null }), /can’t confirm/);
assert.match(reply("What is my membership?", {
  active: true, rentalBenefitsActive: true, weekendDealsActive: false,
  tier: { name: "Pro", monthlyRentalCredit: 58.8, deliveryDiscountPercent: 30, weekendDeals: true },
}), /£58\.80.*30% off delivery/);
assert.doesNotMatch(reply("What is my membership?", {
  active: true, rentalBenefitsActive: true, weekendDealsActive: false,
  tier: { name: "Pro", monthlyRentalCredit: 58.8, deliveryDiscountPercent: 30, weekendDeals: true },
}), /weekend deals/);
assert.equal(reply("Cancel my subscription", starter), null);
assert.equal(reply("What is my membership and can you refund me?", starter), null);
assert.equal(reply("How much account credit do I have?", starter), null);
console.log("PASS Gaffer membership guidance: plan, eligibility, Encore and safe fallbacks.");
