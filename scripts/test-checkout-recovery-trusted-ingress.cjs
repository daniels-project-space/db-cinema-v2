const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const h = require("./lib/rentalTestHarness.cjs");

h.setMock("./lib/rentalCheckoutReadiness", { rentalCheckoutReady: () => true });
const recovery = h.load("convex/checkoutRecovery.ts");
const ingressLib = h.load("shared/checkoutRecoveryIngress.ts");
const originalNow = Date.now;
let now = Date.parse("2026-10-09T12:00:00Z");
Date.now = () => now;
process.env.CHECKOUT_RECOVERY_ENABLED = "true";
process.env.RENTAL_CHECKOUT_ENABLED = "true";
process.env.INVOICE_SECRET = "test-only-key-not-a-provider-secret";
process.env.CHECKOUT_RECOVERY_INGRESS_SECRET = "test-only-ingress-key-at-least-32-characters";
process.env.APP_URL = "https://dbcinemarentals.com";
const ctx = { db: h.db, scheduler: { runAfter: () => null } };
const listing = h.put("listings", { title: "Guest kit", active: true, marketingOnly: true, displayOnly: true, components: [], pricing: { daily: 80 }, depositAmount: 50 });
const lines = [{ listingId: listing._id, qty: 1, start: Date.parse("2026-11-01T00:00:00Z"), end: Date.parse("2026-11-02T00:00:00Z"), pickupTime: "09:00", returnTime: "18:00" }];

async function proofFor(payload, ip) {
  const proof = { issuedAt: now, nonce: randomBytes(16).toString("hex"), ipDigest: await ingressLib.checkoutRecoveryIpDigest(ip, process.env.CHECKOUT_RECOVERY_INGRESS_SECRET) };
  return { ...proof, signature: await ingressLib.signCheckoutRecoveryIngress(payload, proof, process.env.CHECKOUT_RECOVERY_INGRESS_SECRET) };
}

async function enableGuest(sessionId, email) {
  const base = { email, sessionId, emailFollowupConsent: true, lines };
  const state = await recovery.mineGuest.handler(ctx, { sessionId });
  const payload = { ...base, operation: "enable", consentVersion: state?.consentVersion ?? "none" };
  return recovery.syncGuest.handler(ctx, { ...payload, proof: await proofFor(payload, "192.0.2.40") });
}

function guestRows(sessionId) {
  return [...h.tables.get("checkout_recoveries") ?? []].filter((row) => row.guestSessionId === sessionId);
}

(async () => {
  process.env.CHECKOUT_RECOVERY_TRUSTED_INGRESS = "cloudflare-worker-v1";
  const cloudflareSession = "11111111-1111-4111-8111-111111111111";
  assert.deepEqual(await enableGuest(cloudflareSession, "cloudflare-guest@example.invalid"), { accepted: true });
  const cloudflareRow = guestRows(cloudflareSession).find((row) => row.state === "pending_confirmation");
  assert.ok(cloudflareRow, "Cloudflare ingress can save a guest basket reminder");
  assert.deepEqual(await recovery._guestConfirmationsDue.handler(ctx, {}), [{ id: cloudflareRow._id, dueAt: cloudflareRow.guestConfirmationDueAt }]);
  const confirmation = await recovery._claimGuestConfirmation.handler(ctx, { id: cloudflareRow._id });
  assert.equal(confirmation.email, "cloudflare-guest@example.invalid");
  assert.equal(await recovery._readyGuestConfirmation.handler(ctx, confirmation), true);

  const waiting = h.put("checkout_recoveries", {
    guestEmail: "waiting-guest@example.invalid", guestSessionId: "44444444-4444-4444-8444-444444444444", lines,
    state: "waiting", followupStage: "day_one", consentAt: now, updatedAt: now - 86400000, dueAt: now, expiresAt: now + 86400000,
    emailFollowupConsentAt: now - 86400000, attempts: 0,
  });
  const claim = await recovery._claim.handler(ctx, { id: waiting._id });
  assert.equal(claim.email, "waiting-guest@example.invalid");
  assert.equal(await recovery._ready.handler(ctx, claim), true, "A claimed Cloudflare guest reminder stays deliverable");

  process.env.CHECKOUT_RECOVERY_TRUSTED_INGRESS = "vercel-direct";
  const vercelSession = "22222222-2222-4222-8222-222222222222";
  await enableGuest(vercelSession, "vercel-guest@example.invalid");
  assert.equal(guestRows(vercelSession).some((row) => row.state === "pending_confirmation"), true, "The previous direct ingress remains accepted");

  process.env.CHECKOUT_RECOVERY_TRUSTED_INGRESS = "untrusted";
  const blockedSession = "33333333-3333-4333-8333-333333333333";
  assert.deepEqual(await enableGuest(blockedSession, "blocked-guest@example.invalid"), { accepted: true });
  assert.equal(guestRows(blockedSession).length, 0, "An unknown ingress accepts the request without saving a reminder");
  assert.deepEqual(await recovery._guestConfirmationsDue.handler(ctx, {}), []);
  assert.equal(await recovery._claimGuestConfirmation.handler(ctx, { id: cloudflareRow._id }), null);
  waiting.state = "waiting";
  waiting.dueAt = now;
  waiting.leaseUntil = undefined;
  waiting.guestConfirmationSentAt = undefined;
  const deferredDueAt = waiting.dueAt;
  assert.equal(await recovery._claim.handler(ctx, { id: waiting._id }), null);
  assert.ok(waiting.dueAt > deferredDueAt, "An untrusted guest reminder is deferred instead of sent");
  console.log("PASS checkout recovery trusts cloudflare-worker-v1");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  Date.now = originalNow;
});
