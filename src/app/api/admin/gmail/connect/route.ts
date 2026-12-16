import { publicRequestOrigin } from "@/lib/cloudflareIngressProof";
import { createHash, randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { ConvexHttpClient } from "convex/browser";
import { api } from "@cvx/_generated/api";
import { encryptGmailRefreshToken } from "../../../../../../shared/gmailOAuth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STATE_COOKIE = "dbc_gmail_oauth_state";

export async function POST(req: NextRequest) {
  const origin = publicRequestOrigin(req);
  if (!origin) return new NextResponse("Untrusted request", { status: 403 });
  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const redirectUri = process.env.GOOGLE_OAUTH_REDIRECT_URI;
  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
  const encryptionKey = process.env.GMAIL_TOKEN_ENCRYPTION_KEY;
  if (!clientId || !redirectUri || !convexUrl || !encryptionKey) return NextResponse.json({ error: "Gmail OAuth is not configured on the server." }, { status: 503 });

  let token = "";
  try {
    const raw = await req.text();
    if (raw.length > 8192) return NextResponse.json({ error: "Admin authentication is required." }, { status: 401 });
    token = String(JSON.parse(raw)?.token ?? "").trim();
  } catch { /* handled below */ }
  if (!token || token.length > 1800) return NextResponse.json({ error: "Admin authentication is required." }, { status: 401 });
  try {
    const auth = await new ConvexHttpClient(convexUrl).query(api.adminAuth.verify, { token });
    if (!auth.ok) return NextResponse.json({ error: "Admin authentication is required." }, { status: 401 });
  } catch {
    return NextResponse.json({ error: "Could not verify admin access." }, { status: 503 });
  }

  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const authorization = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authorization.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    scope: "openid email https://www.googleapis.com/auth/gmail.modify",
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    login_hint: "info@dbcinemarentals.com",
  }).toString();

  const response = NextResponse.json({ authorizationUrl: authorization.toString() });
  let sealedState: string;
  try { sealedState = encryptGmailRefreshToken(JSON.stringify({ state, verifier, token, issuedAt: Date.now() }), encryptionKey); }
  catch { return NextResponse.json({ error: "Gmail OAuth is not configured on the server." }, { status: 503 }); }
  response.cookies.set(STATE_COOKIE, sealedState, {
    httpOnly: true,
    secure: new URL(origin).protocol === "https:",
    sameSite: "lax",
    path: "/api/admin/gmail/callback",
    maxAge: 600,
  });
  return response;
}
