import { CHECKOUT_RECOVERY_BODY_LIMIT } from "../../../../../shared/siteRequestBodyLimits";
import { isIP } from "node:net";
import { randomBytes } from "node:crypto";
import { ConvexHttpClient } from "convex/browser";
import { api } from "@cvx/_generated/api";
import type { Id } from "@cvx/_generated/dataModel";
import { CHECKOUT_RECOVERY_MAX_LINES, checkoutRecoveryIpDigest, signCheckoutRecoveryIngress, type CheckoutRecoveryIngressPayload } from "../../../../../shared/checkoutRecoveryIngress";
import { cloudflareIngressMode, cloudflareRequestHost, verifiedCloudflareClientIp } from "@/lib/cloudflareIngressProof";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = CHECKOUT_RECOVERY_BODY_LIMIT;
const responseHeaders = { "Cache-Control": "no-store, max-age=0", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };
function unavailable() { return Response.json({ accepted: false }, { status: 503, headers: responseHeaders }); }

async function readBody(request: Request): Promise<unknown | null> {
  const contentLength = request.headers.get("content-length");
  if (contentLength && (!/^\d+$/.test(contentLength) || Number(contentLength) > MAX_BODY_BYTES)) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    total += part.value.byteLength;
    if (total > MAX_BODY_BYTES) { await reader.cancel(); return null; }
    chunks.push(part.value);
  }
  try {
    const bytes = new Uint8Array(total); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch { return null; }
}

function payloadShape(input: unknown): CheckoutRecoveryIngressPayload | null {
  if (!input || typeof input !== "object") return null;
  const value = input as Record<string, unknown>;
  if (typeof value.email !== "string" || value.email.length > 254 || typeof value.sessionId !== "string" || value.sessionId.length > 64 || typeof value.emailFollowupConsent !== "boolean" || !Array.isArray(value.lines) || value.lines.length > CHECKOUT_RECOVERY_MAX_LINES) return null;
  const { operation, consentVersion, basketVersion } = value;
  if (operation !== undefined && operation !== "enable" && operation !== "refresh" && operation !== "disable") return null;
  if (operation && (operation === "disable") === value.emailFollowupConsent) return null;
  if (consentVersion !== undefined && (typeof consentVersion !== "string" || consentVersion.length > 256)) return null;
  if (basketVersion !== undefined && (typeof basketVersion !== "string" || basketVersion.length > 256)) return null;
  if ((operation === "enable" || operation === "refresh") && !consentVersion) return null;
  if (operation === "refresh" && !basketVersion) return null;
  const lines: CheckoutRecoveryIngressPayload["lines"] = [];
  for (const item of value.lines) {
    if (!item || typeof item !== "object") return null;
    const line = item as Record<string, unknown>;
    if (typeof line.listingId !== "string" || line.listingId.length > 128 || typeof line.qty !== "number" || !Number.isSafeInteger(line.qty) || line.qty < 1 || line.qty > 25 || typeof line.start !== "number" || !Number.isSafeInteger(line.start) || typeof line.end !== "number" || !Number.isSafeInteger(line.end) || (line.pickupTime !== undefined && (typeof line.pickupTime !== "string" || line.pickupTime.length > 16)) || (line.returnTime !== undefined && (typeof line.returnTime !== "string" || line.returnTime.length > 16)) || (line.offerType !== undefined && line.offerType !== "checkout-accessory-v1")) return null;
    lines.push({ listingId: line.listingId, qty: line.qty, start: line.start, end: line.end, ...(typeof line.pickupTime === "string" ? { pickupTime: line.pickupTime } : {}), ...(typeof line.returnTime === "string" ? { returnTime: line.returnTime } : {}), ...(line.offerType === "checkout-accessory-v1" ? { offerType: line.offerType } : {}) });
  }
  return {
    email: value.email.trim().toLowerCase(), sessionId: value.sessionId.trim(), emailFollowupConsent: value.emailFollowupConsent, lines,
    ...(operation && { operation }), ...(consentVersion && { consentVersion }), ...(basketVersion && { basketVersion }),
  };
}

function trustedDeploymentRequest(request: Request, appUrl: string) {
  let app: URL, requestUrl: URL;
  try { app = new URL(appUrl); requestUrl = new URL(request.url); } catch { return null; }
  const deploymentUrl = request.headers.get("x-vercel-deployment-url") ?? "";
  const vercelRequestId = request.headers.get("x-vercel-id") ?? "";
  const directVercel = process.env.DBC_CF_RUNTIME !== "1" && process.env.DBC_CF_TRUSTED_INGRESS !== cloudflareIngressMode && process.env.VERCEL === "1" && process.env.VERCEL_ENV === "production" && process.env.CHECKOUT_RECOVERY_TRUSTED_INGRESS === "vercel-direct";
  const vercelProof = directVercel && /^[a-z0-9.-]+\.vercel\.app$/i.test(deploymentUrl) && !!vercelRequestId && vercelRequestId.length <= 256;
  const cloudflareIp = process.env.CHECKOUT_RECOVERY_TRUSTED_INGRESS === cloudflareIngressMode ? verifiedCloudflareClientIp(request) : null;
  if (!(vercelProof || cloudflareIp) || app.protocol !== "https:" || app.username || app.password || app.search || app.hash || app.pathname !== "/" || (!cloudflareIp && requestUrl.origin !== app.origin) || cloudflareRequestHost(request) !== app.host.toLowerCase() || request.headers.get("origin") !== app.origin) return null;
  const ip = cloudflareIp ?? request.headers.get("x-vercel-forwarded-for")?.split(",", 1)[0]?.trim() ?? "";
  return isIP(ip) ? ip : null;
}

export async function POST(request: Request) {
  const appUrl = process.env.APP_URL?.trim(), convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL?.trim(), secret = process.env.CHECKOUT_RECOVERY_INGRESS_SECRET?.trim();
  const ip = appUrl ? trustedDeploymentRequest(request, appUrl) : null;
  if (!appUrl || !convexUrl || !secret || secret.length < 32 || !ip || request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json") return unavailable();
  const payload = payloadShape(await readBody(request));
  if (!payload) return Response.json({ accepted: false }, { status: 400, headers: responseHeaders });
  try {
    const issuedAt = Date.now(), proofBase = { issuedAt, nonce: randomBytes(16).toString("hex"), ipDigest: await checkoutRecoveryIpDigest(ip, secret) };
    const proof = { ...proofBase, signature: await signCheckoutRecoveryIngress(payload, proofBase, secret) };
    const client = new ConvexHttpClient(convexUrl);
    const result = await client.mutation(api.checkoutRecovery.syncGuest, { ...payload, lines: payload.lines.map((line) => ({ ...line, listingId: line.listingId as Id<"listings"> })), proof });
    if ("retry" in result && result.retry) return Response.json({ accepted: false }, { status: 409, headers: responseHeaders });
    return Response.json({ accepted: true }, { status: 202, headers: responseHeaders });
  } catch { return unavailable(); }
}
