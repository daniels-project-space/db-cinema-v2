import { internal } from "../_generated/api";
import { internalMutation, type MutationCtx, type QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { v } from "convex/values";
import { accountForRental } from "./rentalAccount";
import { linkCaseIdentity } from "./caseIdentity";
import { backgroundJobsEnabled } from "./backgroundJobs";

/** Preserve the booking conversation as case evidence and mark the live thread. */
export async function archiveCaseConversation(ctx: any, caseRecord: any) {
  const booking = await ctx.db.get(caseRecord.bookingId);
  if (!booking) throw Error("The case rental is unavailable for chat archiving.");
  await linkCaseIdentity(ctx, caseRecord, booking);
  let archive = await ctx.db.query("chat_case_archives").withIndex("by_case", (q: any) => q.eq("caseId", caseRecord._id)).first();
  const linkedThread = archive?.threadId ? await ctx.db.get(archive.threadId) : null;
  const linkedAccountId = linkedThread?.bookingId === caseRecord.bookingId ? linkedThread?.accountId : undefined;
  const accountId = archive?.accountId ?? caseRecord.accountId ?? linkedAccountId;
  let thread = linkedAccountId && linkedAccountId === accountId ? linkedThread : null;
  if (!archive?.threadId && accountId) {
    thread = await ctx.db.query("chat_threads").withIndex("by_account_booking", (q: any) =>
      q.eq("accountId", accountId).eq("bookingId", caseRecord.bookingId)).first();
  }
  const archivedAt = Number.isSafeInteger(caseRecord.openedAt) && caseRecord.openedAt > 0
    ? caseRecord.openedAt
    : Date.now();
  if (!archive) {
    const id = await ctx.db.insert("chat_case_archives", {
      caseId: caseRecord._id,
      bookingId: caseRecord.bookingId,
      ...(accountId ? { accountId } : {}),
      ...(thread ? { threadId: thread._id } : {}),
      archivedAt,
    });
    archive = await ctx.db.get(id);
  } else if ((!archive.threadId && thread) || (!archive.accountId && accountId)) {
    const patch = {
      ...(!archive.threadId && thread ? { threadId: thread._id } : {}),
      ...(!archive.accountId && accountId ? { accountId } : {}),
    };
    await ctx.db.patch(archive._id, patch);
    archive = { ...archive, ...patch };
  }
  if (thread && (!archive?.threadId || archive.threadId === thread._id) && (!thread.caseArchivedAt || thread.caseArchivedAt > archivedAt)) {
    await ctx.db.patch(thread._id, { caseArchivedAt: archivedAt });
  }
  return archive;
}

/** Attach case records created before this rental had a conversation. */
export async function bindPendingCaseArchives(ctx: MutationCtx, thread: Doc<"chat_threads">, currentOwnerVerified = false) {
  if (!thread.bookingId) return;
  const bookingId = thread.bookingId;
  if (!currentOwnerVerified && (await accountForRental(ctx, await ctx.db.get(bookingId)))?._id !== thread.accountId) return;
  const batchSize = 25;
  const pending = await ctx.db.query("chat_case_archives")
    .withIndex("by_booking_thread_account", q => q.eq("bookingId", bookingId).eq("threadId", undefined).eq("accountId", thread.accountId))
    .take(batchSize);
  let archivedAt = thread.caseArchivedAt;
  for (const archive of pending) {
    await ctx.db.patch(archive._id, { threadId: thread._id });
    archivedAt = Math.min(archivedAt ?? archive.archivedAt, archive.archivedAt);
  }
  if (archivedAt !== thread.caseArchivedAt) await ctx.db.patch(thread._id, { caseArchivedAt: archivedAt });
  if (pending.length === batchSize) {
    await ctx.scheduler.runAfter(0, internal.lib.chatCaseArchive.bindPendingCaseArchivesForThread, { threadId: thread._id });
  }
}

export const bindPendingCaseArchivesForThread = internalMutation({
  args: { threadId: v.id("chat_threads") },
  handler: async (ctx, { threadId }) => {
    const thread = await ctx.db.get(threadId);
    if (thread) await bindPendingCaseArchives(ctx, thread);
  },
});

export async function bookingHasCaseArchive(ctx: any, bookingId: any): Promise<boolean> {
  const archive = await ctx.db.query("chat_case_archives").withIndex("by_booking", (q: any) => q.eq("bookingId", bookingId)).first();
  if (archive) return true;
  // Protect legacy evidence immediately, before the one-time archive backfill runs.
  return !!(await ctx.db.query("rental_damage_cases").withIndex("by_booking", (q: any) => q.eq("bookingId", bookingId)).first());
}

/** Retention follows the renter's conversation rather than the mutable booking owner. */
export async function chatCaseArchiveStatus(ctx: QueryCtx | MutationCtx, bookingId: Id<"bookings">, accountId: Id<"accounts">) {
  const archive = await ctx.db.query("chat_case_archives")
    .withIndex("by_booking_account", q => q.eq("bookingId", bookingId).eq("accountId", accountId)).first();
  if (archive) return "archived";
  // Old case records may predate the archive or omit their renter account.
  const limit = 25;
  const [ownedCases, unassignedCases] = await Promise.all([accountId, undefined].map(owner =>
    ctx.db.query("rental_damage_cases").withIndex("by_booking_account", q => q.eq("bookingId", bookingId).eq("accountId", owner)).take(limit + 1),
  ));
  let needsReview = ownedCases.length > limit || unassignedCases.length > limit;
  for (const record of [...ownedCases.slice(0, limit), ...unassignedCases.slice(0, limit)]) {
    const recorded = await ctx.db.query("chat_case_archives").withIndex("by_case", q => q.eq("caseId", record._id)).first();
    if (recorded?.accountId) {
      if (record.accountId === accountId && recorded.accountId !== accountId) needsReview = true;
      continue;
    }
    const thread = recorded?.threadId ? await ctx.db.get(recorded.threadId) : null;
    if (thread?.bookingId === bookingId && thread.accountId === accountId) return "archived";
    if (!recorded?.threadId && record.accountId === accountId) return "archived";
    if (record.accountId === accountId || thread?.bookingId !== bookingId) needsReview = true;
  }
  return needsReview ? "needs_review" : "none";
}

export const backfillLegacyCaseArchives = internalMutation({ args: {}, handler: async ctx => {
    if (!backgroundJobsEnabled()) return;
  const key = "late-thread-links-v2";
  let state = await ctx.db.query("chat_case_archive_backfill").withIndex("by_key", (q: any) => q.eq("key", key)).first();
  if (!state) {
    const id = await ctx.db.insert("chat_case_archive_backfill", { key, updatedAt: Date.now() });
    state = await ctx.db.get(id);
  }
  if (!state || state.completedAt) return { archived: 0, complete: true };
  const page = await ctx.db.query("rental_damage_cases").withIndex("by_opened", (q: any) => q.gte("openedAt", 0)).paginate({ cursor: state.cursor ?? null, numItems: 25 });
  let archived = 0;
  for (const caseRecord of page.page) {
    const existed = await ctx.db.query("chat_case_archives").withIndex("by_case", (q: any) => q.eq("caseId", caseRecord._id)).first();
    if (!existed?.threadId || !existed.accountId) await archiveCaseConversation(ctx, caseRecord);
    if (!existed) archived++;
  }
  await ctx.db.patch(state._id, page.isDone
    ? { cursor: undefined, completedAt: Date.now(), updatedAt: Date.now() }
    : { cursor: page.continueCursor, updatedAt: Date.now() });
  if (!page.isDone) await ctx.scheduler.runAfter(0, internal.lib.chatCaseArchive.backfillLegacyCaseArchives, {});
  return { archived, complete: page.isDone };
} });
