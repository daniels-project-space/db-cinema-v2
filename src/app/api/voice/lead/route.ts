import { VOICE_LEAD_BODY_LIMIT } from "../../../../../shared/siteRequestBodyLimits";
import { createHmac } from "node:crypto";
import { ConvexHttpClient } from "convex/browser";
import { NextResponse } from "next/server";
import { api } from "@cvx/_generated/api";
import { isIP } from "node:net";
import { cloudflareIngressMode, verifiedCloudflareClientIp } from "@/lib/cloudflareIngressProof";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const secret = process.env.VOICE_WEBHOOK_SECRET;
  const url = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!secret || !url) return NextResponse.json({ error: "Voice enquiry is unavailable." }, { status: 503 });
  const address = process.env.DBC_CF_RUNTIME === "1" || process.env.DBC_CF_TRUSTED_INGRESS === cloudflareIngressMode ? verifiedCloudflareClientIp(request) : process.env.VERCEL === "1" ? request.headers.get("x-vercel-forwarded-for")?.trim() : undefined;
  if (!address || !isIP(address)) return NextResponse.json({ error: "Voice enquiry is unavailable." }, { status: 503 });
  const maxBytes = VOICE_LEAD_BODY_LIMIT;
  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null && (!/^\d+$/.test(declaredLength) || Number(declaredLength) > maxBytes)) {
    return NextResponse.json({ error: "Enquiry is too large." }, { status: 413 });
  }
  let body: any;
  try {
    if (!request.body) throw Error("Missing enquiry.");
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        return NextResponse.json({ error: "Enquiry is too large." }, { status: 413 });
      }
      chunks.push(chunk.value);
    }
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return NextResponse.json({ error: "Invalid enquiry." }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "Invalid enquiry." }, { status: 400 });
  const sourceKey = `web:${createHmac("sha256", secret).update(address).digest("hex")}`;
  try {
    const client = new ConvexHttpClient(url);
    await client.mutation(api.voice.lead, {
      secret, sourceKey,
      kind: body.kind, name: body.name, phone: body.phone, email: body.email, message: body.message,
    });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Could not save enquiry. Please try again." }, { status: 503 });
  }
}
