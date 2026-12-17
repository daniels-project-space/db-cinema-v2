import { createHmac, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";

export const cloudflareIngressHeader = "x-dbc-cloudflare-ingress";
export const cloudflarePublicHostHeader = "x-dbc-public-host";
export const cloudflareIngressMode = "cloudflare-worker-v1";
const proofLifetimeMs = 30_000;

/** Host bound into the ingress proof. Convex rewrites Host to *.convex.site, so the signed public host travels in x-dbc-public-host. */
export function cloudflareRequestHost(request: Request): string {
  const host = (request.headers.get("host") ?? "").trim();
  if (host.toLowerCase().endsWith(".convex.site")) return (request.headers.get(cloudflarePublicHostHeader) ?? "").trim().toLowerCase();
  return host.toLowerCase();
}

function signature(request: Request, ip: string, issuedAt: number, secret: string): string {
  const url = new URL(request.url);
  // OpenNext can rewrite equivalent query encodings (for example %20 to +).
  // Canonicalize without sorting: duplicate keys and their order remain bound.
  const query = url.searchParams.toString();
  const target = url.pathname + (query ? `?${query}` : "");
  return createHmac("sha256", secret)
    .update(["dbc-cloudflare-ingress-v1", String(issuedAt), ip, request.method, cloudflareRequestHost(request), target].join("\n"))
    .digest("hex");
}

/** Called only by the Worker entry point after Cloudflare supplies the client IP. */
export function makeCloudflareIngressProof(request: Request, ip: string, secret: string, issuedAt = Date.now()): string | null {
  if (secret.length < 32 || !isIP(ip) || !request.headers.get("host") || !Number.isSafeInteger(issuedAt)) return null;
  return `${issuedAt}|${ip}|${signature(request, ip, issuedAt, secret)}`;
}

/** Never trusts a visitor-provided IP or a proof from a different deployment. */
export function verifiedCloudflareClientIp(request: Request, now = Date.now()): string | null {
  if (process.env.DBC_CF_RUNTIME !== "1" || process.env.DBC_CF_TRUSTED_INGRESS !== cloudflareIngressMode) return null;
  const secret = process.env.DBC_CF_INGRESS_SECRET ?? "";
  const parts = (request.headers.get(cloudflareIngressHeader) ?? "").split("|");
  if (secret.length < 32 || !request.headers.get("host") || parts.length !== 3 || !/^\d{13}$/.test(parts[0]) || !isIP(parts[1]) || !/^[a-f0-9]{64}$/.test(parts[2])) return null;
  const issuedAt = Number(parts[0]);
  if (!Number.isSafeInteger(now) || Math.abs(now - issuedAt) > proofLifetimeMs) return null;
  const expected = Buffer.from(signature(request, parts[1], issuedAt, secret), "hex");
  const supplied = Buffer.from(parts[2], "hex");
  return expected.length === supplied.length && timingSafeEqual(expected, supplied) ? parts[1] : null;
}

/** Recover the public origin without trusting visitor-supplied forwarding headers. */
export function publicRequestOrigin(request: Request): string | null {
  if (process.env.DBC_CF_RUNTIME !== "1" && process.env.DBC_CF_TRUSTED_INGRESS !== cloudflareIngressMode) {
    try { return new URL(request.url).origin; } catch { return null; }
  }
  if (!verifiedCloudflareClientIp(request)) return null;
  try {
    const app = new URL(process.env.APP_URL ?? "");
    if (app.protocol !== "https:" || app.username || app.password || app.search || app.hash || app.pathname !== "/") return null;
    const allowed = new Set([app.host.toLowerCase()]);
    // Both existing public aliases may reach the Worker. Never accept another domain.
    if (!isIP(app.hostname.replace(/^\[|\]$/g, "")) && app.hostname !== "localhost") {
      const alternate = new URL(app.origin);
      alternate.hostname = app.hostname.startsWith("www.") ? app.hostname.slice(4) : `www.${app.hostname}`;
      allowed.add(alternate.host.toLowerCase());
    }
    const host = cloudflareRequestHost(request);
    return host && allowed.has(host) ? `https://${host}` : null;
  } catch { return null; }
}
