#!/usr/bin/env node
// Unified contact flow + in-chat cards. Run: node scripts/test-unified-contact-flow-and-cards.cjs
// Mocked: in-memory Convex db, scheduler, storage and mailer. Sends nothing and touches no deployment.
const fs = require("node:fs");
const path = require("node:path");
const H = require("./lib/rentalTestHarness.cjs");
const { load, db, put, tables, setMock } = H;
const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log("PASS", name); } else { fail++; console.log("FAIL", name, detail); } };

const mail = [];
setMock("./lib/mailer", { sendMail: async (_ctx, m) => { mail.push(m); return true; } });
const u = load("shared/unifiedConversation.ts");
const scheduled = [];
const storage = new Set();
const ctx = {
  db,
  scheduler: { runAfter: async (delay, ref, args) => { scheduled.push({ delay, ref, args }); } },
  storage: { delete: async (id) => storage.delete(id), getUrl: async (id) => "https://files.test/" + id, generateUploadUrl: async () => "https://upload.test/1" },
};
const contact = load("convex/contact.ts");
const unified = load("convex/unifiedContact.ts");
const unifiedLib = load("convex/lib/unifiedContact.ts");
const chat = load("convex/chat.ts");
const NOW = Date.now();
const rows = (table) => tables.get(table) ?? [];

(async () => {
  // ---------- labels + deep links ----------
  check("one label for every general conversation", ["Contact us", "Account support", "General support", "Support", "Email", "Website contact"].every(l => u.isLegacyGeneralLabel(l)) && u.unifiedConversationLabel({}) === "General conversation" && u.unifiedConversationLabel({ bookingId: "b1" }) === "Rental conversation");
  check("general deep link lands in the general web chat", u.chatConversationHref(null) === "https://dbcinemarentals.com/account?conversation=general#chat");
  check("rental deep link lands in that rental's chat", u.chatConversationHref("bk_1") === "https://dbcinemarentals.com/account?rental=bk_1#chat");

  // ---------- /contact + inbound email + web chat -> one customer thread ----------
  const r1 = await contact.submit.handler(ctx, { name: "Ana Diaz", email: "Ana@Example.com", message: "Do you have an FX3 free next week?", requestId: "req_contact_aaaaaaaaaaaa1" });
  const r2 = await contact.submit.handler(ctx, { name: "Ana Diaz", email: "ana@example.com", message: "Also need a 24-70 lens please", requestId: "req_contact_aaaaaaaaaaaa2" });
  const anaThreads = rows("email_threads").filter(t => t.email === "ana@example.com");
  check("/contact twice -> one email thread (no duplicates)", r1.id && r2.id && anaThreads.length === 1, JSON.stringify(anaThreads.map(t => t._id)));
  check("both enquiries are in that one thread", rows("email_messages").filter(m => m.threadId === anaThreads[0]._id && m.direction === "in").length === 2);
  check("thread carries the unified subject + unread count", anaThreads[0].subject === "DB Cinema Rentals · Ana Diaz" && anaThreads[0].unreadOwner === 2, JSON.stringify(anaThreads[0]));
  const reused = await unifiedLib.reusableGeneralEmailThread(ctx, "ANA@example.com ");
  check("a fresh info@ email from the same sender joins the same thread", reused && reused._id === anaThreads[0]._id);
  put("email_threads", { email: "bo@example.com", subject: "rental", bookingId: "bookings-x", status: "open", createdAt: NOW, updatedAt: NOW, lastAt: NOW, lastDirection: "in", lastText: "", unreadOwner: 0 });
  put("email_threads", { email: "bo@example.com", subject: "q", quarantineReason: "spoof", status: "open", createdAt: NOW, updatedAt: NOW, lastAt: NOW, lastDirection: "in", lastText: "", unreadOwner: 0 });
  put("email_threads", { email: "bo@example.com", subject: "linked", accountId: "accounts-other", status: "open", createdAt: NOW, updatedAt: NOW, lastAt: NOW, lastDirection: "in", lastText: "", unreadOwner: 0 });
  put("email_threads", { email: "bo@example.com", subject: "old", status: "closed", createdAt: NOW - 90 * 864e5, updatedAt: NOW - 90 * 864e5, lastAt: 0, lastDirection: "in", lastText: "", unreadOwner: 0 });
  check("never reuses rental, quarantined, account-linked or long-closed threads", (await unifiedLib.reusableGeneralEmailThread(ctx, "bo@example.com")) === null);
  const inbox = read("convex/emailInbox.ts");
  check("inbound email path reuses the general thread only for unverified, non-rental mail", /if \(!thread && !quarantineReason && !args\.replyThreadId && !args\.disableHeaderThreading && !hasBookingReference && !messageBookingId && !privateReplyThread\) \{\s*thread = await reusableGeneralEmailThread\(ctx, email\);/.test(inbox));
  const contactPage = read("src/app/contact/page.tsx");
  check("signed-in /contact posts straight into the member's general web chat", /sendToAccountChat\(\{ token, text: message, requestId \}\)/.test(contactPage));

  // ---------- web chat presence, auto-pause, single nudge ----------
  const account = put("accounts", { email: "cam@example.com", name: "Cam Lee" });
  put("sessions", { token: "tok-cam", accountId: account._id, expiresAt: NOW + 864e5 });
  const thread = put("chat_threads", { accountId: account._id, escalated: false, updatedAt: NOW, unreadOwner: 0, unreadRenter: 0 });
  const presence0 = await unified.adminChatPresence.handler(ctx, { token: process.env.ADMIN_TOKEN ?? "x", accountId: account._id });
  check("admin presence query is admin-only", presence0.authorized === false || presence0.active === false);
  await unified.markChatActive.handler(ctx, { token: "tok-cam" });
  check("open chat heartbeat records renter activity", typeof thread.renterActiveAt === "number" && NOW - thread.renterActiveAt < 5000);
  const throttled = await unified.markChatActive.handler(ctx, { token: "tok-cam" });
  check("heartbeat writes are throttled", throttled.throttled === true);
  check("unknown session cannot mark activity", (await unified.markChatActive.handler(ctx, { token: "nope" })).ok === false);
  const ownerMsg = put("messages", { accountId: account._id, sender: "owner", text: "Yes, the FX3 is free — want me to hold it?", at: Date.now() });
  const routingActive = await unified.chatReplyEmailRouting.handler(ctx, { chatMessageId: ownerMsg._id });
  check("reply email auto-pauses while the renter is active in web chat", routingActive.paused === true);
  check("email reply action enforces the pause before reserving a send", /chatReplyEmailRouting[\s\S]{0,200}RENTER_ACTIVE_IN_CHAT[\s\S]{0,400}reserveChatOwnerReply/.test(inbox));
  let due = await unified.chatReplyNudgeDue.handler(ctx, { accountId: account._id, messageId: ownerMsg._id });
  check("no nudge while the renter is active in chat", due.sent === false && due.reason === "active_in_chat", JSON.stringify(due));
  thread.renterActiveAt = Date.now() - 20 * 60 * 1000; // closed the tab 20 min ago
  const routingAway = await unified.chatReplyEmailRouting.handler(ctx, { chatMessageId: ownerMsg._id });
  check("away renter: reply email goes out with the chat deep link", routingAway.paused === false && routingAway.includeChatLink === true);
  due = await unified.chatReplyNudgeDue.handler(ctx, { accountId: account._id, messageId: ownerMsg._id });
  check("unread reply after they left -> one nudge queued", due.sent === true && rows("chat_reply_nudges").length === 1, JSON.stringify(due));
  const sendJob = scheduled.findLast(s => s.ref === "unifiedContact.sendChatReplyNudge");
  const actionCtx = { runQuery: (_ref, args) => unified.chatReplyNudgePayload.handler(ctx, args), runMutation: (_ref, args) => unified.finishChatReplyNudge.handler(ctx, args) };
  const sent = await unified.sendChatReplyNudge.handler(actionCtx, sendJob.args);
  check("nudge email is sent once with a deep link to that exact chat", sent.sent && mail.length === 1 && mail[0].to === "cam@example.com" && mail[0].html.includes("https://dbcinemarentals.com/account?conversation=general#chat") && mail[0].deliveryKey.startsWith("chat-reply-nudge:"), JSON.stringify(mail[0]?.subject));
  check("nudge row is finished as sent", rows("chat_reply_nudges")[0].state === "sent");
  due = await unified.chatReplyNudgeDue.handler(ctx, { accountId: account._id, messageId: ownerMsg._id });
  check("dedupe: same message never nudges twice", due.sent === false && due.reason === "already_nudged");
  const ownerMsg2 = put("messages", { accountId: account._id, sender: "bot", text: "Gaffer here — I can also add a mic.", at: Date.now() + 1 });
  due = await unified.chatReplyNudgeDue.handler(ctx, { accountId: account._id, messageId: ownerMsg2._id });
  check("cooldown: a second reply within 12h does not email again", due.sent === false && due.reason === "cooldown", JSON.stringify(due));
  const burstOld = put("messages", { accountId: account._id, sender: "owner", text: "one", at: Date.now() + 2 });
  put("messages", { accountId: account._id, sender: "owner", text: "two", at: Date.now() + 3 });
  thread.renterChatNudgedAt = undefined;
  due = await unified.chatReplyNudgeDue.handler(ctx, { accountId: account._id, messageId: burstOld._id });
  check("a burst of replies sends at most one nudge (latest only)", due.sent === false && due.reason === "superseded");
  const decisionRead = u.chatReplyNudgeDecision({ message: { sender: "owner", at: 10, _creationTime: 10 }, thread: { renterReadCreationTime: 11 }, alreadyNudgedForMessage: false, email: "a@b.co", now: 1e9 });
  check("already-read replies never nudge", decisionRead.send === false && decisionRead.reason === "read");
  const queued = read("convex/rentalChat.ts").includes("await queueChatReplyNudge(ctx, { accountId: a._id, bookingId, messageId });") && read("convex/chat.ts").includes("await queueChatReplyNudge(ctx,{accountId,bookingId,messageId:botMessageId});");
  check("admin replies and Gaffer replies both queue the unread check", queued);
  const routingUnlinked = u.emailReplyRouting({ linkedAccount: false, thread: null, now: NOW });
  check("email-only customers always get their email reply", routingUnlinked.sendEmail === true && routingUnlinked.includeChatLink === false);
  check("general email replies carry an 'Open your conversation' chat link", inbox.includes('"Open your conversation"') && /else if \(claim\.accountId\) \{[\s\S]{0,200}chatConversationHref\(null\)/.test(inbox));

  // ---------- guest -> member conversion ----------
  const guestMsgs = [{ role: "user", content: "Hi, do you deliver to Hackney?" }, { role: "assistant", content: "Yes — courier delivery in London from £15." }, { role: "user", content: "Great, I'll make an account." }];
  const transcript = u.buildGuestTranscript(guestMsgs);
  const parsed = u.parseGuestTranscript(transcript);
  check("guest transcript keeps every turn with roles", parsed.length === 3 && parsed[0].role === "renter" && parsed[1].role === "gaffer" && parsed[2].text.includes("make an account"));
  const long = u.buildGuestTranscript(Array.from({ length: 200 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: "message " + i + " " + "x".repeat(80) })));
  check("very long guest chats keep the newest turns and fit the 8000 cap", long.length <= 8000 && long.startsWith("[") && long.includes("message 199"));
  const member = put("accounts", { email: "dee@example.com", name: "Dee" });
  put("sessions", { token: "tok-dee", accountId: member._id, expiresAt: NOW + 864e5 });
  const imported = await chat.importGuestHistory.handler(ctx, { token: "tok-dee", requestId: "guest_abcdefghijklmnopqr", transcript });
  const importedMsg = await db.get(imported.messageId);
  const memberThread = rows("chat_threads").find(t => t.accountId === member._id && !t.bookingId);
  check("sign-up converts the guest chat into the member's general conversation", importedMsg && importedMsg.accountId === member._id && !importedMsg.bookingId && importedMsg.meta.kind === "guest_history" && importedMsg.meta.entries === 3 && memberThread);
  check("full guest history is preserved and visible to admin", importedMsg.text.includes("Hackney") && importedMsg.text.includes("from £15") && memberThread.lastMessage === "Guest chat moved into this conversation");
  const again = await chat.importGuestHistory.handler(ctx, { token: "tok-dee", requestId: "guest_abcdefghijklmnopqr", transcript });
  check("conversion is idempotent (both tabs / retries)", again.duplicate === true && rows("messages").filter(m => m.meta?.kind === "guest_history").length === 1);
  const handoffSrc = read("src/components/account/GuestChatHandoff.tsx"), bubble = read("src/components/BotBubble.tsx"), layout = read("src/app/layout.tsx");
  check("guest chat auto-saves for conversion and auto-imports on sign-in", bubble.includes("persistGuestHandoff(msgs)") && /autoTried\.current = handoff\.requestId;\s*void save\(handoff\);/.test(handoffSrc) && layout.includes("<GuestChatAutoConvert />"));
  check("saved guest chats expire after 24h on shared devices", handoffSrc.includes("GUEST_HANDOFF_TTL_MS = 24 * 60 * 60 * 1000"));

  // ---------- Details + image upload card ----------
  const bad = u.validateDetailsCard({ name: "A", email: "nope", phone: "12", file: { contentType: "application/x-msdownload", size: 10, name: "a.exe" } });
  check("details card validates name, email, phone and file type", !bad.ok && bad.errors.name && bad.errors.email && bad.errors.phone && bad.errors.file);
  check("details card rejects files over 8 MB", !u.validateDetailsCard({ name: "Ana Diaz", email: "a@b.co", file: { contentType: "image/png", size: 9 * 1024 * 1024, name: "x.png" } }).ok);
  check("details card needs something useful beyond name/email", !u.validateDetailsCard({ name: "Ana Diaz", email: "a@b.co" }).ok);
  const fileId = "_storage-photo1"; storage.add(fileId);
  put("_storage", { _id: fileId, contentType: "image/jpeg", size: 240000 });
  const card = await unified.submitDetailsCard.handler(ctx, { token: "tok-cam", requestId: "card_req_aaaaaaaaaaaa1", name: "Cam Lee", email: "cam@example.com", phone: "07700 900123", shootDates: "14–16 Jan", notes: "Music video, need pickup at 9am", storageId: fileId, fileName: "proof.jpg" });
  const cardRow = await db.get(card.cardId), cardMsg = await db.get(card.messageId);
  check("details card saves to the conversation as a renter message", cardMsg && cardMsg.sender === "renter" && cardMsg.accountId === account._id && cardMsg.meta.kind === "details_card" && cardMsg.meta.hasFile === true && cardMsg.text.includes("Shoot dates: 14–16 Jan"));
  check("details card stores the profile fields and file privately", cardRow.phone === "07700 900123" && cardRow.storageId === fileId && cardRow.contentType === "image/jpeg" && cardRow.messageId === card.messageId);
  const cardAgain = await unified.submitDetailsCard.handler(ctx, { token: "tok-cam", requestId: "card_req_aaaaaaaaaaaa1", name: "Cam Lee", email: "cam@example.com", notes: "dup" });
  check("details card retry is idempotent", cardAgain.duplicate === true && rows("chat_detail_cards").length === 1);
  const exeId = "_storage-exe"; storage.add(exeId); put("_storage", { _id: exeId, contentType: "application/x-msdownload", size: 1000 });
  let rejected = false; try { await unified.submitDetailsCard.handler(ctx, { token: "tok-cam", requestId: "card_req_aaaaaaaaaaaa2", name: "Cam Lee", email: "cam@example.com", notes: "x", storageId: exeId, fileName: "a.exe" }); } catch (e) { rejected = e?.data?.code === "INVALID_DETAILS"; }
  check("unsafe uploads are rejected server-side and deleted", rejected && !storage.has(exeId));
  let guestBlocked = false; try { await unified.submitDetailsCard.handler(ctx, { token: "nope", requestId: "card_req_aaaaaaaaaaaa3", name: "X Y", email: "x@y.co", notes: "x" }); } catch (e) { guestBlocked = e?.data?.code === "SIGN_IN_REQUIRED"; }
  check("signed-out visitors get the sign-up card instead of uploading", guestBlocked && u.suggestedChatCard("can I send you a photo of my ID?", false) === "signup" && u.suggestedChatCard("can I upload my proof of address", true) === "details");

  // ---------- Account creation card ----------
  const su = u.validateSignupCard({ name: "", email: "x", password: "short", acceptedTerms: false });
  check("sign-up card validates name, email, password and terms", !su.ok && su.errors.name && su.errors.email && su.errors.password && su.errors.acceptedTerms);
  const suOk = u.validateSignupCard({ name: " Ana  Diaz ", email: " Ana@Example.com ", password: "correct horse", acceptedTerms: true });
  check("sign-up card normalises valid input", suOk.ok && suOk.value.name === "Ana Diaz" && suOk.value.email === "ana@example.com");
  const cardsSrc = read("src/components/chat/ChatCards.tsx");
  check("completing sign-up in the card saves the guest chat for auto-conversion first", /persistGuestHandoff\(guestMessages\);\s*try \{\s*await signUp\(/.test(cardsSrc) && cardsSrc.includes('"chat", undefined, { termsVersion, privacyNoticeVersion: CURRENT_PRIVACY_NOTICE_VERSION }'));
  check("chat widget offers both cards naturally (shortcut + intent)", bubble.includes("<ChatCardShortcuts") && bubble.includes("suggestedChatCard(t, !!account.token)") && bubble.includes("<DetailsUploadCard") && bubble.includes("<SignupChatCard"));

  // ---------- Admin Messages grouped by customer ----------
  const grouped = u.groupConversationsByCustomer([
    { kind: "chat", accountId: "acc1", updatedAt: 5, unread: 1 },
    { kind: "chat", accountId: "acc1", bookingId: "bk1", updatedAt: 9, unread: 0 },
    { kind: "email", threadId: "t1", email: "Cam@Example.com", updatedAt: 7, unread: 2 },
    { kind: "email", threadId: "t2", email: "solo@example.com", updatedAt: 1, unread: 0 },
  ], { acc1: "cam@example.com" });
  check("chat + rental + email for one person form one customer group", grouped.length === 2 && grouped[0].accountId === "acc1" && grouped[0].conversations.length === 3 && grouped[0].unread === 3);
  check("general conversation is listed before rental ones", grouped[0].conversations[0].bookingId == null && grouped[0].conversations[0].label === "General conversation");
  const adminQ = await unified.adminCustomerConversations.handler(ctx, { token: "not-admin" });
  check("customer grouping query is admin-only", adminQ.authorized === false && adminQ.groups.length === 0);
  check("admin Messages renders the by-customer view", read("src/app/admin/page.tsx").includes("<CustomerConversations token={token}"));
  const inboxUi = read("src/components/admin/RentalInbox.tsx");
  check("admin inbox uses unified labels", !inboxUi.includes('"Account support"') && !inboxUi.includes('["general", "Support"') && inboxUi.includes('["general", "General"'));

  console.log("\n" + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch((error) => { console.error("FAIL harness", error); process.exit(1); });
