import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { cloudflareIngressMode, verifiedCloudflareClientIp } from "@/lib/cloudflareIngressProof";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Returns the edge-verified client IP and user agent so checkout can record
 * acceptance audit metadata. Unverified forwarding headers are never trusted. */
export async function GET(request: Request) {
  const cloudflare = process.env.DBC_CF_RUNTIME === "1" || process.env.DBC_CF_TRUSTED_INGRESS === cloudflareIngressMode;
  const candidate = cloudflare ? verifiedCloudflareClientIp(request) : process.env.VERCEL === "1" ? request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() : null;
  const ip = candidate && isIP(candidate) ? candidate : null;
  const userAgent = request.headers.get("user-agent")?.slice(0, 400) ?? null;
  // Stable per-device fingerprint (hex SHA-256, 64 chars) from browser-identifying headers.
  const fingerprintSource = [
    request.headers.get("user-agent") ?? "",
    request.headers.get("accept-language") ?? "",
    request.headers.get("sec-ch-ua") ?? "",
    request.headers.get("sec-ch-ua-platform") ?? "",
    request.headers.get("sec-ch-ua-mobile") ?? "",
  ].join("|");
  const deviceFingerprint = createHash("sha256").update(fingerprintSource).digest("hex");
  return NextResponse.json({ ip, userAgent, deviceFingerprint }, { headers: { "cache-control": "no-store" } });
}
