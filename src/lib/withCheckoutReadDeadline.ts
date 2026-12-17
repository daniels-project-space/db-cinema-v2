export const CHECKOUT_READ_TIMEOUT_MS = 20_000;

export class CheckoutDeadlineError extends Error {}

/** Bound the browser's wait without treating a timeout as a server rollback. */
export function withCheckoutReadDeadline<T>(refresh: Promise<T>, timeoutMessage = "Stock refresh timed out", timeoutMs = CHECKOUT_READ_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new CheckoutDeadlineError(timeoutMessage)), timeoutMs);
  });
  return Promise.race([refresh, deadline]).finally(() => clearTimeout(timer));
}
