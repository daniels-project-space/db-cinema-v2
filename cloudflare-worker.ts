// The generated OpenNext handler and Durable Objects are created by the build.
// @ts-ignore Generated during the Cloudflare build and absent in a clean checkout.
import handler from "./.open-next/worker.js";
// @ts-ignore Generated during the Cloudflare build and absent in a clean checkout.
export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from "./.open-next/worker.js";
import { cloudflareIngressHeader, cloudflareIngressMode, makeCloudflareIngressProof } from "./src/lib/cloudflareIngressProof";

type WorkerEnv = { DBC_CF_TRUSTED_INGRESS?: string; DBC_CF_INGRESS_SECRET?: string };

export default {
  async fetch(request: Request, env: WorkerEnv, ctx: unknown): Promise<Response> {
    const headers = new Headers(request.headers);
    // A visitor must never be able to supply the internal proof themselves.
    headers.delete(cloudflareIngressHeader);
    const ip = headers.get("cf-connecting-ip")?.trim() ?? "";
    // Other Workers can influence client-IP headers on subrequests. Their calls
    // may reach ordinary pages, but cannot obtain an IP-bound ingress proof.
    const url = new URL(request.url);
    const host = headers.get("host")?.toLowerCase();
    if (env.DBC_CF_TRUSTED_INGRESS === cloudflareIngressMode && !headers.has("cf-worker") && url.protocol === "https:" && host === url.host.toLowerCase()) {
      const proof = makeCloudflareIngressProof(request, ip, env.DBC_CF_INGRESS_SECRET ?? "");
      if (proof) headers.set(cloudflareIngressHeader, proof);
    }
    // The marker is set by this entry point, never by a request header. It
    // makes missing Cloudflare configuration fail closed inside every caller.
    return handler.fetch(new Request(request, { headers }), { ...env, DBC_CF_RUNTIME: "1" }, ctx);
  },
};
