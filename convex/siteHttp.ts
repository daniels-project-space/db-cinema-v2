import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { base64ToBytes, bytesToBase64, headerPairs, headersFromPairs, methodCarriesBody, responseBody } from "./siteHttpCodec";
import { BASKET_GATEWAY_BODY_LIMIT, readBoundedRequestBody } from "../shared/basketGatewayBody";
import { CHECKOUT_RECOVERY_BODY_LIMIT, GAFFER_RENTAL_PLANNER_BODY_LIMIT, VOICE_LEAD_BODY_LIMIT } from "../shared/siteRequestBodyLimits";

const bodyLimits: Record<string, number> = {
  "/api/basket-v2": BASKET_GATEWAY_BODY_LIMIT,
  "/api/voice/lead": VOICE_LEAD_BODY_LIMIT,
  "/api/internal/gaffer-rental-planner": GAFFER_RENTAL_PLANNER_BODY_LIMIT,
  "/api/checkout-recovery/guest": CHECKOUT_RECOVERY_BODY_LIMIT,
};

// The HTTP router runs in the Convex isolate. Node-only route handlers live in siteHttpNode.
export const siteRequest = httpAction(async (ctx, request) => {
  const method = request.method.toUpperCase();
  let bodyBase64: string | undefined;
  if (methodCarriesBody(method)) {
    const path = new URL(request.url).pathname.replace(/\/$/, "");
    const limit = bodyLimits[path];
    const body = limit !== undefined ? await readBoundedRequestBody(request, limit) : new Uint8Array(await request.arrayBuffer());
    if (body === null) return new Response("Request too large", { status: 413, headers: { "Cache-Control": "no-store" } });
    bodyBase64 = bytesToBase64(body);
  }
  const result: { status: number; headers: [string, string][]; bodyBase64: string } = await ctx.runAction(internal.siteHttpNode.handleSiteRequest, {
    method,
    url: request.url,
    headers: headerPairs(request.headers),
    ...(bodyBase64 !== undefined ? { bodyBase64 } : {}),
  });
  const bytes = responseBody(result.status, base64ToBytes(result.bodyBase64));
  return new Response(bytes as BodyInit | null, {
    status: result.status,
    headers: headersFromPairs(result.headers),
  });
});
