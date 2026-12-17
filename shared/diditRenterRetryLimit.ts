const RETRY_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_RETRY_ATTEMPTS = 3;

export function activeRenterRetryWindow(windowAt: number | null | undefined, now: number): windowAt is number {
  return typeof windowAt === "number" && windowAt > 0 && now - windowAt < RETRY_WINDOW_MS;
}

export function diditRenterRetryLimitUntil(booking: {
  diditRetryWindowAt?: number | null;
  diditRetryAttempts?: number | null;
}, now = Date.now()) {
  return activeRenterRetryWindow(booking.diditRetryWindowAt, now) &&
    (booking.diditRetryAttempts ?? 0) >= MAX_RETRY_ATTEMPTS ? booking.diditRetryWindowAt + RETRY_WINDOW_MS : null;
}
export const DIDIT_RETRY_LIMIT_MESSAGE = "There are no more online retries available right now. Contact the team in this rental’s chat for help.";
