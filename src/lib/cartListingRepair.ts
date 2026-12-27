/** How long the basket waits for the server listing check before trusting checkout's own guards. */
export const CART_LISTING_CHECK_TIMEOUT_MS = 1500;

export function cartRemovalMessage(count: number): string {
  return count === 1
    ? "Removed 1 unavailable item from your basket. It is no longer offered."
    : `Removed ${count} unavailable items from your basket. They are no longer offered.`;
}
