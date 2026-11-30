import { ASSESSMENT_SECURITY_POLICY_VERSION, REFUNDABLE_DEPOSIT_POLICY_VERSION, SECURITY_POLICY_VERSION, isCardHoldSecurityPolicy, isSetupIntentSecurityPolicy } from "./rentalSecurity";

type Security = { policy: string; savedCardLimitPence: number; holdPence: number };
export const REPLACEMENT_SECURITY_UNAVAILABLE = "Security terms need confirmation. Please contact the team.";

export function replacementSecurityDisplay(security: Security, paymentPence: number) {
  const money = (pence: number) => `£${(pence / 100).toFixed(2)}`;
  if (![security.savedCardLimitPence, security.holdPence, paymentPence].every(value => Number.isSafeInteger(value) && value >= 0))
    return REPLACEMENT_SECURITY_UNAVAILABLE;
  if (isSetupIntentSecurityPolicy(security.policy) && security.holdPence === 0 && paymentPence === 0)
    return `No security deposit or card hold is taken. The saved-card limit for eligible future claims is ${money(security.savedCardLimitPence)}; it is not charged or held now. Insurance is separate.`;
  if (isCardHoldSecurityPolicy(security.policy) && paymentPence === 0 && security.savedCardLimitPence === 0)
    return `A temporary card authorisation of ${money(security.holdPence)} applies; it is not an upfront payment. This does not authorise later charges.`;
  if ((security.policy === ASSESSMENT_SECURITY_POLICY_VERSION || security.policy === REFUNDABLE_DEPOSIT_POLICY_VERSION) && security.holdPence === 0)
    return `Refundable security payment due: ${money(paymentPence)}. Refer to the linked agreement for returns and any future card payments.`;
  if (security.policy === SECURITY_POLICY_VERSION && paymentPence === 0 && security.holdPence === 0)
    return `No security payment or card hold is taken. The saved-card limit for eligible future claims is ${money(security.savedCardLimitPence)}.`;
  return REPLACEMENT_SECURITY_UNAVAILABLE;
}
