const assert = require("node:assert/strict");
const { webcrypto } = require("node:crypto");
const harness = require("./lib/rentalTestHarness.cjs");

global.crypto ??= webcrypto;
let mutationCalls = [];
let mutationResponse = { accepted: true };
harness.setMock("@cvx/_generated/api", { api: { checkoutRecovery: { syncGuest: "checkoutRecovery.syncGuest" } } });
harness.setMock("convex/browser", {
  ConvexHttpClient: class {
    async mutation(reference, args) {
      mutationCalls.push({ reference, args });
      return mutationResponse;
    }
  },
});

process.env.VERCEL = "1";
process.env.VERCEL_ENV = "production";
process.env.CHECKOUT_RECOVERY_TRUSTED_INGRESS = "vercel-direct";
process.env.APP_URL = "https://dbcinemarentals.com";
process.env.NEXT_PUBLIC_CONVEX_URL = "https://fixture.convex.cloud";
process.env.CHECKOUT_RECOVERY_INGRESS_SECRET = "fixture-secret-at-least-thirty-two-characters";

const route = harness.load("src/app/api/checkout-recovery/guest/route.ts");
const headers = {
  "content-type": "application/json",
  host: "dbcinemarentals.com",
  origin: "https://dbcinemarentals.com",
  "x-vercel-deployment-url": "dbc-production.vercel.app",
  "x-vercel-id": "fixture-region::request-id",
  "x-vercel-forwarded-for": "203.0.113.20",
};
const line = (index) => ({
  listingId: `listing-${String(index).padStart(3, "0")}`,
  qty: 1,
  start: 1_800_000_000_000,
  end: 1_800_086_400_000,
});
const request = (lines, overrides = {}) => new Request("https://dbcinemarentals.com/api/checkout-recovery/guest", {
  method: "POST",
  headers,
  body: JSON.stringify({
    email: "guest@example.invalid",
    sessionId: "11111111-1111-4111-8111-111111111111",
    emailFollowupConsent: true,
    operation: "enable",
    consentVersion: "none",
    lines,
    ...overrides,
  }),
});

(async () => {
  const accepted = await route.POST(request(Array.from({ length: 100 }, (_, index) => line(index))));
  assert.equal(accepted.status, 202, "the public route accepts the shared 100-line domain limit");
  assert.equal(mutationCalls.length, 1);
  assert.equal(mutationCalls[0].args.lines.length, 100);
  assert.equal(mutationCalls[0].reference, "checkoutRecovery.syncGuest");
  const ingress = harness.load("shared/checkoutRecoveryIngress.ts");
  const signed = mutationCalls[0].args;
  assert.equal(await ingress.verifyCheckoutRecoveryIngress(signed, signed.proof, process.env.CHECKOUT_RECOVERY_INGRESS_SECRET),true);
  assert.equal(await ingress.verifyCheckoutRecoveryIngress({...signed,operation:"refresh"},signed.proof,process.env.CHECKOUT_RECOVERY_INGRESS_SECRET),false,"The operation is signed");
  assert.equal(await ingress.verifyCheckoutRecoveryIngress({...signed,consentVersion:"other"},signed.proof,process.env.CHECKOUT_RECOVERY_INGRESS_SECRET),false,"The observed consent version is signed");
  assert.equal(await ingress.verifyCheckoutRecoveryIngress({...signed,basketVersion:"other"},signed.proof,process.env.CHECKOUT_RECOVERY_INGRESS_SECRET),false,"The basket revision is signed");

  const overLimit = await route.POST(request(Array.from({ length: 101 }, (_, index) => line(index))));
  assert.equal(overLimit.status, 400, "the public route rejects more than the shared domain limit");
  assert.equal(mutationCalls.length, 1, "over-limit input never reaches Convex");
  assert.equal((await route.POST(request([line(0)],{operation:"refresh"}))).status,400,"Automatic refresh requires a basket revision");
  assert.equal((await route.POST(request([line(0)],{operation:"disable"}))).status,400,"Operation and consent flag cannot disagree");
  assert.equal(mutationCalls.length,1,"Malformed lifecycle operations never reach Convex");
  mutationResponse={accepted:true,retry:true};
  const conflict=await route.POST(request([line(0)]));
  assert.equal(conflict.status,409,"Only a session revision mismatch asks the browser to retry");
  assert.deepEqual(await conflict.json(),{accepted:false},"The conflict response reveals no guest address or state");
  console.log("PASS guest recovery route line limit matches Convex: 100 accepted, 101 rejected before mutation.");
})().catch((error) => { console.error(error); process.exitCode = 1; });
