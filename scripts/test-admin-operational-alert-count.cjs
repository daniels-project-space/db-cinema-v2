const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");

const page = fs.readFileSync(path.join(__dirname, "../src/app/admin/page.tsx"), "utf8");
assert.match(page, /api\.adminNotifications\.latest,[\s\S]*?operational: true/,
  "The dashboard requests operational alerts independently of chat volume");
assert.match(page, /<AdminDashboard[\s\S]*?alerts=\{operationalAlertCount\}/, "The Dashboard receives the operational count, not the raw notification row count");

const notifications = load("convex/adminNotifications.ts");
process.env.ADMIN_TOKEN = "dashboard-fixture-admin";
(async () => {
  const alert = put("admin_notifications", { eventKey: "manual-verification", kind: "verification_failure",
    title: "Verification needs attention", body: "Review the case", createdAt: 1, read: false });
  for (let index = 0; index < 325; index++) put("admin_notifications", { eventKey: `renter-message:${index}`,
    kind: "renter_message", title: "New rental message", body: "A renter replied", createdAt: index+2, read: false });
  const args = { token: process.env.ADMIN_TOKEN };
  assert.equal((await notifications.latest.handler({db}, args)).some(row => row._id === alert._id), false,
    "A chat burst fills the general feed window");
  assert.deepEqual((await notifications.latest.handler({db}, {...args, operational:true})).map(row=>row._id),[alert._id],
    "The older verification alert remains visible as an operational alert");
  assert.deepEqual(await notifications.latest.handler({db},{token:"renter",operational:true}),[],"Staff alerts require admin access");
  console.log("PASS admin dashboard surfaces operational alerts independently of chat activity.");
})().catch(error=>{console.error(error);process.exitCode=1;});
