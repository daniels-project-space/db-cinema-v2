import { createHmac, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { cloudflareIngressMode, cloudflareRequestHost, verifiedCloudflareClientIp } from "@/lib/cloudflareIngressProof";
import { BASKET_GATEWAY_BODY_LIMIT } from "../../../../shared/basketGatewayBody";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const gatewaySecret = process.env.GUEST_BASKET_GATEWAY_SECRET;
  const identitySecret = process.env.GUEST_BASKET_IDENTITY_SECRET;
  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
  const origin = request.headers.get("origin");
  const isCloudflare = process.env.GUEST_BASKET_TRUSTED_INGRESS === cloudflareIngressMode;
  const ip = isCloudflare ? verifiedCloudflareClientIp(request) : request.headers.get("x-vercel-forwarded-for")?.trim();
  let app: URL;
  try { app = new URL(process.env.APP_URL ?? ""); } catch { return Response.json({ error: "Basket unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } }); }
  const deployment = request.headers.get("x-vercel-deployment-url") ?? "";
  const requestId = request.headers.get("x-vercel-id") ?? "";
  const directVercel = process.env.DBC_CF_RUNTIME !== "1" && process.env.DBC_CF_TRUSTED_INGRESS !== cloudflareIngressMode && process.env.GUEST_BASKET_TRUSTED_INGRESS === "vercel-direct" && process.env.VERCEL === "1" && process.env.VERCEL_ENV === "production" && /^[a-z0-9.-]+\.vercel\.app$/i.test(deployment) && !!requestId && requestId.length <= 256;
  if (process.env.GUEST_BASKET_INGRESS_ENABLED !== "true" || !(directVercel || (isCloudflare && !!ip)) || app.protocol !== "https:" || app.username || app.password || app.pathname !== "/" || app.search || app.hash || !gatewaySecret || gatewaySecret.length < 32 || !identitySecret || identitySecret.length < 32 || !convexUrl || !ip || !isIP(ip)) return Response.json({ error: "Basket unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  if (origin !== app.origin || (!isCloudflare && new URL(request.url).origin !== app.origin) || cloudflareRequestHost(request) !== app.host.toLowerCase() || request.headers.get("content-type")?.split(";")[0] !== "application/json") return Response.json({ error: "Invalid request" }, { status: 403, headers: { "Cache-Control": "no-store" } });
  const length = Number(request.headers.get("content-length"));
  if (!Number.isSafeInteger(length) || length <= 0 || length > BASKET_GATEWAY_BODY_LIMIT) return Response.json({ error: "Invalid request" }, { status: 400, headers: { "Cache-Control": "no-store" } });
  let body: any;
  try {
    if (!request.body) throw Error("Missing body");
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > length || size > BASKET_GATEWAY_BODY_LIMIT) { await reader.cancel(); throw Error("Invalid length"); }
      chunks.push(chunk.value);
    }
    if (size !== length) throw Error("Invalid length");
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return Response.json({ error: "Invalid request" }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }
  const clientKey = createHmac("sha256", identitySecret).update(ip).digest("hex");
  const client = new ConvexHttpClient(convexUrl);
  try {
    let result;
    if (body && typeof body === "object" && !Array.isArray(body) && body.type === "issue" && Object.keys(body).length === 1) {
      result = await client.mutation(makeFunctionReference<"mutation">("guestBasketIngress:issue"), { gatewaySecret, clientKey, nonce: randomBytes(32).toString("hex") });
    } else if (body && typeof body === "object" && !Array.isArray(body) && body.type === "read" && Object.keys(body).sort().join(",") === "capability,type") {
      result = await client.mutation(makeFunctionReference<"mutation">("guestBasketIngress:read"), { gatewaySecret, clientKey, capability: body.capability });
    } else if (body && typeof body === "object" && !Array.isArray(body) && body.type === "execute" && Object.keys(body).sort().join(",") === "capability,command,expectedRevision,requestId,type") {
      result = await client.mutation(makeFunctionReference<"mutation">("guestBasketIngress:execute"), { gatewaySecret, clientKey, capability: body.capability, expectedRevision: body.expectedRevision, requestId: body.requestId, command: body.command });
    } else return Response.json({ error: "Invalid request" }, { status: 400, headers: { "Cache-Control": "no-store" } });
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Basket could not be updated. Refresh and try again." }, { status: 409, headers: { "Cache-Control": "no-store" } });
  }
}
