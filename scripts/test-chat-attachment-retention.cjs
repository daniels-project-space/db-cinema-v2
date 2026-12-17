const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { load, db, put, setMock } = require("./lib/rentalTestHarness.cjs");

const now = Date.now();
const day = 24 * 60 * 60_000;
const originalNow = Date.now;
const bytes = Buffer.from("89504e470d0a1a0a", "hex");
const sha256 = createHash("sha256").update(bytes).digest("hex");
const blobs = new Map();
const scheduled = [];
process.env.ADMIN_TOKEN = "fixture-admin";
const ctx = {
  db,
  scheduler: { runAfter: async (delay, reference, args) => scheduled.push({ delay, reference, args }) },
  storage: {
    delete: async id => { blobs.delete(id); await db.delete(id); },
  },
};

setMock("./renterPush", { queueRenterNotification: async () => {} });
setMock("./adminPush", { queueOwnerNotification: async () => {}, acknowledgeOwnerNotificationPage: async () => {} });
setMock("./rentalAccount", load("convex/lib/rentalAccount.ts"));
const attachments = load("convex/chatAttachments.ts");
const chat = load("convex/chat.ts");
const emailInbox = load("convex/emailInbox.ts");
const caseArchive = load("convex/lib/chatCaseArchive.ts");
const cronJobs = load("convex/crons.ts").default.crons;
const { postRentalMessage } = load("convex/lib/rentalChat.ts");

assert.deepEqual(cronJobs["auto-close-inactive-support-chats"], {
  name: "chatAttachments.closeInactiveSupportThreads",
  args: [{}],
  schedule: { hourUTC: 3, minuteUTC: 20, type: "daily" },
}, "general chats have a daily 90-day close schedule");
assert.equal(cronJobs["purge-expired-chat-attachments"].name, "chatAttachments.purgeExpired");
assert.deepEqual(cronJobs["purge-expired-chat-attachments"].schedule, { hours: 1, type: "interval" });
assert.equal(cronJobs["purge-chat-attachment-audit-history"].name, "chatAttachments.purgeExpiredActionAudits");
assert.deepEqual(cronJobs["purge-chat-attachment-audit-history"].schedule, { hours: 24, type: "interval" });
assert.equal(cronJobs["backfill-legacy-case-chat-archives"].name, "lib.chatCaseArchive.backfillLegacyCaseArchives");

function addAttachment({ account, booking, thread, closedAt, createdAt = now, hold, brokenBinding = false }) {
  const idSuffix = String(Math.random()).slice(2).padEnd(32, "0").slice(0, 32);
  const marker = `application/vnd.dbcinema.chat-${idSuffix}`;
  const storageId = put("_storage", {
    size: bytes.length,
    contentType: marker,
    sha256: Buffer.from(sha256, "hex").toString("base64"),
  })._id;
  blobs.set(storageId, new Blob([bytes], { type: marker }));
  const message = put("messages", {
    accountId: account._id,
    bookingId: booking?._id,
    sender: "renter",
    text: "Attachment: evidence.png",
    at: createdAt,
    meta: { kind: "attachment", attachmentId: brokenBinding ? "wrong-attachment" : undefined, name: "evidence.png" },
  });
  const messageId = message._id;
  const attempt = put("chat_attachment_attempts", {
    accountId: account._id,
    bookingId: booking?._id,
    admin: false,
    requestKey: idSuffix,
    marker,
    createdAt,
    status: "published",
    sha256,
    size: bytes.length,
    contentType: "image/png",
    engine: "fixture",
    signatureVersion: "fixture",
    signatureUpdatedAt: createdAt,
    storageId,
    messageId,
    name: "evidence.png",
    retentionHoldReason: hold,
  });
  message.meta.attachmentId = brokenBinding ? "wrong-attachment" : attempt._id;
  if (thread) thread.closedAt = closedAt;
  return { attempt, messageId, storageId };
}

(async () => {
  Date.now = () => now;
  const old = now - 91 * day;
  const purge = async ({ failures } = {}) => {
    const result = await attachments.purgeExpired.handler(ctx, {});
    await runPublishedPurges(failures);
    return result;
  };
  const runPublishedPurges = async failures => {
    const jobs = scheduled.filter(job => job.reference === "chatAttachments.purgePublishedAttachment");
    for (const job of jobs) {
      scheduled.splice(scheduled.indexOf(job), 1);
      try { await attachments.purgePublishedAttachment.handler(ctx, job.args); }
      catch (error) {
        if (!failures) throw error;
        failures.push(error);
      }
    }
  };

  const retryAccount = put("accounts", { email: "retry-expired@example.invalid" });
  const retryBooking = put("bookings", { accountId: retryAccount._id, status: "returned", returnedAt: old });
  const retryFile = addAttachment({ account: retryAccount, booking: retryBooking });
  const healthyFile = addAttachment({ account: retryAccount, booking: retryBooking });
  const deleteStorage = ctx.storage.delete;
  let failDeleteOnce = true;
  ctx.storage.delete = async id => {
    if (id === retryFile.storageId && failDeleteOnce) {
      failDeleteOnce = false;
      throw Error("temporary storage deletion failure");
    }
    return deleteStorage(id);
  };
  const failures = [];
  await purge({ failures });
  assert.equal(failures.length, 1);
  assert.match(failures[0].message, /temporary storage deletion failure/);
  assert.equal(healthyFile.attempt.status, "removed", "A different expired file on the same page still purges");
  assert.equal(retryFile.attempt.status, "published");
  assert.equal(blobs.has(retryFile.storageId), true, "failed storage cleanup leaves the original bytes intact");
  assert.equal((await db.query("chat_attachment_actions").withIndex("by_attachment", q => q.eq("attachmentId", retryFile.attempt._id)).collect()).length, 0, "failed cleanup does not write a false deletion audit");
  await purge();
  assert.equal(retryFile.attempt.status, "removed", "the next scheduled sweep retries the still-published expired file");
  assert.equal(blobs.has(retryFile.storageId), false);
  assert.equal((await db.query("chat_attachment_actions").withIndex("by_attachment", q => q.eq("attachmentId", retryFile.attempt._id)).collect()).filter(row => row.action === "retention_removed").length, 1, "a successful retry writes exactly one deletion audit");
  ctx.storage.delete = deleteStorage;

  const protectedWhileQueuedBooking = put("bookings", { accountId: retryAccount._id, status: "returned", returnedAt: old });
  const archivedWhileQueued = addAttachment({ account: retryAccount, booking: protectedWhileQueuedBooking });
  const heldWhileQueued = addAttachment({ account: retryAccount, booking: retryBooking });
  await attachments.purgeExpired.handler(ctx, {});
  assert(scheduled.some(job => job.reference === "chatAttachments.purgePublishedAttachment" && job.args.id === archivedWhileQueued.attempt._id));
  put("rental_damage_cases", { bookingId: protectedWhileQueuedBooking._id, accountId: retryAccount._id, status: "open", openedAt: now });
  await db.patch(heldWhileQueued.attempt._id, { retentionHoldReason: "Evidence review after expiry sweep queued" });
  await runPublishedPurges();
  assert(blobs.has(archivedWhileQueued.storageId), "Opening a case after selection preserves the archived attachment");
  assert(blobs.has(heldWhileQueued.storageId), "A manual hold placed after selection preserves the attachment");
  assert.equal(await attachments.purgePublishedAttachment.handler(ctx, { id: healthyFile.attempt._id }), false, "A replay cannot delete a file twice");

  const repairAccount = put("accounts", { email: "repair-closure@example.invalid" });
  const repairBooking = put("bookings", { accountId: repairAccount._id, status: "returned" });
  put("sessions", { token: "missing-closure-session", accountId: repairAccount._id, expiresAt: now + 60_000 });
  await assert.rejects(attachments.reserve.handler(ctx, {
    token: "missing-closure-session", admin: false, bookingId: repairBooking._id,
    marker: `application/vnd.dbcinema.chat-${"9".repeat(32)}`, requestKey: "8".repeat(32),
  }), /retention dates need review/i, "new uploads are blocked when a closed rental lacks a trustworthy retention start date");
  const repaired = addAttachment({ account: repairAccount, booking: repairBooking });
  const corruptAfterRepair = addAttachment({ account: repairAccount, booking: repairBooking, brokenBinding: true });
  await purge();
  assert.equal(repaired.attempt.retentionNeedsReview, true, "A missing return timestamp must be reviewed");
  assert(blobs.has(repaired.storageId), "An unknown retention deadline never deletes bytes");
  repairBooking.returnedAt = old;
  const readRetention = file => attachments.retention.handler(ctx, { token: "fixture-admin", id: file.attempt._id });
  assert.equal((await readRetention(repaired)).expired, true);
  assert.equal((await readRetention(repaired)).needsReview, false, "Verified closure clears the obsolete review state in admin");
  assert.equal((await readRetention(corruptAfterRepair)).needsReview, true, "Closure alone cannot clear an invalid message binding");
  await purge();
  assert.equal(repaired.attempt.status, "removed", "The sweep automatically retries a repaired record");
  assert.equal(blobs.has(repaired.storageId), false);
  assert.equal(corruptAfterRepair.attempt.status, "published");
  assert(blobs.has(corruptAfterRepair.storageId));
  await purge();
  assert.equal((await db.query("chat_attachment_actions").withIndex("by_attachment", q => q.eq("attachmentId", repaired.attempt._id)).collect()).filter(row => row.action === "retention_removed").length, 1);

  const expiredAccount = put("accounts", { email: "expired@example.invalid" });
  const expiredBooking = put("bookings", { accountId: expiredAccount._id, status: "returned", returnedAt: old });
  const expired = addAttachment({ account: expiredAccount, booking: expiredBooking });

  const caseAccount = put("accounts", { email: "case@example.invalid" });
  const caseBooking = put("bookings", { accountId: caseAccount._id, status: "returned", returnedAt: old });
  const protectedByCase = addAttachment({ account: caseAccount, booking: caseBooking });
  const claim = put("rental_damage_cases", { accountId: caseAccount._id, bookingId: caseBooking._id, status: "open", openedAt: old });
  put("sessions", { token: "case-archive-download-session", accountId: caseAccount._id, expiresAt: now + 60_000 });
  const caseThread = put("chat_threads", { accountId: caseAccount._id, bookingId: caseBooking._id, escalated: false, updatedAt: now });
  const caseSupportThread = put("chat_threads", { accountId: caseAccount._id, escalated: false, updatedAt: now, closedAt: old });
  const caseSupportFile = addAttachment({ account: caseAccount, thread: caseSupportThread, closedAt: old });
  const legacyCases = Array.from({ length: 26 }, (_, index) => put("rental_damage_cases", {
    accountId: caseAccount._id,
    bookingId: caseBooking._id,
    itemKey: `legacy-${index}`,
    title: `Legacy case ${index}`,
    details: "Historical case",
    status: "closed",
    openedAt: old + index,
    closedAt: old + index + 1,
  }));

  const manualCaseAccount = put("accounts", { email: "manual-case@example.invalid" });
  const manualCaseBooking = put("bookings", { accountId: manualCaseAccount._id, status: "returned", returnedAt: now - 10 * day });
  const closedCase = put("rental_damage_cases", { accountId: manualCaseAccount._id, bookingId: manualCaseBooking._id, status: "closed", openedAt: now - 5 * day, closedAt: now - day });
  const manualCaseThread = put("chat_threads", { accountId: manualCaseAccount._id, bookingId: manualCaseBooking._id, escalated: false, updatedAt: now });
  const manualArchiveFile = addAttachment({ account: manualCaseAccount, booking: manualCaseBooking });

  const activeAccount = put("accounts", { email: "active@example.invalid" });
  const activeBooking = put("bookings", { accountId: activeAccount._id, status: "confirmed" });
  const active = addAttachment({ account: activeAccount, booking: activeBooking });

  const formerOwner = put("accounts", { email: "former-attachment-owner@example.invalid" });
  const currentOwner = put("accounts", { email: "current-attachment-owner@example.invalid" });
  const transferredBooking = put("bookings", { accountId: formerOwner._id, status: "returned", returnedAt: old });
  const formerChat = put("chat_threads", { accountId: formerOwner._id, bookingId: transferredBooking._id, updatedAt: old });
  const formerFile = addAttachment({ account: formerOwner, booking: transferredBooking, createdAt: old });
  const transferCase = put("rental_damage_cases", { bookingId: transferredBooking._id, accountId: formerOwner._id, status: "closed", openedAt: old });
  const transferArchive = await caseArchive.archiveCaseConversation(ctx, transferCase);
  assert.equal(transferArchive.threadId, formerChat._id);
  await db.patch(transferredBooking._id, { accountId: currentOwner._id });
  await postRentalMessage(ctx, { accountId: currentOwner._id, bookingId: transferredBooking._id, sender: "renter", text: "My later rental conversation." });
  const currentChat = await db.query("chat_threads").withIndex("by_account_booking", q => q.eq("accountId", currentOwner._id).eq("bookingId", transferredBooking._id)).first();
  assert.equal(currentChat.caseArchivedAt, undefined, "A new renter’s chat cannot inherit a prior renter’s permanent case status");
  await db.patch(currentChat._id, { caseArchivedAt: now });
  const currentFile = addAttachment({ account: currentOwner, booking: transferredBooking, createdAt: old });
  const currentAttachmentWindow = await readRetention(currentFile);
  assert.equal(currentAttachmentWindow.caseArchived, false, "A stale thread marker cannot exempt another renter’s file");
  assert.equal(currentAttachmentWindow.expired, true);
  assert.equal((await readRetention(formerFile)).caseArchived, true, "The original archive remains protective after reassignment");
  put("sessions", { token: "reassigned-attachment-session", accountId: currentOwner._id, expiresAt: now + 60_000 });
  await assert.rejects(attachments.reserve.handler(ctx, {
    token: "reassigned-attachment-session", admin: false, bookingId: transferredBooking._id,
    marker: `application/vnd.dbcinema.chat-${"7".repeat(32)}`, requestKey: "7".repeat(32),
  }), /retention period has ended/, "A former renter’s case cannot reopen the next renter’s expired attachment window");
  assert.equal(await attachments.purgePublishedAttachment.handler(ctx, { id: currentFile.attempt._id }), true);
  assert.equal(await attachments.purgePublishedAttachment.handler(ctx, { id: formerFile.attempt._id }), false);
  assert(blobs.has(formerFile.storageId));

  const unassignedBooking = put("bookings", { accountId: currentOwner._id, status: "returned", returnedAt: old });
  const unassignedCase = put("rental_damage_cases", { bookingId: unassignedBooking._id, status: "closed", openedAt: old });
  const unassignedArchive = await caseArchive.archiveCaseConversation(ctx, unassignedCase);
  await postRentalMessage(ctx, { accountId: currentOwner._id, bookingId: unassignedBooking._id, sender: "renter", text: "My chat cannot adopt an unassigned case." });
  assert.equal(unassignedArchive.accountId, undefined);
  assert.equal(unassignedArchive.threadId, undefined);
  const uncertainFile = addAttachment({ account: currentOwner, booking: unassignedBooking, createdAt: old });
  assert.equal((await readRetention(uncertainFile)).needsReview, true, "Unknown historical ownership pauses destructive retention");
  assert.equal(await attachments.purgePublishedAttachment.handler(ctx, { id: uncertainFile.attempt._id }), false);
  assert(blobs.has(uncertainFile.storageId));
  const conflictedBooking = put("bookings", { accountId: currentOwner._id, status: "returned", returnedAt: old });
  const conflictedCase = put("rental_damage_cases", { bookingId: conflictedBooking._id, accountId: formerOwner._id, status: "closed", openedAt: old });
  put("chat_case_archives", { caseId: conflictedCase._id, bookingId: conflictedBooking._id, accountId: currentOwner._id, archivedAt: old });
  const conflictFile = addAttachment({ account: formerOwner, booking: conflictedBooking, createdAt: old });
  assert.equal((await readRetention(conflictFile)).needsReview, true, "Conflicting archived and recorded owners pause deletion of the recorded owner's files");
  assert.equal(await attachments.purgePublishedAttachment.handler(ctx, { id: conflictFile.attempt._id }), false);
  assert(blobs.has(conflictFile.storageId));

  const supportAccount = put("accounts", { email: "support@example.invalid" });
  const supportThread = put("chat_threads", {
    accountId: supportAccount._id,
    escalated: false,
    updatedAt: old,
    closedAt: old,
  });
  const closedSupport = addAttachment({ account: supportAccount, thread: supportThread, closedAt: old });

  const reopenedAccount = put("accounts", { email: "reopened@example.invalid" });
  const recentClosure = now - 89 * day;
  const reopenedThread = put("chat_threads", {
    accountId: reopenedAccount._id,
    escalated: false,
    updatedAt: recentClosure,
    closedAt: recentClosure,
  });
  const reopenedSupport = addAttachment({ account: reopenedAccount, thread: reopenedThread, closedAt: recentClosure, createdAt: recentClosure - day });
  await postRentalMessage(ctx, { accountId: reopenedAccount._id, sender: "renter", text: "I have another question." });
  assert.equal(reopenedThread.closedAt, undefined, "A new message reopens a closed support conversation");
  assert(reopenedThread.updatedAt > recentClosure, "Reopening advances the support inactivity clock");
  assert.equal(reopenedThread.expiredSupportAttachmentsThroughAt, undefined, "Reopening before expiry carries no expired cutoff");

  const expiredReopenAccount = put("accounts", { email: "reopened-after-expiry@example.invalid" });
  const exactSupportClosure = now - 90 * day;
  const expiredReopenThread = put("chat_threads", { accountId: expiredReopenAccount._id, escalated: false, updatedAt: exactSupportClosure });
  const expiredReopenedSupport = addAttachment({ account: expiredReopenAccount, thread: expiredReopenThread, closedAt: exactSupportClosure, createdAt: exactSupportClosure - day });
  const expiredReopenToken = "expired-reopen-session";
  put("sessions", { token: expiredReopenToken, accountId: expiredReopenAccount._id, expiresAt: now + 60_000 });
  const downloadReopened = file => attachments.download.handler(ctx, { token: expiredReopenToken, admin: false, id: file.attempt._id });
  await assert.rejects(downloadReopened(expiredReopenedSupport), /Attachment unavailable/);
  await postRentalMessage(ctx, { accountId: expiredReopenAccount._id, sender: "renter", text: "I have a new question." });
  assert.equal(expiredReopenThread.closedAt, undefined);
  assert.equal(expiredReopenThread.expiredSupportAttachmentsThroughAt, exactSupportClosure, "An elapsed cutoff survives reopening at the exact 90-day boundary");
  await assert.rejects(downloadReopened(expiredReopenedSupport), /Attachment unavailable/, "Reopening cannot restore access to expired bytes");
  const newSupportFile = addAttachment({ account: expiredReopenAccount });
  await downloadReopened(newSupportFile);

  expiredReopenThread.closedAt = now;
  await chat.importGuestHistory.handler(ctx, { token: expiredReopenToken, requestId: "guest_retention_test_0001", transcript: "Transferred chat." });
  assert.equal(expiredReopenThread.closedAt, undefined);
  assert.equal(expiredReopenThread.expiredSupportAttachmentsThroughAt, exactSupportClosure, "Guest import preserves an earlier cutoff when reopening before the new expiry");
  await assert.rejects(downloadReopened(expiredReopenedSupport), /Attachment unavailable/);
  await downloadReopened(newSupportFile);

  const guestAccount = put("accounts", { email: "guest-reopen@example.invalid" });
  const guestThread = put("chat_threads", { accountId: guestAccount._id, escalated: false, updatedAt: old });
  const guestFile = addAttachment({ account: guestAccount, thread: guestThread, closedAt: old, createdAt: old - day });
  const guestToken = "guest-retention-session";
  put("sessions", { token: guestToken, accountId: guestAccount._id, expiresAt: now + 60_000 });
  await chat.importGuestHistory.handler(ctx, { token: guestToken, requestId: "guest_retention_test_0002", transcript: "Transferred guest chat." });
  assert.equal(guestThread.closedAt, undefined);
  assert.equal(guestThread.expiredSupportAttachmentsThroughAt, old, "Guest import also records an elapsed support cutoff when opening a chat");
  await assert.rejects(attachments.download.handler(ctx, { token: guestToken, admin: false, id: guestFile.attempt._id }), /Attachment unavailable/);

  const email = "email-reopen@example.invalid";
  const emailAccount = put("accounts", { email, emailVerifiedAt: old });
  const emailChat = put("chat_threads", { accountId: emailAccount._id, escalated: false, updatedAt: old - day });
  const emailFile = addAttachment({ account: emailAccount, thread: emailChat, closedAt: old, createdAt: old - 2 * day });
  const emailToken = "email-retention-session";
  put("sessions", { token: emailToken, accountId: emailAccount._id, expiresAt: now + 60_000 });
  const emailThread = put("email_threads", { accountId: emailAccount._id, email, verifiedRenterEmail: email, status: "open" });
  const copyEmailHistory = () => emailInbox.copyVerifiedHistory.handler(ctx, { accountId: emailAccount._id, threadId: emailThread._id, cursor: null });
  put("email_messages", { threadId: emailThread._id, at: old - 1, direction: "in", text: "Older email." });
  await copyEmailHistory();
  assert.equal(emailChat.closedAt, old, "Pre-closure history does not reopen the chat");
  put("email_messages", { threadId: emailThread._id, at: now - 1, direction: "in", text: "New email about support." });
  await copyEmailHistory();
  assert.equal(emailChat.closedAt, undefined);
  assert.equal(emailChat.expiredSupportAttachmentsThroughAt, old, "Later email history can reopen a chat without restoring expired files");
  await assert.rejects(attachments.download.handler(ctx, { token: emailToken, admin: false, id: emailFile.attempt._id }), /Attachment unavailable/);

  const ambiguousSupportAccount = put("accounts", { email: "ambiguous-support@example.invalid" });
  put("chat_threads", { accountId: ambiguousSupportAccount._id, escalated: false, updatedAt: old, closedAt: old });
  const duplicateSupportThread = put("chat_threads", { accountId: ambiguousSupportAccount._id, escalated: false, updatedAt: old, closedAt: old });
  const ambiguousSupport = addAttachment({ account: ambiguousSupportAccount, thread: duplicateSupportThread, closedAt: old });

  const heldAccount = put("accounts", { email: "held@example.invalid" });
  const heldBooking = put("bookings", { accountId: heldAccount._id, status: "returned", returnedAt: old });
  const held = addAttachment({ account: heldAccount, booking: heldBooking, hold: "Open case review" });

  const corruptAccount = put("accounts", { email: "corrupt@example.invalid" });
  const corruptBooking = put("bookings", { accountId: corruptAccount._id, status: "returned", returnedAt: old });
  const corrupt = addAttachment({ account: corruptAccount, booking: corruptBooking, brokenBinding: true });

  const staleAccount = put("accounts", { email: "stale@example.invalid" });
  const staleThread = put("chat_threads", { accountId: staleAccount._id, escalated: false, updatedAt: old });
  const notYetClosed = addAttachment({ account: staleAccount, thread: staleThread });
  const exactIdleAccount = put("accounts", { email: "exact-idle@example.invalid" });
  const exactIdleThread = put("chat_threads", { accountId: exactIdleAccount._id, escalated: false, updatedAt: now - 90 * day });
  const exactExpiryAccount = put("accounts", { email: "exact-expiry@example.invalid" });
  const exactExpiryBooking = put("bookings", { accountId: exactExpiryAccount._id, status: "returned", returnedAt: now - 90 * day });
  const exactExpiry = addAttachment({ account: exactExpiryAccount, booking: exactExpiryBooking });
  const nearExpiryAccount = put("accounts", { email: "near-expiry@example.invalid" });
  const nearExpiryBooking = put("bookings", { accountId: nearExpiryAccount._id, status: "returned", returnedAt: now - 90 * day + 1 });
  const nearExpiry = addAttachment({ account: nearExpiryAccount, booking: nearExpiryBooking });
  const heldExpiryAccount = put("accounts", { email: "held-expiry@example.invalid" });
  const heldExpiryBooking = put("bookings", { accountId: heldExpiryAccount._id, status: "returned", returnedAt: now - 91 * day });
  const heldExpiry = addAttachment({ account: heldExpiryAccount, booking: heldExpiryBooking, hold: "Active support case" });
  put("sessions", { token: "retention-download-session", accountId: nearExpiryAccount._id, expiresAt: now + 60_000 });
  put("sessions", { token: "expired-download-session", accountId: expiredAccount._id, expiresAt: now + 60_000 });
  put("sessions", { token: "held-download-session", accountId: heldExpiryAccount._id, expiresAt: now + 60_000 });
  put("sessions", { token: "archived-download-session", accountId: caseAccount._id, expiresAt: now + 60_000 });
  await assert.rejects(attachments.reserve.handler(ctx, { token: "expired-download-session", admin: false, bookingId: expiredBooking._id, marker: `application/vnd.dbcinema.chat-${"d".repeat(32)}`, requestKey: "e".repeat(32) }), /retention period/i, "an upload must not report success when its rental retention window has expired");
  const crossingMarker = `application/vnd.dbcinema.chat-${"a".repeat(32)}`;
  const crossingScope = { token: "retention-download-session", admin: false, bookingId: nearExpiryBooking._id };
  const crossing = await attachments.reserve.handler(ctx, { ...crossingScope, marker: crossingMarker, requestKey: "b".repeat(32) });
  await attachments.recordScan.handler(ctx, { id: crossing.id, marker: crossingMarker, sha256, size: bytes.length, contentType: "image/png", engine: "fixture", signatureVersion: "fixture", signatureUpdatedAt: now });
  const crossingFile = put("_storage", { size: bytes.length, contentType: crossingMarker, sha256: Buffer.from(sha256, "hex").toString("base64") });
  Date.now = () => now + 1;
  await assert.rejects(attachments.publish.handler(ctx, { ...crossingScope, id: crossing.id, marker: crossingMarker, storageId: crossingFile._id, name: "evidence.png" }), /retention period/i, "publication rechecks expiry after the upload starts");
  Date.now = () => now;
  const missingClosureAccount = put("accounts", { email: "closure-raced-upload@example.invalid" });
  put("sessions", { token: "closure-race-session", accountId: missingClosureAccount._id, expiresAt: now + 60_000 });
  const missingClosureBooking = put("bookings", { accountId: missingClosureAccount._id, status: "confirmed" });
  const missingClosureScope = { token: "closure-race-session", admin: false, bookingId: missingClosureBooking._id };
  const missingClosureMarker = `application/vnd.dbcinema.chat-${"7".repeat(32)}`;
  const stagedForMissingClosure = await attachments.reserve.handler(ctx, { ...missingClosureScope, marker: missingClosureMarker, requestKey: "6".repeat(32) });
  await attachments.recordScan.handler(ctx, { id: stagedForMissingClosure.id, marker: missingClosureMarker, sha256, size: bytes.length, contentType: "image/png", engine: "fixture", signatureVersion: "fixture", signatureUpdatedAt: now });
  const unlinkedStorage = put("_storage", { size: bytes.length, contentType: missingClosureMarker, sha256: Buffer.from(sha256, "hex").toString("base64") });
  missingClosureBooking.status = "returned";
  await assert.rejects(attachments.publish.handler(ctx, { ...missingClosureScope, id: stagedForMissingClosure.id, marker: missingClosureMarker, storageId: unlinkedStorage._id, name: "evidence.png" }), /retention dates need review/i, "publication rechecks a closed rental whose closure timestamp is missing");
  await attachments.fail.handler(ctx, { id: stagedForMissingClosure.id, marker: missingClosureMarker, storageId: unlinkedStorage._id });
  assert.equal(await db.get(unlinkedStorage._id), null, "a failed publish removes its unlinked private bytes");
  const archivedReserve = await attachments.reserve.handler(ctx, { token: "archived-download-session", admin: false, bookingId: caseBooking._id, marker: `application/vnd.dbcinema.chat-${"c".repeat(32)}`, requestKey: "f".repeat(32) });
  assert.equal(archivedReserve.status, "ready", "an archived rental case can still receive attachments");
  await attachments.download.handler(ctx, { token: "retention-download-session", admin: false, bookingId: nearExpiryBooking._id, id: nearExpiry.attempt._id });
  await assert.rejects(attachments.download.handler(ctx, { token: "expired-download-session", admin: false, bookingId: expiredBooking._id, id: expired.attempt._id }), /Attachment unavailable/, "private download is refused at the 90-day boundary even before the hourly purge runs");
  await attachments.download.handler(ctx, { token: "held-download-session", admin: false, bookingId: heldExpiryBooking._id, id: heldExpiry.attempt._id });
  await attachments.download.handler(ctx, { token: "archived-download-session", admin: false, bookingId: caseBooking._id, id: protectedByCase.attempt._id });
  const manuallyDeletedAccount = put("accounts", { email: "manually-deleted@example.invalid" });
  const manuallyDeletedBooking = put("bookings", { accountId: manuallyDeletedAccount._id, status: "returned", returnedAt: now - 10 * day });
  const manuallyDeleted = addAttachment({ account: manuallyDeletedAccount, booking: manuallyDeletedBooking });
  await attachments.removePublished.handler(ctx, {
    token: "fixture-admin",
    id: manuallyDeleted.attempt._id,
    reason: "Renter requested file removal",
    confirmed: true,
    expectedRevision: 0,
  });
  assert.equal(manuallyDeleted.attempt.status, "removed", "the interactive admin removal path deletes verified private bytes");
  assert.equal(blobs.has(manuallyDeleted.storageId), false);
  const legacyDeletionAudit = put("chat_attachment_actions", {
    attachmentId: expired.attempt._id,
    accountId: expiredAccount._id,
    bookingId: expiredBooking._id,
    action: "removed",
    reason: "Legacy deletion audit without an expiry field",
    at: now,
  });
  const orphanedAttachmentId = "chat_attachment_attempts-missing-legacy";
  const orphanedHoldAudit = put("chat_attachment_actions", {
    attachmentId: orphanedAttachmentId,
    accountId: expiredAccount._id,
    bookingId: expiredBooking._id,
    action: "hold_added",
    reason: "Legacy retention hold",
    at: now - day,
  });
  const orphanedDeletionAudit = put("chat_attachment_actions", {
    attachmentId: orphanedAttachmentId,
    accountId: expiredAccount._id,
    bookingId: expiredBooking._id,
    action: "retention_removed",
    reason: "Legacy removal event without its attempt row",
    at: now,
  });
  const orphanedHoldWithoutRemoval = put("chat_attachment_actions", {
    attachmentId: "chat_attachment_attempts-missing-without-removal",
    accountId: expiredAccount._id,
    bookingId: expiredBooking._id,
    action: "hold_added",
    reason: "No file removal evidence survives",
    at: now - day,
  });

  const closedResult = await attachments.closeInactiveSupportThreads.handler(ctx, {});
  assert.equal(closedResult.closed, 2, "Only general chats idle for at least 90 days are closed");
  assert.equal(staleThread.closedAt, now, "The support conversation closes at the idle cutoff job time");
  assert.equal(exactIdleThread.closedAt, now, "The exact 90-day idle boundary is included");
  assert.equal(closedSupport.attempt.status, "published", "An open case is not required for retaining a recently closed thread file");
  const backfill = await caseArchive.backfillLegacyCaseArchives.handler(ctx, {});
  assert.equal(backfill.complete, false, "legacy archive migration processes a bounded page");
  assert(scheduled.some(job => job.reference === "lib.chatCaseArchive.backfillLegacyCaseArchives"), "the legacy archive continuation is scheduled");
  let archiveContinuationCount = 0;
  let archiveMigration = backfill;
  while (!archiveMigration.complete) {
    const index = scheduled.findIndex(job => job.reference === "lib.chatCaseArchive.backfillLegacyCaseArchives");
    assert.notEqual(index, -1, "unfinished case backfill keeps a durable continuation");
    const continuation = scheduled.splice(index, 1)[0];
    archiveMigration = await caseArchive.backfillLegacyCaseArchives.handler(ctx, continuation.args);
    archiveContinuationCount++;
    assert(archiveContinuationCount < 5, "case archive backfill completes in bounded pages");
  }
  assert.equal(archiveContinuationCount, 1, "the scheduled case archive continuation was executed");
  assert.equal((await db.query("chat_case_archives").withIndex("by_case", q => q.eq("caseId", claim._id)).first()).bookingId, caseBooking._id);
  assert.equal(caseThread.caseArchivedAt, old, "The permanent archive is attached to the case's rental conversation");
  const legacyArchiveRows = await db.query("chat_case_archives").withIndex("by_booking", q => q.eq("bookingId", caseBooking._id)).collect();
  assert(legacyCases.every(caseRecord => legacyArchiveRows.some(archive => archive.caseId === caseRecord._id)), "legacy cases are permanently archived after the scheduled continuation");
  assert.equal((await attachments.retention.handler(ctx,{token:"fixture-admin",id:caseSupportFile.attempt._id})).caseArchived,false,"An unrelated account support chat is not made permanent by a rental case");
  const manualArchive = await db.query("chat_case_archives").withIndex("by_case", q => q.eq("caseId", closedCase._id)).first();
  assert.equal(manualArchive.threadId, manualCaseThread._id, "Closed case chats remain in the permanent archive");
  const manualWindow = await attachments.retention.handler(ctx,{token:"fixture-admin",id:manualArchiveFile.attempt._id});
  assert.equal(manualWindow.caseArchived,true, "A case-linked rental attachment belongs to the permanent archive");
  assert.equal(manualWindow.expiresAt, null, "Archived case attachments have no expiry date");
  await assert.rejects(attachments.removePublished.handler(ctx, { token: "fixture-admin", id: manualArchiveFile.attempt._id, reason: "Remove file after review", confirmed: true, expectedRevision: 0 }), /permanent rental case archive/);
  await assert.rejects(attachments.setRetentionHold.handler(ctx, { token: "fixture-admin", id: manualArchiveFile.attempt._id, hold: true, reason: "Archive retention is permanent", confirmed: true, expectedRevision: 0 }), /permanent rental case archive/);
  assert.equal(manualArchiveFile.attempt.status, "published", "An archived rental attachment cannot be removed by the ordinary admin action");

  let sweep = await purge();
  const firstSweepScanned = sweep.scanned;
  while (scheduled.some(job => job.reference === "chatAttachments.purgeExpired")) {
    const index = scheduled.findIndex(job => job.reference === "chatAttachments.purgeExpired");
    const continuation = scheduled.splice(index, 1)[0];
    sweep = await attachments.purgeExpired.handler(ctx, continuation.args);
    await runPublishedPurges();
  }
  assert(firstSweepScanned >= 8);
  assert.equal(expired.attempt.status, "removed", "Rental attachments expire 90 days after return");
  assert.equal(exactExpiry.attempt.status, "removed", "Rental files expire at the exact 90-day boundary");
  assert.equal(blobs.has(expired.storageId), false);
  assert.equal((await db.get(expired.messageId)).text, "Attachment removed");
  assert.equal(protectedByCase.attempt.status, "published", "Open case evidence is retained after the 90-day date");
  assert.equal(caseSupportFile.attempt.status, "removed", "An open rental case does not hold an unrelated support-chat attachment");
  assert.equal(active.attempt.status, "published", "Active rental files have no expiry date");
  assert.equal(closedSupport.attempt.status, "removed", "Closed support attachments expire 90 days after closure");
  assert.equal(reopenedSupport.attempt.status, "published", "Reopening before expiry preserves the support attachment");
  assert.equal(expiredReopenedSupport.attempt.status, "removed", "Reopening after expiry cannot prevent deletion");
  assert.equal(guestFile.attempt.status, "removed");
  assert.equal(emailFile.attempt.status, "removed");
  assert.equal(blobs.has(expiredReopenedSupport.storageId), false);
  assert.equal(newSupportFile.attempt.status, "published", "Files shared in a reopened support chat retain their own lifecycle");
  assert.equal(ambiguousSupport.attempt.status, "published", "Ambiguous legacy support threads fail closed rather than selecting one closure date and deleting evidence");
  assert.equal(ambiguousSupport.attempt.retentionNeedsReview, true, "Duplicate account-level support threads require retention review");
  assert.equal(blobs.has(ambiguousSupport.storageId), true, "Ambiguous thread history never deletes attachment bytes");
  assert.equal(held.attempt.status, "published", "A manual retention hold prevents deletion");
  assert.equal(corrupt.attempt.status, "published");
  assert.equal(corrupt.attempt.retentionNeedsReview, true, "A mismatched message binding fails closed for review");
  assert.equal(blobs.has(corrupt.storageId), true, "A corrupt binding never deletes its file");
  assert.equal(notYetClosed.attempt.status, "published", "The 90-day idle period starts from the actual closure time");

  const lateChatRenter = put("accounts", { email: "late-case-chat@example.invalid" });
  const formerCaseRenter = put("accounts", { email: "former-case-chat@example.invalid" });
  const lateChatBooking = put("bookings", { accountId: lateChatRenter._id, status: "returned", returnedAt: old });
  const casesWithoutChat = Array.from({ length: 28 }, (_, i) => put("rental_damage_cases", {
    accountId: lateChatRenter._id, bookingId: lateChatBooking._id, status: "closed", openedAt: old + i + 1,
  }));
  const oldRenterCase = put("rental_damage_cases", {
    accountId: formerCaseRenter._id, bookingId: lateChatBooking._id, status: "closed", openedAt: old,
  });
  const lateArchives = await Promise.all(casesWithoutChat.map(record => caseArchive.archiveCaseConversation(ctx, record)));
  const formerArchive = await caseArchive.archiveCaseConversation(ctx, oldRenterCase);
  const archivedGuestBooking = put("bookings", { status: "returned", returnedAt: old });
  put("chat_threads", { bookingId: archivedGuestBooking._id, accountId: formerCaseRenter._id, updatedAt: old, escalated: false });
  const guestCase = put("rental_damage_cases", { bookingId: archivedGuestBooking._id, status: "closed", openedAt: old });
  const guestArchive = await caseArchive.archiveCaseConversation(ctx, guestCase);
  assert.equal(guestArchive.threadId, undefined, "A case without proven ownership cannot bind to an arbitrary legacy rental thread");
  assert(lateArchives.every(row => !row.threadId), "Cases can precede their rental chat");
  await postRentalMessage(ctx, { accountId: lateChatRenter._id, bookingId: lateChatBooking._id, sender: "renter", text: "Evidence for my rental cases." });
  const lateChat = await db.query("chat_threads").withIndex("by_account_booking", q => q.eq("accountId", lateChatRenter._id).eq("bookingId", lateChatBooking._id)).first();
  assert.equal(lateChat.caseArchivedAt, old + 1, "The archive date follows the oldest applicable case, not the new message");
  assert.equal(lateArchives.filter(row => row.threadId === lateChat._id).length, 25, "The first message attaches a bounded page of case records");
  while (scheduled.some(job => job.reference === "lib.chatCaseArchive.bindPendingCaseArchivesForThread")) {
    const index = scheduled.findIndex(job => job.reference === "lib.chatCaseArchive.bindPendingCaseArchivesForThread");
    const job = scheduled.splice(index, 1)[0];
    await caseArchive.bindPendingCaseArchivesForThread.handler(ctx, job.args);
  }
  assert(lateArchives.every(row => row.threadId === lateChat._id), "All same-owner case archives link to the later rental chat");
  assert.equal(formerArchive.threadId, undefined, "A later renter cannot become the thread for an earlier renter’s case");
  assert.equal(formerArchive.accountId, formerCaseRenter._id);
  const laterCase = put("rental_damage_cases", { accountId: lateChatRenter._id, bookingId: lateChatBooking._id, status: "closed", openedAt: now });
  const linkedLater = await caseArchive.archiveCaseConversation(ctx, laterCase);
  assert.equal(linkedLater.threadId, lateChat._id);
  await db.patch(lateChatBooking._id, { accountId: formerCaseRenter._id });
  await postRentalMessage(ctx, { accountId: formerCaseRenter._id, bookingId: lateChatBooking._id, sender: "renter", text: "A distinct rental chat." });
  await db.patch(linkedLater._id, { accountId: undefined });
  await caseArchive.archiveCaseConversation(ctx, laterCase);
  assert.equal(linkedLater.threadId, lateChat._id, "Reconciliation must never move a case archive to another renter’s chat");
  assert.equal(linkedLater.accountId, lateChatRenter._id, "A linked historical thread recovers its own archived account");

  const inboundCaseAccount = put("accounts", { email: "rental-case-email@example.invalid", emailVerifiedAt: old });
  const inboundCaseBooking = put("bookings", { accountId: inboundCaseAccount._id, status: "returned", returnedAt: old });
  const inboundCase = put("rental_damage_cases", { accountId: inboundCaseAccount._id, bookingId: inboundCaseBooking._id, status: "closed", openedAt: old });
  const inboundArchive = await caseArchive.archiveCaseConversation(ctx, inboundCase);
  const inboundEmail = put("email_threads", { accountId: inboundCaseAccount._id, email: inboundCaseAccount.email, verifiedRenterEmail: inboundCaseAccount.email, status: "open" });
  put("email_messages", { threadId: inboundEmail._id, bookingId: inboundCaseBooking._id, at: now - 1, direction: "in", text: "Case details and attachments." });
  await emailInbox.copyVerifiedHistory.handler(ctx, { accountId: inboundCaseAccount._id, threadId: inboundEmail._id, cursor: null });
  const inboundCaseChat = await db.query("chat_threads").withIndex("by_account_booking", q => q.eq("accountId", inboundCaseAccount._id).eq("bookingId", inboundCaseBooking._id)).first();
  assert.equal(inboundArchive.threadId, inboundCaseChat?._id, "An imported rental email links the case to its new chat as well");
  assert.equal(inboundCaseChat.caseArchivedAt, old);

  const action = (await db.query("chat_attachment_actions").collect()).find(row => row.attachmentId === expired.attempt._id && row.action === "retention_removed");
  assert.equal(action.action, "retention_removed");
  assert.match(action.reason, /90-day retention/);

  claim.status = "closed";
  claim.closedAt = now;
  sweep = await purge();
  assert.equal(protectedByCase.attempt.status, "published", "Closing a case does not expire its permanently archived attachment");
  assert.equal((await db.get(protectedByCase.messageId)).text, "Attachment: evidence.png", "The archived rental chat retains its attachment entry");
  assert(blobs.has(protectedByCase.storageId), "The archived attachment bytes remain available after case closure");
  assert.equal((await db.query("chat_case_archives").withIndex("by_case", q => q.eq("caseId", claim._id)).first()).threadId, caseThread._id, "The case chat archive remains linked to its rental thread");

  let currentNow = now + 90 * day - 1;
  Date.now = () => currentNow;
  const earlyAuditDeadline = (await db.query("chat_attachment_actions").withIndex("by_attachment", q => q.eq("attachmentId", manuallyDeleted.attempt._id)).first());
  await db.patch(earlyAuditDeadline._id, { purgeAfter: currentNow });
  const backfillPage = await attachments.purgeExpiredActionAudits.handler(ctx, {});
  assert.equal(backfillPage.deleted, 0, "legacy backfill schedules expiry as a separate step");
  const auditContinuation = scheduled.splice(scheduled.findIndex(job => job.reference === "chatAttachments.purgeExpiredActionAudits"), 1)[0];
  assert.equal(auditContinuation.reference, "chatAttachments.purgeExpiredActionAudits");
  await attachments.purgeExpiredActionAudits.handler(ctx, auditContinuation.args);
  assert((await db.query("chat_attachment_actions").withIndex("by_attachment", q => q.eq("attachmentId", expired.attempt._id)).collect()).length > 0, "Deletion audit remains until the full 90 days elapse");
  assert.equal(legacyDeletionAudit.purgeAfter, now + 90 * day, "legacy deletion rows are backfilled to the correct 90-day expiry");
  assert.equal(orphanedHoldAudit.purgeAfter, now + 90 * day, "legacy hold history is tied to the surviving removal event when its attempt row is gone");
  assert.equal(orphanedDeletionAudit.purgeAfter, now + 90 * day, "an orphaned legacy removal audit receives a 90-day expiry from its own deletion time");
  assert.equal(earlyAuditDeadline.purgeAfter, now + 90 * day, "inconsistent early expiry is repaired from the removal receipt without discarding the audit");
  assert(await db.get(orphanedHoldWithoutRemoval._id), "an orphan hold audit without a proven removal date is outside the expiry scan");
  assert.equal(notYetClosed.attempt.status, "published", "A closure-based file remains through 90 days minus one millisecond");

  currentNow = now + 90 * day;
  sweep = await purge();
  while (scheduled.some(job => job.reference === "chatAttachments.purgeExpired")) {
    const index = scheduled.findIndex(job => job.reference === "chatAttachments.purgeExpired");
    const continuation = scheduled.splice(index, 1)[0];
    sweep = await attachments.purgeExpired.handler(ctx, continuation.args);
    await runPublishedPurges();
  }
  assert.equal(notYetClosed.attempt.status, "removed", "An attachment expires 90 days after automatic conversation closure");
  assert.equal(staleThread.closedAt, now);
  await attachments.purgeExpiredActionAudits.handler(ctx, {});
  assert.equal((await db.query("chat_attachment_actions").withIndex("by_attachment", q => q.eq("attachmentId", expired.attempt._id)).collect()).length, 0, "Deletion audit metadata expires 90 days after the attachment is deleted");
  assert.equal((await db.query("chat_attachment_actions").withIndex("by_attachment", q => q.eq("attachmentId", orphanedAttachmentId)).collect()).length, 0, "legacy audit rows without an attempt are removed after 90 days from the surviving deletion event");
  assert(await db.get(orphanedHoldWithoutRemoval._id), "unknown deletion evidence stays available for review");
  assert.equal((await db.query("chat_attachment_actions").withIndex("by_attachment", q => q.eq("attachmentId", manuallyDeleted.attempt._id)).collect()).length, 0, "interactive-removal audit rows follow the same 90-day lifecycle");
  assert.equal(await db.get(expired.attempt._id), null, "The removed upload metadata and its account/booking link expire with the final deletion-audit row");
  assert.equal(await db.get(manuallyDeleted.attempt._id), null, "interactive removal metadata is cleaned up after its audit expires");
  assert.equal((await db.query("chat_attachment_actions").withIndex("by_attachment", q => q.eq("attachmentId", protectedByCase.attempt._id)).collect()).length, 0, "No deletion audit is written for permanently archived bytes");
  assert.equal((await db.get(protectedByCase.attempt._id)).status, "published", "Case attachment metadata remains with its permanent archive");
  assert((await db.query("chat_case_archives").withIndex("by_case", q => q.eq("caseId", claim._id)).first()), "The permanent chat archive remains linked to the attachment");
  assert.equal(caseThread.caseArchivedAt, old, "The preserved rental conversation remains marked as a case archive");

  const manyAudits = Array.from({ length: 101 }, (_, index) => put("chat_attachment_actions", {
    attachmentId: `chat_attachment_attempts-removed-audit-batch-${index}`,
    accountId: expiredAccount._id,
    action: "retention_removed",
    reason: "Synthetic expired deletion audit",
    at: now,
    purgeAfter: currentNow,
  }));
  assert.equal((await attachments.purgeExpiredActionAudits.handler(ctx, {})).deleted, 100);
  const nextAuditPage = scheduled.splice(scheduled.findIndex(job => job.reference === "chatAttachments.purgeExpiredActionAudits"), 1)[0];
  assert.equal(nextAuditPage.reference, "chatAttachments.purgeExpiredActionAudits");
  currentNow += 1;
  assert.equal((await attachments.purgeExpiredActionAudits.handler(ctx, nextAuditPage.args)).deleted, 1);
  assert.equal(await db.get(manyAudits.at(-1)._id), null, "later sweeps drain expired rows even after the clock advances");

  const manyThreads = Array.from({ length: 51 }, (_, index) => put("chat_threads", {
    accountId: put("accounts", { email: `batch-${index}@example.invalid` })._id,
    escalated: false,
    updatedAt: currentNow - 91 * day,
  }));
  const batchOne = await attachments.closeInactiveSupportThreads.handler(ctx, {});
  assert.equal(batchOne.closed, 50);
  assert.equal(batchOne.continued, true);
  assert.equal(scheduled.at(-1).reference, "chatAttachments.closeInactiveSupportThreads");
  const closeContinuationIndex = scheduled.findIndex(job => job.reference === "chatAttachments.closeInactiveSupportThreads");
  assert.notEqual(closeContinuationIndex, -1, "the closure continuation is durably queued");
  const closeContinuation = scheduled.splice(closeContinuationIndex, 1)[0];
  const batchTwo = await attachments.closeInactiveSupportThreads.handler(ctx, closeContinuation.args);
  assert(batchTwo.closed >= 1, "The follow-up sweep closes remaining inactive support threads");
  assert.equal(batchTwo.continued, false);
  assert(manyThreads.every(thread => thread.closedAt === currentNow));

  const pagedExpired = Array.from({ length: 12 }, (_, index) => {
    const account = put("accounts", { email: `paged-expired-${index}@example.invalid` });
    const booking = put("bookings", { accountId: account._id, status: "returned", returnedAt: old });
    return addAttachment({ account, booking });
  });
  const purgePageOne = await purge();
  assert.equal(purgePageOne.scanned, 10, "attachment expiry is bounded to one indexed page");
  assert.equal(purgePageOne.continued, true);
  let purgeContinuations = 0;
  while (scheduled.some(job => job.reference === "chatAttachments.purgeExpired")) {
    const index = scheduled.findIndex(job => job.reference === "chatAttachments.purgeExpired");
    const continuation = scheduled.splice(index, 1)[0];
    await attachments.purgeExpired.handler(ctx, continuation.args);
    await runPublishedPurges();
    purgeContinuations++;
    assert(purgeContinuations < 5, "attachment expiry continuation terminates after bounded pages");
  }
  assert(purgeContinuations > 0, "the scheduled attachment-purge continuation was executed");
  assert(pagedExpired.every(file => file.attempt.status === "removed"), "scheduled pages remove all remaining expired attachments");

  Date.now = originalNow;
  console.log("PASS 90-day expiry, permanent case-chat attachments, unrelated support expiry, manual holds, integrity fail-closed, and support reopen.");
})().catch(error => { Date.now = originalNow; console.error(error); process.exitCode = 1; });
