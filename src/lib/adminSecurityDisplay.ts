import { hasCashDepositPolicy, immediateClaimSecurityLimit, isCardHoldSecurityPolicy, isScaledImmediateClaimSecurityPolicy, isSetupIntentSecurityPolicy, SECURITY_POLICY_VERSION } from "../../shared/rentalSecurity";
import { readAgreementSnapshot } from "../../shared/rentalAgreement";
import { assertSavedCardConsent, savedCardRentalValue } from "../../shared/savedCardSecurity";

/** Explain only the signed, verifiable policy. Older agreements keep their own limits. */
export function adminSavedCardAllowanceBasis(booking: any): { replacementValue: number } | null {
  if (!isScaledImmediateClaimSecurityPolicy(booking?.securityPolicyVersion)) return null;
  try {
    const snapshot = readAgreementSnapshot(booking.agreementSnapshot);
    if (!snapshot?.particulars.replacementValues) return null;
    const replacementValue = savedCardRentalValue({
      lineItems: snapshot.particulars.lineItems,
      replacementValues: snapshot.particulars.replacementValues,
    });
    const limit = assertSavedCardConsent(booking);
    return immediateClaimSecurityLimit(replacementValue) === limit ? { replacementValue } : null;
  } catch { return null; }
}

export function adminSecurityDisplay(booking: { securityPolicyVersion?: string | null; savedCardLimit?: number; depositHoldAmount?: number }) {
  if (isSetupIntentSecurityPolicy(booking.securityPolicyVersion) || booking.securityPolicyVersion === SECURITY_POLICY_VERSION || hasCashDepositPolicy(booking.securityPolicyVersion)) return { label: "Saved-card claim limit · not held", amount: booking.savedCardLimit };
  if (isCardHoldSecurityPolicy(booking.securityPolicyVersion)) return { label: "Original card hold amount", amount: booking.depositHoldAmount };
  return null;
}
