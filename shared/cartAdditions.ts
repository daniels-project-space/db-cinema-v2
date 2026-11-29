import { dateOnlyCartEntry } from "./cartEntry";
import { CHECKOUT_ACCESSORY_OFFER } from "./checkoutAccessoryOffer";
import { uniqueCheckoutTimeKey } from "./checkoutTimeSelection";

type Line = { listingId: string; start: string; end: string; days: number; offerType?: string; pickupTime?: string; returnTime?: string };
export function planCartAdditions<T extends Line>(current: (T & { key: string })[], incoming: T[]): { ok: true; lines: (T & { key: string })[] } | { ok: false; reason: "empty" | "limit" | "duplicate" } {
  if (!incoming.length) return { ok: false, reason: "empty" };
  if (current.length + incoming.length > 100) return { ok: false, reason: "limit" };
  const keys = new Set(current.map(line => line.key));
  const lines: (T & { key: string })[] = [];
  for (const item of incoming) {
    const line = (item.offerType === CHECKOUT_ACCESSORY_OFFER ? item : dateOnlyCartEntry(item)) as T;
    const matches = (other: Line) => line.listingId === other.listingId && line.start === other.start && line.end === other.end && line.offerType === other.offerType && line.pickupTime === other.pickupTime && line.returnTime === other.returnTime;
    if (current.some(matches) || lines.some(matches)) return { ok: false, reason: "duplicate" };
    const key = uniqueCheckoutTimeKey(`${line.listingId}|${line.start}|${line.days}|${line.offerType ?? ""}|${line.pickupTime ?? ""}|${line.returnTime ?? ""}`, keys);
    keys.add(key);
    lines.push({ ...line, key });
  }
  return { ok: true, lines };
}
