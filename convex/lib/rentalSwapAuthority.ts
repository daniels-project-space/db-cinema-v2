import { sharedStockTransportConfigured, type StockRequest } from "./sharedStockTransport";

export function swapAuthorityAvailable(): boolean {
  return process.env.SHARED_STOCK_AUTHORITY_READY === "enabled" &&
    process.env.SHARED_STOCK_BRIDGE_EXPERIMENTAL === "true" &&
    sharedStockTransportConfigured(process.env.RMV2_WEBHOOK_URL, process.env.SHARED_STOCK_WEBSITE_SECRET);
}

export function checkoutStockAuthorityAvailable(): boolean {
  return process.env.SHARED_STOCK_CHECKOUT_AUTHORITY_READY === "enabled" &&
    process.env.SHARED_STOCK_BRIDGE_EXPERIMENTAL === "true" &&
    process.env.RMV2_OUTBOUND_ENABLED !== "false" &&
    sharedStockTransportConfigured(process.env.RMV2_WEBHOOK_URL, process.env.SHARED_STOCK_WEBSITE_SECRET);
}

export function isCheckoutStockRequest(request: StockRequest): boolean {
  switch (request.operation) {
    case "acquire":
      return typeof request.args.bookingId === "string" && request.args.bookingId.trim().length > 0 &&
        request.args.requestId === `booking_${request.args.bookingId}`;
    case "beginExecution":
    case "checkExecution":
      return request.args.id.startsWith("booking_") && request.args.id.length > "booking_".length &&
        request.args.executionKey === `booking_execution_${request.args.id.slice("booking_".length)}`;
    case "acquirePaidBooking":
    case "reserveBooking":
    case "bindBookingReservation":
    case "releaseBookingReservation":
    case "releaseBooking":
    case "inspectNoHandoverAllocation":
    case "releaseNoHandoverAllocation":
      return true;
    default:
      return false;
  }
}

export function rentalItemSwapFeatureReady(): boolean {
  return process.env.RENTAL_ITEM_SWAP_ENABLED === "true" &&
    process.env.RMV2_OUTBOUND_ENABLED !== "false" &&
    swapAuthorityAvailable();
}
export function assertSwapAuthorityAvailable(): void {
  if (!swapAuthorityAvailable()) throw Error("Equipment swaps are temporarily unavailable while stock coordination is offline.");
}
