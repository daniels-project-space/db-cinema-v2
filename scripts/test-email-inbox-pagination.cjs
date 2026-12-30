const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { db, load, put } = require("./lib/rentalTestHarness.cjs");

process.env.ADMIN_TOKEN = "email-inbox-pagination-fixture";
const inbox = load("convex/emailInbox.ts");
const rentalChat = load("convex/rentalChat.ts");
const rows = Array.from({ length: 251 }, (_, index) => put("email_threads", {
  email: index === 250 ? "older-search-match@example.invalid" : `renter-${index}@example.invalid`,
  subject: index === 250 ? "Old rental conversation" : `Conversation ${index}`,
  status: "open",
  updatedAt: 10_000 - index,
  lastAt: 10_000 - index,
  lastDirection: "in",
  lastText: index === 250 ? "older-only phrase" : "Recent message",
  unreadOwner: 0,
}));

let paginateCalls = 0;
let rowsRead = 0;
const ctx = { db: Object.create(db) };
ctx.db.query = table => {
  assert.equal(table, "email_threads");
  const query = {
    withIndex(indexName) {
      assert.equal(indexName, "by_updated", "the inbox pages from its ordered index");
      return query;
    },
    order(direction) {
      assert.equal(direction, "desc");
      return query;
    },
    async paginate({ cursor, numItems }) {
      paginateCalls++;
      assert.ok(numItems <= 100, "a caller cannot request an unbounded page");
      const offset = cursor ? Number(cursor) : 0;
      const ordered = [...rows].sort((a, b) => b.updatedAt - a.updatedAt);
      const page = ordered.slice(offset, offset + numItems);
      rowsRead += page.length;
      const nextOffset = offset + page.length;
      const isDone = nextOffset >= ordered.length;
      return {
        page,
        isDone,
        continueCursor: isDone ? "" : String(nextOffset),
      };
    },
    take() {
      throw new Error("admin inbox must use bounded cursor pagination, not take()");
    },
  };
  return query;
};

(async () => {
  const firstInbound = put("email_messages", { direction: "in", text: "First email" });
  const newInbound = put("email_messages", { direction: "in", text: "New email" });
  const thread = put("email_threads", { unreadOwner: 2, updatedAt: 20_000, lastInboundMessageId: newInbound._id });
  const markRead = (observedAt, inboundMessageId) => inbox.markRead.handler({ db }, {
    token: process.env.ADMIN_TOKEN, threadId: thread._id, observedAt, inboundMessageId,
  });
  await markRead(20_000, firstInbound._id);
  assert.equal((await db.get(thread._id)).unreadOwner, 2, "A new inbound at the same timestamp stays unread for a stale reader");
  await markRead(20_000, newInbound._id);
  assert.equal((await db.get(thread._id)).unreadOwner, 0, "Reading the current thread snapshot clears its unread count");
  const legacy = put("email_threads", { unreadOwner: 1, updatedAt: 21_000 });
  await inbox.markRead.handler({ db }, { token: process.env.ADMIN_TOKEN, threadId: legacy._id, observedAt: 20_000 });
  assert.equal((await db.get(legacy._id)).unreadOwner, 1, "Older threads use the observed timestamp when they have no inbound ID");
  await inbox.markRead.handler({ db }, { token: process.env.ADMIN_TOKEN, threadId: legacy._id, observedAt: 21_000 });
  assert.equal((await db.get(legacy._id)).unreadOwner, 0, "An older thread remains markable as read");
  const alertThread = put("email_threads", { email:"alert-fixture@example.invalid", lastAt:100, updatedAt:100, unreadOwner:0 });
  const alertMessage = put("email_messages", { threadId:alertThread._id, direction:"out", state:"sent", at:1, text:"Original delivery at https://dbcinemarentals.com/account/access#PRIVATE_TOKEN" });
  for (let at=2; at<=43; at++) put("email_messages", { threadId:alertThread._id, direction:"in", state:"received", at, text:`History ${at}` });
  const highlighted = await inbox.adminThread.handler({ db }, { token:process.env.ADMIN_TOKEN, threadId:alertThread._id, highlightMessageId:alertMessage._id });
  assert.equal(highlighted.messages.length,40,"The regular thread stays bounded");
  assert(!highlighted.messages.some(row=>row._id===alertMessage._id));
  assert.equal(highlighted.highlightedMessage._id,alertMessage._id,"An older exact alert message is projected separately");
  assert.doesNotMatch(highlighted.highlightedMessage.text,/PRIVATE_TOKEN/);
  const foreignThread = put("email_threads", { email:"foreign-alert-fixture@example.invalid", lastAt:100, updatedAt:100, unreadOwner:0 });
  assert.equal((await inbox.adminThread.handler({ db }, { token:process.env.ADMIN_TOKEN, threadId:foreignThread._id, highlightMessageId:alertMessage._id })).highlightedMessage,null);
  assert.equal((await inbox.adminThread.handler({ db }, { token:"invalid", threadId:alertThread._id, highlightMessageId:alertMessage._id })).authorized,false);
  const quarantined = put("email_messages", { threadId:alertThread._id, direction:"out", state:"sent", at:2, text:"Quarantined", quarantineReason:"Provider mismatch" });
  assert.equal((await inbox.adminThread.handler({ db }, { token:process.env.ADMIN_TOKEN, threadId:alertThread._id, highlightMessageId:quarantined._id })).highlightedMessage,null);
  let cursor = null;
  let olderSearchMatch = null;
  let pageCount = 0;
  do {
    const result = await inbox.adminInboxPage.handler(ctx, {
      token: process.env.ADMIN_TOKEN,
      paginationOpts: { cursor, numItems: 50 },
    });
    assert.equal(result.authorized, true);
    pageCount++;
    olderSearchMatch ??= result.page.find(thread =>
      `${thread.email} ${thread.subject} ${thread.lastText}`.toLowerCase().includes("older-only phrase"),
    ) ?? null;
    cursor = result.continueCursor || null;
    if (result.isDone) break;
    assert.ok(cursor, "every non-final page exposes a continuation cursor");
  } while (pageCount < 10);

  assert.equal(pageCount, 6, "251 threads are reachable through six bounded pages of 50");
  assert.equal(rowsRead, 251, "each thread is read once across the cursor sequence");
  assert.ok(olderSearchMatch, "a search match on the oldest thread becomes reachable after loading older pages");
  assert.equal(paginateCalls, pageCount);

  const olderUnreadEmail = await db.get(olderSearchMatch._id);
  await db.patch(olderUnreadEmail._id, { unreadOwner: 2 });
  const unreadPage = (email) => inbox.adminInboxPage.handler({ db }, {
    token: process.env.ADMIN_TOKEN, unreadOnly: true, email,
    paginationOpts: { cursor: null, numItems: 50 },
  });
  for (const address of [undefined, olderUnreadEmail.email]) {
    const unread = await unreadPage(address);
    assert.deepEqual(unread.page.map(row => row._id), [olderUnreadEmail._id],
      "Unread mode reaches an old unread email without paging through newer read threads");
  }
  assert.deepEqual((await unreadPage(rows[0].email)).page, [], "Exact-address unread search excludes read mail");
  await db.patch(olderUnreadEmail._id, { unreadOwner: 0 });
  assert.deepEqual((await unreadPage()).page, [], "Reading the last unread thread removes it from the index");

  const clamped = await inbox.adminInboxPage.handler(ctx, {
    token: process.env.ADMIN_TOKEN,
    paginationOpts: { cursor: null, numItems: 10_000 },
  });
  assert.equal(clamped.page.length, 100, "even a large requested page is capped at 100 rows");

  let unauthorizedReads = 0;
  const deniedCtx = { db: Object.create(ctx.db) };
  deniedCtx.db.query = () => { unauthorizedReads++; throw new Error("unauthorized query touched storage"); };
  const denied = await inbox.adminInboxPage.handler(deniedCtx, {
    token: "wrong-token",
    paginationOpts: { cursor: null, numItems: 50 },
  });
  assert.equal(denied.authorized, false);
  assert.deepEqual(denied.page, []);
  assert.equal(unauthorizedReads, 0, "unauthorized access does not read inbox rows");

  put("normalized_account_email_migrations", { key: "accounts-v1", complete: true });
  const account = put("accounts", { email: "rental-owner@example.invalid", normalizedEmail: "rental-owner@example.invalid", emailVerifiedAt: 1 });
  const booking = put("bookings", { accountId: account._id });
  const otherBooking = put("bookings", { accountId: account._id });
  const scope = { accountId: account._id, email: account.email, verifiedRenterEmail: account.email, unreadOwner: 0 };
  const olderRentalEmail = put("email_threads", { ...scope, bookingId: booking._id, updatedAt: 1, subject: "Original rental" });
  put("email_threads", { ...scope, bookingId: otherBooking._id, updatedAt: 100_000, subject: "Different rental" });
  put("email_threads", { ...scope, bookingId: booking._id, updatedAt: 100_001, quarantineReason: "fixture mismatch" });
  const rentalLookupArgs = { token: process.env.ADMIN_TOKEN, bookingId: booking._id, email: account.email };
  const rentalLookupCtx = { db };
  const direct = await inbox.adminRentalEmailThread.handler(rentalLookupCtx, rentalLookupArgs);
  assert.equal(direct?._id, olderRentalEmail._id, "direct lookup ignores inbox pagination, neighbouring rentals, and quarantined threads");
  assert.equal(direct?.rentalReference,`DBC-${String(booking._id).slice(-8).toUpperCase()}`,"The exact linked reference is visible before a renter replies");
  const sameEmail = await inbox.adminInboxPage.handler(rentalLookupCtx,{token:process.env.ADMIN_TOKEN,email:account.email,paginationOpts:{cursor:null,numItems:50}});
  assert.equal(sameEmail.page.find(row=>row.subject==="Different rental")?.rentalReference,`DBC-${String(otherBooking._id).slice(-8).toUpperCase()}`);
  assert(sameEmail.page.some(row=>row.quarantineReason&&row.rentalReference===null),"Quarantined history cannot show an unverified rental reference");
  const outboundOnly = await inbox.adminThread.handler(rentalLookupCtx, { token: process.env.ADMIN_TOKEN, threadId: olderRentalEmail._id });
  assert.equal(outboundOnly.rentalConversation, null, "Outgoing-only history never becomes eligible for mirrored unread deduplication");
  assert.deepEqual(outboundOnly.rentalNavigation, { accountId: account._id, bookingId: booking._id }, "An authorized owner can open the exact verified rental even before an inbound reply exists");
  const foreignBooking = put("bookings", { accountId: "another-account" });
  const mismatchedThread = put("email_threads", { ...scope, bookingId: foreignBooking._id });
  const quarantinedThread = put("email_threads", { ...scope, bookingId: booking._id, quarantineReason: "sender mismatch" });
  for (const row of [mismatchedThread, quarantinedThread]) {
    const result = await inbox.adminThread.handler(rentalLookupCtx, { token: process.env.ADMIN_TOKEN, threadId: row._id });
    assert.equal(result.rentalNavigation, null, "Foreign and quarantined email threads cannot navigate to a rental");
  }
  const foreignAccess = await inbox.adminThread.handler(deniedCtx, { token: "wrong-token", threadId: olderRentalEmail._id });
  assert.equal(foreignAccess.authorized, false);
  assert.equal(foreignAccess.rentalNavigation, undefined, "Unprivileged requests cannot read a rental link");
  const searchResult = await inbox.adminInboxPage.handler(rentalLookupCtx, {
    token: process.env.ADMIN_TOKEN, email: account.email.toUpperCase(), paginationOpts: { cursor: null, numItems: 5 },
  });
  assert(searchResult.page.some(row => row._id === olderRentalEmail._id), "An exact email search can find a rental thread outside the loaded inbox pages");
  assert(searchResult.page.every(row => row.email === account.email), "An exact email search never returns threads for other addresses");
  const mirroredEmail = put("email_messages", { threadId: olderRentalEmail._id, direction: "in", bookingId: booking._id });
  const mirror = put("messages", { accountId: account._id, bookingId: booking._id, sender: "renter", meta: { channel: "email", emailThreadId: olderRentalEmail._id, emailMessageId: mirroredEmail._id } });
  await db.patch(mirroredEmail._id, { profileMessageId: mirror._id });
  const unmirroredEmail = put("email_messages", { threadId: olderRentalEmail._id, direction: "in", bookingId: booking._id });
  await db.patch(olderRentalEmail._id, { latestInboundMessageId: mirroredEmail._id, lastInboundMessageId: unmirroredEmail._id, unreadOwner: 1 });
  assert.equal((await inbox.adminRentalEmailThread.handler(rentalLookupCtx, rentalLookupArgs)).rentalConversation, null, "An older mirrored message cannot hide a new email from the Email unread queue");
  await db.patch(olderRentalEmail._id, { lastInboundMessageId: mirroredEmail._id });
  assert.deepEqual((await inbox.adminRentalEmailThread.handler(rentalLookupCtx, rentalLookupArgs)).rentalConversation, { accountId: account._id, bookingId: booking._id }, "The current mirrored inbound still routes to its rental conversation");
  assert.equal(await inbox.adminRentalEmailThread.handler(rentalLookupCtx, { ...rentalLookupArgs, email: "different@example.invalid" }), null, "unrelated recipient does not open a rental email");
  assert.equal(await inbox.adminRentalEmailThread.handler(deniedCtx, { ...rentalLookupArgs, token: "wrong-token" }), null, "direct lookup is restricted to admins");
  process.env.ADMIN_SESSION_CUSTOMER_READ_V2 = "enabled";
  try {
    await assert.rejects(inbox.adminRentalEmailThread.handler(deniedCtx, rentalLookupArgs), /migration is not ready/, "Scoped rollout cannot fall back to the shared admin token");
  } finally { delete process.env.ADMIN_SESSION_CUSTOMER_READ_V2; }
  assert.equal(unauthorizedReads, 0);

  put("chat_threads", { accountId: "fixture-account", bookingId: "fixture-booking", unreadOwner: 2, unreadRenter: 9 });
  put("chat_threads", { accountId: "fixture-account", unreadOwner: 1, unreadRenter: 4 });
  const unreadCtx = { db: Object.create(db) };
  assert.deepEqual(await rentalChat.unreadBreakdown.handler(unreadCtx, {
    token: process.env.ADMIN_TOKEN,
    admin: true,
  }), { rentals: 2, general: 1 }, "authenticated admin unread counts are owner-scoped and grouped by rental/support conversation");
  assert.deepEqual(await rentalChat.unreadBreakdown.handler(unreadCtx, {
    token: "wrong-token",
    admin: true,
  }), { rentals: 0, general: 0 }, "an unauthenticated admin query cannot read owner unread counts");

  const component = fs.readFileSync(path.join(__dirname, "../src/components/admin/RentalInbox.tsx"), "utf8");
  const adminPage = fs.readFileSync(path.join(__dirname, "../src/app/admin/page.tsx"), "utf8");
  const rentalConversation = fs.readFileSync(path.join(__dirname, "../src/components/rentals/RentalConversation.tsx"), "utf8");
  assert.match(component, /usePaginatedQuery_experimental\(\{\s*query: api\.emailInbox\.adminInboxPage/);
  assert.match(component, /const emailUnread = emailInbox\?\.authorized \? emailInbox\.unread : 0/);
  assert.match(component, /api\.emailInbox\.adminInboxStatus/);
  assert.match(component, /thread\.rentalConversation \? 0 : thread\.unreadOwner/);
  assert.match(adminPage, /adminEmailThreads\?\.authorized \? adminEmailThreads\.unread : 0/);
  assert.match(adminPage, /api\.emailInbox\.adminInboxStatus/);
  assert.match(adminPage, /const adminDataArgs = token && authed === true \? \{ token \} : "skip";/,
    "admin queries remain skipped until the token is authorized");
  assert.match(adminPage, /api\.rentalChat\.unreadBreakdown,\s*adminDataArgs === "skip" \? "skip" : \{ \.\.\.adminDataArgs, admin: true \}/,
    "only the authenticated admin query adds the owner-scoped unread flag");
  assert.doesNotMatch(adminPage, /api\.rentalChat\.unreadTotals/);
  assert.match(component, /\["emails", "Email", emailUnread\]/);
  assert.match(component, /key === "emails" \? " in recent threads" : ""/);
  assert.match(component, /<details aria-label="Email routing status"/);
  assert.match(component, /Per-thread reply routing is configured\. Live delivery still needs a test\./);
  assert.match(component, /emailPages\.loadMore\(50\)/);
  assert.match(component, /No matches in loaded emails\./);
  assert.match(component, /emailPages\.canLoadMore \? " Load older emails to search further\." : ""/,
    "search offers to load older emails only when another page is available");
  assert.match(component, /const visibleEmails = emailItems\s*\.filter\(\(thread\) => \{\s*if \(!emailSearch\) return true;/,
    "linked and standalone email threads share one searchable email list");
  assert.doesNotMatch(component, /linkedEmailMatches/,
    "linked threads do not render as a second search-only card");
  assert.match(component, /rentalNavigation \? "Open rental conversation" : "Open renter chat"/,
    "the selected linked email exposes the rental-specific conversation action");
  assert.match(component, /onOpenRenterChat: \(accountId: string, bookingId\?: string\) => void/);
  assert.match(rentalConversation, /email-chat-reply-routing/);
  console.log("PASS admin email inbox pagination and routing: exact mirrored rental emails stay searchable and open the rental chat; unread queries stay skipped until admin auth and then return only owner-scoped counts.");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
