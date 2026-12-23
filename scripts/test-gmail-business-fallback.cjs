const assert = require("node:assert/strict");
const { load, put, db } = require("./lib/rentalTestHarness.cjs");
const ledger = load("convex/gmailSendAttempts.ts");
const ctx = { db };

(async () => {
  const keyDigest = "a".repeat(64);
  const safe = args => ledger.businessReplyFallbackSafe.handler(ctx, args);
  assert.equal(await safe({ keyDigest }), true);
  assert.equal(await safe({}), true);
  const attempt = put("gmail_send_attempts", { keyDigest, state: "dispatching" });
  const reply = put("email_messages", { gmailOwnerReplyAttempt: attempt._id });
  assert.equal(await safe({ keyDigest }), false);
  assert.equal(await safe({ ownerReplyId: reply._id }), false);
  assert.equal(await safe({}), false, "missing fingerprint cannot prove an unlinked send safe");
  for (const state of ["uncertain", "accepted", "claimed"]) {
    await db.patch(attempt._id, { state });
    assert.equal(await safe({ keyDigest, ownerReplyId: reply._id }), false, state);
  }
  await db.patch(attempt._id, { state: "failed_before_dispatch" });
  assert.equal(await safe({ keyDigest, ownerReplyId: reply._id }), true);
  assert.equal(await safe({ keyDigest: "invalid" }), false);
  console.log("Gmail business fallback safety tests passed");
})().catch(error => { console.error(error); process.exitCode = 1; });
