import { internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { queueOwnerNotification } from "./lib/adminPush";
import { accountForRental } from "./lib/rentalAccount";
import { DIDIT_CLOSED_RECONCILIATION_WINDOW_MS, diditSessionRefreshAllowed } from "../shared/verificationProgress";
import { diditBookingFailureSnapshot, diditFailureIncident, diditFailureState, matchesDiditFailureSnapshot } from "./lib/diditReconciliationFence";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";

const KEY = "open-sessions";
const LEASE_MS = 10 * 60000;
const PAGE_SIZE = 100;
const BATCH_SIZE = 50;
const VERIFICATION_STATUSES = ["pending_verification", "confirmed", "active", "returned"] as const;
const STATUS_QUOTAS: Record<typeof VERIFICATION_STATUSES[number], number> = {
  pending_verification: 30,
  confirmed: 12,
  active: 6,
  returned: 2,
};

function compareCandidate(left: any, right: any) {
  return left.checkedAt - right.checkedAt || left.createdAt - right.createdAt || String(left.bookingId).localeCompare(String(right.bookingId));
}

function retainCandidates(candidates: any[]) {
  return VERIFICATION_STATUSES.flatMap(status => candidates.filter(candidate => candidate.status === status)
    .sort(compareCandidate).slice(0, BATCH_SIZE));
}

function selectCandidates(candidates: any[]) {
  const ordered = [...candidates].sort((left, right) =>
    VERIFICATION_STATUSES.indexOf(left.status) - VERIFICATION_STATUSES.indexOf(right.status) || compareCandidate(left, right));
  const selected: any[] = [];
  const selectedIds = new Set<string>();
  for (const status of VERIFICATION_STATUSES) {
    for (const candidate of ordered.filter(row => row.status === status).slice(0, STATUS_QUOTAS[status])) {
      selected.push(candidate);
      selectedIds.add(String(candidate.bookingId));
    }
  }
  for (const candidate of [...candidates].sort(compareCandidate)) {
    if (selected.length >= BATCH_SIZE) break;
    if (selectedIds.has(String(candidate.bookingId))) continue;
    selected.push(candidate);
    selectedIds.add(String(candidate.bookingId));
  }
  return selected.sort((left, right) =>
    VERIFICATION_STATUSES.indexOf(left.status) - VERIFICATION_STATUSES.indexOf(right.status) || compareCandidate(left, right));
}

export const start = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (!backgroundJobsEnabled()) return;
    const state = await ctx.db.query("didit_reconcile_sweeps").withIndex("by_key", q => q.eq("key", KEY)).unique();
    if (state && state.phase !== "idle" && state.updatedAt > Date.now() - LEASE_MS) return;
    const generation = (state?.generation ?? 0) + 1;
    const next = { key: KEY, generation, phase: VERIFICATION_STATUSES[0], updatedAt: Date.now(), cursor: undefined, candidates: [] };
    if (state) await ctx.db.patch(state._id, next); else await ctx.db.insert("didit_reconcile_sweeps", next);
    await ctx.scheduler.runAfter(0, internal.diditSweep.page, { generation });
  },
});

export const page = internalMutation({
  args: { generation: v.number() },
  handler: async (ctx, { generation }) => {
    const state = await ctx.db.query("didit_reconcile_sweeps").withIndex("by_key", q => q.eq("key", KEY)).unique();
    if (!state || state.generation !== generation || !VERIFICATION_STATUSES.includes(state.phase as typeof VERIFICATION_STATUSES[number])) return;
    const status = state.phase as typeof VERIFICATION_STATUSES[number];
    const page = status === "returned"
      ? await ctx.db.query("bookings").withIndex("by_verificationProvider_status_returnedAt", q =>
        q.eq("verificationProvider", "didit").eq("status", status).gt("returnedAt", Date.now() - DIDIT_CLOSED_RECONCILIATION_WINDOW_MS).lte("returnedAt", Date.now()))
        .paginate({ numItems: PAGE_SIZE, cursor: state.cursor ?? null })
      : await ctx.db.query("bookings").withIndex("by_verificationProvider_status", q =>
        q.eq("verificationProvider", "didit").eq("status", status))
        .paginate({ numItems: PAGE_SIZE, cursor: state.cursor ?? null });
    for (const booking of page.page) if (booking.diditSessionId && (!booking.guestEmail?.trim() || booking.diditMissingEmailSessionId))
      await ctx.scheduler.runAfter(0, internal.diditSweep.missingEmail, { bookingId: booking._id, sessionId: booking.diditSessionId });
    const candidates = retainCandidates([...state.candidates, ...page.page.filter(row => !!row.diditSessionId && !!row.guestEmail?.trim()).map(row => ({
      bookingId: row._id, sessionId: row.diditSessionId!, email: row.guestEmail!,
      checkedAt: row.diditReconciledAt ?? 0, createdAt: row._creationTime, status,
    }))]);
    const phase = !page.isDone ? status : status === "pending_verification" ? "confirmed" :
      status === "confirmed" ? "active" : status === "active" ? "returned" : "dispatch";
    await ctx.db.patch(state._id, { phase, cursor: page.isDone ? undefined : page.continueCursor, candidates, updatedAt: Date.now() });
    if (phase === "dispatch") await ctx.scheduler.runAfter(0, internal.didit.reconcileOpenSessions, { generation });
    else await ctx.scheduler.runAfter(0, internal.diditSweep.page, { generation });
  },
});

export const missingEmail = internalMutation({
  args: { bookingId:v.id("bookings"), sessionId:v.string() },
  handler: async (ctx,{bookingId,sessionId}) => {
    const booking=await ctx.db.get(bookingId);
    if (!booking || booking.verificationProvider!=="didit" || !VERIFICATION_STATUSES.includes(booking.status as typeof VERIFICATION_STATUSES[number]) || !diditSessionRefreshAllowed(booking) || booking.diditSessionId!==sessionId) return;
    if (booking.guestEmail?.trim()) {
      if (booking.diditMissingEmailSessionId) await ctx.db.patch(bookingId,{diditMissingEmailSessionId:undefined});
      return;
    }
    const generation = booking.diditMissingEmailSessionId === sessionId ? booking.diditMissingEmailGeneration ?? 0 : (booking.diditMissingEmailGeneration ?? 0) + 1;
    if (booking.diditMissingEmailSessionId !== sessionId) await ctx.db.patch(bookingId,{diditMissingEmailSessionId:sessionId,diditMissingEmailGeneration:generation});
    const account=await accountForRental(ctx,booking);
    const incident=await diditFailureIncident(diditBookingFailureSnapshot(booking,account?._id ?? null));
    await queueOwnerNotification(ctx,{eventKey:`didit-missing-email-v2:${bookingId}:${sessionId}:${generation}:${incident}`,
      kind:"verification_failure",...(account?{accountId:account._id}:{}),bookingId,
      title:"Verification needs a contact email",body:"This rental's verification cannot be reconciled until its contact email is repaired. Review the rental and provider case."});
  },
});

export const batch = internalQuery({
  args: { generation: v.number() },
  handler: async (ctx, { generation }) => {
    const state = await ctx.db.query("didit_reconcile_sweeps").withIndex("by_key", q => q.eq("key", KEY)).unique();
    if (!state || state.generation !== generation || state.phase !== "dispatch") return [];
    const bookings = await Promise.all(state.candidates.map(candidate => ctx.db.get(candidate.bookingId)));
    const eligible = state.candidates.flatMap((candidate, index) => {
      const booking = bookings[index];
      if (!(booking?.verificationProvider === "didit" && VERIFICATION_STATUSES.includes(booking.status as typeof VERIFICATION_STATUSES[number]) &&
        booking.status === candidate.status && booking.diditSessionId === candidate.sessionId && booking.guestEmail === candidate.email &&
        (booking.diditReconciledAt ?? 0) === candidate.checkedAt && diditSessionRefreshAllowed(booking))) return [];
      return [{ ...candidate,
        expectedEventId: booking.diditEventId ?? null, expectedEventAt: booking.diditEventAt ?? null,
        expectedManualDecisionAt: booking.diditManualDecisionAt ?? null,
        expectedFailureState: diditFailureState(booking),
        expectedLateBlockedEventId: booking.verificationLateBlockedEventId ?? null,
        expectedLateBlockedEventAt: booking.verificationLateBlockedEventAt ?? null }];
    });
    return await Promise.all(selectCandidates(eligible).map(async ({ status: _status, checkedAt: _checkedAt, createdAt: _createdAt, ...candidate }) => {
      const account = await accountForRental(ctx, await ctx.db.get(candidate.bookingId));
      return { ...candidate, expectedOwnerAccountId:account?._id ?? null };
    }));
  },
});

export const configurationFailure = internalMutation({
  args: { generation: v.number() },
  handler: async (ctx, { generation }) => {
    const state = await ctx.db.query("didit_reconcile_sweeps").withIndex("by_key", q => q.eq("key", KEY)).unique();
    if (!state || state.generation !== generation || state.phase !== "dispatch") return;
    await queueOwnerNotification(ctx, { eventKey: `didit-configuration:${Math.floor(Date.now() / 86400000)}`,
      kind: "verification_failure", title: "Verification configuration needs attention",
      body: "Verification reconciliation cannot run because its provider configuration is incomplete. Check the verification service settings." });
  },
});

export const retryFailureAlerts = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (!backgroundJobsEnabled()) return;
    const now = Date.now();
    const alerts = await ctx.db.query("didit_reconcile_alerts").withIndex("by_due", q => q.lte("dueAt", now)).take(50);
    for (const alert of alerts) {
      await ctx.db.patch(alert._id, { dueAt:now + 10 * 60000 });
      await ctx.scheduler.runAfter(0, internal.diditSweep.deliverFailureAlert, { alertId:alert._id });
    }
  },
});

export const deliverFailureAlert = internalMutation({
  args: { alertId:v.id("didit_reconcile_alerts") },
  handler: async (ctx, {alertId}) => {
    const alert = await ctx.db.get(alertId);
    if (!alert) return;
    const booking = await ctx.db.get(alert.bookingId);
    const account = matchesDiditFailureSnapshot(booking, alert) ? await accountForRental(ctx, booking!) : null;
    if (matchesDiditFailureSnapshot(booking, alert) && (account?._id ?? null) === alert.ownerAccountId &&
        !(booking!.diditSuccessfulReadSessionId === alert.sessionId && (booking!.diditSuccessfulReadGeneration ?? 0) > alert.readGeneration)) {
      const incident = await diditFailureIncident(alert);
      const successGeneration = booking!.diditSuccessfulReadSessionId === alert.sessionId ? booking!.diditSuccessfulReadGeneration ?? 0 : 0;
      await queueOwnerNotification(ctx, { eventKey:`didit-processing-v2:${alert.bookingId}:${successGeneration}:${incident}`,
        kind:"verification_failure", ...(account ? {accountId:account._id} : {}), bookingId:alert.bookingId,
        title:"Verification update needs attention", body:"Verification processing could not complete. Open the rental and check its status." });
    }
    await ctx.db.delete(alertId);
  },
});

export const finish = internalMutation({
  args: { generation: v.number() },
  handler: async (ctx, { generation }) => {
    const state = await ctx.db.query("didit_reconcile_sweeps").withIndex("by_key", q => q.eq("key", KEY)).unique();
    if (state?.generation === generation && state.phase === "dispatch")
      await ctx.db.patch(state._id, { phase: "idle", candidates: [], updatedAt: Date.now() });
  },
});
