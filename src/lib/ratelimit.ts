import { ConvexHttpClient } from "convex/browser";
import { api } from "@cvx/_generated/api";
import { cloudflareIngressMode, verifiedCloudflareClientIp } from "@/lib/cloudflareIngressProof";

/** Best-effort client IP from Vercel/proxy headers. */
export function clientIp(req: Request): string {
  if (process.env.DBC_CF_RUNTIME === "1" || process.env.DBC_CF_TRUSTED_INGRESS === cloudflareIngressMode) return verifiedCloudflareClientIp(req) ?? "anon";
  const xff = req.headers.get("x-forwarded-for");
  const identifier = (xff ? xff.split(",")[0] : req.headers.get("x-real-ip"))?.trim();
  return identifier && identifier.length <= 200 ? identifier : "anon";
}

export type RateResult = { allowed: boolean; retryAfterSec: number };

/** Fixed-window, IP-keyed rate limit backed by Convex. Optional billable features can fail closed. */
export async function rateLimit(
  req: Request,
  bucket: string,
  limit: number,
  windowMs: number,
  { failOpen = true }: { failOpen?: boolean } = {},
): Promise<RateResult> {
  const unavailable = { allowed: failOpen, retryAfterSec: failOpen ? 0 : Math.ceil(windowMs / 1000) };
  if ((process.env.DBC_CF_RUNTIME === "1" || process.env.DBC_CF_TRUSTED_INGRESS === cloudflareIngressMode) && !verifiedCloudflareClientIp(req)) return { allowed: false, retryAfterSec: Math.ceil(windowMs / 1000) };
  try {
    const url = process.env.NEXT_PUBLIC_CONVEX_URL;
    if (!url) return unavailable;
    const c = new ConvexHttpClient(url);
    const r: any = await c.mutation(api.rateLimit.hit, {
      key: `${bucket}:${clientIp(req)}`,
      limit,
      windowMs,
    });
    return { allowed: !!r.allowed, retryAfterSec: Math.ceil((r.retryAfterMs ?? 0) / 1000) };
  } catch {
    return unavailable;
  }
}
