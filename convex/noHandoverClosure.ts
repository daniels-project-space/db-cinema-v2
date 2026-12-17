import { v } from "convex/values";
import { action, internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { assertAdmin } from "./adminAuth";
import { assertAdminScopeSession } from "./adminAccountSessionV2";
import { hasRentalFinanceReadAccess, rentalFinanceSessionMigrationEnabled } from "./lib/adminRentalFinanceAccess";
import { hasStockCheckoutPaymentEvidence } from "./lib/bookingStockClaim";
import { diditBookingFailureSnapshot } from "./lib/diditReconciliationFence";
import { paidPendingStockFingerprint, paidPendingStockItems } from "./lib/paidPendingStockItems";
import { noHandoverClosureBlocksRentalTransition } from "./lib/noHandoverClosureFence";
import { hasBlockingRentalOperation } from "./lib/rentalOperationFence";
import { loadBookingProjection } from "./rmv2_sync";
import { bookingStockLines, rentalWindow } from "../shared/rentalWindow";
import { hasValidVerificationLateOverride, verificationDeadlineAt } from "../shared/verificationProgress";
import { diditNoHandoverSourceRetired } from "./lib/diditGuestClaimFence";

async function releaseClosedDiditSource(ctx: MutationCtx, booking: Doc<"bookings">) {
  if (!booking.accountId) return;
  const account = await ctx.db.get(booking.accountId);
  const active = account?.activeDiditVerification;
  if (account && active?.bookingId === booking._id && active.sessionId && diditNoHandoverSourceRetired(booking, active.sessionId))
    await ctx.db.patch(account._id, { activeDiditVerification: undefined });
}

/** Record-free preflight used on both sides of the fresh provider query. */
export async function readNoHandoverCandidate(ctx: QueryCtx, { token, bookingId }: { token: string; bookingId: Id<"bookings"> }) {
  if (!await hasRentalFinanceReadAccess(ctx, token)) throw Error("Unauthorized");
  if (rentalFinanceSessionMigrationEnabled()) await assertAdminScopeSession(ctx, token, "verification:read");
  return readCandidate(ctx, bookingId);
}

async function readCandidate(ctx: QueryCtx | MutationCtx, bookingId: Id<"bookings">, decisionId?: string) {
  const now = Date.now();
  const booking = await ctx.db.get(bookingId);
  if (!booking || booking.status !== "pending_verification" || booking.verificationProvider !== "didit" ||
      !booking.diditSessionId || !booking.guestEmail || booking.idVerifyStatus === "verified" ||
      booking.diditProviderPendingRevision != null || booking.diditSessionClaim || booking.diditReviewClaim ||
      booking.diditCreationUnknown || booking.diditRestartIntent || booking.verificationReusedFrom ||
      booking.diditSessionApprovalSeen || booking.manualVerificationDecision ||
      booking.pickedUpAt != null || noHandoverClosureBlocksRentalTransition(booking) && booking.noHandoverClosureFence?.decisionId !== decisionId ||
      hasValidVerificationLateOverride(booking, now) || hasBlockingRentalOperation(booking) ||
      (booking.depositAmount ?? 0) > 0 || (booking.depositHoldAmount ?? 0) > 0 || booking.stripeDepositIntentId ||
      booking.depositHoldRenewalIntentId || booking.depositHoldPreviousIntentIds?.length || booking.stripeDisputedAt != null ||
      (booking.creditApplied ?? 0) > 0 && booking.checkoutCreditState !== "spent" ||
      !hasStockCheckoutPaymentEvidence(booking, booking.stripePaymentIntentId)) return null;

  const deadline = verificationDeadlineAt(booking);
  const revision = booking.rmv2Revision;
  if (!deadline || deadline > now || revision == null || !Number.isSafeInteger(revision) || revision < 1 ||
      booking.rmv2DeliveredRevision !== revision || booking.rmv2SyncStatus !== "delivered") return null;

  const lines = bookingStockLines(booking);
  if (!lines.length || lines.some(line => !line.pickupTime || !line.returnTime)) return null;
  let rentalEnd: number;
  try { rentalEnd = Math.max(...lines.map(line => rentalWindow(line).end)); }
  catch { return null; }
  if (!Number.isSafeInteger(rentalEnd) || rentalEnd > now) return null;

  const handover = await ctx.db.query("rental_handover_receipts").withIndex("by_booking", q => q.eq("bookingId", bookingId)).first();
  const refund = await ctx.db.query("rental_refunds").withIndex("by_booking", q => q.eq("bookingId", bookingId)).first();
  const cases = await ctx.db.query("rental_damage_cases").withIndex("by_booking", q => q.eq("bookingId", bookingId)).take(101);
  const observation = await ctx.db.query("rental_no_handover_evidence").withIndex("by_booking_revision", q => q.eq("bookingId", bookingId).eq("bookingRevision", revision)).unique();
  const reservations = await ctx.db.query("reservations").withIndex("by_booking", q => q.eq("bookingId", bookingId)).take(513);
  if (handover || refund || cases.length > 100 || cases.some(row => row.status !== "closed") || !observation ||
      !Number.isSafeInteger(observation.observedAt) || observation.observedAt < Math.max(rentalEnd, deadline) || observation.observedAt > now) return null;
  if (!reservations.length || reservations.length > 512 || reservations.some(row => row.source !== "site" ||
      row.status !== "hold" || row.extensionRequestId != null || row.externalRef != null)) return null;

  const projection = await loadBookingProjection(ctx, booking, reservations);
  if (projection.stockReconciliation === "needs_review" || !projection.paymentEvidence || projection.physicalReservations?.length !== reservations.length) return null;
  let items: ReturnType<typeof paidPendingStockItems>;
  try { items = paidPendingStockItems(projection.physicalReservations); }
  catch { return null; }
  if (items.length > 512 || items.some(item => !item.itemId || item.itemId.length > 255 ||
      !Number.isSafeInteger(item.start) || !Number.isSafeInteger(item.returnAt + 3600000) ||
      item.returnAt <= item.start || !Number.isSafeInteger(item.quantity) || item.quantity < 1)) return null;

  return { bookingId, bookingRevision: revision, deadline, rentalEnd, items, allocationFingerprint: paidPendingStockFingerprint(items),
    paymentEvidence: projection.paymentEvidence, observationRequestId: observation.requestId, observedAt: observation.observedAt,
    provider: diditBookingFailureSnapshot(booking, booking.accountId ?? null), reservationIds: reservations.map(row => row._id).sort(),
  };
}

export const candidate = internalQuery({
  args: { token: v.string(), bookingId: v.id("bookings") },
  handler: readNoHandoverCandidate,
});

export type NoHandoverCandidate = NonNullable<Awaited<ReturnType<typeof readNoHandoverCandidate>>>;

/** Stable across an internal query's serialization and a future atomic preflight. */
export function noHandoverCandidateKey(value: NoHandoverCandidate) {
  const { provider, paymentEvidence } = value;
  return JSON.stringify([value.bookingId, value.bookingRevision, value.deadline, value.rentalEnd,
    value.allocationFingerprint, value.reservationIds, value.observationRequestId, value.observedAt, paymentEvidence.status,
    paymentEvidence.paidAt, paymentEvidence.status === "succeeded" ? paymentEvidence.paymentIntentId : paymentEvidence.checkoutSessionId,
    provider.sessionId, provider.email, provider.eventId, provider.eventAt, provider.manualDecisionAt,
    provider.lateEventId, provider.lateEventAt, provider.stateSnapshot, provider.ownerAccountId]);
}

async function candidateDigest(candidate: NoHandoverCandidate) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(noHandoverCandidateKey(candidate))));
  return Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
}

const MAX_PROVIDER_READ_AGE_MS = 60_000;

/** Commits the fence while it can still atomically verify the same local state. */
export const begin = internalMutation({
  args: {
    token: v.string(), bookingId: v.id("bookings"), decisionId: v.string(), reason: v.string(),
    candidateDigest: v.string(), bookingRevision: v.number(), managerMirrorId: v.string(), allocationFingerprint: v.string(),
    providerSessionId: v.string(), providerStatus: v.union(v.literal("Declined"), v.literal("Expired"), v.literal("Abandoned")),
    providerReadStartedAt: v.number(), observationRequestId: v.string(),
  },
  handler: async (ctx, { token, bookingId, decisionId, reason, ...proof }) => {
    if (process.env.RENTAL_NO_HANDOVER_CLOSURE_ENABLED !== "enabled") throw Error("No-handover closure is unavailable.");
    if (!await hasRentalFinanceReadAccess(ctx, token)) throw Error("Unauthorized");
    if (rentalFinanceSessionMigrationEnabled()) {
      await assertAdminScopeSession(ctx, token, "verification:read");
      await assertAdminScopeSession(ctx, token, "rentals:write");
    } else await assertAdmin(ctx, token, "noHandoverClosure.begin", { entityId: String(bookingId), reason: "Prepare no-handover closure" });
    const auditReason = reason.trim();
    if (!/^[A-Za-z0-9_-]{16,80}$/.test(decisionId) || auditReason.length < 10 || auditReason.length > 500 ||
        !/^[a-f0-9]{64}$/.test(proof.candidateDigest) || !/^[A-Za-z0-9_-]{1,255}$/.test(proof.managerMirrorId))
      throw Error("No-handover decision details are invalid.");
    const existing = (await ctx.db.get(bookingId))?.noHandoverClosureFence;
    if (existing) {
      if (existing.decisionId === decisionId && existing.evidence?.reason === auditReason &&
          (Object.keys(proof) as Array<keyof typeof proof>).every(key => existing.evidence?.[key] === proof[key]))
        return { decisionId, staged: true, replayed: true };
      throw Error("A different no-handover decision is already in progress.");
    }
    const now = Date.now();
    if (!Number.isSafeInteger(proof.providerReadStartedAt) || proof.providerReadStartedAt > now || now - proof.providerReadStartedAt > MAX_PROVIDER_READ_AGE_MS)
      throw Error("Check Didit and Rental Manager again before continuing.");
    const candidate = await readNoHandoverCandidate(ctx, { token, bookingId });
    if (!candidate || candidate.bookingRevision !== proof.bookingRevision || candidate.provider.sessionId !== proof.providerSessionId ||
        candidate.allocationFingerprint !== proof.allocationFingerprint || candidate.observationRequestId !== proof.observationRequestId)
      throw Error("The booking changed. Check its current verification and stock.");
    if (await candidateDigest(candidate) !== proof.candidateDigest)
      throw Error("The booking changed. Check its current verification and stock.");
    if (rentalFinanceSessionMigrationEnabled()) await ctx.db.insert("admin_audit_log", { at: now, success: true, limited: false,
      fn: "noHandoverClosure.begin", entityId: String(bookingId), reason: "Prepare no-handover closure" });
    await ctx.db.patch(bookingId, { noHandoverClosureFence: { decisionId, decidedAt: now,
      evidence: { ...proof, items: candidate.items, reason: auditReason } } });
    return { decisionId, staged: true, replayed: false };
  },
});

export const finalize = internalMutation({
  args: { bookingId: v.id("bookings"), receipt: v.object({
    version: v.literal(1), ok: v.literal(true), operation: v.literal("releaseNoHandoverAllocation"), bookingId: v.string(),
    bookingRevision: v.number(), closureId: v.string(), mirrorId: v.string(), allocationFingerprint: v.string(),
    claimReleased: v.literal(true), mirrorReleased: v.literal(true),
  }) },
  handler: async (ctx, { bookingId, receipt }) => {
    if (process.env.RENTAL_NO_HANDOVER_CLOSURE_ENABLED !== "enabled") throw Error("No-handover closure is unavailable.");
    const booking = await ctx.db.get(bookingId);
    const fence = booking?.noHandoverClosureFence;
    const proof = fence?.evidence;
    if (!booking || !fence || !proof || receipt.bookingId !== bookingId || receipt.closureId !== fence.decisionId ||
        receipt.bookingRevision !== proof.bookingRevision || receipt.mirrorId !== proof.managerMirrorId ||
        receipt.allocationFingerprint !== proof.allocationFingerprint || !receipt.claimReleased || !receipt.mirrorReleased)
      throw Error("Rental Manager has not acknowledged the exact no-handover decision.");
    if (booking.status === "no_handover_closed" && fence.releasedAt) {
      await releaseClosedDiditSource(ctx, booking);
      return { closed: true, replayed: true };
    }
    const candidate = await readCandidate(ctx, bookingId, fence.decisionId);
    if (!candidate || await candidateDigest(candidate) !== proof.candidateDigest)
      throw Error("The exact website stock allocation has changed. Check both systems before continuing.");
    for (const id of candidate.reservationIds) await ctx.db.patch(id, { status: "cancelled", holdExpiresAt: undefined });
    await ctx.db.patch(bookingId, { status: "no_handover_closed", noHandoverClosureFence: { ...fence, releasedAt: Date.now() } });
    await releaseClosedDiditSource(ctx, booking);
    return { closed: true, replayed: false };
  },
});

export const pending = internalQuery({
  args: { bookingId: v.id("bookings"), decisionId: v.string() },
  handler: async (ctx, { bookingId, decisionId }) => {
    const booking = await ctx.db.get(bookingId);
    const fence = booking?.noHandoverClosureFence;
    if (!booking || fence?.decisionId !== decisionId || !fence.evidence) return null;
    const { evidence } = fence;
    if (booking.status === "no_handover_closed" && fence.releasedAt) return { closed: true as const };
    const candidate = await readCandidate(ctx, bookingId, decisionId);
    if (!candidate || await candidateDigest(candidate) !== evidence.candidateDigest) return null;
    return { closed: false as const, bookingRevision: evidence.bookingRevision, items: evidence.items, mirrorId: evidence.managerMirrorId };
  },
});

export const authorizedDecision = internalQuery({
  args: { token: v.string(), bookingId: v.id("bookings"), decisionId: v.string(), reason: v.string() },
  handler: async (ctx, { token, bookingId, decisionId, reason }) => {
    if (!await hasRentalFinanceReadAccess(ctx, token)) throw Error("Unauthorized");
    if (rentalFinanceSessionMigrationEnabled()) {
      await assertAdminScopeSession(ctx, token, "verification:read");
      await assertAdminScopeSession(ctx, token, "rentals:write");
    }
    const fence = (await ctx.db.get(bookingId))?.noHandoverClosureFence;
    if (!fence) return "new";
    if (fence.decisionId === decisionId && fence.evidence?.reason === reason.trim()) return "resume";
    throw Error("A different no-handover decision is already in progress.");
  },
});

export const release = internalAction({
  args: { bookingId: v.id("bookings"), decisionId: v.string() },
  handler: async (ctx, { bookingId, decisionId }): Promise<{ closed: boolean; replayed?: boolean }> => {
    if (process.env.RENTAL_NO_HANDOVER_CLOSURE_ENABLED !== "enabled") throw Error("No-handover closure is unavailable.");
    const ops = (internal as any).noHandoverClosure;
    const pending = await ctx.runQuery(ops.pending, { bookingId, decisionId });
    if (!pending) return { closed: false };
    if (pending.closed) return { closed: true, replayed: true };
    const released = await ctx.runAction(internal.sharedStockBridge.send, { request: { operation: "releaseNoHandoverAllocation",
      args: { bookingId: String(bookingId), bookingRevision: pending.bookingRevision, closureId: decisionId, items: pending.items, mirrorId: pending.mirrorId } } });
    if (released.status !== "confirmed") return { closed: false };
    return await ctx.runMutation(ops.finalize, { bookingId, receipt: released.result });
  },
});

/** The client supplies its decision ID and reason only. Provider evidence always comes from the server. */
export const closeAsAdmin = action({
  args: { token: v.string(), bookingId: v.id("bookings"), decisionId: v.string(), reason: v.string() },
  handler: async (ctx, args): Promise<{ closed: boolean; replayed?: boolean }> => {
    if (process.env.RENTAL_NO_HANDOVER_CLOSURE_ENABLED !== "enabled") throw Error("No-handover closure is unavailable.");
    return await ctx.runAction((internal as any).didit.beginNoHandoverClosure, args);
  },
});
