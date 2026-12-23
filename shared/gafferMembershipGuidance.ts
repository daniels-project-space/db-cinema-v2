/** Answer narrowly scoped personal membership questions from the server's
 * account snapshot. Plan credit is not an available credit balance. */
export function gafferMembershipReply(message: string, snapshot: unknown): string | null {
  const text = message.toLowerCase().replace(/[’‘]/g, "'").trim()
    .replace(/[?.!]+$/, "").replace(/\s+(?:please|right now|now)$/, "").trim();
  const planQuestion = /^(?:what(?:'s| is) (?:my|our) (?:membership|subscription)(?: (?:plan|tier))?|(?:what|which) (?:membership|subscription|plan|tier) (?:do i have|am i on)|is my (?:membership|subscription) (?:active|working))$/.test(text);
  const benefitQuestion = /^(?:are|is) my (?:membership|subscription)(?: benefits| perks| discounts)? (?:active|available|applied)$|^do i (?:get|have) (?:my )?(?:membership|subscription) (?:benefits|perks|discounts)$|^why (?:isn't|aren't|is not|are not) my (?:membership|subscription) (?:benefits|perks|discounts) (?:applying|active|shown)$/.test(text);
  const encoreQuestion = /^(?:what(?:'s| is) (?:my|our) encore (?:level|tier|discount)|(?:do i|can i) (?:get|use) (?:my|the) encore (?:discount|benefits)|is my encore discount (?:active|available|applied))$/.test(text);
  if (!planQuestion && !benefitQuestion && !encoreQuestion) return null;
  if (!snapshot || typeof snapshot !== "object")
    return "I can’t confirm your membership details here. Please sign in to your account or open your account chat so I can check the right record.";
  const s = snapshot as Record<string, any>;
  if (encoreQuestion) {
    const e = s.encore;
    if (!e || ![1, 2, 3].includes(e.level) || !Number.isFinite(e.percent) || e.percent < 0 || e.percent > 100)
      return "I can’t confirm an active Encore discount from your account record. Check your account’s Encore section for your current level.";
    return `Your account has Encore level ${e.level} with a ${e.percent}% rental discount.${e.assigned ? " This level was assigned by the team." : ""} Checkout shows the applicable saving before payment.`;
  }
  if (typeof s.active !== "boolean" || typeof s.rentalBenefitsActive !== "boolean")
    return "I can’t confirm your membership details right now. Please check your account or try again shortly.";
  if (!s.active) return "Your account does not currently show an active membership. Check Membership in your account for your subscription status.";
  const tier = s.tier;
  const name = typeof tier?.name === "string" && /^(?:Starter|Pro|Studio)$/.test(tier.name) ? tier.name : null;
  if (!name) return "Your account shows an active membership, but I can’t confirm its plan or benefits. Please check your Membership page.";
  if (!s.rentalBenefitsActive)
    return `Your ${name} membership is active, but its rental benefits are not currently eligible. Benefits require a qualifying completed rental and, for paid plans, a verified payment. Check Membership for the next step.`;
  const details: string[] = [];
  if (typeof tier.monthlyRentalCredit === "number" && Number.isFinite(tier.monthlyRentalCredit) && tier.monthlyRentalCredit >= 0)
    details.push(`£${tier.monthlyRentalCredit.toFixed(2)} rental credit per paid month`);
  if (tier.includesMonthlyLondonDelivery === true) details.push("one London delivery per calendar month");
  else if (typeof tier.deliveryDiscountPercent === "number" && tier.deliveryDiscountPercent > 0 && tier.deliveryDiscountPercent <= 100)
    details.push(`${tier.deliveryDiscountPercent}% off delivery`);
  if (s.weekendDealsActive === true && tier.weekendDeals === true) details.push("eligible weekend deals");
  return `Your ${name} rental benefits are active.${details.length ? " Plan benefits include " + details.join(", ") + "." : ""} Check checkout for the saving on a specific rental. Monthly credit is separate from your available account balance.`;
}
