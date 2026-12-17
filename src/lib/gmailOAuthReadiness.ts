import "server-only";

type OAuthEnvironment = Record<string, string | undefined>;

function hasHttpUrl(value: string | undefined, options: { callbackPath?: string } = {}) {
  if (!value?.trim()) return false;
  try {
    const url = new URL(value.trim());
    const secure = url.protocol === "https:";
    const localHttp = url.protocol === "http:" && ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
    return (secure || localHttp) && !url.username && !url.password && !url.search && !url.hash &&
      (options.callbackPath === undefined || url.pathname === options.callbackPath);
  } catch {
    return false;
  }
}

function has32ByteBase64Key(value: string | undefined) {
  if (!value) return false;
  const decoded = Buffer.from(value, "base64");
  return decoded.length === 32 && decoded.toString("base64") === value;
}

/** Checks only presence/format; callers must combine this with the Convex-side readiness result. */
export function hasNextGmailOAuthConfiguration(env: OAuthEnvironment = process.env) {
  return Boolean(
    env.GOOGLE_OAUTH_CLIENT_ID?.trim() &&
    env.GOOGLE_OAUTH_CLIENT_SECRET?.trim() &&
    has32ByteBase64Key(env.GMAIL_TOKEN_ENCRYPTION_KEY) &&
    env.INBOUND_EMAIL_SECRET?.trim() &&
    hasHttpUrl(env.GOOGLE_OAUTH_REDIRECT_URI, { callbackPath: "/api/admin/gmail/callback" }) &&
    hasHttpUrl(env.NEXT_PUBLIC_CONVEX_URL),
  );
}

export function hasNextGmailInboundConfiguration(env: OAuthEnvironment = process.env) {
  return env.GMAIL_INBOUND_ENABLED === "true" && Boolean(
    env.INBOUND_EMAIL_SECRET?.trim() && hasHttpUrl(env.NEXT_PUBLIC_CONVEX_URL),
  );
}
