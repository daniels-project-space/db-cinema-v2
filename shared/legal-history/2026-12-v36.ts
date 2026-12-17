import previous from "./2026-12-v35";

/**
 * v36 adds a separately payable, seven-day invoice for a documented claim
 * above the remaining saved-card allowance. Historical signed terms stay intact.
 */
const replacements: Record<string, Record<string, string>> = {
  terms: {
    "3. Pricing & payment": "Rental prices and payment timing are shown in your checkout and invoice. No cash deposit is charged and no card funds are reserved under this version. Any saved-card permission is limited to the separate Saved Card & Future Security Payments Agreement linked at checkout.",
    "3A. Later charges": "The Saved Card & Future Security Payments Agreement is the only agreement that explains saved-card claims, their calculation, evidence, notice and limit. An authorised team member must record the claim reason and evidence. DB applies the remaining card allowance first and makes no more than one saved-card attempt up to that allowance; any supported excess is billed through a separate itemised invoice due within seven days, with no further card charge without separate consent. An on-time return without a reported issue is not charged.",
  },
  "rental-terms": {
    "2. Saved-card security claims": "No cash deposit is charged and no card funds are reserved under this version. The linked Saved Card & Future Security Payments Agreement sets the allowed claims and calculation. A team member must record the reason and evidence. DB applies any remaining card allowance first, then bills supported excess by a separate itemised invoice due within seven days. The excess is not charged to the saved card without separate consent.",
    "7. Inspection and delays": "After return, the team records the inspection and any open issue. An on-time return without a reported issue does not trigger a charge. Any claim needs an authorised team member to record its reason and evidence; DB applies the remaining saved-card allowance first, then bills supported excess by a separate itemised invoice due within seven days. No excess is charged to the saved card without separate consent.",
  },
  "rental-agreement": {
    "5. Identity and card security": "No cash deposit is charged and no card funds are reserved under this version. The linked Saved Card & Future Security Payments Agreement sets the permitted late-fee and damage or loss claims, their evidence and calculation, the remaining saved-card allowance, and separate invoicing for any supported excess.",
    "5A. Saved-card authority": "An authorised team member must record the claim reason, amount and supporting evidence. DB applies the remaining card allowance first and makes no more than one off-session saved-card attempt up to that allowance. Any supported excess is billed by a separate itemised invoice due within seven days; it is not charged to the saved card without separate consent. No amount is charged on an on-time return without a reported issue.",
  },
  "deposit-agreement": {
    "3. Notice and one collection attempt": "No amount is charged for an on-time return without a reported issue. DB may pursue only a supported amount actually due under the rental terms. Before any payment request, an authorised team member records the permitted reason, calculation, evidence and amount. DB sends a final itemised claim invoice describing the late fee, damage, loss, repair or reasonable replacement and includes supporting evidence. DB then applies any remaining saved-card allowance and may make at most one off-session card attempt within 30 days after the recorded return. Any supported amount above the remaining allowance is billed through a separate itemised Stripe invoice due within seven days of issue; no additional saved-card attempt is made for that excess without separate consent. Your bank may decline the card payment or require authentication. You may query or dispute the assessment at any time; statutory and bank dispute rights remain unchanged.",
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
