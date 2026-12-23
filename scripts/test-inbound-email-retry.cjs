const assert = require("node:assert/strict");
const { load, setMock, put, db, docs } = require("./lib/rentalTestHarness.cjs");

process.env.INBOUND_EMAIL_SECRET = "fixture-secret";
process.env.NEXT_PUBLIC_CONVEX_URL = "https://example.invalid";
process.env.GMAIL_INBOUND_ENABLED = "true";
const inbox = load("convex/emailInbox.ts");
const ctx = { db, scheduler: { runAfter: async () => {} } };
let attempts = 0;
let sends = 0;
class FixtureClient {
  async mutation(ref, args) {
    const [module, name] = ref.split(".");
    assert.equal(module, "emailInbox");
    return inbox[name].handler(ctx, args);
  }
  async action(ref, args) {
    assert.equal(ref, "emailInbox.sendAssistantReply");
    assert.equal(args.humanRequested, false);
    sends++;
    return { ok: true };
  }
}
setMock("convex/browser", { ConvexHttpClient: FixtureClient });
setMock("@/lib/gaffer", { handleChat: async () => {
  if (++attempts === 1) throw Error("temporary planner outage");
  return { reply: "Please return the kit in its case.", cards: [], suggestions: [], booking: null, resolvedInquiry: true };
} });
setMock("@/lib/site", { CONTACT_EMAIL: "info@example.invalid" });
put("gmail_connections", {
  email: "info@dbcinemarentals.com", syncGeneration: 1,
  syncLeaseUntil: Date.now() + 600_000, syncPendingMessageIds: ["retry-fixture"],
});
const route = load("src/app/api/email/inbound/route.ts");
const body = JSON.stringify({
  source: "gmail", gmailLease: { generation: 1, historical: false },
  message: { providerId: "gmail:retry-fixture", from: "renter@example.invalid",
    to: "info@dbcinemarentals.com", subject: "Return instructions",
    text: "How do I return my kit?", references: [] },
});
const deliver = () => route.POST({ headers: new Headers({ authorization: "Bearer fixture-secret" }), text: async () => body });
(async () => {
  const first = await deliver();
  assert.equal(first.status, 500);
  const message = [...docs.values()].find(row => row.providerId === "gmail:retry-fixture");
  assert.ok(message);
  assert.equal(message.state, "failed");
  assert.notEqual((await db.get(message.threadId)).status, "human_requested", "a transient failure must not lock the thread in human handoff");
  const second = await deliver();
  assert.equal(second.status, 200);
  assert.equal((await second.json()).replied, true);
  assert.equal(attempts, 2, "the provider retry actually invokes Gaffer again");
  assert.equal(sends, 1, "only the successful attempt sends a reply");
  console.log("PASS transient inbound failure remains retryable through the actual Gmail route and inbox handlers");
})().catch(error => { console.error(error); process.exitCode = 1; });
