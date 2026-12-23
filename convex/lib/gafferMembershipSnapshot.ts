import { buildGafferMembershipContext } from "../../shared/gafferBookingContext";
import { membershipActiveNow, membershipTierFor } from "../../shared/membership";
import { checkoutBenefitAccount, membershipRentalBenefitAccount } from "./rentalBenefitAccount";

/** Recalculate entitlements from the same account and clean-rental evidence
 * used at checkout. An unavailable Encore calculation must not invent a tier. */
export async function gafferMembershipSnapshot(ctx: any, account: any, includeEncore = false) {
  const benefitAccount = includeEncore
    ? await checkoutBenefitAccount(ctx, account)
    : await membershipRentalBenefitAccount(ctx, account);
  return buildGafferMembershipContext({
    ...benefitAccount,
    membershipActive: membershipActiveNow(account),
    membershipTier: membershipTierFor(account),
    loyaltyEligible: benefitAccount?.loyaltyEligible,
    loyaltyLevel: benefitAccount?.loyaltyLevel,
    loyaltyPercent: benefitAccount?.loyaltyPercent,
    loyaltyCompleted: benefitAccount?.loyaltyCompleted,
    loyaltyAdminAssigned: benefitAccount?.loyaltyAdminAssigned,
  });
}
