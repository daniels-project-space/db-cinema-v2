import previous from "./2026-11-v34";

/**
 * v35 keeps v34's accepted policy and cap while consolidating saved-card
 * calculation and evidence detail in the dedicated saved-card agreement.
 * Older signed versions are intentionally left untouched.
 */
const replacements: Record<string, Record<string, string>> = {
  terms: {
    "3. Pricing & payment": "Rental prices and payment timing are shown in your checkout and invoice. No cash deposit is charged and no card funds are reserved under this version. Any saved-card permission is limited to the separate Saved Card & Future Security Payments Agreement linked at checkout.",
    "3A. Later charges": "The Saved Card & Future Security Payments Agreement is the only agreement that explains saved-card claims, their calculation, evidence, notice and limit. No amount is automatically charged for an on-time return without a reported issue. Any liability beyond that agreement's cap requires a separate agreement and payment approval.",
  },
  "rental-terms": {
    "2. Saved-card security claims": "No cash deposit is charged and no card funds are reserved under this version. Any saved-card claim is limited to the separate Saved Card & Future Security Payments Agreement linked at checkout, which sets out eligible claims, the calculation, evidence, notice and cap.",
    "7. Inspection and delays": "After return, the team records the inspection and any open issue. An on-time return without a reported issue does not trigger an automatic security charge. Any saved-card claim must follow the calculation, evidence, notice and limit in the separate Saved Card & Future Security Payments Agreement linked at checkout.",
  },
  "rental-agreement": {
    "5. Identity and card security": "No cash deposit is charged and no card funds are reserved under this version. Any saved-card permission is limited to the separate Saved Card & Future Security Payments Agreement linked at checkout.",
    "5A. Saved-card authority": "The separate Saved Card & Future Security Payments Agreement linked at checkout sets the only permitted saved-card claim types, calculation, evidence, notice and cap. No amount is automatically charged for an on-time return without a reported issue. Liability above that cap requires a separate agreement and payment approval.",
  },
  "deposit-agreement": {
    "2. Future-claim ceiling and permitted reasons": "The combined ceiling for assessed late-return charges and material, permanent cosmetic damage or loss beyond fair wear is £50 below £1,000 combined equipment replacement value, £100 from £1,000 to below £4,000, and £200 at £4,000. Above £4,000, it increases continuously by £100 for each additional £1,000 of equipment value, calculated proportionally to the penny. This is a cap, not a fixed fee. For each affected item, a late fee is its agreed daily late rate multiplied by each commenced 24-hour period after that item's accepted London return time; item amounts are then added. No period already covered by an approved extension is charged again. A repair claim is limited to the reasonable evidenced repair cost and the item's reasonable pre-loss replacement value. For loss or irreparable damage, the calculation uses the reasonable value of an equivalent replacement, adjusted for age, condition and depreciation, up to the accepted replacement value; repair and replacement are not both charged for the same loss. Recovered items, deposits, insurance proceeds, avoided costs and other recoveries are deducted. Cosmetic damage must be material and permanent; fair wear, pre-existing defects, routine dirt, minor removable marks and damage attributable to DB are excluded. Insurance claims and policy excess are outside this saved-card permission.",
    "3. Notice and one collection attempt": "No amount is automatically charged for an on-time return without a reported issue. DB may choose whether to pursue a permitted claim and how much to claim, but only for the supported amount actually due and within the combined ceiling. Before any card attempt, an authorised team member records the permitted reason, calculation, evidence and amount. We then send a final itemised claim invoice describing the late fee, damage, loss, repair or reasonable replacement, showing the calculation and supporting evidence. After sending that invoice, DB may make one off-session collection attempt using the saved card within 30 days after the recorded return. Your bank may decline the payment or require authentication. You may query or dispute the assessment at any time; statutory and bank dispute rights remain unchanged. Any amount above this ceiling needs a separate agreement.",
  },
};

const current = Object.fromEntries(Object.entries(previous).map(([kind, document]) => [kind, {
  ...document,
  ...(kind === "terms" ? { updated: "December 2026" } : {}),
  sections: document.sections.map(section => {
    const replacement = replacements[kind]?.[section.h];
    return replacement ? { ...section, p: replacement } : section;
  }),
}])) as typeof previous;

export default current;
