import app from "./cloudflare-worker";
export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from "./cloudflare-worker";
export default {
  async fetch(request: Request, env: Parameters<typeof app.fetch>[1], ctx: unknown): Promise<Response> {
    const response = await app.fetch(request, env, ctx);
    if (response.status === 101) return response;
    const headers = new Headers(response.headers);
    headers.set("X-DBC-Hosting", "cloudflare-workers");
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  },
};
