export function rentalRefundBlocksNewOperation(refund: { status?: unknown; refundAmbiguity?: unknown; refundStatusConflict?: unknown }): boolean {
  return refund.status !== "succeeded" || !!refund.refundAmbiguity || refund.refundStatusConflict === true;
}
