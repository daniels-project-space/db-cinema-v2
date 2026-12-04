import { sharedStockTransportConfigured, type StockRequest } from "./sharedStockTransport";

export function swapAuthorityAvailable(): boolean {
  return process.env.SHARED_STOCK_AUTHORITY_READY === "enabled" &&
    process.env.SHARED_STOCK_BRIDGE_EXPERIMENTAL === "true" &&
    sharedStockTransportConfigured(process.env.RMV2_WEBHOOK_URL, process.env.SHARED_STOCK_WEBSITE_SECRET);
}

export function checkoutStockAuthorityAvailable(): boolean {
  return process.env.SHARED_STOCK_CHECKOUT_AUTHORITY_READY === "enabled" &&
    process.env.SHARED_STOCK_BRIDGE_EXPERIMENTAL === "true" &&
    sharedStockTransportConfigured(process.env.RMV2_WEBHOOK_URL, process.env.SHARED_STOCK_WEBSITE_SECRET);
}

export function isCheckoutStockRequest(request: StockRequest): boolean {
  switch (request.operation) {
    case "acquire":
      return request.args.requestId.startsWith("booking_");
    case "beginExecution":
    case "checkExecution":
      return request.args.id.startsWith("booking_") && request.args.executionKey.startsWith("booking_execution_");
    case "acquirePaidBooking":
    case "releaseBooking":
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
