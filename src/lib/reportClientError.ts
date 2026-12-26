import { CLIENT_ERROR_LIMITS, clientErrorRoute, scrubClientErrorText, type ClientErrorSource } from "../../shared/clientErrorReport";

const MAX_REPORTS_PER_PAGE = 8;
const sent = new Set<string>();

function errorParts(error: unknown) {
  if (error instanceof Error) return { message: error.message || error.name, stack: error.stack };
  if (typeof error === "string") return { message: error, stack: undefined };
  try { return { message: JSON.stringify(error) ?? String(error), stack: undefined }; }
  catch { return { message: String(error), stack: undefined }; }
}

/** Fire-and-forget crash report over Convex's HTTP API, so it also works from
 *  global-error.tsx where no Convex provider is mounted. Never throws. */
export function reportClientError(source: ClientErrorSource, error: unknown, extra?: { digest?: string; label?: string }) {
  try {
    const url = process.env.NEXT_PUBLIC_CONVEX_URL;
    if (typeof window === "undefined" || !url || sent.size >= MAX_REPORTS_PER_PAGE) return;
    const parts = errorParts(error);
    const message = scrubClientErrorText((extra?.label ? `[${extra.label}] ` : "") + parts.message, CLIENT_ERROR_LIMITS.message);
    const route = clientErrorRoute(window.location.pathname);
    const key = `${source}|${route}|${message}`;
    if (!message || sent.has(key)) return;
    sent.add(key);
    const args = {
      source, route, message,
      ...(parts.stack ? { stack: scrubClientErrorText(parts.stack, CLIENT_ERROR_LIMITS.stack) } : {}),
      userAgent: scrubClientErrorText(navigator.userAgent, CLIENT_ERROR_LIMITS.userAgent),
      ...(extra?.digest ? { digest: scrubClientErrorText(extra.digest, CLIENT_ERROR_LIMITS.digest) } : {}),
    };
    void fetch(`${url.replace(/\/$/, "")}/api/mutation`, {
      method: "POST", keepalive: true, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: "clientErrors:report", args, format: "json" }),
    }).catch(() => {});
  } catch {
    // Reporting must never become a second crash.
  }
}
