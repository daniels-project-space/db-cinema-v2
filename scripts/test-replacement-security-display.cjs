const assert = require("node:assert/strict");
const { load } = require("./lib/rentalTestHarness.cjs");
const { replacementSecurityDisplay } = load("shared/replacementSecurityDisplay.ts");
const policies = load("shared/rentalSecurity.ts");

const security = { policy: policies.IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION, savedCardLimitPence: 25000, holdPence: 0 };
assert.match(replacementSecurityDisplay(security, 0), /£250\.00.*not charged or held now/);
assert.match(replacementSecurityDisplay({ ...security, holdPence: 100 }, 0), /need confirmation/);
assert.match(replacementSecurityDisplay({ ...security, savedCardLimitPence: -1 }, 0), /need confirmation/);
assert.match(replacementSecurityDisplay({ ...security, policy: "unknown" }, 0), /need confirmation/);
assert.match(replacementSecurityDisplay({ policy: policies.CARD_HOLD_SECURITY_POLICY_VERSION, savedCardLimitPence: 0, holdPence: 10000 }, 0), /£100\.00.*not an upfront payment/);
assert.match(replacementSecurityDisplay({ policy: policies.ASSESSMENT_SECURITY_POLICY_VERSION, savedCardLimitPence: 0, holdPence: 0 }, 5000), /£50\.00/);
assert.match(replacementSecurityDisplay({ policy: policies.ASSESSMENT_SECURITY_POLICY_VERSION, savedCardLimitPence: 0, holdPence: 100 }, 5000), /need confirmation/);
console.log("PASS replacement quote security display uses the quoted policy and amounts and fails closed on conflicting data");
