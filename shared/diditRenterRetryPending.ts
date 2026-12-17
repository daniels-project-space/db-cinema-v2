export function diditRenterRetryPending(booking: {
  diditSessionId?: string | null;
  diditReviewClaim?: { sessionId: string; decision: string; outcomeUnknown?: boolean } | null;
}) {
  const claim = booking.diditReviewClaim;
  return !!booking.diditSessionId && claim?.sessionId === booking.diditSessionId &&
    claim.decision === "renter-resubmit" && claim.outcomeUnknown === true;
}

export const DIDIT_RETRY_STATUS_PENDING = "We’re checking whether Didit accepted your retry. You can check its status or message the team.";
