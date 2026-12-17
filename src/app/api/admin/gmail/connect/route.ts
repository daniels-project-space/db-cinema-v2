import { publicRequestOrigin } from "@/lib/cloudflareIngressProof";
import { createHash, randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { ConvexHttpClient } from "convex/browser";
import { api } from "@cvx/_generated/api";
import { BUSINESS_GMAIL_ACCOUNT_EMAIL } from "../../../../../../shared/businessGmailAddress";
import { encryptGmailRefreshToken } from "../../../../../../shared/gmailOAuth";
import { hasNextGmailOAuthConfiguration } from "@/lib/gmailOAuthReadiness";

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
  if (!clientId || !redirectUri || !convexUrl || !encryptionKey || !hasNextGmailOAuthConfiguration()) return NextResponse.json({ error: "Gmail OAuth is not configured on the server." }, { status: 503 });

  let token = "";
  try {
    const raw = await req.text();
    if (raw.length > 8192) return NextResponse.json({ error: "Admin authentication is required." }, { status: 401 });
    token = String(JSON.parse(raw)?.token ?? "").trim();
  } catch { /* handled below */ }
  if (!token || token.length > 1800) return NextResponse.json({ error: "Admin authentication is required." }, { status: 401 });
  try {
    const client = new ConvexHttpClient(convexUrl);
    const auth = await client.query(api.adminAuth.verify, { token });
    if (!auth.ok) return NextResponse.json({ error: "Admin authentication is required." }, { status: 401 });
    const readiness = await client.query(api.gmailConnection.status, { token });
    if (!readiness.authorized) return NextResponse.json({ error: "Admin authentication is required." }, { status: 401 });
    if (!readiness.oauthConfigured) return NextResponse.json({ error: "Gmail OAuth is not configured on the server." }, { status: 503 });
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
    // `gmail.settings.basic` is required by the callback and send worker to
    // read the verified info@ send-as alias through users.settings.sendAs.
    // Keep this narrower than the full-mailbox `mail.google.com` scope.
    scope: "openid email https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/gmail.settings.basic",
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    // The OAuth login is the Gmail account; info@ is its verified send-as alias.
    login_hint: BUSINESS_GMAIL_ACCOUNT_EMAIL,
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
