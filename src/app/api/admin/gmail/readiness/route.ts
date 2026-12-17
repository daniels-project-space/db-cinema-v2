import { NextResponse, type NextRequest } from "next/server";
import { ConvexHttpClient } from "convex/browser";
import { api } from "@cvx/_generated/api";
import { hasNextGmailInboundConfiguration, hasNextGmailOAuthConfiguration } from "@/lib/gmailOAuthReadiness";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function response(ready: boolean, status = 200, inboundReceiverConfigured?: boolean) {
  return NextResponse.json({ ready, ...(inboundReceiverConfigured === undefined ? {} : { inboundReceiverConfigured }) }, { status, headers: { "cache-control": "no-store, max-age=0" } });
}

export async function POST(req: NextRequest) {
  let token = "";
  try {
    const raw = await req.text();
    if (raw.length > 8192) return response(false, 401);
    token = String(JSON.parse(raw)?.token ?? "").trim();
  } catch {
    return response(false, 401);
  }
  if (!token || token.length > 1800) return response(false, 401);

  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL?.trim();
  if (!convexUrl) return response(false, 503);
  try {
    const status = await new ConvexHttpClient(convexUrl).query(api.gmailConnection.status, { token });
    if (!status.authorized) return response(false, 401);
    return response(hasNextGmailOAuthConfiguration() && status.oauthConfigured === true, 200, hasNextGmailInboundConfiguration());
  } catch {
    return response(false, 503);
  }
}
