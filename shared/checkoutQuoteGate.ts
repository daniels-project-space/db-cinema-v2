export const RENTAL_CHECKOUT_PAUSED_MESSAGE = "Checkout is temporarily paused because we can’t confirm equipment availability. Your basket is saved and unchanged.";
export const CHECKOUT_QUOTE_PROOF_LIFETIME_MS = 15 * 60 * 1000;

export async function quoteWhileRentalCheckoutEnabled<T>(
  enabled: boolean | undefined,
  quote: () => Promise<T>,
): Promise<T> {
  if (enabled !== true) {
    const error = new Error(RENTAL_CHECKOUT_PAUSED_MESSAGE);
    Object.assign(error, { data: { code: "CHECKOUT_PAUSED" } });
    throw error;
  }
  return quote();
}
