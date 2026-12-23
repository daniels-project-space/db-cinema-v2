/** Version for operator previews. It contains stock, dates, charges and workflow
 * state; identity documents and payment credentials never enter this value. */
export function rentalControlsSnapshot(
  booking: any,
  refunds: any[] = [],
): string {
  return JSON.stringify([
    String(booking._id),
    booking.status,
    booking.total,
    booking.depositAmount ?? 0,
    booking.securityPolicyVersion ?? null,
    booking.savedCardLimit ?? null,
    booking.depositKept ?? 0,
    !!booking.depositRefunded,
    (booking.depositReturnReceipts??[]).map((r:any)=>[r.paymentIntentId,r.stripeRefundId??null,r.status,r.attemptKey??null,r.attemptedAt]),
    booking.depositHoldAmount ?? null,
    booking.depositHoldStatus ?? null,
    ...(booking.depositHoldReturnReceipts?.length ? [{ capturedRefunds: booking.depositHoldReturnReceipts.map((r:any)=>[r.paymentIntentId,r.stripeRefundId??null,r.status,r.attemptKey??null,r.attemptedAt]) }] : []),
    booking.activeAdditionId ?? null,
    booking.activeDeliveryQuoteId ?? null,
    booking.activeExtensionId ?? null,
    booking.activePriceAdjustmentId ?? null,
    booking.activeItemSwapId ?? null,
    booking.activeExchangeProposalId ?? null,
    !!booking.cancellationDecision,
    !!booking.returnDecision,
    booking.pickupTime ?? null,
    booking.returnTime ?? null,
    ...((booking.discount ?? 0) > 0 ? [{ rentalDiscount: booking.discount }] : []),
    (booking.lineItems ?? []).map((line: any) => [
      String(line.listingId),
      line.qty,
      line.start,
      line.end,
      line.pickupTime ?? null,
      line.returnTime ?? null,
      line.lineTotal ?? null,
      ...(line.lineInstanceId === undefined ? [] : [line.lineInstanceId]),
      ...(line.physicalAllocation === undefined ? [] : [line.physicalAllocation]),
      ...(line.title === undefined && line.dailyRate === undefined ? [] : [{ title: line.title ?? null, dailyRate: line.dailyRate ?? null }]),
      ...(line.lateRateBasis === undefined && !line.checkoutAccessoryOffer && !(line.checkoutAccessoryOfferSaving > 0) ? [] : [{
        lateRateBasis: line.lateRateBasis ?? null,
        accessoryOffer: !!line.checkoutAccessoryOffer,
        accessorySaving: line.checkoutAccessoryOfferSaving ?? 0,
      }]),
    ]),
    ...(booking.accountId === undefined && booking.guestEmail === undefined ? [] : [{ accountId: booking.accountId ?? null, guestEmail: booking.guestEmail ?? null }]),
    refunds
      .map((refund) => [
        String(refund._id),
        refund.status,
        refund.amountPence ?? null,
        refund.lineAllocation ? [refund.lineAllocation.lineIndex, String(refund.lineAllocation.listingId), refund.lineAllocation.start, refund.lineAllocation.end, refund.lineAllocation.qty, refund.lineAllocation.paymentIntentId, refund.lineAllocation.amountPence] : null,
        ...((refund.parts?.length || refund.refundAmbiguity || refund.refundStatusConflict || refund.retryHistory?.length) ? [{
          parts: (refund.parts ?? []).map((part: any) => [part.paymentIntentId, part.stripeRefundId, part.amountPence, part.status, part.attemptKey ?? null])
            .sort((a: any[], b: any[]) => String(a[0]).localeCompare(String(b[0]))),
          ambiguity: refund.refundAmbiguity ?? null,
          statusConflict: !!refund.refundStatusConflict,
          retry: (refund.retryHistory ?? []).map((row: any) => [row.requestId, row.startedAt]),
        }] : []),
      ])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  ]);
}
export function assertUnambiguousLineSelection(lines: any[], indexes: number[]): void {
  const key = (line: any) => JSON.stringify([line.listingId, line.title, line.qty, line.start, line.end,
    line.lineTotal, line.dailyRate ?? null, line.pickupTime ?? null, line.returnTime ?? null,
    line.lineInstanceId ?? null, line.physicalAllocation ?? null]);
  const selected = new Set(indexes);
  for (const index of indexes) {
    const identity = key(lines[index]);
    if (lines.some((line, other) => key(line) === identity && !selected.has(other)))
      throw Error("These identical kit lines cannot be distinguished safely. Select all matching lines or ask the team for help.");
  }
}
