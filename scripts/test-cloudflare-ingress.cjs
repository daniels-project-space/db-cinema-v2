const assert = require("node:assert/strict");
const { webcrypto } = require("node:crypto");
const harness = require("./lib/rentalTestHarness.cjs");
global.crypto ??= webcrypto;

const proof = harness.load("src/lib/cloudflareIngressProof.ts");
const secret = "cloudflare-test-only-" + "s".repeat(40);
const mode = "cloudflare-worker-v1";
const origin = "https://dbcinema.example.invalid";
let forwarded;
let forwardedEnv;
let mutations = [];
let adminIp;

harness.setMock("./.open-next/worker.js", { __esModule: true, default: { async fetch(request, env) { forwarded = request; forwardedEnv = env; return new Response("ok"); } } });
harness.setMock("convex/browser", { ConvexHttpClient: class {
  setAuth(token) { this.token = token; }
  async query() { return "a".repeat(64); }
  async mutation(name, args) { mutations.push({ name, args }); return { accepted: true, allowed: true, retryAfterMs: 0 }; }
} });
harness.setMock("next/server", { NextResponse: Response });
harness.setMock("@/lib/adminSessionGateway", { adminSessionGatewayReady: () => true, makeAdminSessionAttestation: (_identity, ip) => { adminIp = ip; return { ok: true }; } });

const worker = harness.load("cloudflare-worker.ts").default;
const basket = harness.load("src/app/api/basket-v2/route.ts");
const recovery = harness.load("src/app/api/checkout-recovery/guest/route.ts");
const admin = harness.load("src/app/api/admin/session-attestation/route.ts");
const voice = harness.load("src/app/api/voice/lead/route.ts");
const rate = harness.load("src/lib/ratelimit.ts");

Object.assign(process.env, {
  DBC_CF_RUNTIME: "1", DBC_CF_TRUSTED_INGRESS: mode, DBC_CF_INGRESS_SECRET: secret,
  APP_URL: origin, NEXT_PUBLIC_CONVEX_URL: "https://fixture.convex.cloud",
  GUEST_BASKET_INGRESS_ENABLED: "true", GUEST_BASKET_TRUSTED_INGRESS: mode,
  GUEST_BASKET_GATEWAY_SECRET: "g".repeat(48), GUEST_BASKET_IDENTITY_SECRET: "i".repeat(48),
  CHECKOUT_RECOVERY_TRUSTED_INGRESS: mode, CHECKOUT_RECOVERY_INGRESS_SECRET: "r".repeat(48),
  ADMIN_SESSION_GATEWAY_ORIGIN: origin, ADMIN_SESSION_GATEWAY_HMAC_V2: "a".repeat(64),
  VOICE_WEBHOOK_SECRET: "voice-test-only-secret", VERCEL: "1", VERCEL_ENV: "production",
});

function request(path, body = {}, extra = {}) {
  const raw = JSON.stringify(body);
  return new Request(origin + path, { method: "POST", headers: {
    host: "dbcinema.example.invalid", origin, "content-type": "application/json",
    "content-length": String(Buffer.byteLength(raw)), "cf-connecting-ip": "203.0.113.20",
    "x-forwarded-for": "198.51.100.77", "x-vercel-forwarded-for": "198.51.100.77",
    "x-vercel-deployment-url": "fake.vercel.app", "x-vercel-id": "fake-id", ...extra,
  }, body: raw });
}
async function throughWorker(input, env = { DBC_CF_TRUSTED_INGRESS: mode, DBC_CF_INGRESS_SECRET: secret }) {
  forwarded = undefined;
  await worker.fetch(input, env, {});
  return forwarded;
}

(async () => {
  const raw = request("/api/basket-v2", { type: "issue" }, { [proof.cloudflareIngressHeader]: "attacker-supplied" });
  assert.equal(proof.verifiedCloudflareClientIp(raw), null);
  const trusted = await throughWorker(raw);
  assert.equal(forwardedEnv.DBC_CF_RUNTIME, "1", "Worker always sets the runtime marker");
  assert.equal(proof.verifiedCloudflareClientIp(trusted), "203.0.113.20");
  assert.equal(proof.publicRequestOrigin(trusted), origin, "a signed request uses its configured public origin");
  assert.equal(proof.publicRequestOrigin(raw), null, "unsigned forwarded headers never establish a public origin");
  const alternate = await throughWorker(new Request("https://www.dbcinema.example.invalid/api/test", { headers: { host: "www.dbcinema.example.invalid", "cf-connecting-ip": "203.0.113.20" } }));
  assert.equal(proof.publicRequestOrigin(alternate), "https://www.dbcinema.example.invalid", "the existing www alias is permitted");
  const foreign = await throughWorker(new Request("https://attacker.example.invalid/api/test", { headers: { host: "attacker.example.invalid", "cf-connecting-ip": "203.0.113.20" } }));
  assert.equal(proof.publicRequestOrigin(foreign), null, "a signed request cannot redirect to a foreign host");
  assert.notEqual(trusted.headers.get(proof.cloudflareIngressHeader), "attacker-supplied");
  const token = trusted.headers.get(proof.cloudflareIngressHeader);
  assert.equal(proof.verifiedCloudflareClientIp(new Request("https://localhost/api/basket-v2", { method: "POST", headers: { host: "dbcinema.example.invalid", [proof.cloudflareIngressHeader]: token } })), "203.0.113.20", "OpenNext may rewrite the internal URL while preserving Host");
  assert.equal(proof.verifiedCloudflareClientIp(new Request(origin + "/api/basket-v2", { method: "POST", headers: { host: "other.example.invalid", [proof.cloudflareIngressHeader]: token } })), null, "proof is bound to the external Host");
  assert.equal(proof.verifiedCloudflareClientIp(new Request(origin + "/api/other", { method: "POST", headers: { [proof.cloudflareIngressHeader]: token } })), null, "proof is bound to the path");
  assert.equal(proof.verifiedCloudflareClientIp(new Request(origin + "/api/basket-v2", { method: "GET", headers: { [proof.cloudflareIngressHeader]: token } })), null, "proof is bound to the method");
  const encoded = await throughWorker(new Request(origin + "/api/checkout-delivery-addresses?postcode=SW1A%201AA&item=a%2Bb&item=c", {
    headers: { host: "dbcinema.example.invalid", "cf-connecting-ip": "203.0.113.20" },
  }));
  const encodedToken = encoded.headers.get(proof.cloudflareIngressHeader);
  const queryProof = query => proof.verifiedCloudflareClientIp(new Request("https://localhost/api/checkout-delivery-addresses?" + query, {
    headers: { host: "dbcinema.example.invalid", [proof.cloudflareIngressHeader]: encodedToken },
  }));
  assert.equal(queryProof("postcode=SW1A+1AA&item=a%2Bb&item=c"), "203.0.113.20", "equivalent query encodings survive the runtime rewrite");
  assert.equal(queryProof("postcode=SW1A+2AA&item=a%2Bb&item=c"), null, "changed query values remain bound to the proof");
  assert.equal(queryProof("postcode=SW1A+1AA&item=c&item=a%2Bb"), null, "duplicate query key order remains bound to the proof");
  assert.equal(proof.verifiedCloudflareClientIp(trusted, Date.now() + 31_000), null, "expired proofs fail closed");
  process.env.DBC_CF_INGRESS_SECRET = "different-test-only-secret-" + "x".repeat(32);
  assert.equal(proof.verifiedCloudflareClientIp(trusted), null, "a proof cannot cross secret rotation or deployment boundaries");
  process.env.DBC_CF_INGRESS_SECRET = secret;
  assert.equal(proof.verifiedCloudflareClientIp(await throughWorker(request("/api/basket-v2", {}, { "cf-worker": "other.example" }))), null, "Worker subrequests cannot obtain IP proofs");
  assert.equal(proof.verifiedCloudflareClientIp(await throughWorker(request("/api/basket-v2"), { DBC_CF_TRUSTED_INGRESS: mode })), null, "missing secret fails closed");
  assert.equal(proof.verifiedCloudflareClientIp(await throughWorker(new Request("http://dbcinema.example.invalid/api/basket-v2", { headers: { host: "dbcinema.example.invalid", "cf-connecting-ip": "203.0.113.20" } }))), null, "plaintext requests never receive an ingress proof");

  mutations = [];
  assert.equal((await basket.POST(request("/api/basket-v2", { type: "issue" }))).status, 503);
  assert.equal((await basket.POST(await throughWorker(request("/api/basket-v2", { type: "issue" })))).status, 200);
  assert.equal(mutations.length, 1);
  process.env.GUEST_BASKET_INGRESS_ENABLED = "false";
  assert.equal((await basket.POST(await throughWorker(request("/api/basket-v2", { type: "issue" })))).status, 503, "A trusted edge cannot bypass the basket feature gate");
  assert.equal(mutations.length, 1, "A disabled basket must not reach the backend");
  process.env.GUEST_BASKET_INGRESS_ENABLED = "true";
  process.env.GUEST_BASKET_TRUSTED_INGRESS = "vercel-direct";
  assert.equal((await basket.POST(request("/api/basket-v2", { type: "issue" }))).status, 503, "Cloudflare mode cannot fall back to forged Vercel headers");
  process.env.GUEST_BASKET_TRUSTED_INGRESS = mode;

  const recoveryBody = { email: "guest@example.invalid", sessionId: "11111111-1111-4111-8111-111111111111", emailFollowupConsent: true, lines: [{ listingId: "listing-001", qty: 1, start: 1800000000000, end: 1800086400000 }] };
  mutations = [];
  assert.equal((await recovery.POST(request("/api/checkout-recovery/guest", recoveryBody))).status, 503);
  assert.equal((await recovery.POST(await throughWorker(request("/api/checkout-recovery/guest", recoveryBody)))).status, 202);
  assert.equal(mutations.length, 1);
  process.env.CHECKOUT_RECOVERY_TRUSTED_INGRESS = "vercel-direct";
  assert.equal((await recovery.POST(request("/api/checkout-recovery/guest", recoveryBody))).status, 503);
  process.env.CHECKOUT_RECOVERY_TRUSTED_INGRESS = mode;

  const adminReq = () => request("/api/admin/session-attestation", {}, { authorization: "Bearer valid-test-token" });
  assert.equal((await admin.POST(adminReq())).status, 401);
  assert.equal((await admin.POST(await throughWorker(adminReq()))).status, 200);
  assert.equal(adminIp, "203.0.113.20");

  const voiceBody = { kind: "inquiry", name: "Fixture", message: "Test only" };
  assert.equal((await voice.POST(request("/api/voice/lead", voiceBody))).status, 503);
  assert.equal((await voice.POST(await throughWorker(request("/api/voice/lead", voiceBody)))).status, 200);
  const limiter = request("/api/assemble");
  assert.equal((await rate.rateLimit(limiter, "assemble", 10, 60000)).allowed, false);
  const limitedTrusted = await throughWorker(request("/api/assemble"));
  assert.equal(rate.clientIp(limitedTrusted), "203.0.113.20");
  assert.equal((await rate.rateLimit(limitedTrusted, "assemble", 10, 60000)).allowed, true);
  assert(mutations.some(call => call.args.key === "assemble:203.0.113.20"));
  delete process.env.DBC_CF_TRUSTED_INGRESS;
  assert.equal((await basket.POST(request("/api/basket-v2", { type: "issue" }))).status, 503);
  assert.equal((await recovery.POST(request("/api/checkout-recovery/guest", recoveryBody))).status, 503);
  assert.equal((await admin.POST(adminReq())).status, 401);
  assert.equal((await voice.POST(request("/api/voice/lead", voiceBody))).status, 503);
  assert.equal((await rate.rateLimit(request("/api/assemble"), "assemble", 10, 60000)).allowed, false, "missing Worker configuration never falls back to caller headers");
  console.log("PASS Cloudflare ingress proof: wrapper, spoofing, expiry, method/path binding, Worker subrequests, basket, recovery, admin, voice and rate-limit entry paths.");
})().catch(error => { console.error(error); process.exitCode = 1; });
