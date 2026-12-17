"use node";

import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { dispatchSiteRequest } from "../src/server/siteDispatch";
import { base64ToBytes, bytesToBase64, headerPairs, headersFromPairs } from "./siteHttpCodec";

export const handleSiteRequest = internalAction({
  args: {
    method: v.string(),
    url: v.string(),
    headers: v.array(v.array(v.string())),
    bodyBase64: v.optional(v.string()),
  },
  returns: v.object({
    status: v.number(),
    headers: v.array(v.array(v.string())),
    bodyBase64: v.string(),
  }),
  handler: async (_ctx, args): Promise<{ status: number; headers: [string, string][]; bodyBase64: string }> => {
    const init: RequestInit = { method: args.method, headers: headersFromPairs(args.headers) };
    if (args.bodyBase64 !== undefined) init.body = base64ToBytes(args.bodyBase64);
    const response = await dispatchSiteRequest(new Request(args.url, init));
    const bytes = new Uint8Array(await response.arrayBuffer());
    return { status: response.status, headers: headerPairs(response.headers), bodyBase64: bytesToBase64(bytes) };
  },
});
