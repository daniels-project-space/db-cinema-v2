const PREFIX = "dbc-item-credit-attempt:";
export type ItemCreditMarker = { requestId: string; accountId: string; revision: number };

function valid(value: unknown): value is ItemCreditMarker {
  if (!value || typeof value !== "object") return false;
  const marker = value as ItemCreditMarker;
  return /^[a-zA-Z0-9-]{16,80}$/.test(marker.requestId) &&
    typeof marker.accountId === "string" && !!marker.accountId &&
    Number.isSafeInteger(marker.revision) && marker.revision >= 0;
}

export function readItemCreditMarker(bookingId: string): ItemCreditMarker | null {
  const raw = localStorage.getItem(PREFIX + bookingId);
  if (raw === null) return null;
  const value: unknown = JSON.parse(raw);
  if (!valid(value)) throw Error("Item credit recovery information needs review.");
  return value;
}

export function writeItemCreditMarker(bookingId: string, marker: ItemCreditMarker): void {
  if (!valid(marker) || readItemCreditMarker(bookingId)) throw Error("An item credit already needs checking.");
  localStorage.setItem(PREFIX + bookingId, JSON.stringify(marker));
  if (JSON.stringify(readItemCreditMarker(bookingId)) !== JSON.stringify(marker)) throw Error("Item credit recovery information could not be saved.");
}

export function clearItemCreditMarker(bookingId: string, requestId: string): void {
  if (readItemCreditMarker(bookingId)?.requestId !== requestId) throw Error("Item credit recovery information changed.");
  localStorage.removeItem(PREFIX + bookingId);
  if (readItemCreditMarker(bookingId)) throw Error("Item credit recovery information could not be cleared.");
}
