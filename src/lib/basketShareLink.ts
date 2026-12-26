import { dayMs } from "./dates";

type ShareableItem = { listingId: string; start: string; end: string; pickupTime?: string; returnTime?: string };
export type ShareLinkLine = { listingId: string; qty?: number; start: number; end: number; pickupTime?: string; returnTime?: string };

/** One saved-cart line per listing. Copies of a listing must share dates and times to fit one link. */
export function shareLinkLines(items: ShareableItem[]): ShareLinkLine[] | null {
  const lines = new Map<string, ShareLinkLine>();
  for (const item of items) {
    const line: ShareLinkLine = {
      listingId: item.listingId,
      start: dayMs(item.start),
      end: dayMs(item.end),
      ...(item.pickupTime && item.returnTime ? { pickupTime: item.pickupTime, returnTime: item.returnTime } : {}),
    };
    if (!line.start || !line.end) return null;
    const existing = lines.get(item.listingId);
    if (!existing) { lines.set(item.listingId, line); continue; }
    if (existing.start !== line.start || existing.end !== line.end || existing.pickupTime !== line.pickupTime || existing.returnTime !== line.returnTime) return null;
    existing.qty = (existing.qty ?? 1) + 1;
  }
  return lines.size ? [...lines.values()] : null;
}

/** 256-bit, URL-safe key matching the /cart/quote/<shareKey> format. */
export function newBasketShareKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
