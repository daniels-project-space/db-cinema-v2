const assert = require("node:assert/strict");
const harness = require("./lib/rentalTestHarness.cjs");

harness.setMock("server-only", {});
const readyEnv = {
  GOOGLE_OAUTH_CLIENT_ID: "fixture-client.apps.googleusercontent.com",
  GOOGLE_OAUTH_CLIENT_SECRET: "fixture-client-secret",
  GMAIL_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
  INBOUND_EMAIL_SECRET: "fixture-inbound-secret",
  GOOGLE_OAUTH_REDIRECT_URI: "https://dbcinemarentals.com/api/admin/gmail/callback",
  NEXT_PUBLIC_CONVEX_URL: "https://fixture.convex.cloud",
};
const configuration = harness.load("src/lib/gmailOAuthReadiness.ts");
assert.equal(configuration.hasNextGmailOAuthConfiguration(readyEnv), true, "valid Next OAuth settings pass the presence and format check");
for (const name of Object.keys(readyEnv)) {
  const incomplete = { ...readyEnv };
  delete incomplete[name];
  assert.equal(configuration.hasNextGmailOAuthConfiguration(incomplete), false, `${name} is required before connecting`);
}
assert.equal(configuration.hasNextGmailOAuthConfiguration({ ...readyEnv, GMAIL_TOKEN_ENCRYPTION_KEY: "short" }), false, "the encryption key must decode to exactly 32 bytes");
assert.equal(configuration.hasNextGmailOAuthConfiguration({ ...readyEnv, GOOGLE_OAUTH_REDIRECT_URI: "https://dbcinemarentals.com/wrong-path" }), false, "the redirect must use the registered callback path");
assert.equal(configuration.hasNextGmailOAuthConfiguration({ ...readyEnv, NEXT_PUBLIC_CONVEX_URL: "javascript:alert(1)" }), false, "the Convex URL must be a secure or local HTTP URL");

const responses = [];
class NextResponse {
  constructor(body, init = {}) {
    this.body = body;
    this.status = init.status ?? 200;
    this.headers = new Headers(init.headers ?? {});
    this.cookies = { set: (...args) => responses.push(args) };
  }
  static json(body, init) { return new NextResponse(body, init); }
}
harness.setMock("next/server", { NextResponse });
let convexStatus = { authorized: true, oauthConfigured: true };
let authValid = true;
let queries = [];
harness.setMock("convex/browser", { ConvexHttpClient: class {
  async query(reference, args) {
    queries.push({ reference: String(reference), args });
    if (String(reference).endsWith("adminAuth.verify")) return { ok: authValid };
    if (String(reference).endsWith("gmailConnection.status")) return convexStatus;
    throw new Error("unexpected Convex query");
  }
} });

const readiness = harness.load("src/app/api/admin/gmail/readiness/route.ts");
const connect = harness.load("src/app/api/admin/gmail/connect/route.ts");
const makeRequest = token => new Request("https://dbcinemarentals.com/api/admin/gmail/connect", { method: "POST", body: JSON.stringify({ token }) });
const originalEnv = Object.fromEntries([...Object.keys(readyEnv), "ADMIN_TOKEN", "GMAIL_INBOUND_ENABLED"].map(name => [name, process.env[name]]));

(async () => {
  try {
    Object.assign(process.env, readyEnv, { ADMIN_TOKEN: "fixture-admin", GMAIL_INBOUND_ENABLED: "true" });
    const full = await readiness.POST(makeRequest("fixture-admin"));
    assert.deepEqual(full.body, { ready: true, inboundReceiverConfigured: true });
    assert.equal(full.headers.get("cache-control"), "no-store, max-age=0", "readiness is not cached");
    process.env.GMAIL_INBOUND_ENABLED = "false";
    assert.deepEqual((await readiness.POST(makeRequest("fixture-admin"))).body, { ready: true, inboundReceiverConfigured: false }, "the website receiver can be disabled independently of a working OAuth setup");
    process.env.GMAIL_INBOUND_ENABLED = "true";

    delete process.env.GOOGLE_OAUTH_REDIRECT_URI;
    const missingNextSetting = await readiness.POST(makeRequest("fixture-admin"));
    assert.deepEqual(missingNextSetting.body, { ready: false, inboundReceiverConfigured: true }, "missing OAuth redirect need not pause an existing Gmail connection");
    process.env.GOOGLE_OAUTH_REDIRECT_URI = readyEnv.GOOGLE_OAUTH_REDIRECT_URI;

    convexStatus = { authorized: true, oauthConfigured: false };
    assert.deepEqual((await readiness.POST(makeRequest("fixture-admin"))).body, { ready: false, inboundReceiverConfigured: true }, "a missing OAuth dependency does not label the Next receiver as disabled");
    convexStatus = { authorized: false, oauthConfigured: true };
    const unauthorized = await readiness.POST(makeRequest("wrong-token"));
    assert.equal(unauthorized.status, 401);
    assert.deepEqual(unauthorized.body, { ready: false });
    convexStatus = { authorized: true, oauthConfigured: true };

    const invalidBody = await readiness.POST({ text: async () => "not-json", nextUrl: makeRequest("fixture-admin").nextUrl });
    assert.equal(invalidBody.status, 401);
    assert.deepEqual(invalidBody.body, { ready: false });

    delete process.env.GMAIL_TOKEN_ENCRYPTION_KEY;
    const blockedStartByNextConfig = await connect.POST(makeRequest("fixture-admin"));
    assert.equal(blockedStartByNextConfig.status, 503, "OAuth start refuses incomplete Next configuration");
    assert.equal(blockedStartByNextConfig.body.authorizationUrl, undefined);
    Object.assign(process.env, readyEnv);

    convexStatus = { authorized: true, oauthConfigured: false };
    const blockedStartByConvexConfig = await connect.POST(makeRequest("fixture-admin"));
    assert.equal(blockedStartByConvexConfig.status, 503, "OAuth start refuses incomplete Convex configuration");
    assert.equal(blockedStartByConvexConfig.body.authorizationUrl, undefined);
    assert.equal(responses.length, 0, "blocked starts do not set an OAuth state cookie");

    convexStatus = { authorized: true, oauthConfigured: true };
    queries = [];
    const started = await connect.POST(makeRequest("fixture-admin"));
    assert.equal(started.status, 200);
    assert.match(started.body.authorizationUrl, /^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?/);
    const requestedScopes = new URL(started.body.authorizationUrl).searchParams.get("scope").split(" ");
    assert(requestedScopes.includes("https://www.googleapis.com/auth/gmail.modify"), "mailbox read, send, and threading access remains available");
    assert(requestedScopes.includes("https://www.googleapis.com/auth/gmail.settings.basic"), "send-as alias verification has the required Gmail settings scope");
    assert(!requestedScopes.includes("https://mail.google.com/"), "the flow does not request full mailbox scope");
    assert.equal(responses.length, 1, "a ready, admin-authenticated start sets one short-lived state cookie");
    assert(queries.some(item => item.reference.endsWith("gmailConnection.status")), "OAuth start rechecks Convex readiness");

    console.log("PASS Gmail readiness distinguishes the Next receiver from OAuth configuration and blocks incomplete OAuth starts; all providers are mocked.");
  } finally {
    for (const [name, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
