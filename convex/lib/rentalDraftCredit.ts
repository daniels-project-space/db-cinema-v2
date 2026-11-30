export function draftReplacementNeedsCreditReview(booking:any,addition:any) {
  return !!(addition?.draftReplacement && (addition.creditOptIn || addition.creditReservationId || (addition.creditAppliedPence ?? 0) !== 0 ||
    (booking?.creditApplied ?? 0) !== 0 || (booking?.membershipCreditApplied ?? 0) !== 0 ||
    (booking?.refundCreditApplied ?? 0) !== 0 || (booking?.earnedCreditApplied ?? 0) !== 0 ||
    booking?.creditAllocations?.length || booking?.checkoutLineCreditSources?.length ||
    booking?.checkoutLineFunding?.some((row:any)=>(row.accountCredit ?? 0) !== 0 || (row.membershipCredit ?? 0) !== 0)));
}

export function assertDraftReplacementCreditReady(booking:any,addition:any) {
  if(draftReplacementNeedsCreditReview(booking,addition))
    throw Error("This equipment update needs an account-credit review before a new payment link can be sent. Contact the team; your original checkout has not been changed by this attempt.");
}
