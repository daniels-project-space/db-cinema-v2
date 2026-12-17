const assert = require("node:assert/strict");
const harness = require("./lib/rentalTestHarness.cjs");

const secret = "cloudflare-test-only-" + "s".repeat(40);
const origin = "https://dbcinema.example.invalid";
const convexSite = "https://fixture.convex.site";
let mutations = [];
let adminIp;
let forwarded;

harness.setMock("convex/browser", { ConvexHttpClient: class {
  setAuth(token) { this.token = token; }
  async query() { return "a".repeat(64); }
  async mutation(_name, args) { mutations.push(args); return { accepted: true, allowed: true, retryAfterMs: 0 }; }
} });
harness.setMock("next/server", { NextResponse: Response });
harness.setMock("@/lib/adminSessionGateway", {
  adminSessionGatewayReady: () => true,
  makeAdminSessionAttestation: (_identity, ip) => { adminIp = ip; return { ok: true }; },
});

const proof = harness.load("src/lib/cloudflareIngressProof.ts");
const worker = harness.load("cloudflare-production-worker.ts").default;
const basket = harness.load("src/app/api/basket-v2/route.ts");
const recovery = harness.load("src/app/api/checkout-recovery/guest/route.ts");
const admin = harness.load("src/app/api/admin/session-attestation/route.ts");
const voice = harness.load("src/app/api/voice/lead/route.ts");
const mode = proof.cloudflareIngressMode;

Object.assign(process.env, {
  DBC_CF_RUNTIME: "1", DBC_CF_TRUSTED_INGRESS: mode, DBC_CF_INGRESS_SECRET: secret,
  APP_URL: origin, NEXT_PUBLIC_CONVEX_URL: "https://fixture.convex.cloud",
  GUEST_BASKET_INGRESS_ENABLED: "true", GUEST_BASKET_TRUSTED_INGRESS: mode,
  GUEST_BASKET_GATEWAY_SECRET: "g".repeat(48), GUEST_BASKET_IDENTITY_SECRET: "i".repeat(48),
  CHECKOUT_RECOVERY_TRUSTED_INGRESS: mode, CHECKOUT_RECOVERY_INGRESS_SECRET: "r".repeat(48),
  ADMIN_SESSION_GATEWAY_ORIGIN: origin, ADMIN_SESSION_GATEWAY_HMAC_V2: "a".repeat(64),
  VOICE_WEBHOOK_SECRET: "voice-test-only-secret",
});

const env = {
  DBC_CF_TRUSTED_INGRESS: mode,
  DBC_CF_INGRESS_SECRET: secret,
  NEXT_PUBLIC_CONVEX_SITE_URL: convexSite,
  ASSETS: { fetch: async () => new Response("shell", { status: 200 }) },
};

function incoming(path, body, extra = {}) {
  const raw = JSON.stringify(body);
  return new Request(origin + path, {
    method: "POST",
    headers: {
      host: "dbcinema.example.invalid",
      origin,
      "content-type": "application/json",
      "content-length": String(Buffer.byteLength(raw)),
      "cf-connecting-ip": "203.0.113.20",
      [proof.cloudflareIngressHeader]: "visitor-supplied",
      [proof.cloudflarePublicHostHeader]: "attacker.example",
      ...extra,
    },
    body: raw,
  });
}

async function proxied(input) {
  forwarded = undefined;
  global.fetch = async (url, init) => {
    const bytes = init.body ? Buffer.from(await new Response(init.body).arrayBuffer()) : Buffer.alloc(0);
    forwarded = { url: String(url), method: init.method, headers: new Headers(init.headers), body: bytes };
    return new Response("proxied", { status: 202 });
  };
  await worker.fetch(input, env);
  const headers = new Headers(forwarded.headers);
  headers.set("host", new URL(forwarded.url).host);
  return new Request(forwarded.url, { method: forwarded.method, headers, body: forwarded.body });
}

function direct(path, body, headers = {}) {
  const raw = JSON.stringify(body);
  return new Request(convexSite + path, {
    method: "POST",
    headers: {
      host: "fixture.convex.site",
      origin,
      "content-type": "application/json",
      "content-length": String(Buffer.byteLength(raw)),
      "cf-connecting-ip": "203.0.113.20",
      ...headers,
    },
    body: raw,
  });
}

(async () => {
  const basketBody = { type: "issue" };
  const recoveryBody = { email: "guest@example.invalid", sessionId: "11111111-1111-4111-8111-111111111111", emailFollowupConsent: true, lines: [{ listingId: "listing-001", qty: 1, start: 1800000000000, end: 1800086400000 }] };
  const voiceBody = { kind: "inquiry", name: "Fixture", message: "Test only" };
  const cases = [
    ["/api/basket-v2", basketBody, () => basket.POST, 200],
    ["/api/checkout-recovery/guest", recoveryBody, () => recovery.POST, 202],
    ["/api/admin/session-attestation", {}, () => admin.POST, 200, { authorization: "Bearer valid-test-token" }],
    ["/api/voice/lead", voiceBody, () => voice.POST, 200],
  ];

  for (const [path, body, handler, status, extra] of cases) {
    const viaWorker = await proxied(incoming(path, body, extra));
    assert.equal(viaWorker.headers.get("host"), "fixture.convex.site");
    assert.equal(viaWorker.headers.get(proof.cloudflarePublicHostHeader), "dbcinema.example.invalid");
    assert.notEqual(viaWorker.headers.get(proof.cloudflareIngressHeader), "visitor-supplied");
    assert.equal(proof.verifiedCloudflareClientIp(viaWorker), "203.0.113.20");
    assert.equal(proof.publicRequestOrigin(viaWorker), origin);
    assert.equal((await handler()(viaWorker)).status, status, path);
    const tampered = new Request(viaWorker.url, { method: "POST", headers: new Headers(viaWorker.headers), body: JSON.stringify(body) });
    tampered.headers.set(proof.cloudflarePublicHostHeader, "attacker.example");
    assert.equal(proof.verifiedCloudflareClientIp(tampered), null, `${path} rejects a tampered public host`);
    assert.equal(proof.publicRequestOrigin(tampered), null);
    assert.notEqual((await handler()(direct(path, body, extra))).status, status, `${path} fails closed without a proof`);
    assert.equal(proof.verifiedCloudflareClientIp(direct(path, body, { [proof.cloudflareIngressHeader]: "forged", [proof.cloudflarePublicHostHeader]: "dbcinema.example.invalid" })), null);
  }
  assert.equal(adminIp, "203.0.113.20");
  assert.equal(mutations.length >= 2, true);
  console.log("PASS convex ingress: four live routes accept a Worker proof and fail closed on direct Convex requests.");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
