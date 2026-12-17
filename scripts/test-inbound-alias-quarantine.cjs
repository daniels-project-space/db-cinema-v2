const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const { load, setMock, put, db, docs } = require("./lib/rentalTestHarness.cjs");

process.env.INBOUND_EMAIL_SECRET = "fixture-secret";
process.env.INBOUND_REPLY_ADDRESS = "inbox@resend.example.invalid";
process.env.NEXT_PUBLIC_CONVEX_URL = "https://example.invalid";
process.env.GMAIL_INBOUND_ENABLED = "true";
const parser = load("src/lib/inboundEmail.ts");
const domain = process.env.INBOUND_REPLY_ADDRESS;
const key = "a".repeat(24);
const other = "b".repeat(24);
const alias = `gaffer+${key}@resend.example.invalid`;
assert.deepEqual(parser.inboundReplyRoute(domain, "info@example.invalid", `Renter <${alias}>`), { kind: "reply", key });
assert.deepEqual(parser.inboundReplyRoute(domain, alias, alias.toUpperCase()), { kind: "reply", key });
assert.equal(parser.inboundReplyRoute(domain, alias, `gaffer+${other}@resend.example.invalid`).kind, "quarantine");
assert.equal(parser.inboundReplyRoute(domain, `gaffer+${key}@attacker.invalid`).kind, "quarantine");
assert.equal(parser.inboundReplyRoute(domain, "gaffer+short@resend.example.invalid").kind, "quarantine");
assert.equal(parser.inboundReplyRoute(undefined, alias).kind, "quarantine");
assert.equal(parser.inboundReplyRoute(domain, "info@example.invalid").kind, "none");

const inbox = load("convex/emailInbox.ts");
const followUp = load("convex/followUp.ts");
const thread = put("email_threads", { email: "renter@example.invalid", subject: "Original", replyKey: key, status: "open", createdAt: 1, updatedAt: 1, lastAt: 1, lastDirection: "out", lastText: "Hello", unreadOwner: 0 });
put("email_messages", { threadId: thread._id, direction: "out", sender: "info@example.invalid", recipient: thread.email, subject: "Original", text: "Hello", at: 1, messageId: "<original@example.invalid>", state: "sent", humanRequested: false });
let gafferCalls = 0;
class FixtureClient {
  async mutation(ref, args) { const [module, name] = ref.split("."); return (module === "followUp" ? followUp : inbox)[name].handler({ db }, args); }
  async action() { throw Error("Quarantined messages must not send email"); }
}
setMock("convex/browser", { ConvexHttpClient: FixtureClient });
setMock("@/lib/gaffer", { handleChat: async () => { gafferCalls++; throw Error("Quarantined messages must not invoke Gaffer"); } });
setMock("@/lib/site", { CONTACT_EMAIL: "info@example.invalid" });
setMock("@/lib/inboundEmail", parser);
const route = load("src/app/api/email/inbound/route.ts");
const gmailConnection = put("gmail_connections", { email: "info@dbcinemarentals.com", syncGeneration: 1, syncLeaseUntil: Date.now() + 600_000 });
async function deliver(id, recipients, from = thread.email, noAutoReply = false, subject = "Re: Original", text = "Please help") {
  await db.patch(gmailConnection._id, { syncPendingMessageIds: [id] });
  const body = JSON.stringify({ source: "gmail", gmailLease: { generation: 1, historical: false }, message: { providerId: `gmail:${id}`, from, to: "info@example.invalid", recipients, noAutoReply, text, subject, inReplyTo: "<original@example.invalid>", references: ["<original@example.invalid>"] } });
  return route.POST({ headers: new Headers({ authorization: "Bearer fixture-secret" }), text: async () => body });
}
(async () => {
  assert.equal((await deliver("forwarded", ["info@example.invalid", alias], thread.email, true)).status, 200);
  assert.equal([...docs.values()].find(row => row.providerId === "gmail:forwarded").threadId, thread._id, "the original forwarded alias routes to its owned thread");
  const gmailForwardingSetup = await deliver("gmail-forwarding-setup", ["info@example.invalid"], "forwarding-noreply@google.com", false, "Gmail Forwarding Confirmation - Receive Mail from info@example.invalid");
  assert.equal(gmailForwardingSetup.status, 200);
  assert.equal((await gmailForwardingSetup.json()).requiresAdminAction, true, "Gmail setup confirmations stay in the admin inbox without an automatic reply");
  assert.equal(gafferCalls, 0, "Gaffer must not answer Gmail forwarding setup challenges");
  for (const [id, text, expectedText] of [
    ["quoted-only", "On Tuesday the team wrote:\n> Earlier private message", /No new text was found\. Open Gmail/],
    ["long-new-text", `${"x".repeat(4_000)}\nLast detail for the team.`, /Last detail for the team\.$/],
    ["over-preview-limit", "y".repeat(52_000), /Open Gmail to read the complete message/],
  ]) {
    const delivery = await deliver(id, [alias], thread.email, false, "Re: Original", text);
    assert.equal(delivery.status, 200, "the receiver acknowledges the Gmail message so history can advance");
    assert.equal((await delivery.json()).requiresAdminAction, true);
    const stored = [...docs.values()].find(row => row.providerId === `gmail:${id}`);
    assert.equal(stored.threadId, thread._id);
    assert.equal(stored.noAutoReply, true);
    assert.match(stored.text, expectedText);
    assert.ok(stored.text.length <= 12_000);
    assert.doesNotMatch(stored.text, /Earlier private message/);
  }
  assert.equal(gafferCalls, 0, "Gaffer does not answer quoted-only or partial Gmail messages");
  const legacyKey = "c".repeat(24), legacyAlias = `gaffer+${legacyKey}@resend.example.invalid`;
  put("gaffer_follow_ups", { replyKey: legacyKey, direction: "out", email: thread.email, name: "Renter", subject: "Call", body: "Options", at: 1 });
  assert.equal((await deliver("voice-followup", [legacyAlias], thread.email, true)).status, 200);
  const voiceMessage = [...docs.values()].find(row => row.providerId === "gmail:voice-followup");
  assert(!voiceMessage.quarantineReason, "an unambiguous historical voice follow-up remains usable");
  assert.notEqual(voiceMessage.threadId, thread._id, "legacy follow-ups do not inherit unrelated RFC headers");
  assert.equal((await deliver("voice-followup-again", [legacyAlias], thread.email, true)).status, 200);
  assert.equal([...docs.values()].find(row => row.providerId === "gmail:voice-followup-again").threadId, voiceMessage.threadId, "legacy follow-up replies stay in one conversation");
  put("gaffer_follow_ups", { replyKey: legacyKey, direction: "out", email: "other@example.invalid", name: "Other", subject: "Other", body: "Private", at: 2 });
  assert.equal((await deliver("voice-collision", [legacyAlias], thread.email, true)).status, 200);
  assert([...docs.values()].find(row => row.providerId === "gmail:voice-collision").quarantineReason, "colliding historical keys fail closed");
  for (const [id, recipients, from] of [["ambiguous", [alias, `gaffer+${other}@resend.example.invalid`]], ["unknown", [`gaffer+${other}@resend.example.invalid`]], ["wrong-sender", [alias], "different@example.invalid"], ["foreign", [`gaffer+${key}@attacker.invalid`]], ["oversized", ["x".repeat(4097)]], ["too-many", Array(31).fill("info@example.invalid")]]) {
    const response = await deliver(id, recipients, from);
    assert.equal(response.status, 200);
    const message = [...docs.values()].find(row => row.providerId === `gmail:${id}`);
    assert(message.quarantineReason);
    assert.notEqual(message.threadId, thread._id, "quarantine must not use the matching RFC reply header");
    assert.equal(message.state, "handoff");
    assert.equal(docs.get(message.threadId).accountId, undefined);
    assert.deepEqual(await inbox.claimInbound.handler({ db }, { secret: "fixture-secret", inboundId: message._id, humanRequested: false, gmailLease: { generation: 1, historical: false } }), { state: "done" });
    assert.equal((await deliver(id, recipients, from)).status, 200);
  }
  const signatureKey = Buffer.alloc(32, 7);
  process.env.RESEND_WEBHOOK_SECRET = `whsec_${signatureKey.toString("base64")}`;
  process.env.RESEND_API_KEY = "fixture";
  const raw = JSON.stringify({ type: "email.received", data: { email_id: "resend-ambiguous", to: [alias, `gaffer+${other}@resend.example.invalid`] } });
  const timestamp = String(Math.floor(Date.now() / 1000)), eventId = "evt-resend-ambiguous";
  const signature = createHmac("sha256", signatureKey).update(`${eventId}.${timestamp}.${raw}`).digest("base64");
  let resendFetches = 0;
  global.fetch = async () => { resendFetches++; throw new Error("Disabled Resend inbound must not fetch message content"); };
  const resend = await route.POST({ headers: new Headers({ "svix-id": eventId, "svix-timestamp": timestamp, "svix-signature": `v1,${signature}` }), nextUrl: new URL("https://example.invalid/api/email/inbound"), text: async () => raw });
  assert.equal(resend.status, 410, "Resend inbound is intentionally disabled in favor of the connected Gmail mailbox");
  assert.equal([...docs.values()].some(row => row.providerId === "resend-ambiguous"), false, "disabled Resend mail is not stored in the Gmail inbox");
  assert.equal(resendFetches, 0, "disabled Resend inbound does not retrieve message bodies");
  const confirmationRaw = JSON.stringify({ type: "email.received", data: { email_id: "forwarding-confirmation", to: ["info@example.invalid"] } });
  const confirmationSignature = createHmac("sha256", signatureKey).update(`${eventId}.${timestamp}.${confirmationRaw}`).digest("base64");
  global.fetch = async () => Response.json({ from: "forwarding-noreply@google.com", to: ["info@example.invalid"], subject: "Gmail Forwarding Confirmation", text: "Confirm this forwarding address" });
  const confirmation = await route.POST({ headers: new Headers({ "svix-id": eventId, "svix-timestamp": timestamp, "svix-signature": `v1,${confirmationSignature}` }), nextUrl: new URL("https://example.invalid/api/email/inbound"), text: async () => confirmationRaw });
  assert.equal(confirmation.status, 410, "Resend forwarding confirmations are disabled along with other Resend inbound mail");
  assert.equal([...docs.values()].some(row => row.providerId === "forwarding-confirmation"), false, "disabled Resend mail is not stored in the Gmail inbox");
  const legacyRaw = JSON.stringify({ from: thread.email, to: [alias, `gaffer+${other}@resend.example.invalid`], text: "Please help", subject: "Legacy reply", message_id: "legacy-ambiguous" });
  const legacy = await route.POST({ headers: new Headers(), nextUrl: new URL("https://example.invalid/api/email/inbound?key=fixture-secret"), text: async () => legacyRaw });
  assert.equal(legacy.status, 200);
  assert([...docs.values()].find(row => row.providerId === "gaffer-quarantine:legacy-ambiguous").quarantineReason);
  assert.equal(gafferCalls, 0);
  assert.equal((await inbox.resolveReplyKey.handler({ db }, { secret: "fixture-secret", replyKey: key, email: thread.email })).ok, true);
  const conflictKey = "d".repeat(24);
  put("email_threads", { ...thread, _id: "email_threads-conflict", replyKey: conflictKey });
  put("gaffer_follow_ups", { replyKey: conflictKey, direction: "out", email: "other@example.invalid", name: "Other", subject: "Other", body: "Private", at: 3 });
  assert.equal((await inbox.resolveReplyKey.handler({ db }, { secret: "fixture-secret", replyKey: conflictKey, email: thread.email })).conflict, true, "cross-store key collisions cannot resolve to either renter");
  put("email_threads", { ...thread, _id: "email_threads-duplicate" });
  assert.equal((await inbox.resolveReplyKey.handler({ db }, { secret: "fixture-secret", replyKey: key, email: thread.email })).ok, false);
  console.log("PASS forwarded alias parsing, isolated durable quarantine, duplicate replay and sender binding");
})().catch(error => { console.error(error); process.exitCode = 1; });
