const PREFIX = "dbc-refund-attempt:";

export function readRefundAttemptMarker(bookingId: string): string | null {
  const value = localStorage.getItem(PREFIX + bookingId);
  if (value !== null && !/^[a-zA-Z0-9-]{16,80}$/.test(value)) throw Error("Refund recovery information needs review.");
  return value;
}

export async function withRefundAttemptLock<T>(bookingId: string, action: () => Promise<T>): Promise<T> {
  if (!navigator.locks) throw Error("Refund protection is unavailable in this browser. Use another browser or contact the team.");
  return navigator.locks.request(PREFIX + bookingId, { ifAvailable: true }, async lock => {
    if (!lock) throw Error("A refund is being reviewed in another tab. Check that tab before continuing.");
    return action();
  });
}

export function writeRefundAttemptMarker(bookingId: string, requestId: string): void {
  if (!/^[a-zA-Z0-9-]{16,80}$/.test(requestId) || readRefundAttemptMarker(bookingId) !== null) throw Error("A refund attempt already needs checking.");
  localStorage.setItem(PREFIX + bookingId, requestId);
  if (readRefundAttemptMarker(bookingId) !== requestId) throw Error("Refund recovery information could not be saved.");
}

export function clearRefundAttemptMarker(bookingId: string, requestId: string): void {
  if (readRefundAttemptMarker(bookingId) !== requestId) throw Error("Refund recovery information changed. Check the rental before continuing.");
  localStorage.removeItem(PREFIX + bookingId);
  if (readRefundAttemptMarker(bookingId) !== null) throw Error("Refund recovery information could not be cleared.");
}
