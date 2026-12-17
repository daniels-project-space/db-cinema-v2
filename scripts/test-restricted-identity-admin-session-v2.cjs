const assert = require("node:assert/strict");
const { createHash, webcrypto } = require("node:crypto");
const harness = require("./lib/rentalTestHarness.cjs");
global.crypto ??= webcrypto;
const access = harness.load("convex/adminAccountSessionV2.ts");
let ready = false;
harness.setMock("./adminAccountSessionV2", { ...access, adminSessionMigrationReady: () => ready });
const alerts = harness.load("convex/restrictedIdentityAlerts.ts");
const sessions = harness.load("convex/adminSessionsV2.ts");
const identity = "https://identity.example|restricted-alert-fixture", read = "a".repeat(64), write = "b".repeat(64);
const hash = value => createHash("sha256").update(value).digest("hex");
const scheduled=[];
const ctx = { db: harness.db, scheduler: { runAfter: async (...args) => scheduled.push(args) }, auth: { getUserIdentity: async () => ({ tokenIdentifier: identity }) } };
process.env.ADMIN_TOKEN = "legacy-alert-fixture";
process.env.ADMIN_SESSION_IDENTITY_ALERTS_V2 = "enabled";
process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: ["verification:read", "verification:write"] });

(async () => {
  assert.equal(access.adminSessionMigrationReady(), false);
  for (const name of ["attention", "recheckAttention", "retry", "retryRecheck"])
    await assert.rejects(alerts[name].handler(ctx, { token: process.env.ADMIN_TOKEN }), /not ready/, name);
  ready = true;
  for (const [token, scope] of [[read, "verification:read"], [write, "verification:write"]])
    await sessions.createSession.handler(ctx, { tokenDigest: hash(token), principalId: `admin:${hash(identity)}`, scopes: [scope], expiresAt: Date.now() + 60_000 });
  const booking = harness.put("bookings", {status:"confirmed", idVerificationSource:"didit", diditSessionId:"current-didit"});
  const closedRental = harness.put("bookings", {status:"cancelled"});
  for (let index=0; index<24; index++) harness.put("restricted_identity_alert_jobs", {
    bookingId:closedRental._id,state:"attention",generation:1,attempts:5,dueAt:1+index,updatedAt:1,
  });
  const replacedSession = harness.put("restricted_identity_alert_jobs", {bookingId:booking._id,sessionId:"old-didit",state:"attention",generation:1,attempts:5,dueAt:30,updatedAt:30});
  const job = harness.put("restricted_identity_alert_jobs", { bookingId: booking._id, sessionId:"current-didit", state: "attention", generation: 1, attempts: 5, updatedAt: Date.now(), dueAt: Date.now() });
  assert.deepEqual((await alerts.attention.handler(ctx, { token: read })).map(row=>row.id),[job._id],"Closed and replaced scans cannot hide an actionable identity check");
  assert.equal(replacedSession.state,"attention","Read cleanup preserves the original audit job");
  await assert.rejects(alerts.attention.handler(ctx, { token: write }), /unauthorized/);
  await assert.rejects(alerts.retry.handler(ctx, { token: read, id: job._id }), /unauthorized/);
  await assert.rejects(alerts.retry.handler(ctx, { token: process.env.ADMIN_TOKEN, id: job._id }), /unauthorized/);
  await assert.rejects(alerts.retry.handler({ ...ctx, auth: { getUserIdentity: async () => ({ tokenIdentifier: "other" }) } }, { token: write, id: job._id }), /unauthorized/);
  await assert.rejects(alerts.retry.handler(ctx, { token: write, id: job._id, generation: 0 }), /changed/);
  assert.equal(job.state, "attention", "A stale button cannot start a newer identity job");
  await assert.rejects(alerts.retry.handler(ctx, { token: write, id: replacedSession._id, generation: 1 }), /no longer current/);
  await harness.db.patch(booking._id,{status:"cancelled"});
  await assert.rejects(alerts.retry.handler(ctx, { token: write, id: job._id, generation: 1 }), /no longer current/);
  assert.equal(scheduled.length,0,"Obsolete scan retries dispatch no work");
  await harness.db.patch(booking._id,{status:"confirmed"});
  await alerts.retry.handler(ctx, { token: write, id: job._id, generation: 1 });
  assert.equal(scheduled.length,1,"A valid retry dispatches immediately");
  assert.equal(job.state, "pending");
  const account = harness.put("accounts",{email:"fixture@example.invalid",blockedAt:100,restrictionClass:"identity_safety_blacklist"});
  const unrestricted = harness.put("accounts",{email:"old@example.invalid",blockedAt:100,restrictionClass:"access_only"});
  for (let index=0; index<24; index++) harness.put("restricted_identity_recheck_jobs", {
    accountId:unrestricted._id,blockedAt:100,state:"attention",generation:1,attempts:5,dueAt:1+index,updatedAt:1,
  });
  const recheck = harness.put("restricted_identity_recheck_jobs", { accountId: account._id,blockedAt:100, state: "attention", generation: 4, attempts: 5, updatedAt: Date.now(), dueAt: Date.now() });
  const notification = harness.put("admin_notifications", { eventKey: `restricted-account-recheck-failed:${recheck._id}:4`, kind: "identity_match", title: "Restricted identity check needs attention", read: false });
  assert.deepEqual((await alerts.recheckAttention.handler(ctx, { token: read })).map(row=>row.id),[recheck._id],"An access-only restriction does not hide a current identity recheck");
  await assert.rejects(alerts.retryRecheck.handler(ctx, { token: write, id: recheck._id, generation: 3 }), /changed/);
  assert.equal(notification.read, false, "A stale account retry cannot clear a newer alert");
  await harness.db.patch(account._id,{restrictionClass:"access_only"});
  await assert.rejects(alerts.retryRecheck.handler(ctx, { token: write, id: recheck._id, generation: 4 }), /no longer current/);
  assert.equal(scheduled.length,1,"A reclassified account dispatches no scan");
  assert.equal(notification.read,false);
  await harness.db.patch(account._id,{restrictionClass:"identity_safety_blacklist"});
  await alerts.retryRecheck.handler(ctx, { token: write, id: recheck._id, generation: 4 });
  assert.equal(scheduled.length,2,"A valid account recheck dispatches immediately");
  assert(scheduled.every(([,ref])=>ref==="restrictedIdentityAlerts.dispatchDue"));
  assert.equal(recheck.state, "pending"); assert.equal(recheck.generation, 5);
  assert.equal(notification.read, true, "Retrying resolves the corresponding failure alert without leaving a stale duplicate");
  assert(harness.tables.get("admin_audit_log").some(entry => entry.fn === "restrictedIdentityAlerts.retry"));
  await sessions.revoke.handler(ctx, { tokenDigest: hash(write) });
  await assert.rejects(alerts.retry.handler(ctx, { token: write, id: job._id }), /unauthorized/);
  await sessions.revoke.handler(ctx, { tokenDigest: hash(read) });
  await assert.rejects(alerts.attention.handler(ctx, { token: read }), /unauthorized/);
  delete process.env.ADMIN_SESSION_IDENTITY_ALERTS_V2;
  assert.deepEqual(await alerts.attention.handler(ctx, { token: process.env.ADMIN_TOKEN }), []);
  console.log("PASS restricted identity alert session gate, scopes, identity, revocation, audit and legacy compatibility; readiness mocked only in test.");
})().catch(error => { console.error(error); process.exitCode = 1; });
