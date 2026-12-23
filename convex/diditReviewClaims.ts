import { internalMutation } from "./_generated/server";
import { ConvexError, v } from "convex/values";
import { validDiditDecisionTimestamp, verificationBookingOpen, verificationCanStart, verificationChecksApproved, verificationWindowClosed } from "../shared/verificationProgress";
import { DIDIT_SOURCE_SCAN_INCOMPLETE, activeDiditClaimCompetes, findActiveDiditSource, guestDiditConflict, recordGuestDiditFence } from "./lib/diditGuestClaimFence";
import { saveAccountDiditVerificationWithArchive } from "./verificationArchive";
import { assertAdminScopeSession } from "./adminAccountSessionV2";
import { guestVerificationReuseEnabled } from "./lib/diditRollout";
import { noHandoverClosureBlocksRentalTransition } from "./lib/noHandoverClosureFence";
import { activeRenterRetryWindow, DIDIT_RETRY_LIMIT_MESSAGE, diditRenterRetryLimitUntil } from "../shared/diditRenterRetryLimit";

async function assertNoParallelDiditRetry(ctx:any,account:any,bookingId:any,sessionId:string,now:number) {
  const active=account.activeDiditVerification;
  if(account.activeDiditShadow || active?.bookingId===bookingId && active.sessionId!==sessionId ||
      await activeDiditClaimCompetes(ctx,account,bookingId) ||
      await guestDiditConflict(ctx,account,bookingId,true,!guestVerificationReuseEnabled()))
    throw new Error("Another rental’s verification is already in progress. Complete that verification first.");
  const source=await findActiveDiditSource(ctx,account._id,now,bookingId);
  if(source===DIDIT_SOURCE_SCAN_INCOMPLETE || source)
    throw new Error("Another rental’s verification is already in progress. Complete that verification first.");
}

/** Keep provider I/O in the Node action module and reservation state in a
 * regular Convex mutation module. Mutations are not supported from a `use node`
 * file. */
export const claim = internalMutation({
  args: {
    bookingId: v.id("bookings"), sessionId: v.string(), requestId: v.string(),
    decision: v.union(v.literal("approve"), v.literal("resubmit"), v.literal("decline")),
  },
  handler: async (ctx, args) => {
    const booking: any = await ctx.db.get(args.bookingId);
    if (!booking || booking.verificationProvider !== "didit" || booking.diditSessionId !== args.sessionId ||
        !verificationBookingOpen(booking.status) || noHandoverClosureBlocksRentalTransition(booking) || booking.idVerifyStatus !== "manual_review")
      throw new Error("This rental is no longer waiting for a Didit review.");
    const lock = booking.diditReviewClaim;
    if (lock?.outcomeUnknown) throw new Error("A previous Didit decision may have been received. Refresh and reconcile the case before another decision.");
    if (lock && Date.now() - lock.startedAt < 90_000 && lock.requestId !== args.requestId)
      throw new Error("A review is already being sent for this case.");
    if (lock && lock.requestId === args.requestId &&
        (lock.sessionId !== args.sessionId || lock.decision !== args.decision))
      throw new Error("This review request has already been used for another decision.");
    const startedAt = lock?.requestId === args.requestId ? lock.startedAt : Date.now();
    await ctx.db.patch(args.bookingId, { diditReviewClaim: { requestId: args.requestId, sessionId: args.sessionId, decision: args.decision, startedAt } });
    return {
      sessionId: booking.diditSessionId,
      diditEventId: booking.diditEventId ?? null,
      diditEventAt: booking.diditEventAt ?? null,
      diditManualDecisionAt: booking.diditManualDecisionAt ?? null,
      startedAt,
    };
  },
});

export const release = internalMutation({
  args: { bookingId: v.id("bookings"), requestId: v.string(), sessionId: v.string(),
    rejectedWrite: v.optional(v.object({ marker: v.string(), accountId: v.union(v.id("accounts"), v.null()),
      email: v.string(), eventId: v.union(v.string(), v.null()), eventAt: v.union(v.number(), v.null()),
      manualDecisionAt: v.union(v.number(), v.null()),
      providerStatus: v.string(), localStatus: v.string() })) },
  handler: async (ctx, args) => {
    const booking: any = await ctx.db.get(args.bookingId);
    const lock = booking?.diditReviewClaim, proof = args.rejectedWrite;
    if (!lock || lock.requestId !== args.requestId || lock.sessionId !== args.sessionId) return false;
    // The provider action supplies this proof only after a definitive rejection
    // and a fresh identity-bound read of the unchanged original session.
    const unchangedRejectedWrite = !!proof && lock.outcomeUnknown && /^[a-f0-9]{32}$/.test(proof.marker) &&
      lock.auditMarker === proof.marker && booking.diditSessionId === args.sessionId &&
      booking.verificationProvider === "didit" && (booking.accountId ?? null) === proof.accountId &&
      booking.guestEmail === proof.email && (booking.diditEventId ?? null) === proof.eventId &&
      (booking.diditEventAt ?? null) === proof.eventAt && (booking.diditManualDecisionAt ?? null) === proof.manualDecisionAt &&
      booking.idVerifyStatus === proof.localStatus &&
      (lock.decision === "renter-resubmit" ?
        (proof.localStatus === "rejected" && proof.providerStatus === "Declined" ||
         proof.localStatus === "requires_input" && proof.providerStatus === "Kyc Expired") :
        proof.localStatus === "manual_review" && proof.providerStatus === "In Review");
    if (!lock.outcomeUnknown || unchangedRejectedWrite) {
      await ctx.db.patch(args.bookingId, { diditReviewClaim: undefined });
      return true;
    }
    return false;
  },
});

export const markUnknown = internalMutation({
  args: { bookingId: v.id("bookings"), requestId: v.string(), sessionId: v.string(), expectedAccountId: v.union(v.id("accounts"), v.null()), expectedEmail: v.string(), expectedEventId: v.union(v.string(), v.null()), expectedEventAt: v.union(v.number(), v.null()), expectedManualDecisionAt: v.union(v.number(), v.null()), auditMarker: v.string(), adminToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (process.env.ADMIN_SESSION_DIDIT_REVIEW_V2 === "enabled") {
      if (!args.adminToken) throw new Error("unauthorized");
      await assertAdminScopeSession(ctx, args.adminToken, "verification:write");
    }
    const booking: any = await ctx.db.get(args.bookingId);
    const lock = booking?.diditReviewClaim;
    if (!/^[a-f0-9]{32}$/.test(args.auditMarker) || !lock || lock.requestId !== args.requestId || lock.sessionId !== args.sessionId || lock.outcomeUnknown ||
        booking.diditSessionId !== args.sessionId || booking.verificationProvider !== "didit" || booking.idVerifyStatus !== "manual_review" ||
        !verificationBookingOpen(booking.status) || verificationWindowClosed(booking) || booking.cancellationDecision || booking.returnDecision ||
        noHandoverClosureBlocksRentalTransition(booking) ||
        (booking.accountId ?? null) !== args.expectedAccountId || booking.guestEmail !== args.expectedEmail ||
        (booking.diditEventId ?? null) !== args.expectedEventId || (booking.diditEventAt ?? null) !== args.expectedEventAt ||
        (booking.diditManualDecisionAt ?? null) !== args.expectedManualDecisionAt)
      throw new Error("The review claim changed. Refresh the case before deciding.");
    await ctx.db.patch(args.bookingId, { diditReviewClaim: { ...lock, outcomeUnknown: true, auditMarker: args.auditMarker } });
  },
});

export const reconcileConfirmed = internalMutation({
  args: { bookingId: v.id("bookings"), sessionId: v.string(), providerStatus: v.string(), expectedMarker: v.string() },
  handler: async (ctx, args) => {
    const booking: any = await ctx.db.get(args.bookingId);
    const lock = booking?.diditReviewClaim;
    const expected = lock?.decision === "approve" ? ["Approved", "verified"] : lock?.decision === "decline" ? ["Declined", "rejected"] : ["resubmit", "renter-resubmit"].includes(lock?.decision) ? ["Resubmitted", "requires_input"] : null;
    const finalApproval = !!booking && args.providerStatus === "Approved" &&
      booking.diditProviderStatus === "Approved" && booking.idVerifyStatus === "verified" && booking.idVerificationSource === "didit" &&
      validDiditDecisionTimestamp(booking.idVerifiedAt) && verificationChecksApproved(booking.verificationChecks);
    const approvedAfterResubmission = finalApproval && ["resubmit", "renter-resubmit"].includes(lock?.decision);
    if (!lock?.outcomeUnknown || !/^[a-f0-9]{32}$/.test(args.expectedMarker) || lock.auditMarker !== args.expectedMarker || lock.sessionId !== args.sessionId || booking.diditSessionId !== args.sessionId || booking.diditProviderStatus !== args.providerStatus || !expected || (!approvedAfterResubmission && (args.providerStatus !== expected[0] || booking.idVerifyStatus !== expected[1]))) return false;
    await ctx.db.patch(args.bookingId, { diditReviewClaim: undefined });
    if (finalApproval) {
      const current = await ctx.db.get(args.bookingId);
      if (current) await saveAccountDiditVerificationWithArchive(ctx, current, current.idVerifiedAt!, current.documentExpiresAt, current.verificationChecks, current.renterPersonKey);
    }
    return true;
  },
});

export const markRenterRetryUnknown = internalMutation({
  args: { bookingId: v.id("bookings"), requestId: v.string(), sessionId: v.string(), expectedAccountId: v.union(v.id("accounts"), v.null()), expectedEmail: v.string(), expectedEventId: v.union(v.string(), v.null()), expectedEventAt: v.union(v.number(), v.null()), expectedIdVerifyStatus: v.union(v.literal("rejected"), v.literal("requires_input")), auditMarker: v.string() },
  handler: async (ctx, args) => {
    const booking = await ctx.db.get(args.bookingId);
    const lock = booking?.diditReviewClaim;
    if (!/^[a-f0-9]{32}$/.test(args.auditMarker) || !booking || !lock || lock.requestId !== args.requestId ||
        lock.sessionId !== args.sessionId || lock.decision !== "renter-resubmit" || lock.outcomeUnknown ||
        booking.verificationProvider !== "didit" || booking.diditSessionId !== args.sessionId ||
        !verificationCanStart(booking) || noHandoverClosureBlocksRentalTransition(booking) || booking.idVerifyStatus !== args.expectedIdVerifyStatus ||
        (booking.accountId ?? null) !== args.expectedAccountId || booking.guestEmail !== args.expectedEmail ||
        (booking.diditEventId ?? null) !== args.expectedEventId || (booking.diditEventAt ?? null) !== args.expectedEventAt)
      throw new Error("Your verification changed. Refresh this page before trying again.");
    if (booking.accountId) {
      const account = await ctx.db.get(booking.accountId);
      if (!account || account.blockedAt != null) throw new Error("The rental account is unavailable.");
      await assertNoParallelDiditRetry(ctx,account,args.bookingId,args.sessionId,Date.now());
      await ctx.db.patch(account._id, { activeDiditVerification: { bookingId: args.bookingId, sessionId: args.sessionId } });
      if (booking.accountAccessRequired === true) await recordGuestDiditFence(ctx, account._id, args.bookingId);
    }
    // Count only attempts about to be sent to Didit. Preparation failures
    // should not consume the renter's retry allowance.
    const now = Date.now();
    if (diditRenterRetryLimitUntil(booking, now) !== null)
      throw new ConvexError({ code: "DIDIT_RETRY_LIMIT", message: DIDIT_RETRY_LIMIT_MESSAGE });
    const windowAt = activeRenterRetryWindow(booking.diditRetryWindowAt, now) ? booking.diditRetryWindowAt : now;
    const attempts = windowAt === booking.diditRetryWindowAt ? (booking.diditRetryAttempts ?? 0) : 0;
    await ctx.db.patch(args.bookingId, {
      diditReviewClaim: { ...lock, outcomeUnknown: true, auditMarker: args.auditMarker },
      diditRetryWindowAt: windowAt, diditRetryAttempts: attempts + 1,
    });
  },
});

/** Share the reviewer lease so a renter retry cannot race an in-app review.
 * Bound attempts per booking even if the provider is unavailable. */
export const claimRenterRetry = internalMutation({
  args: { bookingId: v.id("bookings"), sessionId: v.string(), requestId: v.string(), expectedEventId: v.union(v.string(), v.null()), expectedEventAt: v.union(v.number(), v.null()), expectedAccountId:v.union(v.id("accounts"),v.null()), expectedEmail:v.string(), expectedIdVerifyStatus:v.union(v.literal("rejected"),v.literal("requires_input")) },
  handler: async (ctx, args) => {
    const booking = await ctx.db.get(args.bookingId);
    const now = Date.now();
    if (!booking || booking.verificationProvider !== "didit" || booking.diditSessionId !== args.sessionId ||
        !verificationCanStart(booking) || noHandoverClosureBlocksRentalTransition(booking) || booking.idVerifyStatus !== args.expectedIdVerifyStatus ||
        (booking.accountId ?? null) !== args.expectedAccountId || booking.guestEmail !== args.expectedEmail ||
        (booking.diditEventId ?? null) !== args.expectedEventId || (booking.diditEventAt ?? null) !== args.expectedEventAt)
      throw new Error("Your verification changed. Refresh this page before trying again.");
    let account:any=null;
    if (booking.accountId) {
      account = await ctx.db.get(booking.accountId);
      if (!account || account.blockedAt != null) throw new Error("The rental account is unavailable.");
      await assertNoParallelDiditRetry(ctx,account,args.bookingId,args.sessionId,now);
    }
    if (booking.diditReviewClaim && (booking.diditReviewClaim.outcomeUnknown || now - booking.diditReviewClaim.startedAt < 90_000))
      throw new Error("A verification update is already in progress. Please wait a moment.");
    if (diditRenterRetryLimitUntil(booking, now) !== null) throw new ConvexError({
      code: "DIDIT_RETRY_LIMIT",
      message: DIDIT_RETRY_LIMIT_MESSAGE,
    });
    await ctx.db.patch(args.bookingId, { diditReviewClaim: { requestId: args.requestId, sessionId: args.sessionId, decision: "renter-resubmit", startedAt: now } });
  },
});
