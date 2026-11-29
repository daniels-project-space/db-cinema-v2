export function noHandoverClosureBlocksRentalTransition(booking: { noHandoverClosureFence?: unknown } | null | undefined): boolean {
  return booking?.noHandoverClosureFence != null;
}

export function assertNoHandoverClosureAllowsRentalTransition(booking: { noHandoverClosureFence?: unknown } | null | undefined): void {
  if (noHandoverClosureBlocksRentalTransition(booking)) throw Error("This rental is closed without handover. Review it before changing its verification or pickup.");
}
