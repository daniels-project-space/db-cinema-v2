import { storedBookingAllocation } from "./bookingComponentAllocation";
import { assertSignedSubstitutionEvidence, readAgreementSnapshot } from "../../shared/rentalAgreement";

export async function assertComponentReplacementExtensionPricing(ctx: any, booking: any, selectedIndexes?: number[]) {
  assertSignedSubstitutionEvidence(booking?.lineItems, readAgreementSnapshot(booking?.agreementSnapshot), booking?.retiredLineInstanceIds);
  for (const [index, line] of (booking?.lineItems ?? []).entries()) {
    const allocation = await storedBookingAllocation(ctx, line, booking._id);
    if ((!selectedIndexes || selectedIndexes.includes(index)) && allocation && !allocation.extensionAdjustmentPence)
      throw Error("This kit extension needs a team quote because its substituted component has no approved extension rate.");
  }
}
