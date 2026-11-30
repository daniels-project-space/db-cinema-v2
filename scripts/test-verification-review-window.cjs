const assert = require("node:assert/strict");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");
const { archiveRetention, purgeExpired } = load("convex/verificationArchive.ts");

let now = Date.now();
const actualNow = Date.now;
Date.now = () => now;
const deleted = [];
const ctx = { db, storage: { delete: async id => deleted.push(id) }, scheduler: { runAfter: async () => {} } };
const days = value => value * 86400000;
const closedWithMissingDate = (email = "review@example.invalid") => {
  const booking = put("bookings", { status: "returned", guestEmail: email, returnedAt: undefined });
  const archive = put("verification_archives", { bookingId: booking._id, email, sessionId: `session-${email}`, source: "didit", status: "complete", createdAt: now, attempts: 0, dueAt: 0 });
  put("verification_documents", { archiveId: archive._id, bookingId: booking._id, sessionId: archive.sessionId, kind: "identity-front", storageId: `file-${email}`, sha256: "a".repeat(64), size: 5, contentType: "image/jpeg", savedAt: now });
  return { booking, archive };
};

(async () => {
  const uncertain = closedWithMissingDate();
  let retention = await archiveRetention(ctx, uncertain.archive);
  assert.equal(retention.reviewWindowEligible, false);
  assert.equal(retention.expiresAt, null);
  assert.equal(retention.viewable, true);
  assert.equal(await purgeExpired.handler(ctx, {}), 0);
  now += days(100);
  assert.equal((await archiveRetention(ctx, uncertain.archive)).viewable, true, "Missing rental closure never starts a speculative deletion timer");
  assert.equal(await purgeExpired.handler(ctx, {}), 0);
  uncertain.booking.returnedAt = now;
  const closedCase = put("rental_damage_cases", { bookingId: uncertain.booking._id, status: "closed", openedAt: now - days(1) });
  retention = await archiveRetention(ctx, uncertain.archive);
  assert.equal(retention.reviewWindowEligible, false);
  assert.equal(retention.expiresAt, null, "An unknown case closure cannot start a deletion clock");
  assert.equal(retention.viewable, true);
  assert.equal(await purgeExpired.handler(ctx, {}), 0);
  now += days(100);
  assert.equal(await purgeExpired.handler(ctx, {}), 0);
  assert.equal((await archiveRetention(ctx, uncertain.archive)).viewable, true, "Unresolved case chronology remains protected beyond 90 days");
  closedCase.closedAt = now;
  closedCase.accountId = "accounts:other";
  assert.equal((await archiveRetention(ctx, uncertain.archive)).expiresAt, null, "An owner-mismatched guest case cannot establish a deletion deadline");
  assert.equal(await purgeExpired.handler(ctx, {}), 0);
  delete closedCase.accountId;
  assert.equal((await archiveRetention(ctx, uncertain.archive)).expiresAt, now + days(90));
  now += days(90) - 1;
  assert.equal((await archiveRetention(ctx, uncertain.archive)).viewable, true);
  assert.equal(await purgeExpired.handler(ctx, {}), 0);
  now += 1;
  assert.equal((await archiveRetention(ctx, uncertain.archive)).viewable, false);
  assert.equal(await purgeExpired.handler(ctx, {}), 1, "The next sweep deletes bytes 90 days after the actual case closure");
  assert.equal(uncertain.archive.status, "deleted");
  assert.deepEqual(deleted, [`file-${"review@example.invalid"}`]);

  const active = closedWithMissingDate("active@example.invalid");
  active.booking.status = "active";
  assert.equal((await archiveRetention(ctx, active.archive)).status, "active-rental");
  assert.equal(await purgeExpired.handler(ctx, {}), 0);
  assert.equal(active.archive.retentionReviewStartedAt, undefined, "An active rental never starts a review timer");

  const openCase = closedWithMissingDate("case@example.invalid");
  put("rental_damage_cases", { bookingId: openCase.booking._id, status: "open", openedAt: now - days(1) });
  assert.equal((await archiveRetention(ctx, openCase.archive)).status, "insurance-case");
  assert.equal(await purgeExpired.handler(ctx, {}), 0);
  assert.equal(openCase.archive.retentionReviewStartedAt, undefined, "An open case never starts a review timer");

  const missingLinkSource = closedWithMissingDate("missing-link@example.invalid");
  put("verification_archive_links", { sourceBookingId: missingLinkSource.booking._id, bookingId: "bookings:missing" });
  retention = await archiveRetention(ctx, missingLinkSource.archive);
  assert.equal(retention.reviewWindowEligible, false, "A missing linked rental is not treated as fully accounted closure history");
  assert.equal(retention.viewable, false);
  assert.equal(await purgeExpired.handler(ctx, {}), 0);
  assert.equal(missingLinkSource.archive.retentionReviewStartedAt, undefined);

  const overLimit = closedWithMissingDate("over-limit@example.invalid");
  for (let i = 0; i < 31; i++) put("bookings", { status: "returned", verificationReusedFrom: overLimit.booking._id, returnedAt: undefined });
  retention = await archiveRetention(ctx, overLimit.archive);
  assert.equal(retention.reviewWindowEligible, false, "Over-limit reused history is not treated as fully accounted");
  assert.equal(await purgeExpired.handler(ctx, {}), 0);
  assert.equal(overLimit.archive.retentionReviewStartedAt, undefined);

  Date.now = actualNow;
  console.log("PASS verification retention: unknown closure holds, actual case closure deadline, active/open-case pause, and no fallback for missing or over-limit links.");
})().catch(error => { Date.now = actualNow; console.error(error); process.exitCode = 1; });
