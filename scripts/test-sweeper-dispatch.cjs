const assert = require("node:assert/strict");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");

const previousUrl = process.env.CONVEX_CLOUD_URL;
const previousFlag = process.env.DBC_BACKGROUND_JOBS_ENABLED;
process.env.CONVEX_CLOUD_URL = "https://zany-wolf-18.convex.cloud";
delete process.env.DBC_BACKGROUND_JOBS_ENABLED;

const { sweep } = load("convex/sweeper.ts");
const scheduled = [];
const ctx = {
  db,
  scheduler: { runAfter: async (delay, ref, args) => scheduled.push({ delay, ref: String(ref), args }) },
};

(async () => {
  put("normalized_account_email_migrations", { key: "accounts-v1", complete: true });
  put("rental_case_identity_backfill", { key: "v1", completedAt: Date.now() });
  const idle = await sweep.handler(ctx, {});
  assert.equal(idle.kicked, 0, "idle sweeper schedules nothing");
  assert.deepEqual(scheduled.splice(0), []);

  const now = Date.now();
  put("rental_email_deliveries", { state: "pending", dueAt: now - 1, generation: 0 });
  put("booking_stock_claims", { state: "acquiring", retryAt: now - 1, attempts: 0 });
  put("restricted_identity_alert_jobs", { state: "pending", dueAt: now - 1 });
  const due = await sweep.handler(ctx, {});
  assert.ok(due.kicked >= 3, "due queues are dispatched");
  assert.ok(scheduled.some((row) => row.ref === "rentalEmailDelivery.dispatchDue" && row.delay === 0));
  assert.ok(scheduled.some((row) => row.ref === "bookingStockClaims.reconcile" && row.delay === 0));
  assert.ok(scheduled.some((row) => row.ref === "restrictedIdentityAlerts.dispatchDue" && row.delay === 0));

  scheduled.length = 0;
  process.env.CONVEX_CLOUD_URL = "https://veracious-wombat-196.convex.cloud";
  const gated = await sweep.handler(ctx, {});
  assert.equal(gated.kicked, 0, "non-live deployments stay quiet");
  assert.equal(scheduled.length, 0);

  console.log("PASS sweeper dispatch kicks due workers and stays idle otherwise");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  if (previousUrl === undefined) delete process.env.CONVEX_CLOUD_URL;
  else process.env.CONVEX_CLOUD_URL = previousUrl;
  if (previousFlag === undefined) delete process.env.DBC_BACKGROUND_JOBS_ENABLED;
  else process.env.DBC_BACKGROUND_JOBS_ENABLED = previousFlag;
});
