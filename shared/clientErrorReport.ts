/** Client crash reports: scrubbed on the device and again on the server, so no
 *  emails, phone numbers, tokens or query strings are ever stored. */
export const CLIENT_ERROR_SOURCES = ["route", "global", "widget", "window", "unhandledrejection"] as const;
export type ClientErrorSource = (typeof CLIENT_ERROR_SOURCES)[number];

export const CLIENT_ERROR_LIMITS = { route: 120, message: 300, stack: 1200, userAgent: 160, digest: 64 } as const;

export function isClientErrorSource(value: unknown): value is ClientErrorSource {
  return typeof value === "string" && (CLIENT_ERROR_SOURCES as readonly string[]).includes(value);
}

// Long hyphenated lowercase words are gear slugs, not secrets.
const readableSlug = (run: string) => /^[a-z0-9]+(?:-[a-z0-9]+)+$/.test(run) && run.split("-").every(part => part.length <= 16);

export function scrubClientErrorText(text: unknown, max: number): string {
  if (typeof text !== "string") return "";
  return text
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[email]")
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, "[jwt]")
    .replace(/\b(?:sk|pk|rk|whsec|cs|pi|seti|evt|cus|ch)_[A-Za-z0-9_]{6,}/g, "[stripe-id]")
    .replace(/[A-Za-z0-9_-]{32,}/g, run => readableSlug(run) ? run : "[token]")
    .replace(/\+?\d[\d\s().-]{7,}\d/g, "[number]")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ")
    .trim()
    .slice(0, max);
}

/** Pathname only; long ID-like segments collapse to :id. */
export function clientErrorRoute(path: unknown): string {
  if (typeof path !== "string") return "/";
  const pathname = path.split(/[?#]/)[0] || "/";
  const route = pathname.split("/").map(part => /^[A-Za-z0-9_]{20,}$/.test(part) || /^\d{6,}$/.test(part) ? ":id" : part).join("/");
  return scrubClientErrorText(route.startsWith("/") ? route : "/" + route, CLIENT_ERROR_LIMITS.route) || "/";
}

/** Stable FNV-1a hash so repeats of one crash share a row. */
export function clientErrorFingerprint(source: string, route: string, message: string): string {
  let hash = 0x811c9dc5;
  for (const char of source + "|" + route + "|" + message) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}
