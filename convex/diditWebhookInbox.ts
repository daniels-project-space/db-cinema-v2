import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { DIDIT_INBOX_MAX_CHUNKS, DIDIT_INBOX_MAX_OUTSTANDING_GLOBAL, DIDIT_INBOX_MAX_OUTSTANDING_PER_SESSION, validDiditInboxChunks } from "./lib/diditInboxLimits";
import { queueOwnerNotification } from "./lib/adminPush";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";

// The dispatcher remains disabled until provider and concurrent-delivery
// qualification is complete. Claiming is performed by each replay action.
export const dispatchDue = internalMutation({
  args: {},
  handler: async (ctx): Promise<number> => {
    if (!backgroundJobsEnabled()) return 0;
    if (process.env.DIDIT_WEBHOOK_REPLAY_ENABLED !== "enabled") return 0;
    const now = Date.now();
    const due = [];
    for (const status of ["pending", "processing"] as const) {
      const rows = await ctx.db.query("didit_webhook_inbox")
        .withIndex("by_status_due", q => q.eq("status", status).lte("dueAt", now))
        .take(DIDIT_INBOX_MAX_OUTSTANDING_GLOBAL + 1);
      // Do not silently skip a backlog larger than the intake bound.
      if (rows.length > DIDIT_INBOX_MAX_OUTSTANDING_GLOBAL) throw Error("Didit replay backlog exceeds its configured bound");
      due.push(...rows.filter(row => row.status !== "processing" || (row.leaseUntil ?? 0) <= now));
    }
    if (due.length > DIDIT_INBOX_MAX_OUTSTANDING_GLOBAL) throw Error("Didit replay backlog exceeds its configured bound");
    for (const row of due) await ctx.scheduler.runAfter(0, (internal as any).didit.replayArchivedEvent, { inboxId: row._id });
    return due.length;
  },
});

export const capture = internalMutation({
  args:{eventId:v.string(),sessionId:v.string(),vendorData:v.string(),eventAt:v.number(),payloadDigest:v.string(),chunks:v.array(v.string())},
  handler:async(ctx,args):Promise<"stored"|"duplicate"|"conflict"|"binding_error"|"capacity">=>{
    if(!args.eventId||args.eventId.length>256||!args.sessionId||args.sessionId.length>256||!args.vendorData||args.vendorData.length>512||!Number.isSafeInteger(args.eventAt)||args.eventAt<=0||! /^[a-f0-9]{64}$/.test(args.payloadDigest)||!validDiditInboxChunks(args.chunks)) throw Error("Invalid Didit inbox record");
    const existing=await ctx.db.query("didit_webhook_inbox").withIndex("by_event",query=>query.eq("eventId",args.eventId)).take(2);
    if(existing.length>1) return "conflict";
    if(existing.length===1){
      const row=existing[0];
      return row.sessionId===args.sessionId&&row.vendorData===args.vendorData&&row.eventAt===args.eventAt&&row.payloadDigest===args.payloadDigest?"duplicate":"conflict";
    }
    let sourceBookingId: Id<"bookings">;
    if(args.vendorData.startsWith("dbc-booking-")){
      const id=ctx.db.normalizeId("bookings",args.vendorData.slice("dbc-booking-".length));
      const booking=id?await ctx.db.get(id):null;
      if(!booking||booking.verificationProvider!=="didit"||booking.diditSessionId!==args.sessionId) return "binding_error";
      sourceBookingId = booking._id;
    }else if(args.vendorData.startsWith("dbc-proposal-")){
      const id=ctx.db.normalizeId("didit_shadow_verifications",args.vendorData.slice("dbc-proposal-".length));
      const shadow=id?await ctx.db.get(id):null;
      if(!shadow||shadow.sessionId!==args.sessionId) return "binding_error";
      sourceBookingId = shadow.bookingId;
    }else return "binding_error";
    let outstanding=0, globalOutstanding=0;
    for(const status of ["pending", "processing", "failed"] as const){
      const rows=await ctx.db.query("didit_webhook_inbox").withIndex("by_session_status",query=>query.eq("sessionId",args.sessionId).eq("status",status)).take(DIDIT_INBOX_MAX_OUTSTANDING_PER_SESSION);
      outstanding+=rows.length;
      if(outstanding>=DIDIT_INBOX_MAX_OUTSTANDING_PER_SESSION) return "capacity";
      const globalRows=await ctx.db.query("didit_webhook_inbox").withIndex("by_status_due",query=>query.eq("status",status)).take(DIDIT_INBOX_MAX_OUTSTANDING_GLOBAL);
      globalOutstanding+=globalRows.length;
      if(globalOutstanding>=DIDIT_INBOX_MAX_OUTSTANDING_GLOBAL) return "capacity";
    }
    const now=Date.now();
    const {chunks,...binding}=args;
    const inboxId=await ctx.db.insert("didit_webhook_inbox",{...binding,sourceBookingId,chunkCount:chunks.length,receivedAt:now,status:"pending",dueAt:now,attempts:0,generation:0});
    for(const [ordinal,ciphertext] of chunks.entries()) await ctx.db.insert("didit_webhook_inbox_chunks",{inboxId,ordinal,ciphertext});
    await ctx.scheduler.runAfter(0, internal.diditWebhookInbox.dispatchDue, {});
    return "stored";
  },
});

// Reserve an entry for a future replay worker. This does not acknowledge the
// provider callback or apply a verification decision.
export const claimForReplay = internalMutation({
  args: { inboxId: v.id("didit_webhook_inbox") },
  handler: async (ctx, { inboxId }): Promise<number | null> => {
    const now = Date.now();
    const row = await ctx.db.get(inboxId);
    if (!row || row.status === "done" || row.status === "failed" || row.dueAt > now ||
      (row.status === "processing" && (row.leaseUntil ?? 0) > now)) return null;

    // Equal timestamps need reconciliation. An earlier failed event holds
    // the sequence until it is resolved.
    const sameTime = await ctx.db.query("didit_webhook_inbox")
      .withIndex("by_session_time", q => q.eq("sessionId", row.sessionId).eq("eventAt", row.eventAt))
      .take(DIDIT_INBOX_MAX_OUTSTANDING_PER_SESSION + 1);
    const deferAmbiguous = async (alert: boolean, incidentId = row._id) => {
      // Preserve the encrypted event and its ordering fence. A provider read is
      // needed to reconcile ambiguity; replaying either payload would guess.
      await ctx.db.patch(row._id, { dueAt: now + 15 * 60_000 });
      if (alert && row.sourceBookingId) await queueOwnerNotification(ctx, {
        eventKey: `didit-replay-order:${incidentId}`, kind: "verification_failure", bookingId: row.sourceBookingId,
        title: "Verification updates need reconciliation", body: "Updates arrived out of order. Open the rental and refresh its verification status; the archived updates remain protected.",
      });
    };
    if (sameTime.some(peer => peer._id !== row._id)) {
      const sameBooking = sameTime.filter(peer => peer.sourceBookingId === row.sourceBookingId);
      const active = [...new Set([String(row._id), ...sameBooking.filter(peer => peer.status === "pending" || peer.status === "processing").map(peer => String(peer._id))])].sort();
      // Anchor the incident to the same event even after that event completes.
      // The remaining peer is still ambiguous and must stay visible.
      const anchor = [...sameBooking].sort((a, b) => String(a._id).localeCompare(String(b._id)))[0]?._id ?? row._id;
      await deferAmbiguous(active[0] === String(row._id), anchor);
      return null;
    }
    // A delayed older event must not be replayed after a later event has
    // completed. Preserve it for reconciliation against the current provider
    // state, and fail closed if the bounded history cannot prove ordering.
    const completed = await ctx.db.query("didit_webhook_inbox")
      .withIndex("by_session_status", q => q.eq("sessionId", row.sessionId).eq("status", "done"))
      .take(DIDIT_INBOX_MAX_OUTSTANDING_PER_SESSION + 1);
    if (completed.length > DIDIT_INBOX_MAX_OUTSTANDING_PER_SESSION || completed.some(peer => peer.eventAt >= row.eventAt)) {
      await deferAmbiguous(true);
      return null;
    }
    for (const status of ["failed", "pending", "processing"] as const) {
      const peers = await ctx.db.query("didit_webhook_inbox")
        .withIndex("by_session_status", q => q.eq("sessionId", row.sessionId).eq("status", status))
        .take(DIDIT_INBOX_MAX_OUTSTANDING_PER_SESSION + 1);
      if (peers.length > DIDIT_INBOX_MAX_OUTSTANDING_PER_SESSION) { await deferAmbiguous(true); return null; }
      const blocking = peers.find(peer => peer._id !== row._id && peer.eventAt <= row.eventAt);
      if (blocking) {
        if (status === "failed") await deferAmbiguous(true, blocking.sourceBookingId === row.sourceBookingId ? blocking._id : row._id);
        else await ctx.db.patch(row._id, { dueAt: now + 5 * 60_000 });
        return null;
      }
    }
    const generation = row.generation + 1;
    await ctx.db.patch(inboxId, { status: "processing", generation, leaseUntil: now + 60_000 });
    return generation;
  },
});

// Used only by the future replay worker. A stale worker cannot complete or
// reschedule a lease claimed by another worker.
export const settleReplayClaim = internalMutation({
  args: { inboxId: v.id("didit_webhook_inbox"), generation: v.number(), succeeded: v.boolean() },
  handler: async (ctx, { inboxId, generation, succeeded }): Promise<boolean> => {
    const now = Date.now();
    const row = await ctx.db.get(inboxId);
    if (!row || row.status !== "processing" || row.generation !== generation ||
      !Number.isSafeInteger(generation) || (row.leaseUntil ?? 0) <= now) return false;
    if (succeeded) {
      if (row.attempts >= 3) {
        const alert = await ctx.db.query("admin_notifications").withIndex("by_event", q => q.eq("eventKey", `didit-replay-failure:${row._id}`)).first();
        if (alert && !alert.read) await ctx.db.patch(alert._id, { read: true });
      }
      await ctx.db.patch(inboxId, { status: "done", completedAt: now, leaseUntil: undefined });
      return true;
    }
    const attempts = row.attempts + 1;
    const delay = Math.min(60 * 60_000, 30_000 * 2 ** Math.min(attempts - 1, 7));
    if (attempts === 3 && row.sourceBookingId) await queueOwnerNotification(ctx, {
      eventKey: `didit-replay-failure:${row._id}`, kind: "verification_failure", bookingId: row.sourceBookingId,
      title: "Verification update delayed", body: "A verification update could not be applied. Open the rental to check its status.",
    });
    await ctx.db.patch(inboxId, { status: "pending", attempts, dueAt: now + delay, leaseUntil: undefined });
    return true;
  },
});

// Read the complete encrypted event only while this worker owns the lease.
export const readReplayClaim = internalQuery({
  args: { inboxId: v.id("didit_webhook_inbox"), generation: v.number() },
  handler: async (ctx, { inboxId, generation }) => {
    const row = await ctx.db.get(inboxId);
    if (!row || row.status !== "processing" || !Number.isSafeInteger(generation) ||
        row.generation !== generation || (row.leaseUntil ?? 0) <= Date.now() ||
        !Number.isSafeInteger(row.chunkCount) || row.chunkCount < 1 || row.chunkCount > DIDIT_INBOX_MAX_CHUNKS) return null;
    const chunks = await ctx.db.query("didit_webhook_inbox_chunks")
      .withIndex("by_inbox_ordinal", q => q.eq("inboxId", inboxId))
      .take(row.chunkCount + 1);
    if (chunks.length !== row.chunkCount || chunks.some((chunk, ordinal) => chunk.ordinal !== ordinal) ||
        !validDiditInboxChunks(chunks.map(chunk => chunk.ciphertext))) return null;
    return { eventId: row.eventId, sessionId: row.sessionId, vendorData: row.vendorData,
      eventAt: row.eventAt, payloadDigest: row.payloadDigest, chunks: chunks.map(chunk => chunk.ciphertext) };
  },
});
