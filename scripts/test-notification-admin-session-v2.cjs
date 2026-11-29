const assert = require("node:assert/strict");
const { createHash, webcrypto } = require("node:crypto");
const harness = require("./lib/rentalTestHarness.cjs");
global.crypto ??= webcrypto;
const access = harness.load("convex/adminAccountSessionV2.ts");
let ready = false;
harness.setMock("./adminAccountSessionV2", { ...access, adminSessionMigrationReady: () => ready });
const notifications = harness.load("convex/adminNotifications.ts");
const telegram = harness.load("convex/ownerTelegram.ts");
const sessions = harness.load("convex/adminSessionsV2.ts");
const identity = "https://identity.example|notifications-fixture", read = "a".repeat(64), write = "b".repeat(64);
const hash = value => createHash("sha256").update(value).digest("hex");
const ctx = { db: harness.db, auth: { getUserIdentity: async () => ({ tokenIdentifier: identity }) }, scheduler: { runAfter: async () => {} } };
process.env.ADMIN_TOKEN = "legacy-notification-fixture";
process.env.ADMIN_SESSION_NOTIFICATIONS_V2 = "enabled";
const dataScopes = ["customers:read", "rentals:read", "payments:read", "verification:read"];
process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: ["settings:read", "settings:write", ...dataScopes] });

(async () => {
  assert.equal(access.adminSessionMigrationReady(), false);
  const flags = ["ADMIN_SESSION_CUSTOMER_READ_V2", "ADMIN_SESSION_CUSTOMER_WRITE_V2", "ADMIN_SESSION_RENTAL_CASES_V2", "ADMIN_SESSION_RETURN_CONTEXT_V2", "ADMIN_SESSION_DRONE_V2", "ADMIN_SESSION_VERIFICATION_V2", "ADMIN_SESSION_DIDIT_REVIEW_V2", "ADMIN_SESSION_BILLING_PORTAL_V2", "ADMIN_SESSION_CREDIT_V2", "ADMIN_SESSION_SWAP_STOCK_V2", "ADMIN_SESSION_ATTACHMENTS_V2", "ADMIN_SESSION_IDENTITY_ALERTS_V2", "ADMIN_SESSION_MEMBERSHIP_REFRESH_V2", "ADMIN_SESSION_STARRED_V2"];
  delete process.env.ADMIN_SESSION_NOTIFICATIONS_V2;
  for (const flag of flags) {
    process.env[flag] = "enabled";
    await assert.rejects(notifications.latest.handler(ctx, { token: process.env.ADMIN_TOKEN }), /not ready/, flag);
    await assert.rejects(notifications.subscribe.handler(ctx, { token: process.env.ADMIN_TOKEN }), /not ready/, flag);
    delete process.env[flag];
  }
  process.env.ADMIN_SESSION_NOTIFICATIONS_V2 = "enabled";
  for (const name of ["device", "latest", "settings", "subscribe", "disable", "acknowledge", "preferences", "retry"])
    await assert.rejects(notifications[name].handler(ctx, { token: process.env.ADMIN_TOKEN }), /not ready/, name);
  await assert.rejects(telegram.retry.handler(ctx, {token:process.env.ADMIN_TOKEN,notificationId:'missing'}), /not ready/, 'Telegram retry respects the same rollout gate');
  ready = true;
  for (const [token, scope] of [[read, "settings:read"], [write, "settings:write"]])
    await sessions.createSession.handler(ctx, { tokenDigest: hash(token), principalId: `admin:${hash(identity)}`, scopes: [scope, ...dataScopes], expiresAt: Date.now() + 60_000 });
  const settingsOnly = "c".repeat(64);
  await sessions.createSession.handler(ctx, { tokenDigest: hash(settingsOnly), principalId: `admin:${hash(identity)}`, scopes: ["settings:read", "settings:write"], expiresAt: Date.now() + 60_000 });
  for (const name of ["latest", "unreadPage", "priorityUnread", "settings"]) await assert.rejects(notifications[name].handler(ctx, { token: settingsOnly }), /unauthorized/, `${name} cannot disclose renter alerts to settings-only sessions`);
  for (const name of ["subscribe", "retry", "acknowledge"]) await assert.rejects(notifications[name].handler(ctx, { token: settingsOnly }), /unauthorized/, `${name} cannot forward or alter renter alerts with settings-only access`);
  await assert.rejects(telegram.retry.handler(ctx, { token: settingsOnly }), /unauthorized/);
  for (const scope of dataScopes) {
    process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: ["settings:read", "settings:write", ...dataScopes.filter(item => item !== scope)] });
    await assert.rejects(notifications.latest.handler(ctx, { token: read }), /unauthorized/);
    await assert.rejects(notifications.subscribe.handler(ctx, { token: write }), /unauthorized/);
  }
  process.env.ADMIN_SESSION_SCOPES_V2 = JSON.stringify({ [identity]: ["settings:read", "settings:write", ...dataScopes] });
  const device = harness.put("admin_push_subscriptions", { deviceId: "fixture-device", enabled: true, updatedAt: Date.now() });
  assert.equal((await notifications.device.handler(ctx, { token: read, deviceId: device.deviceId })).enabled, true);
  await assert.rejects(notifications.device.handler(ctx, { token: write, deviceId: device.deviceId }), /unauthorized/);
  await assert.rejects(notifications.disable.handler(ctx, { token: read, deviceId: device.deviceId }), /unauthorized/);
  await assert.rejects(notifications.disable.handler(ctx, { token: process.env.ADMIN_TOKEN, deviceId: device.deviceId }), /unauthorized/);
  await assert.rejects(notifications.disable.handler({ ...ctx, auth: { getUserIdentity: async () => ({ tokenIdentifier: "other" }) } }, { token: write, deviceId: device.deviceId }), /unauthorized/);
  await notifications.disable.handler(ctx, { token: write, deviceId: device.deviceId });
  const alert=harness.put('admin_notifications',{eventKey:'telegram-v2-fixture',kind:'human_request',title:'Fixture',body:'Fixture',read:false,createdAt:Date.now(),telegramStatus:'review',telegramAttempts:1,telegramLastError:'Telegram alert configuration is missing'});
  await assert.rejects(telegram.retry.handler(ctx,{token:read,notificationId:alert._id}),/unauthorized/,'Read-only sessions cannot retry delivery');
  await assert.rejects(telegram.retry.handler(ctx,{token:process.env.ADMIN_TOKEN,notificationId:alert._id}),/unauthorized/,'Legacy token is not accepted once V2 is enabled');
  await assert.rejects(telegram.retry.handler({...ctx,auth:{getUserIdentity:async()=>({tokenIdentifier:'other'})}},{token:write,notificationId:alert._id}),/unauthorized/,'The scoped session is bound to the admin identity');
  await telegram.retry.handler(ctx,{token:write,notificationId:alert._id});assert.equal(alert.telegramStatus,'queued');
  assert(harness.tables.get('admin_audit_log').some(entry=>entry.fn==='ownerTelegram.retry'),'Scoped retries are audited');
  assert.equal(device.enabled, false);
  assert(harness.tables.get("admin_audit_log").some(entry => entry.fn === "adminNotifications.disable"));
  await sessions.revoke.handler(ctx, { tokenDigest: hash(write) });
  await assert.rejects(notifications.disable.handler(ctx, { token: write, deviceId: device.deviceId }), /unauthorized/);
  await sessions.revoke.handler(ctx, { tokenDigest: hash(read) });
  await assert.rejects(notifications.latest.handler(ctx, { token: read }), /unauthorized/);
  delete process.env.ADMIN_SESSION_NOTIFICATIONS_V2;
  alert.telegramStatus='review';alert.telegramAttempts=1;alert.telegramLastError='Telegram alert configuration is missing';await telegram.retry.handler(ctx,{token:process.env.ADMIN_TOKEN,notificationId:alert._id});assert.equal(alert.telegramStatus,'queued','Legacy mode retains existing retry access');
  assert.equal((await notifications.device.handler(ctx, { token: process.env.ADMIN_TOKEN, deviceId: device.deviceId })).enabled, false);
  console.log("PASS notification admin session gate, scopes, identity, revocation, audit and legacy compatibility; readiness mocked only in test.");
})().catch(error => { console.error(error); process.exitCode = 1; });
