/** Renter "send me a link / rebook" intent and safe cart lines for a ready-to-book kit link. */
export function renterKitLinkIntent(text: unknown): "rebook" | "link" | null {
  if (typeof text !== "string" || text.length > 600) return null;
  if (/\b(?:what if|suppose|hypothetically|don't|do not|dont|no longer)\b/i.test(text)) return null;
  if (/\b(?:re-?book|book (?:it |this |that |the same (?:kit |gear |items? )?)?again|same (?:kit|gear|items?|order) again|make (?:a )?new (?:one|oen|booking|order)|new booking|book (?:a |the )?new one)\b/i.test(text)) return "rebook";
  if (/\b(?:send|give|share|make|create|build)\b[^.?!]{0,40}\b(?:link|cart|basket)\b|\b(?:ready[- ]to[- ]book|booking|checkout|cart|kit|basket)\s+link\b/i.test(text)) return "link";
  return null;
}

export type KitLinkLine = { listingId: string; qty?: number; start?: number; end?: number; pickupTime?: string; returnTime?: string };

/** Merge duplicates and clamp to the shared-cart rules (1-10 per listing, <=100 lines). */
export function kitLinkLines(items: { listingId?: unknown; qty?: unknown }[] | null | undefined, window?: { start?: unknown; end?: unknown; pickupTime?: unknown; returnTime?: unknown } | null): KitLinkLine[] {
  const merged = new Map<string, number>();
  for (const item of items ?? []) {
    if (typeof item?.listingId !== "string" || !item.listingId) continue;
    const qty = Number.isSafeInteger(item.qty) && (item.qty as number) > 0 ? (item.qty as number) : 1;
    merged.set(item.listingId, Math.min(10, (merged.get(item.listingId) ?? 0) + qty));
  }
  const time = (value: unknown) => typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : undefined;
  const dated = window && typeof window.start === "number" && typeof window.end === "number" && Number.isFinite(window.start) && Number.isFinite(window.end) && window.end >= window.start;
  const pickupTime = dated ? time(window!.pickupTime) : undefined;
  const returnTime = dated ? time(window!.returnTime) : undefined;
  const timed = !!pickupTime && !!returnTime;
  return [...merged].slice(0, 100).map(([listingId, qty]) => ({
    listingId,
    ...(qty > 1 ? { qty } : {}),
    ...(dated ? { start: window!.start as number, end: window!.end as number } : {}),
    ...(timed ? { pickupTime, returnTime } : {}),
  }));
}

export function kitLinkReply(url: string, kind: "rebook" | "link", dated: boolean, titles: string[]): string {
  const list = titles.slice(0, 6).join(", ");
  return `${kind === "rebook" ? "Here is a ready-to-book link with the same kit" : "Here is your ready-to-book kit link"}${list ? ` (${list})` : ""}: ${url} . ${dated ? "It opens your cart with those dates; checkout re-checks live stock and shows the total before you pay." : "Choose your dates in the cart; it checks live stock and shows the total before you pay."} The link lasts 7 days and nothing is reserved until checkout is complete.`;
}
