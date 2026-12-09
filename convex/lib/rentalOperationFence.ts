export function assertDateStockTransferResolved(booking: { activeDateStockTransferId?: unknown }) {
  if (booking.activeDateStockTransferId) throw Error("The date change is still syncing stock. Review the date change before continuing.");
}

export function hasBlockingRentalOperation(
  booking: any,
  options: {
    allowReturned?: boolean;
    ownSwapId?: unknown;
    ownDeliveryId?: unknown;
    ownExtensionId?: unknown;
    ownPriceAdjustmentId?: unknown;
    ownActiveExchangeId?: unknown;
    ownDateStockTransferId?: unknown;
  } = {},
): boolean {
  return !!(booking?.cancellationDecision || booking?.returnDecision && !options.allowReturned ||
    booking?.activeAdditionId || booking?.activeDeliveryQuoteId && booking.activeDeliveryQuoteId !== options.ownDeliveryId ||
    booking?.activeExtensionId && booking.activeExtensionId !== options.ownExtensionId ||
    booking?.activePriceAdjustmentId && booking.activePriceAdjustmentId !== options.ownPriceAdjustmentId || booking?.activeItemSwapId && booking.activeItemSwapId !== options.ownSwapId ||
    booking?.activeExchangeProposalId && booking.activeExchangeProposalId !== options.ownActiveExchangeId ||
    booking?.activeDateStockTransferId && booking.activeDateStockTransferId !== options.ownDateStockTransferId);
}
