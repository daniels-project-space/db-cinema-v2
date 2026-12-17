export const ACCOUNT_SESSION_STORAGE_KEY = "dbc_acct";

export function checkoutAccountSessionIsCurrent(token: string | null) {
  try {
    return window.localStorage.getItem(ACCOUNT_SESSION_STORAGE_KEY) === token;
  } catch {
    return false;
  }
}
