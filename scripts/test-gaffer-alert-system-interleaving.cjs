const assert = require("node:assert/strict");
const { load, db, put, tables } = require("./lib/rentalTestHarness.cjs");

const chat = load("convex/chat.ts");
const rentalChat = load("convex/lib/rentalChat.ts");
const scheduled = [];
const ctx = {
  db,
  scheduler: {
    runAfter: async (...args) => {
      scheduled.push(args);
      return put("_scheduled_functions", { state: { kind: "pending" } })._id;
    },
  },
};
const originalNow = Date.now;
let now = originalNow();
Date.now = () => now;

const account = put("accounts", { email: "gaffer-alert-interleaving@example.invalid" });
const booking = put("bookings", { accountId: account._id, status: "confirmed", lineItems: [] });

async function answeredQuestion(text, owner = account, rental = booking) {
  const renterMessageId = await rentalChat.postRentalMessage(ctx, {
    accountId: owner._id,
    bookingId: rental._id,
    sender: "renter",
    text,
    deferOwnerAlert: true,
  });
  const thread = await rentalChat.rentalThread(ctx, owner._id, rental._id);
  assert.equal(await chat._postBot.handler(ctx, {
    accountId: owner._id,
    bookingId: rental._id,
    replyTo: renterMessageId,
    generation: thread.gafferGeneration ?? 0,
    text: "Here is the answer.",
    answerComplete: true,
  }), true);
  const job = tables.get("gaffer_alert_jobs").find((candidate) => candidate.renterMessageId === renterMessageId);
  assert(job, "an explicitly resolved Gaffer answer schedules its delayed check");
  return job;
}

function addSystemMessageAfter(job, text) {
  const bot = tables.get("messages").find((message) => message._id === job.botMessageId);
  const at = bot.at + 1;
  put("messages", { accountId: account._id, bookingId: booking._id, sender: "system", text, at });
  const thread = tables.get("chat_threads").find((row) => row.accountId === account._id && row.bookingId === booking._id);
  Object.assign(thread, { updatedAt: at, lastMessage: text, lastSender: "system" });
}

(async () => {
  try {
    const directJob = await answeredQuestion("Can you check this for me?");
    addSystemMessageAfter(directJob, "The rental status was updated.");
    now = directJob.dueAt;
    assert.deepEqual(await chat.delayedGafferInquiry.handler(ctx, { id: directJob._id }), { notified: true },
      "a system update is not a renter reply and must not suppress the 10-minute team follow-up");
    assert.equal(tables.get("admin_notifications").filter((row) => row.eventKey === `gaffer-handled:${directJob.botMessageId}`).length, 1);
    assert.deepEqual(await chat.delayedGafferInquiry.handler(ctx, { id: directJob._id }), { notified: false },
      "replaying a completed timer cannot duplicate the notification");

    const oldAlert = tables.get("admin_notifications").find((row) => row.eventKey === `gaffer-handled:${directJob.botMessageId}`);
    const otherAccount = put("accounts", { email: "another@example.invalid" });
    const otherBot = put("messages", { accountId: otherAccount._id, sender: "bot", text: "Answer", at: now - 1 });
    const otherAlert = put("admin_notifications", { accountId: otherAccount._id, kind: "gaffer_handled", eventKey: `gaffer-handled:${otherBot._id}`, createdAt: now, read: false });
    await rentalChat.postRentalMessage(ctx, { accountId: account._id, bookingId: booking._id, sender: "system", text: "Another status update." });
    assert.equal(oldAlert.read, false, "system messages do not dismiss a valid Gaffer summary");
    await rentalChat.postRentalMessage(ctx, { accountId: account._id, bookingId: booking._id, sender: "renter", text: "Thanks, another question.", deferOwnerAlert: true });
    assert.equal(oldAlert.read, true, "a renter reply dismisses the now-stale summary");
    assert.equal(otherAlert.read, false, "a different conversation's summary remains unread");

    const ownerJob = await answeredQuestion("One more resolved question");
    now = ownerJob.dueAt;
    await chat.delayedGafferInquiry.handler(ctx, { id: ownerJob._id });
    const ownerAlert = tables.get("admin_notifications").find((row) => row.eventKey === `gaffer-handled:${ownerJob.botMessageId}`);
    await rentalChat.postRentalMessage(ctx, { accountId: account._id, bookingId: booking._id, sender: "owner", text: "Following up personally." });
    assert.equal(ownerAlert.read, true, "an owner reply dismisses the stale summary too");

    now += 1;
    const repliedJob = await answeredQuestion("A new question before the quiet period ends");
    await rentalChat.postRentalMessage(ctx, {
      accountId: account._id,
      bookingId: booking._id,
      sender: "renter",
      text: "I have one more question.",
      deferOwnerAlert: true,
    });
    now = repliedJob.dueAt;
    assert.deepEqual(await chat.delayedGafferInquiry.handler(ctx, { id: repliedJob._id }), { notified: false },
      "an actual renter reply still cancels the stale answer's notification");

    now += 1;
    const recoveryJob = await answeredQuestion("Another resolved question");
    addSystemMessageAfter(recoveryJob, "A booking status note was added.");
    const failedSchedule = await db.get(recoveryJob.scheduledId);
    failedSchedule.state = { kind: "failed" };
    recoveryJob.checkAt = now - 1;
    const start = scheduled.length;
    await chat.recoverGafferAlerts.handler(ctx, {});
    for (const [, fn, args] of scheduled.slice(start)) {
      if (fn === "chat.recoverGafferAlertJob") await chat.recoverGafferAlertJob.handler(ctx, args);
    }
    assert.equal(recoveryJob.state, "pending", "recovery preserves a valid alert when only system activity followed the answer");
    assert.equal(recoveryJob.attempts, 2, "a failed scheduled check is retried through the bounded recovery path");
    assert.notEqual(recoveryJob.scheduledId, failedSchedule._id, "recovery creates a replacement timer");
    now = recoveryJob.dueAt;
    assert.deepEqual(await chat.delayedGafferInquiry.handler(ctx, { id: recoveryJob._id }), { notified: true },
      "the recovered timer still notifies after the original 10-minute quiet period");

    now += 1;
    const failingJob = await answeredQuestion("One job will hit a read fault.");
    now += 1;
    const healthyAccount = put("accounts", { email: "gaffer-alert-healthy@example.invalid" });
    const healthyBooking = put("bookings", { accountId: healthyAccount._id, status: "confirmed", lineItems: [] });
    const healthyJob = await answeredQuestion("Another resolved question must still notify the team.", healthyAccount, healthyBooking);
    // Both rows are deliberately visible to the watchdog, even though their original timers are gone.
    for (const job of [failingJob, healthyJob]) {
      await db.patch(job.scheduledId, { state: { kind: "failed" } });
      await db.patch(job._id, { checkAt: now - 1 });
    }
    now = healthyJob.dueAt + 1;
    const firstRecovery = scheduled.length;
    await chat.recoverGafferAlerts.handler(ctx, {});
    const recoveries = scheduled.slice(firstRecovery).filter(([, fn]) => fn === "chat.recoverGafferAlertJob");
    const [, , failingRecovery] = recoveries.find(([, , args]) => args.id === failingJob._id);
    const [, , healthyRecovery] = recoveries.find(([, , args]) => args.id === healthyJob._id);
    const failingDb = Object.create(db);
    failingDb.get = async id => {
      if (id === failingJob.renterMessageId) throw Error("Injected recovery worker read fault");
      return db.get(id);
    };
    await assert.rejects(chat.recoverGafferAlertJob.handler({ ...ctx, db: failingDb }, failingRecovery), /Injected recovery worker read fault/);
    await chat.recoverGafferAlertJob.handler(ctx, healthyRecovery);
    assert.equal(healthyJob.attempts, 2, "A different recovered job still gets its replacement timer");
    assert.deepEqual(await chat.delayedGafferInquiry.handler(ctx, { id: healthyJob._id }), { notified: true });
    const staleRecovery = scheduled.length;
    await chat.recoverGafferAlertJob.handler(ctx, healthyRecovery);
    assert.equal(scheduled.length, staleRecovery, "A replay cannot schedule a second timer after recovery");
    assert.equal(failingJob.checkAt, failingRecovery.recoveryAt, "The failed worker stays reserved until the next eligible sweep");
    now = failingRecovery.recoveryAt + 1;
    await chat.recoverGafferAlerts.handler(ctx, {});
    const retryRecovery = scheduled.findLast(([, fn, args]) => fn === "chat.recoverGafferAlertJob" && args.id === failingJob._id)[2];
    assert.notEqual(retryRecovery.recoveryAt, failingRecovery.recoveryAt);
    await chat.recoverGafferAlertJob.handler(ctx, failingRecovery);
    assert.equal(failingJob.state, "pending", "An old worker cannot replace the next recovery attempt");
    await chat.recoverGafferAlertJob.handler(ctx, retryRecovery);
    assert.equal(failingJob.attempts, 2, "The original enquiry can recover once its read fault clears");
    assert.deepEqual(await chat.delayedGafferInquiry.handler(ctx, { id: failingJob._id }), { notified: true });

    console.log("PASS Gaffer quiet-period alerts: system updates do not suppress follow-up; renter replies cancel it; failed timers recover idempotently.");
  } finally {
    Date.now = originalNow;
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
