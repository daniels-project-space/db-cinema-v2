const assert = require("node:assert/strict");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");

process.env.ADMIN_TOKEN = "fixture-admin";
const inbox = load("convex/emailInbox.ts");
const notifications = load("convex/renterNotifications.ts");
const chat = load("convex/rentalChat.ts");
const now = Date.now();
const email = "legacy-owner@example.invalid";
const account = put("accounts", { email, normalizedEmail: email, emailVerifiedAt: now - 1000 });
const booking = put("bookings", { guestEmail: email, status: "confirmed" });
const session = put("sessions", { accountId: account._id, expiresAt: now + 100000 });
const subscription = put("renter_push_subscriptions", { accountId: account._id, sessionId: session._id, enabled: true, updatedAt: 1, messagesEnabled: true, bookingEnabled: true });
const inbound = put("email_messages", { direction: "in", bookingId: booking._id, at: now });
const thread = put("email_threads", { accountId: account._id, bookingId: booking._id, email, verifiedRenterEmail: email, latestInboundMessageId: inbound._id, updatedAt: now });
const message = put("messages", { accountId: account._id, bookingId: booking._id, sender: "renter", at: now, text: "Question", meta: { channel: "email", emailThreadId: String(thread._id), emailMessageId: String(inbound._id) } });
Object.assign(inbound, { threadId: thread._id, profileMessageId: message._id });
const notification = put("renter_notifications", { accountId: account._id, bookingId: booking._id, kind: "messages", createdAt: now, messageAt: now });
const ctx = { db };
async function claim(id) {
  const delivery = put("renter_push_deliveries", { subscriptionId: subscription._id, notificationId: notification._id, subscriptionUpdatedAt: 1, status: "queued", nextAttemptAt: 0, attempts: 0 });
  const result = await notifications.claim.handler(ctx, { deliveryId: delivery._id, claimId: id });
  return { result, delivery };
}
async function projected() {
  const result = await inbox.adminInbox.handler(ctx, { token: "fixture-admin" });
  return result.items.find(item => item._id === thread._id).rentalConversation;
}
(async () => {
  assert.equal(await projected(), null, "an unmigrated legacy address must not join inbox and rental");
  assert.equal((await claim("unmigrated")).delivery.status, "skipped");
  assert.equal((await chat.migrateLegacyUnread.handler(ctx, { cursor: null })).migrated, 0);
  const migration = put("normalized_account_email_migrations", { key: "accounts-v1", complete: true });
  const duplicate = put("accounts", { email, normalizedEmail: email, emailVerifiedAt: now - 1000 });
  assert.equal(await projected(), null, "a duplicate verified address is ambiguous");
  assert.equal((await claim("duplicate")).delivery.status, "skipped");
  assert.equal((await chat.migrateLegacyUnread.handler(ctx, { cursor: null })).migrated, 0);
  await db.delete(duplicate._id);
  assert.deepEqual(await projected(), { accountId: account._id, bookingId: booking._id });
  assert.ok((await claim("unique")).result, "a unique verified owner receives the notification");
  assert.equal((await chat.migrateLegacyUnread.handler(ctx, { cursor: null })).migrated, 1);
  await db.patch(migration._id, { complete: false });
  await db.patch(booking._id, { accountId: account._id });
  assert.ok(await projected(), "explicitly linked rentals do not depend on legacy email migration");
  assert.ok((await claim("linked")).result);
  console.log("PASS communication ownership: inbox projection, push dispatch and unread migration reject ambiguous legacy ownership and retain explicit account links.");
})().catch(error => { console.error(error); process.exitCode = 1; });
