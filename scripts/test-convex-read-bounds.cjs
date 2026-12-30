const assert = require("node:assert/strict");
const { load, put, db } = require("./lib/rentalTestHarness.cjs");
process.env.ADMIN_TOKEN = "read-bounds-admin";

const catalog = load("convex/catalog.ts");
const inbox = load("convex/emailInbox.ts");
const chats = load("convex/rentalChat.ts");

(async () => {
  const active = put("listings", { slug: "fx3", title: "Sony FX3", category: "Cameras", active: true, pricing: { daily: 50 }, depositAmount: 100, demandScore: 4, components: [] });
  put("listings", { slug: "old", title: "Retired Camera", category: "Cameras", active: false, pricing: { daily: 10 }, depositAmount: 10, components: [] });
  put("listings", { slug: "lens", title: "Sony 24-70", category: "Lenses", active: true, pricing: { daily: 20 }, depositAmount: 20, demandScore: 1, components: [] });
  const listed = await catalog.listListings.handler({ db }, {});
  assert.deepEqual(listed.map(row => row.slug).sort(), ["fx3", "lens"]);
  assert.equal((await catalog.listListings.handler({ db }, { category: "Cameras" })).map(row => row._id).join(), active._id);
  assert.equal((await catalog.listListings.handler({ db }, { search: "24-70" }))[0].slug, "lens");

  const quiet = put("email_threads", { email: "quiet@example.invalid", subject: "Quiet", status: "open", createdAt: 1, updatedAt: 3, lastAt: 3, lastDirection: "in", lastText: "Hello", unreadOwner: 0 });
  const unread = put("email_threads", { email: "ask@example.invalid", subject: "Ask", status: "open", createdAt: 1, updatedAt: 2, lastAt: 2, lastDirection: "in", lastText: "Need kit", unreadOwner: 2 });
  const status = await inbox.adminInboxStatus.handler({ db }, { token: process.env.ADMIN_TOKEN });
  const full = await inbox.adminInbox.handler({ db }, { token: process.env.ADMIN_TOKEN });
  assert.equal(status.authorized, true);
  assert.equal(status.unread, full.items.reduce((total, thread) => total + (thread.rentalConversation ? 0 : thread.unreadOwner ?? 0), 0));
  assert.equal(status.unread, 2);
  assert.equal((await inbox.adminInboxStatus.handler({ db }, { token: "wrong" })).authorized, false);
  assert.equal(quiet.unreadOwner, 0);
  assert.equal(unread.unreadOwner, 2);

  const account = put("accounts", { email: "renter@example.invalid", emailVerifiedAt: 1, normalizedEmail: "renter@example.invalid" });
  put("normalized_account_email_migrations", { key: "accounts-v1", complete: true });
  const booking = put("bookings", { accountId: account._id, guestEmail: account.email, status: "confirmed", lineItems: [], total: 0 });
  put("chat_threads", { accountId: account._id, bookingId: booking._id, lastMessage: "Need a cable", updatedAt: 5, escalated: false });
  put("chat_threads", { accountId: account._id, lastMessage: "   ", updatedAt: 6, escalated: false });
  const adminInbox = await chats.adminInbox.handler({ db }, { token: process.env.ADMIN_TOKEN });
  assert.equal(adminInbox.authorized, true);
  assert.equal(adminInbox.items.length, 1);
  assert.equal(adminInbox.items[0]._id, booking._id);
  console.log("PASS catalogue, email status and admin inbox keep the same public rows with bounded reads");
})().catch(error => { console.error(error); process.exitCode = 1; });
