import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { base64ToBytes, bytesToBase64, headerPairs, headersFromPairs, methodCarriesBody, responseBody } from "./siteHttpCodec";

// The HTTP router runs in the Convex isolate. Node-only route handlers live in siteHttpNode.
export const siteRequest = httpAction(async (ctx, request) => {
  const method = request.method.toUpperCase();
  const bodyBase64 = methodCarriesBody(method) ? bytesToBase64(new Uint8Array(await request.arrayBuffer())) : undefined;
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
