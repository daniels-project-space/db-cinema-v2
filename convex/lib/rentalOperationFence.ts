export function hasBlockingRentalOperation(
  booking: any,
  options: { allowReturned?: boolean; ownSwapId?: unknown; ownDeliveryId?: unknown; ownExtensionId?: unknown; ownPriceAdjustmentId?: unknown; ownActiveExchangeId?: unknown } = {},
): boolean {
  return !!(booking?.cancellationDecision || booking?.returnDecision && !options.allowReturned ||
    booking?.activeAdditionId || booking?.activeDeliveryQuoteId && booking.activeDeliveryQuoteId !== options.ownDeliveryId ||
    booking?.activeExtensionId && booking.activeExtensionId !== options.ownExtensionId ||
    booking?.activePriceAdjustmentId && booking.activePriceAdjustmentId !== options.ownPriceAdjustmentId || booking?.activeItemSwapId && booking.activeItemSwapId !== options.ownSwapId ||
    booking?.activeExchangeProposalId && booking.activeExchangeProposalId !== options.ownActiveExchangeId);
}
