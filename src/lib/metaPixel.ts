import { isAdminPath, readConsent } from "@/lib/analytics";

/**
 * Meta Pixel is off unless NEXT_PUBLIC_META_PIXEL_ID is a numeric Pixel ID.
 * When on, it loads only after analytics consent and never on admin pages.
 */
export function metaPixelId(raw: string | undefined) {
  const id = raw?.trim() || "";
  return /^\d{8,20}$/.test(id) ? id : "";
}

export const META_PIXEL_ID = metaPixelId(process.env.NEXT_PUBLIC_META_PIXEL_ID);
export const META_PURCHASE_PREFIX = "dbc_meta_purchase:";

export type MetaEventName = "PageView" | "Lead" | "Purchase";
export type MetaEventParams = { value?: number; currency?: "GBP"; content_name?: string };

type Fbq = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void;
  queue: unknown[];
  push?: Fbq;
  loaded: boolean;
  version: string;
};

declare global {
  interface Window {
    fbq?: Fbq;
    _fbq?: Fbq;
  }
}

function consented() {
  return readConsent() === "granted" && !isAdminPath(window.location.pathname || "");
}

/** Loads the pixel once after consent; a withdrawn consent revokes an already loaded pixel. */
export function ensureMetaPixel() {
  if (!META_PIXEL_ID || typeof window === "undefined" || typeof document === "undefined") return false;
  const allowed = consented();
  if (window.fbq) {
    window.fbq("consent", allowed ? "grant" : "revoke");
    return allowed;
  }
  if (!allowed) return false;
  const fbq = Object.assign(
    (...args: unknown[]) => { if (fbq.callMethod) fbq.callMethod(...args); else fbq.queue.push(args); },
    { queue: [] as unknown[], loaded: true, version: "2.0" },
  ) as Fbq;
  fbq.push = fbq;
  window.fbq = fbq;
  window._fbq ??= fbq;
  fbq("init", META_PIXEL_ID);
  const script = document.createElement("script");
  script.async = true;
  script.src = "https://connect.facebook.net/en_US/fbevents.js";
  document.head.appendChild(script);
  return true;
}

export function trackMetaEvent(name: MetaEventName, params?: MetaEventParams, eventId?: string) {
  if (!ensureMetaPixel()) return false;
  if (eventId) window.fbq!("track", name, params ?? {}, { eventID: eventId });
  else window.fbq!("track", name, params ?? {});
  return true;
}

export function trackMetaLead(form: string) {
  return trackMetaEvent("Lead", { content_name: form });
}

/** Sends Purchase once per booking, so reloads of the confirmation page do not count twice. */
export function trackMetaPurchase(input: { bookingId: string; value: number }) {
  if (!META_PIXEL_ID || !input.bookingId || !Number.isFinite(input.value) || input.value < 0) return false;
  const key = META_PURCHASE_PREFIX + input.bookingId;
  try {
    if (window.localStorage.getItem(key)) return false;
  } catch { /* Storage blocked: the eventID still lets Meta dedupe. */ }
  const value = Math.round((input.value + Number.EPSILON) * 100) / 100;
  if (!trackMetaEvent("Purchase", { value, currency: "GBP" }, `purchase:${input.bookingId}`)) return false;
  try { window.localStorage.setItem(key, "1"); } catch { /* See above. */ }
  return true;
}
