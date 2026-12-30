const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load } = require("./lib/rentalTestHarness.cjs");

const { backgroundJobsEnabled } = load("convex/lib/backgroundJobs.ts");
assert.equal(backgroundJobsEnabled({}), true, "handler tests without a cloud URL still exercise jobs");
assert.equal(backgroundJobsEnabled({ CONVEX_CLOUD_URL: "https://zany-wolf-18.convex.cloud" }), true);
assert.equal(backgroundJobsEnabled({ CONVEX_CLOUD_URL: "https://honorable-pika-911.convex.cloud" }), false, "preview deployments stay quiet");
assert.equal(backgroundJobsEnabled({ CONVEX_CLOUD_URL: "https://veracious-wombat-196.convex.cloud" }), false, "dev deployments stay quiet");
assert.equal(backgroundJobsEnabled({ CONVEX_CLOUD_URL: "https://honorable-pika-911.convex.cloud", DBC_BACKGROUND_JOBS_ENABLED: "enabled" }), true);
assert.equal(backgroundJobsEnabled({ CONVEX_CLOUD_URL: "https://zany-wolf-18.convex.cloud", DBC_BACKGROUND_JOBS_ENABLED: "disabled" }), false);

const cronSource = fs.readFileSync(path.join(__dirname, "../convex/crons.ts"), "utf8");
assert.match(cronSource, /retry-rental-manager-delivery", \{ minutes: 5 \}/);
assert.match(cronSource, /sync-business-gmail", \{ minutes: 1 \}/);
assert.match(cronSource, /rental-email-recovery", \{ minutes: 1 \}/);
assert.match(cronSource, /reconcile-booking-stock-claims", \{ minutes: 1 \}/);
assert.doesNotMatch(cronSource, /internal\.sync\.syncHyggloReservations/);
assert.match(fs.readFileSync(path.join(__dirname, "../convex/sync.ts"), "utf8"), /export const syncHyggloReservations[\s\S]*if \(force === false\)/);
assert.doesNotMatch(
  fs.readFileSync(path.join(__dirname, "../convex/sync.ts"), "utf8").split("export const syncHyggloReservations")[1].split("export const")[0],
  /backgroundJobsEnabled/,
  "foreground stock refresh stays available on preview deployments",
);

const previous = process.env.CONVEX_CLOUD_URL;
process.env.CONVEX_CLOUD_URL = "https://veracious-wombat-196.convex.cloud";
try {
  const retry = load("convex/rmv2_webhook.ts").retryDue;
  let called = 0;
  return Promise.resolve(retry.handler({ runAction: async () => { called++; }, runQuery: async () => [] }, {})).then(() => {
    assert.equal(called, 0, "dev webhook retry exits before reading due deliveries");
    console.log("PASS background jobs stay off outside production and checkout stock refresh stays ungated");
  });
} finally {
  if (previous === undefined) delete process.env.CONVEX_CLOUD_URL;
  else process.env.CONVEX_CLOUD_URL = previous;
}
