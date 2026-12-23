import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import { SOURCE_LEVEL_FENCE_READY } from "../shared/verificationSourceRollout";
import { nextVerificationEvidenceRevision } from "../shared/verificationEvidenceRevision";
import { queueOwnerNotification } from "./lib/adminPush";
import { retainVerificationArchiveLink } from "./lib/verificationArchiveLink";
import { verificationUpdateMessage } from "./lib/verificationReuse";
import { queueRmv2Sync } from "./lib/rmv2SyncQueue";

const PAGE_SIZE = 25;
const RETRY_MS = 5 * 60_000;

/** Called in the same transaction that revokes the source or its reuse grant. */
export async function queueReuseRevocation(ctx: any, source: any) {
  if (!SOURCE_LEVEL_FENCE_READY || !source?._id) return false;
  const current = await ctx.db.get(source._id);
  if (!current) return false;
  const pending = current.verificationReuseRevocation;
  // A repeated provider event must not reset a page already in progress.
  if (pending?.dueAt !== undefined) return true;
  const dependent = pending ? true : await ctx.db.query("bookings")
    .withIndex("by_verification_reused", (q: any) => q.eq("verificationReusedFrom", source._id)).first();
  if (!dependent) return true;
  const generation = (current.verificationReuseRevocationGeneration ?? 0) + 1;
  if (!Number.isSafeInteger(generation) || generation < 1) throw Error("Verification revocation generation is invalid.");
  const cursor = pending?.cursor ?? null;
  const dueAt = Date.now() + RETRY_MS;
  await ctx.db.patch(source._id, { verificationReuseRevocationGeneration: generation,
    verificationReuseRevocation: { generation, cursor, dueAt, attempts: 0 } });
  await ctx.scheduler.runAfter(0, (internal as any).verificationReuseRevocation.processPage, { sourceId: source._id, generation, cursor });
  await ctx.scheduler.runAfter(RETRY_MS, (internal as any).verificationReuseRevocation.recoverPage, { sourceId: source._id, generation, cursor, dueAt });
  return true;
}

export const processPage = internalMutation({
  args: { sourceId: v.id("bookings"), generation: v.number(), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { sourceId, generation, cursor }) => {
    if (!SOURCE_LEVEL_FENCE_READY) return false;
    const source = await ctx.db.get(sourceId), job = source?.verificationReuseRevocation;
    if (!source || !job || job.generation !== generation || job.cursor !== cursor) return false;
    const batch = await ctx.db.query("bookings").withIndex("by_verification_reused", q => q.eq("verificationReusedFrom", sourceId))
      .paginate({ numItems: PAGE_SIZE, cursor });
    for (const rental of batch.page) {
      if (rental.verificationReusedFrom !== sourceId || !["pending_verification", "confirmed", "active"].includes(rental.status) || rental.idVerifyStatus !== "verified") continue;
      await retainVerificationArchiveLink(ctx, rental);
      await ctx.db.patch(rental._id, { idVerifyStatus: "requires_input", verificationEvidenceRevision: nextVerificationEvidenceRevision(rental),
        verificationExpiresAt: undefined, verificationReusedFrom: undefined, diditProviderPendingRevision: undefined,
        verificationNote: "Your previous verification changed. Please complete a new check before handover." });
      await verificationUpdateMessage(ctx, rental._id, "verified", "requires_input");
      await queueRmv2Sync(ctx, rental._id);
    }
    if (batch.isDone) {
      await ctx.db.patch(sourceId, { verificationReuseRevocation: undefined });
      // Reapproval may have arrived while old grants were fenced. Retry the
      // usual ownership, archive, pickup and provider checks after the sweep.
      const account = source.accountId ? await ctx.db.get(source.accountId) : null;
      if (source.idVerifyStatus === "verified" && account?.rentalVerification?.sourceBookingId === sourceId)
        await ctx.scheduler.runAfter(0, (internal as any).verificationArchive.resumeReuses,
          { accountId: account._id, sourceBookingId: sourceId, cursor: null });
    }
    else {
      const dueAt = Date.now() + RETRY_MS, nextCursor = batch.continueCursor;
      await ctx.db.patch(sourceId, { verificationReuseRevocation: { generation, cursor: nextCursor, dueAt, attempts: 0 } });
      await ctx.scheduler.runAfter(0, (internal as any).verificationReuseRevocation.processPage, { sourceId, generation, cursor: nextCursor });
      await ctx.scheduler.runAfter(RETRY_MS, (internal as any).verificationReuseRevocation.recoverPage, { sourceId, generation, cursor: nextCursor, dueAt });
    }
    return true;
  },
});

export const recoverPage = internalMutation({
  args: { sourceId: v.id("bookings"), generation: v.number(), cursor: v.union(v.string(), v.null()), dueAt: v.number() },
  handler: async (ctx, { sourceId, generation, cursor, dueAt }) => {
    if (!SOURCE_LEVEL_FENCE_READY) return false;
    const source = await ctx.db.get(sourceId), job = source?.verificationReuseRevocation;
    if (!source || !job || job.generation !== generation || job.cursor !== cursor || job.dueAt !== dueAt || dueAt > Date.now()) return false;
    const attempts = job.attempts + 1;
    if (attempts > 5) {
      await ctx.db.patch(sourceId, { verificationReuseRevocation: { generation, cursor, attempts } });
      await queueOwnerNotification(ctx, { eventKey: `didit-reuse-revocation:${sourceId}:${generation}`, kind: "verification_failure",
        ...(source.accountId ? { accountId: source.accountId } : {}), bookingId: sourceId,
        title: "Verification updates delayed", body: "Some linked rentals could not be updated. Review their verification before handover." });
      return true;
    }
    const nextDueAt = Date.now() + RETRY_MS;
    await ctx.db.patch(sourceId, { verificationReuseRevocation: { generation, cursor, dueAt: nextDueAt, attempts } });
    await ctx.scheduler.runAfter(0, (internal as any).verificationReuseRevocation.processPage, { sourceId, generation, cursor });
    await ctx.scheduler.runAfter(RETRY_MS, (internal as any).verificationReuseRevocation.recoverPage, { sourceId, generation, cursor, dueAt: nextDueAt });
    return true;
  },
});
