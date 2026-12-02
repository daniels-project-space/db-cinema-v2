export function checkoutQuoteError(error: unknown, fallback: string): string {
  if (typeof error === "object" && error !== null && "data" in error) {
    const data = error.data;
    if (typeof data === "object" && data !== null && "code" in data && data.code === "PICKUP_TIME_PASSED") {
      return "The pickup time has passed. Choose a future date or time.";
    }
  }
  return error instanceof Error ? error.message : fallback;
}
