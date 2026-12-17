/**
 * Thin production router for Workers Free.
 * Static assets are served by the assets binding (run_worker_first is off),
 * so this worker only runs when no asset matches. It serves a client shell
 * for dynamic HTML paths and proxies everything else to Convex HTTP actions.
 */
import { isIP } from "node:net";
import { cloudflareIngressHeader, cloudflareIngressMode, cloudflarePublicHostHeader, makeCloudflareIngressProof } from "./src/lib/cloudflareIngressProof";
export class DOQueueHandler {
  constructor(_state: unknown, _env: unknown) {}
  fetch() {
    return new Response("Not found", { status: 404 });
  }
}

interface ProductionEnv {
  ASSETS: { fetch(request: Request): Promise<Response> };
  CONVEX_SITE_URL?: string;
  NEXT_PUBLIC_CONVEX_SITE_URL?: string;
  DBC_CF_TRUSTED_INGRESS?: string;
  DBC_CF_INGRESS_SECRET?: string;
}

const SHELLS: Array<{ pattern: RegExp; shell: string }> = [
  { pattern: /^\/gear\/[^/]+\/?$/, shell: "/_shell/gear" },
  { pattern: /^\/kit\/[^/]+\/?$/, shell: "/_shell/kit" },
  { pattern: /^\/cart\/quote\/[^/]+\/?$/, shell: "/_shell/cart-quote" },
  { pattern: /^\/admin(?:\/.*)?$/, shell: "/_shell/admin" },
  { pattern: /^\/account\/(?:access|setup|verification-claim|verification(?:\/[^/]+)?)\/?$/, shell: "/_shell/account" },
  { pattern: /^\/verify(?:\/.*)?$/, shell: "/_shell/verify" },
];

function convexSite(env: ProductionEnv) {
  const raw = (env.CONVEX_SITE_URL || env.NEXT_PUBLIC_CONVEX_SITE_URL || "").trim();
  return new URL(raw || "https://convex.invalid");
}

function tagged(response: Response, hosting: string) {
  if (response.status === 101) return response;
  const headers = new Headers(response.headers);
  headers.set("X-DBC-Hosting", hosting);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function serveShell(request: Request, env: ProductionEnv, shell: string) {
  const url = new URL(shell, request.url);
  const response = await env.ASSETS.fetch(new Request(url, { method: "GET" }));
  return tagged(response, "cloudflare-static");
}

export default {
  async fetch(request: Request, env: ProductionEnv): Promise<Response> {
    const url = new URL(request.url);
    const shell = SHELLS.find((entry) => entry.pattern.test(url.pathname));
    if (shell && env.ASSETS) return serveShell(request, env, shell.shell);

    const target = new URL(url.pathname + url.search, convexSite(env));
    const headers = new Headers(request.headers);
    headers.delete(cloudflareIngressHeader);
    headers.delete(cloudflarePublicHostHeader);
    const host = headers.get("host")?.toLowerCase();
    const ip = headers.get("cf-connecting-ip")?.trim() ?? "";
    if (env.DBC_CF_TRUSTED_INGRESS === cloudflareIngressMode && !headers.has("cf-worker") && url.protocol === "https:" && host === url.host.toLowerCase() && isIP(ip)) {
      const proof = makeCloudflareIngressProof(request, ip, env.DBC_CF_INGRESS_SECRET ?? "");
      if (proof && host) {
        headers.set(cloudflareIngressHeader, proof);
        headers.set(cloudflarePublicHostHeader, host);
      }
    }
    const init: RequestInit & { duplex?: "half" } = { method: request.method, headers, redirect: "manual" };
    if (request.method !== "GET" && request.method !== "HEAD") {
      init.body = request.body;
      init.duplex = "half";
    }
    const response = await fetch(target, init);
    return tagged(response, "cloudflare-proxy");
  },
};
