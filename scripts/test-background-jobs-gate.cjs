const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load } = require("./lib/rentalTestHarness.cjs");

const { backgroundJobsEnabled } = load("convex/lib/backgroundJobs.ts");
assert.equal(backgroundJobsEnabled({}), true, "handler tests without a cloud URL still exercise jobs");
assert.equal(backgroundJobsEnabled({ CONVEX_CLOUD_URL: "https://zany-wolf-18.convex.cloud" }), true, "production runs crons with no flag set");
assert.equal(backgroundJobsEnabled({ CONVEX_SITE_URL: "https://zany-wolf-18.convex.site" }), true, "production site URL runs crons with no flag set");
assert.equal(backgroundJobsEnabled({ CONVEX_DEPLOYMENT: "prod:zany-wolf-18" }), true, "production deployment name runs crons with no flag set");
assert.equal(backgroundJobsEnabled({ CONVEX_CLOUD_URL: "https://honorable-pika-911.convex.cloud" }), false, "preview deployments stay quiet");
assert.equal(backgroundJobsEnabled({ CONVEX_CLOUD_URL: "https://veracious-wombat-196.convex.cloud" }), false, "dev deployments stay quiet");
assert.equal(backgroundJobsEnabled({ CONVEX_SITE_URL: "https://honorable-pika-911.convex.site" }), false, "preview site URL stays quiet");
assert.equal(backgroundJobsEnabled({ CONVEX_CLOUD_URL: "https://honorable-pika-911.convex.cloud", DBC_BACKGROUND_JOBS_ENABLED: "enabled" }), true);
assert.equal(backgroundJobsEnabled({ CONVEX_CLOUD_URL: "https://zany-wolf-18.convex.cloud", DBC_BACKGROUND_JOBS_ENABLED: "disabled" }), false);

const cronSource = fs.readFileSync(path.join(__dirname, "../convex/crons.ts"), "utf8");
assert.match(cronSource, /sweep-due-recovery-work", \{ minutes: 10 \}/);
assert.match(cronSource, /sync-business-gmail", \{ minutes: 5 \}/);
assert.doesNotMatch(cronSource, /rental-email-recovery/);
assert.doesNotMatch(cronSource, /reconcile-booking-stock-claims/);
assert.match(cronSource, /reconcile-rental-checkouts", \{ minutes: 5 \}/);
assert.doesNotMatch(cronSource, /internal\.sync\.syncHyggloReservations/);
assert.doesNotMatch(fs.readFileSync(path.join(__dirname, "../.github/workflows/deploy-convex-production.yml"), "utf8"), /DBC_BACKGROUND_JOBS_ENABLED/);
assert.match(fs.readFileSync(path.join(__dirname, "../convex/sync.ts"), "utf8"), /export const syncHyggloReservations[\s\S]*if \(force === false\)/);
assert.doesNotMatch(
  fs.readFileSync(path.join(__dirname, "../convex/sync.ts"), "utf8").split("export const syncHyggloReservations")[1].split("export const")[0],
  /backgroundJobsEnabled/,
  "foreground stock refresh stays available on preview deployments",
);

async function retryCalls(cloudUrl) {
  const previousUrl = process.env.CONVEX_CLOUD_URL;
  const previousFlag = process.env.DBC_BACKGROUND_JOBS_ENABLED;
  process.env.CONVEX_CLOUD_URL = cloudUrl;
  delete process.env.DBC_BACKGROUND_JOBS_ENABLED;
  try {
    const retry = load("convex/rmv2_webhook.ts").retryDue;
    let called = 0;
    await retry.handler({
      runAction: async () => { called++; },
      runQuery: async () => [],
    }, {});
    return called;
  } finally {
    if (previousUrl === undefined) delete process.env.CONVEX_CLOUD_URL;
    else process.env.CONVEX_CLOUD_URL = previousUrl;
    if (previousFlag === undefined) delete process.env.DBC_BACKGROUND_JOBS_ENABLED;
    else process.env.DBC_BACKGROUND_JOBS_ENABLED = previousFlag;
  }
}

(async () => {
  assert.equal(await retryCalls("https://veracious-wombat-196.convex.cloud"), 0, "dev webhook retry exits before reading due deliveries");
  assert.ok(await retryCalls("https://zany-wolf-18.convex.cloud") > 0, "production webhook retry runs when no background-job flag is set");
  console.log("PASS production crons run with no flag, and known non-live deployments stay quiet");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
