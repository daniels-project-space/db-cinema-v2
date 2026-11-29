import { hasCashDepositPolicy, isCardHoldSecurityPolicy, isSetupIntentSecurityPolicy, SECURITY_POLICY_VERSION } from "../../shared/rentalSecurity";

export function adminSecurityDisplay(booking: { securityPolicyVersion?: string | null; savedCardLimit?: number; depositHoldAmount?: number }) {
  if (isSetupIntentSecurityPolicy(booking.securityPolicyVersion) || booking.securityPolicyVersion === SECURITY_POLICY_VERSION || hasCashDepositPolicy(booking.securityPolicyVersion)) return { label: "Saved-card claim limit · not held", amount: booking.savedCardLimit };
  if (isCardHoldSecurityPolicy(booking.securityPolicyVersion)) return { label: "Original card hold amount", amount: booking.depositHoldAmount };
  return null;
}
