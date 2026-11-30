export function rentalAdditionResultMessage(result: { applied?: boolean; awaitingAcceptance?: boolean; url?: string }): string {
  if (result.applied) return "Item added to the rental.";
  if (result.awaitingAcceptance) return "Waiting for the renter to accept the updated security terms.";
  if (result.url) return "Payment link is ready for the renter.";
  return "The item addition is not complete. Check its status before continuing.";
}
