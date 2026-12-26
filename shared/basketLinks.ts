import { kitLinkLines, type KitLinkLine } from "./gafferKitLink";

/** Saveable basket/quote links (`/cart/quote/<key>`) and the account funnel that keeps them. */
export const BASKET_SHARE_KEY_RE = /^[A-Za-z0-9_-]{43}$/;
export const BASKET_SITE_ORIGIN = "https://dbcinemarentals.com";

export function basketQuoteUrl(shareKey: string, origin = BASKET_SITE_ORIGIN): string {
  if (!BASKET_SHARE_KEY_RE.test(shareKey)) throw new Error("This rental kit link is invalid.");
  return `${new URL(origin).origin}/cart/quote/${shareKey}`;
}

/** The share key of a basket link this site issued; null for any other URL or path. */
export function parseBasketQuoteUrl(value: unknown, origin = BASKET_SITE_ORIGIN): string | null {
  if (typeof value !== "string" || value.length > 300) return null;
  let url: URL;
  try { url = new URL(value, origin); } catch { return null; }
  if (url.origin !== new URL(origin).origin || url.search || url.hash) return null;
  return /^\/cart\/quote\/([A-Za-z0-9_-]{43})$/.exec(url.pathname)?.[1] ?? null;
}

/** Undated basket lines from the live-checked cards an email shows: sold-out and unlinked rows are dropped, duplicates merged. */
export function undatedBasketLines(cards: unknown): KitLinkLine[] {
  const rows: any[] = Array.isArray(cards) ? cards : [];
  return kitLinkLines(rows
    .map(card => card?.item)
    .filter(item => item && item.listingId != null && String(item.listingId) && !(Number.isSafeInteger(item.availableUnits) && item.availableUnits === 0))
    .map(item => ({ listingId: String(item.listingId), qty: 1 })));
}

export type AccountFunnelMode = "signup" | "signin";

/** Create-account / sign-in deep link that returns the renter to this basket afterwards. */
export function accountFunnelUrl(shareKey: string | null | undefined, mode: AccountFunnelMode = "signup", origin = BASKET_SITE_ORIGIN): string {
  const params = new URLSearchParams({ mode, next: "cart" });
  if (shareKey && BASKET_SHARE_KEY_RE.test(shareKey)) params.set("quote", shareKey);
  return `${new URL(origin).origin}/account?${params}`;
}

/** Fixed same-site destinations only (`/cart/quote/<key>` or `/cart`), so the funnel can never become an open redirect. */
export function accountFunnelTarget(search: string): { mode?: AccountFunnelMode; returnTo?: string } {
  const params = new URLSearchParams(search);
  const rawMode = params.get("mode");
  const mode = rawMode === "signup" || rawMode === "signin" ? rawMode : undefined;
  if (params.get("next") !== "cart") return mode ? { mode } : {};
  const quote = params.get("quote");
  return { ...(mode ? { mode } : {}), returnTo: quote && BASKET_SHARE_KEY_RE.test(quote) ? `/cart/quote/${quote}` : "/cart" };
}

/** A stored post-sign-in destination is honoured only if it is one of the funnel's own destinations. */
export function safeFunnelReturn(value: unknown): string | null {
  return value === "/cart" || (typeof value === "string" && /^\/cart\/quote\/[A-Za-z0-9_-]{43}$/.test(value)) ? value : null;
}

export function accountFunnelLine(url: string): string {
  return new URL(url).searchParams.get("mode") === "signin"
    ? `Already with us? [Sign in](${url}) and this basket is waiting for you.`
    : `New here? [Create your account](${url}) and this basket comes with you. Or just check out as a guest, no account needed.`;
}

/** An undated basket line carries neither dates nor times; the renter picks them in /cart. */
export function undatedCartLine(line: { start?: unknown; end?: unknown; pickupTime?: unknown; returnTime?: unknown }): boolean {
  return line.start === undefined && line.end === undefined && line.pickupTime === undefined && line.returnTime === undefined;
}
