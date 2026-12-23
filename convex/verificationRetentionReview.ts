import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { assertAdmin, checkAdminToken } from "./adminAuth";
import { adminSessionMigrationReady, assertAdminScopeSession } from "./adminAccountSessionV2";
import { bumpVerificationRetentionRevision, verificationRetentionRevision, verificationRetentionScopeKey } from "./lib/verificationRetentionRevision";
import { verificationRetentionSessionMatches } from "./lib/verificationArchiveLink";
import { LATER_HANDOVER_REVERIFICATION_READY } from "../shared/laterHandoverRollout";

const PAGE_SIZE = 25;
const REASON_MIN = 10;
const REASON_MAX = 400;
const retentionAlgorithmVersion = LATER_HANDOVER_REVERIFICATION_READY ? 2 : 1;
const currentAlgorithm = (job:any) => (job?.algorithmVersion ?? 1) === retentionAlgorithmVersion;

// An orphan may only be attributed from one surviving, complete archive that
// names the exact shadow and Didit session and agrees with the rental owner.
// Names, emails, free-text operator assertions and deleted evidence are not
// sufficient to release the global history hold.
async function orphanProposalEvidence(ctx:any, event:any) {
  if (!event || !event.vendorData?.startsWith("dbc-proposal-") || !event.sessionId) return null;
  const shadowId = ctx.db.normalizeId("didit_shadow_verifications",event.vendorData.slice("dbc-proposal-".length));
  if (!shadowId || await ctx.db.get(shadowId)) return null;
  const archives = await ctx.db.query("verification_archives").withIndex("by_shadow",(q:any)=>q.eq("shadowId",shadowId)).take(2);
  if (archives.length !== 1) return null;
  const archive = archives[0];
  if (archive.source !== "didit" || archive.status !== "complete" || archive.sessionId !== event.sessionId || !archive.shadowAttemptId || !archive.accountId) return null;
  const booking = await ctx.db.get(archive.bookingId);
  const account = await ctx.db.get(archive.accountId);
  if (!booking || !account || booking.accountId !== archive.accountId) return null;
  return {archive,booking,account};
}

async function adminRead(ctx: QueryCtx, token: string) {
  if (process.env.ADMIN_SESSION_VERIFICATION_V2 === "enabled") {
    if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
    await assertAdminScopeSession(ctx, token, "verification:read");
    return;
  }
  if (!checkAdminToken(token)) throw Error("unauthorized");
}

async function adminWrite(ctx: MutationCtx, token: string, fn: string) {
  if (process.env.ADMIN_SESSION_VERIFICATION_V2 === "enabled") {
    if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
    await assertAdminScopeSession(ctx, token, "verification:write");
    await ctx.db.insert("admin_audit_log", { at: Date.now(), success: true, limited: false, fn });
    return;
  }
  await assertAdmin(ctx, token, fn);
}

async function actorHash(ctx: any) {
  const identity = await ctx.auth?.getUserIdentity?.();
  if (!identity || typeof identity.tokenIdentifier !== "string") return "legacy-admin";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity.tokenIdentifier));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function audit(ctx: any, data: any) {
  await ctx.db.insert("verification_retention_audits", { ...data, createdAt: Date.now() });
}

export function rentalClosedAt(booking: any): number | undefined {
  if (booking?.status === "returned") {
    const physicalReturn = booking.actualReturnedAt ?? booking.returnDecision?.actualReturnedAt;
    if (booking.returnedAt == null) return undefined;
    if (physicalReturn == null) return booking.returnedAt;
    if (!Number.isFinite(physicalReturn) || !Number.isFinite(booking.returnedAt)) return NaN;
    return Math.max(physicalReturn, booking.returnedAt);
  }
  return booking?.status === "cancelled" ? booking.cancelledAt : undefined;
}

function validDate(value: unknown) {
  return Number.isFinite(value) && Number(value) > 0 && Number(value) <= Date.now();
}

export async function retentionRentalClosedAt(ctx: any, booking: any) {
  const current = rentalClosedAt(booking);
  const currentIsCredible = validDate(current) && (!Number.isFinite(booking?._creationTime) || current! >= booking._creationTime);
  if (!booking?.accountId || !["returned", "cancelled"].includes(booking.status)) return currentIsCredible ? current : undefined;
  const evidence = await ctx.db.query("verification_retention_closure_evidence").withIndex("by_booking", (q: any) => q.eq("bookingId", booking._id)).unique();
  if (!evidence) return currentIsCredible ? current : undefined;
  if (evidence.accountId !== booking.accountId || evidence.status !== booking.status || !validDate(evidence.closedAt)) return undefined;
  const recordedClosure = booking.status === "returned" ? booking.returnedAt : booking.cancelledAt;
  if (typeof recordedClosure === "number" && recordedClosure > Date.now()) return undefined;
  if (Number.isFinite(booking._creationTime) && evidence.closedAt < booking._creationTime) return undefined;
  const physicalReturn = booking.actualReturnedAt ?? booking.returnDecision?.actualReturnedAt;
  if (booking.status === "returned" && physicalReturn != null && (!validDate(physicalReturn) || evidence.closedAt < physicalReturn)) return undefined;
  return currentIsCredible ? Math.max(current!, evidence.closedAt) : evidence.closedAt;
}

export async function retentionCaseClosedAt(ctx: any, rentalCase: any, accountId: any) {
  if (rentalCase?.status !== "closed" || !validDate(rentalCase.openedAt) || (rentalCase.accountId && rentalCase.accountId !== accountId)) return undefined;
  const evidence = await ctx.db.query("verification_retention_case_closure_evidence").withIndex("by_case", (q: any) => q.eq("caseId", rentalCase._id)).unique();
  const canonical = rentalCase.closedAt;
  if (typeof canonical === "number" && canonical > Date.now()) return undefined;
  const validCanonical = validDate(canonical) && canonical >= rentalCase.openedAt;
  if (!evidence) return validCanonical ? canonical : undefined;
  if (evidence.bookingId !== rentalCase.bookingId || evidence.accountId !== accountId || evidence.openedAt !== rentalCase.openedAt || !validDate(evidence.closedAt) || evidence.closedAt < rentalCase.openedAt) return undefined;
  if (evidence.lifecycleVersion !== rentalCase.lifecycleVersion) {
    return validCanonical && Number.isSafeInteger(rentalCase.lifecycleVersion) && rentalCase.lifecycleVersion > (evidence.lifecycleVersion ?? 0) && canonical >= evidence.closedAt ? canonical : undefined;
  }
  return validCanonical ? Math.max(canonical, evidence.closedAt) : evidence.closedAt;
}

async function archiveAndScope(ctx: any, archiveId: any) {
  const archive = await ctx.db.get(archiveId);
  if (!archive || archive.status === "deleted") throw Error("Verification archive unavailable.");
  const source = await ctx.db.get(archive.bookingId);
  const accountId = archive.accountId ?? source?.accountId;
  if (!accountId || (source?.accountId && source.accountId !== accountId)) throw Error("This archive has no verified account owner. Keep it protected and resolve its source record first.");
  const scopeKey = verificationRetentionScopeKey(accountId);
  return { archive, source, accountId, scopeKey, revision: await verificationRetentionRevision(ctx, scopeKey) };
}

async function latestReview(ctx: any, archiveId: any) {
  return await ctx.db.query("verification_archive_retention_reviews")
    .withIndex("by_archive", (q: any) => q.eq("archiveId", archiveId)).unique();
}

async function scheduleRun(ctx: any, archiveId: any, generation: number) {
  await ctx.scheduler.runAfter(0, internal.verificationRetentionReview.run, { archiveId, generation });
}

function blankJob(data: any) {
  return {
    ...data,
    algorithmVersion: retentionAlgorithmVersion,
    state: "running",
    stage: "source",
    sourceCursor: undefined,
    linkCursor: undefined,
    rentalCursor: undefined,
    caseCursor: undefined,
    caseBookingId: undefined,
    sourceBookingId: undefined,
    missingBookingId: undefined,
    orphanLinkId: undefined,
    linkedRentals: 0,
    casesScanned: 0,
    activeRentals: 0,
    openCases: 0,
    unknownRentalStatuses: 0,
    unknownCaseStatuses: 0,
    missingRentalClosure: false,
    closureNeedsReview: false,
    latestRentalClosureAt: undefined,
    latestCaseClosureAt: undefined,
    reviewDetails: undefined,
    error: undefined,
  };
}

async function addRental(ctx: any, archive: any, job: any, bookingId: any) {
  const existing = await ctx.db.query("verification_archive_retention_review_rentals")
    .withIndex("by_archive_generation_booking", (q: any) => q.eq("archiveId", archive._id).eq("generation", job.generation).eq("bookingId", bookingId)).unique();
  if (existing) return true;
  const booking = await ctx.db.get(bookingId);
  if (!booking) return false;
  const accountId = archive.accountId ?? (await ctx.db.get(archive.bookingId))?.accountId;
  if (!accountId || booking.accountId !== accountId) return false;
  await ctx.db.insert("verification_archive_retention_review_rentals", { archiveId: archive._id, generation: job.generation, bookingId, addedAt: Date.now() });
  let activeRentals = job.activeRentals, unknownRentalStatuses = job.unknownRentalStatuses;
  let closureNeedsReview = job.closureNeedsReview, latestRentalClosureAt = job.latestRentalClosureAt, missingRentalClosure = job.missingRentalClosure ?? false;
  if (["returned", "cancelled"].includes(booking.status)) {
    const closedAt = await retentionRentalClosedAt(ctx, booking);
    if (!validDate(closedAt)) missingRentalClosure = true;
    else latestRentalClosureAt = Math.max(latestRentalClosureAt ?? 0, closedAt!);
  } else if (["pending_payment", "pending_verification", "confirmed", "active"].includes(booking.status)) activeRentals++;
  else unknownRentalStatuses++;
  const changes = { linkedRentals: job.linkedRentals + 1, activeRentals, unknownRentalStatuses, missingRentalClosure, closureNeedsReview, latestRentalClosureAt, updatedAt: Date.now() };
  await ctx.db.patch(job._id, changes);
  Object.assign(job, changes);
  return true;
}

async function resolveLink(ctx: any, archive: any, link: any, accountId: any) {
  const linked = await ctx.db.get(link.bookingId);
  if (linked) return linked.accountId === accountId ? linked : null;
  const resolution = await ctx.db.query("verification_archive_retention_links")
    .withIndex("by_orphan_link", (q: any) => q.eq("orphanLinkId", link._id)).unique();
  if (!resolution || resolution.archiveId !== archive._id || resolution.accountId !== accountId) return null;
  const replacement = await ctx.db.get(resolution.replacementBookingId);
  if (!replacement || replacement.accountId !== accountId) return null;
  if (replacement.verificationReusedFrom !== archive.bookingId && replacement.diditSessionId !== archive.sessionId) return null;
  if (resolution.caseId) {
    const selectedCase = await ctx.db.get(resolution.caseId);
    if (!selectedCase || selectedCase.bookingId !== replacement._id || selectedCase.accountId && selectedCase.accountId !== accountId) return null;
  }
  return replacement;
}

async function sourceForScan(ctx: any, archive: any, accountId: any) {
  const source = await ctx.db.get(archive.bookingId);
  if (source) return source.accountId === accountId ? source : null;
  const resolution = (await ctx.db.query("verification_archive_retention_links")
    .withIndex("by_archive_missing", (q: any) => q.eq("archiveId", archive._id).eq("missingBookingId", archive.bookingId)).take(101)).find((row: any) => !row.orphanLinkId);
  if (!resolution || resolution.orphanLinkId || resolution.accountId !== accountId) return null;
  const replacement = await ctx.db.get(resolution.replacementBookingId);
  if (!replacement || replacement.accountId !== accountId || (replacement.diditSessionId !== archive.sessionId && replacement.verificationReusedFrom !== archive.bookingId)) return null;
  if (resolution.caseId) {
    const selectedCase = await ctx.db.get(resolution.caseId);
    if (!selectedCase || selectedCase.bookingId !== replacement._id || selectedCase.accountId && selectedCase.accountId !== accountId) return null;
  }
  return replacement;
}

async function stopWithLink(ctx: any, job: any, archive: any, missingBookingId: any, orphanLinkId?: any) {
  const next = { ...job, state: "needs_link", missingBookingId, orphanLinkId, updatedAt: Date.now() };
  await ctx.db.patch(job._id, { state: next.state, missingBookingId, orphanLinkId, updatedAt: next.updatedAt });
  await audit(ctx, { archiveId: archive._id, accountId: job.accountId, generation: job.generation, event: "scan_needs_link", reason: "A referenced rental record is missing; an administrator must link the exact same-account rental.", actorHash: "system", missingBookingId, ...(orphanLinkId ? { orphanLinkId } : {}) });
}

async function stopWithAttention(ctx: any, job: any, reason: string) {
  await ctx.db.patch(job._id, { state: "attention", error: reason, updatedAt: Date.now() });
  await audit(ctx, { archiveId: job.archiveId, accountId: job.accountId, generation: job.generation, event: "scan_attention", reason, actorHash: "system" });
}

async function restartIfChanged(ctx: any, archive: any, job: any) {
  const revision = await verificationRetentionRevision(ctx, job.scopeKey);
  if (revision === job.revision && currentAlgorithm(job) && typeof job.missingRentalClosure === "boolean") return false;
  const generation = job.generation + 1;
  const next = blankJob({ archiveId: archive._id, accountId: job.accountId, scopeKey: job.scopeKey, revision, generation, reason: "Rental or case history changed during review.", actorHash: "system", createdAt: Date.now(), updatedAt: Date.now() });
  await ctx.db.patch(job._id, next);
  await audit(ctx, { archiveId: archive._id, accountId: job.accountId, generation, event: "scan_restarted", reason: "Rental or case history changed during review; restarting from the first page.", actorHash: "system" });
  await scheduleRun(ctx, archive._id, generation);
  return true;
}

export const orphanProposalEvents = query({
  args:{token:v.string(),cursor:v.union(v.string(),v.null())},
  handler:async(ctx,{token,cursor})=>{
    await adminRead(ctx,token);
    const page=await ctx.db.query("didit_webhook_inbox").withIndex("by_source_vendor",q=>q.eq("sourceBookingId",undefined).gte("vendorData","dbc-proposal-").lt("vendorData","dbc-proposal.")).paginate({cursor,numItems:20,maximumRowsRead:20});
    const events=[];
    for (const event of page.page) {
      const evidence=await orphanProposalEvidence(ctx,event);
      const shadowId=ctx.db.normalizeId("didit_shadow_verifications",event.vendorData.slice("dbc-proposal-".length));
      const shadow=shadowId?await ctx.db.get(shadowId):null;
      const sourceBooking=shadow?await ctx.db.get(shadow.bookingId):null;
      const evidenceState=evidence?"exact" as const:shadow&&sourceBooking&&shadow.sessionId===event.sessionId?"automatic" as const:"missing" as const;
      events.push({inboxId:event._id,eventId:event.eventId,receivedAt:event.receivedAt,status:event.status,evidenceState,...(evidence?{archiveId:evidence.archive._id,bookingId:evidence.booking._id,accountId:evidence.account._id,customerName:evidence.account.name??evidence.booking.guestName??"Customer"}:{})});
    }
    return {events,isDone:page.isDone,continueCursor:page.continueCursor};
  },
});

export const reconcileOrphanProposal = mutation({
  args:{token:v.string(),inboxId:v.id("didit_webhook_inbox"),archiveId:v.id("verification_archives"),reason:v.string()},
  handler:async(ctx,{token,inboxId,archiveId,reason})=>{
    await adminWrite(ctx,token,"verificationRetentionReview.reconcileOrphanProposal");
    const explanation=reason.trim();
    if(explanation.length<REASON_MIN||explanation.length>REASON_MAX) throw Error("Add a short reason (10–400 characters).");
    const event=await ctx.db.get(inboxId);
    const evidence=await orphanProposalEvidence(ctx,event);
    if(!event||!evidence||evidence.archive._id!==archiveId) throw Error("The exact surviving verification evidence is missing or changed. Keep history protected.");
    const previous=await ctx.db.query("didit_inbox_reconciliation_audits").withIndex("by_inbox",q=>q.eq("inboxId",inboxId)).take(2);
    if(previous.length>1) throw Error("The reconciliation history is inconsistent. Keep history protected.");
    if(previous.length===1){
      if(previous[0].archiveId===archiveId&&previous[0].bookingId===evidence.booking._id&&event.sourceBookingId===evidence.booking._id) return {linked:true};
      throw Error("A different reconciliation already exists. Keep history protected.");
    }
    if(event.sourceBookingId!==undefined) throw Error("This event is already linked. Refresh before continuing.");
    const actor=await actorHash(ctx);
    await ctx.db.patch(inboxId,{sourceBookingId:evidence.booking._id});
    await ctx.db.insert("didit_inbox_reconciliation_audits",{inboxId,archiveId,bookingId:evidence.booking._id,accountId:evidence.account._id,reason:explanation,actorHash:actor,createdAt:Date.now()});
    return {linked:true};
  },
});

export const start = mutation({
  args: { token: v.string(), archiveId: v.id("verification_archives"), accountId: v.id("accounts"), reason: v.string() },
  handler: async (ctx, args) => {
    await adminWrite(ctx, args.token, "verificationRetentionReview.start");
    const { archive, source, accountId, scopeKey, revision } = await archiveAndScope(ctx, args.archiveId);
    if (accountId !== args.accountId) throw Error("This archive belongs to another account.");
    if (!source && !archive.accountId) throw Error("The missing source rental cannot be safely reconciled without an account link.");
    const reason = args.reason.trim();
    if (reason.length < REASON_MIN || reason.length > REASON_MAX) throw Error("Add a short reason (10–400 characters).");
    const existing = await latestReview(ctx, archive._id);
    if (existing?.state === "complete" && existing.revision === revision && currentAlgorithm(existing) && typeof existing.missingRentalClosure === "boolean") return { state: "complete", generation: existing.generation };
    if (existing?.state === "running" && existing.revision === revision && currentAlgorithm(existing) && typeof existing.missingRentalClosure === "boolean") return { state: "running", generation: existing.generation };
    if (existing?.state === "needs_link" && existing.revision === revision && currentAlgorithm(existing) && typeof existing.missingRentalClosure === "boolean") return { state: "needs_link", generation: existing.generation };
    const actor = await actorHash(ctx), generation = (existing?.generation ?? 0) + 1, now = Date.now();
    const next = blankJob({ archiveId: archive._id, accountId, scopeKey, revision, generation, reason, actorHash: actor, createdAt: now, updatedAt: now });
    if (existing) await ctx.db.patch(existing._id, next);
    else {
      const id = await ctx.db.insert("verification_archive_retention_reviews", next);
      next._id = id;
    }
    await audit(ctx, { archiveId: archive._id, accountId, generation, event: "scan_started", reason, actorHash: actor });
    await scheduleRun(ctx, archive._id, generation);
    return { state: "running", generation };
  },
});

export const candidates = query({
  args: { token: v.string(), archiveId: v.id("verification_archives"), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    await adminRead(ctx, args.token);
    const { archive, accountId } = await archiveAndScope(ctx, args.archiveId);
    const job = await latestReview(ctx, archive._id);
    if (!job || !currentAlgorithm(job) || job.state !== "needs_link" || job.revision !== await verificationRetentionRevision(ctx, job.scopeKey)) return { candidates: [], more: false, cursor: null };
    const page = await ctx.db.query("bookings").withIndex("by_account", (q: any) => q.eq("accountId", accountId)).order("desc").paginate({ cursor: args.cursor, numItems: PAGE_SIZE });
    const candidates = page.page.filter((booking: any) => booking.accountId === accountId && booking._id !== archive.bookingId &&
      (job.missingBookingId === archive.bookingId
        ? booking.diditSessionId === archive.sessionId || booking.verificationReusedFrom === archive.bookingId
        : booking.verificationReusedFrom === archive.bookingId || booking.diditSessionId === archive.sessionId));
    return {
      candidates: candidates.map((booking: any) => ({
        bookingId: booking._id,
        status: booking.status,
        title: booking.lineItems?.[0]?.title ?? "Rental",
        start: Array.isArray(booking.lineItems) && booking.lineItems.length ? Math.min(...booking.lineItems.map((item: any) => item.start).filter(Number.isFinite)) : null,
      })),
      more: !page.isDone,
      cursor: page.isDone ? null : page.continueCursor,
    };
  },
});

export const missingClosures = query({
  args: { token: v.string(), archiveId: v.id("verification_archives"), generation: v.number(), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    await adminRead(ctx, args.token);
    const { archive, accountId, revision } = await archiveAndScope(ctx, args.archiveId);
    const job = await latestReview(ctx, archive._id);
    if (!job || !currentAlgorithm(job) || job.state !== "complete" || job.generation !== args.generation || job.revision !== revision || !job.missingRentalClosure) return { rentals: [], more: false, cursor: null };
    const page = await ctx.db.query("verification_archive_retention_review_rentals").withIndex("by_archive_generation", q => q.eq("archiveId", archive._id).eq("generation", job.generation)).order("asc").paginate({ cursor: args.cursor, numItems: PAGE_SIZE, maximumRowsRead: PAGE_SIZE });
    const rentals = [];
    for (const row of page.page) {
      const booking = await ctx.db.get(row.bookingId);
      if (!booking || booking.accountId !== accountId) continue;
      if (["returned", "cancelled"].includes(booking.status) && !validDate(await retentionRentalClosedAt(ctx, booking))) rentals.push({ bookingId: booking._id, status: booking.status, title: booking.lineItems?.[0]?.title ?? "Rental", actualReturnedAt: booking.actualReturnedAt ?? booking.returnDecision?.actualReturnedAt ?? null });
    }
    return { rentals, more: !page.isDone, cursor: page.isDone ? null : page.continueCursor };
  },
});

export const recordMissingClosure = mutation({
  args: { token: v.string(), archiveId: v.id("verification_archives"), generation: v.number(), bookingId: v.id("bookings"), closedAt: v.number(), reason: v.string() },
  handler: async (ctx, args) => {
    await adminWrite(ctx, args.token, "verificationRetentionReview.recordMissingClosure");
    const { archive, accountId, scopeKey, revision } = await archiveAndScope(ctx, args.archiveId);
    const job = await latestReview(ctx, archive._id);
    if (!job || !currentAlgorithm(job) || job.state !== "complete" || job.generation !== args.generation || job.revision !== revision || !job.missingRentalClosure) throw Error("History changed. Refresh and scan again.");
    const membership = await ctx.db.query("verification_archive_retention_review_rentals").withIndex("by_archive_generation_booking", q => q.eq("archiveId", archive._id).eq("generation", job.generation).eq("bookingId", args.bookingId)).unique();
    const booking = await ctx.db.get(args.bookingId);
    if (!membership || !booking || booking.accountId !== accountId) throw Error("Choose a rental from the reviewed account history.");
    if (!validDate(args.closedAt)) throw Error("Enter a valid past closure time.");
    const reason = args.reason.trim();
    if (reason.length < REASON_MIN || reason.length > REASON_MAX) throw Error("Describe the evidence for this closure time (10–400 characters).");
    if (!["returned", "cancelled"].includes(booking.status) || validDate(await retentionRentalClosedAt(ctx, booking))) throw Error("This rental no longer has a missing or invalid closure date.");
    const recordedClosure = booking.status === "returned" ? booking.returnedAt : booking.cancelledAt;
    if (typeof recordedClosure === "number" && recordedClosure > Date.now()) throw Error("The rental has a future closure date. Resolve that record before recording evidence.");
    if (Number.isFinite(booking._creationTime) && args.closedAt < booking._creationTime) throw Error("Closure cannot be before the rental record was created.");
    if (booking.status === "returned") {
      const actualReturn = booking.actualReturnedAt ?? booking.returnDecision?.actualReturnedAt;
      if (actualReturn != null && (!validDate(actualReturn) || args.closedAt < actualReturn)) throw Error("Closure cannot be before the recorded return.");
    }
    const actor = await actorHash(ctx);
    const evidence = await ctx.db.query("verification_retention_closure_evidence").withIndex("by_booking", q => q.eq("bookingId", booking._id)).unique();
    const details = { bookingId: booking._id, accountId, status: booking.status as "returned" | "cancelled", closedAt: args.closedAt, reason, actorHash: actor, createdAt: Date.now() };
    if (evidence) await ctx.db.patch(evidence._id, details);
    else await ctx.db.insert("verification_retention_closure_evidence", details);
    await bumpVerificationRetentionRevision(ctx, booking);
    const nextRevision = await verificationRetentionRevision(ctx, scopeKey), generation = job.generation + 1, now = Date.now();
    await ctx.db.patch(job._id, blankJob({ archiveId: archive._id, accountId, scopeKey, revision: nextRevision, generation, reason: "Closure date recorded by administrator.", actorHash: actor, createdAt: now, updatedAt: now }));
    await audit(ctx, { archiveId: archive._id, accountId, generation, event: "closure_recorded", reason, actorHash: actor, bookingId: booking._id, closedAt: args.closedAt });
    await scheduleRun(ctx, archive._id, generation);
    return { generation };
  },
});

export const recordMissingCaseClosure = mutation({
  args: { token: v.string(), archiveId: v.id("verification_archives"), generation: v.number(), caseId: v.id("rental_damage_cases"), closedAt: v.number(), reason: v.string() },
  handler: async (ctx, args) => {
    await adminWrite(ctx, args.token, "verificationRetentionReview.recordMissingCaseClosure");
    const { archive, accountId, scopeKey, revision } = await archiveAndScope(ctx, args.archiveId);
    const job = await latestReview(ctx, archive._id);
    if (!job || !currentAlgorithm(job) || job.state !== "complete" || job.generation !== args.generation || job.revision !== revision || !job.closureNeedsReview || job.reviewDetails?.caseId !== args.caseId) throw Error("History changed. Refresh and scan again.");
    const rentalCase = await ctx.db.get(args.caseId);
    if (!rentalCase || rentalCase.bookingId !== job.reviewDetails.bookingId || (rentalCase.accountId && rentalCase.accountId !== accountId)) throw Error("Choose a case from the reviewed account history.");
    const booking = await ctx.db.get(rentalCase.bookingId);
    const membership = await ctx.db.query("verification_archive_retention_review_rentals").withIndex("by_archive_generation_booking", q => q.eq("archiveId", archive._id).eq("generation", job.generation).eq("bookingId", rentalCase.bookingId)).unique();
    if (!membership || !booking || booking.accountId !== accountId) throw Error("Choose a case from the reviewed account history.");
    if (rentalCase.status !== "closed" || !validDate(rentalCase.openedAt)) throw Error("Case status or opening date needs separate investigation.");
    if (typeof rentalCase.closedAt === "number" && rentalCase.closedAt > Date.now()) throw Error("The case has a future closure date. Resolve that record first.");
    if (await retentionCaseClosedAt(ctx, rentalCase, accountId)) throw Error("This case no longer has a missing or invalid closure date.");
    if (!validDate(args.closedAt) || args.closedAt < rentalCase.openedAt || (Number.isFinite(booking._creationTime) && args.closedAt < booking._creationTime)) throw Error("Enter a valid closure time after the case opened.");
    const reason = args.reason.trim();
    if (reason.length < REASON_MIN || reason.length > REASON_MAX) throw Error("Describe the evidence for this closure time (10–400 characters).");
    const actor = await actorHash(ctx);
    const existing = await ctx.db.query("verification_retention_case_closure_evidence").withIndex("by_case", q => q.eq("caseId", rentalCase._id)).unique();
    const details = { caseId: rentalCase._id, bookingId: booking._id, accountId, openedAt: rentalCase.openedAt, ...(rentalCase.lifecycleVersion !== undefined ? { lifecycleVersion: rentalCase.lifecycleVersion } : {}), closedAt: args.closedAt, reason, actorHash: actor, createdAt: Date.now() };
    if (existing) await ctx.db.patch(existing._id, { ...details, lifecycleVersion: rentalCase.lifecycleVersion });
    else await ctx.db.insert("verification_retention_case_closure_evidence", details);
    await bumpVerificationRetentionRevision(ctx, booking);
    const nextRevision = await verificationRetentionRevision(ctx, scopeKey), generation = job.generation + 1, now = Date.now();
    await ctx.db.patch(job._id, blankJob({ archiveId: archive._id, accountId, scopeKey, revision: nextRevision, generation, reason: "Case closure date recorded by administrator.", actorHash: actor, createdAt: now, updatedAt: now }));
    await audit(ctx, { archiveId: archive._id, accountId, generation, event: "closure_recorded", reason, actorHash: actor, bookingId: booking._id, caseId: rentalCase._id, closedAt: args.closedAt });
    await scheduleRun(ctx, archive._id, generation);
    return { generation };
  },
});

export const repairLink = mutation({
  args: { token: v.string(), archiveId: v.id("verification_archives"), generation: v.number(), missingBookingId: v.id("bookings"), orphanLinkId: v.optional(v.id("verification_archive_links")), replacementBookingId: v.id("bookings"), caseId: v.optional(v.id("rental_damage_cases")), reason: v.string() },
  handler: async (ctx, args) => {
    await adminWrite(ctx, args.token, "verificationRetentionReview.repairLink");
    const { archive, accountId, scopeKey, revision } = await archiveAndScope(ctx, args.archiveId);
    const job = await latestReview(ctx, archive._id);
    if (!job || !currentAlgorithm(job) || job.state !== "needs_link" || job.generation !== args.generation || job.revision !== revision || job.missingBookingId !== args.missingBookingId || job.orphanLinkId !== args.orphanLinkId) throw Error("The retention case changed. Refresh and review the current link.");
    if (args.missingBookingId !== archive.bookingId && !args.orphanLinkId) throw Error("The missing rental does not belong to this archive.");
    if (args.orphanLinkId) {
      const orphan = await ctx.db.get(args.orphanLinkId);
      if (!orphan || orphan.sourceBookingId !== archive.bookingId || orphan.bookingId !== args.missingBookingId || await ctx.db.get(orphan.bookingId)) throw Error("This missing rental link changed. Refresh before repairing it.");
    } else if (await ctx.db.get(args.missingBookingId)) throw Error("The rental now exists. Restart the history scan instead.");
    const target = await ctx.db.get(args.replacementBookingId);
    if (!target || target.accountId !== accountId || (target.verificationReusedFrom !== archive.bookingId && target.diditSessionId !== archive.sessionId)) throw Error("Choose the exact existing rental from this account and verification.");
    if (args.caseId) {
      const rentalCase = await ctx.db.get(args.caseId);
      if (!rentalCase || rentalCase.bookingId !== target._id || rentalCase.accountId && rentalCase.accountId !== accountId || !["open", "closed"].includes(rentalCase.status)) throw Error("Choose a case from the selected rental and account.");
    }
    const reason = args.reason.trim();
    if (reason.length < REASON_MIN || reason.length > REASON_MAX) throw Error("Add a short reason (10–400 characters).");
    const existing = args.orphanLinkId
      ? await ctx.db.query("verification_archive_retention_links").withIndex("by_orphan_link", (q: any) => q.eq("orphanLinkId", args.orphanLinkId)).unique()
      : await ctx.db.query("verification_archive_retention_links").withIndex("by_archive_missing", (q: any) => q.eq("archiveId", archive._id).eq("missingBookingId", args.missingBookingId)).unique();
    if (existing) {
      if (existing.replacementBookingId === target._id && existing.caseId === args.caseId) return { linked: true };
      throw Error("A different rental is already linked to this missing record. Keep documents protected and ask an administrator to review the saved audit.");
    }
    const actor = await actorHash(ctx);
    await ctx.db.insert("verification_archive_retention_links", { archiveId: archive._id, accountId, missingBookingId: args.missingBookingId, ...(args.orphanLinkId ? { orphanLinkId: args.orphanLinkId } : {}), replacementBookingId: target._id, ...(args.caseId ? { caseId: args.caseId } : {}), reason, revision, actorHash: actor, createdAt: Date.now() });
    await bumpVerificationRetentionRevision(ctx, target);
    const nextRevision = await verificationRetentionRevision(ctx, scopeKey), generation = job.generation + 1, now = Date.now();
    const next = blankJob({ archiveId: archive._id, accountId, scopeKey, revision: nextRevision, generation, reason: "History link repaired by administrator.", actorHash: actor, createdAt: now, updatedAt: now });
    await ctx.db.patch(job._id, next);
    await audit(ctx, { archiveId: archive._id, accountId, generation, event: "history_linked", reason, actorHash: actor, missingBookingId: args.missingBookingId, ...(args.orphanLinkId ? { orphanLinkId: args.orphanLinkId } : {}), replacementBookingId: target._id, ...(args.caseId ? { caseId: args.caseId } : {}) });
    await scheduleRun(ctx, archive._id, generation);
    return { linked: true, generation };
  },
});

async function collectStep(ctx: any, archive: any, job: any) {
  const source = await sourceForScan(ctx, archive, job.accountId);
  if (!source) {
    if (!await ctx.db.get(archive.bookingId) && !(await ctx.db.query("verification_archive_retention_links").withIndex("by_archive_missing", (q: any) => q.eq("archiveId", archive._id).eq("missingBookingId", archive.bookingId)).take(101)).some((row: any) => !row.orphanLinkId)) {
      await stopWithLink(ctx, job, archive, archive.bookingId);
      return;
    }
    await stopWithAttention(ctx, job, "The archive source does not match its account or session. Keep the documents protected.");
    return;
  }
  if (job.stage === "source") {
    if (!await addRental(ctx, archive, job, source._id)) {
      await stopWithAttention(ctx, job, "The source rental could not be linked to this account.");
      return;
    }
    await ctx.db.patch(job._id, { stage: "reused", sourceBookingId: archive.bookingId, updatedAt: Date.now() });
    return;
  }
  if (job.stage === "reused") {
    const page = await ctx.db.query("bookings").withIndex("by_verification_reused", (q: any) => q.eq("verificationReusedFrom", archive.bookingId)).order("asc").paginate({ cursor: job.sourceCursor ?? null, numItems: PAGE_SIZE, maximumRowsRead: PAGE_SIZE });
    for (const booking of page.page) {
      if (!verificationRetentionSessionMatches(archive,booking.verificationReusedSourceSessionId)) continue;
      if (booking.accountId !== job.accountId || !await addRental(ctx, archive, job, booking._id)) {
        await stopWithAttention(ctx, job, "A reused rental has inconsistent account ownership. Keep the documents protected.");
        return;
      }
    }
    if (page.isDone) await ctx.db.patch(job._id, { stage: "links", sourceCursor: undefined, updatedAt: Date.now() });
    else await ctx.db.patch(job._id, { sourceCursor: page.continueCursor, updatedAt: Date.now() });
    return;
  }
  if (job.stage === "links") {
    const page = await ctx.db.query("verification_archive_links").withIndex("by_source_booking", (q: any) => q.eq("sourceBookingId", archive.bookingId)).order("asc").paginate({ cursor: job.linkCursor ?? null, numItems: PAGE_SIZE, maximumRowsRead: PAGE_SIZE });
    for (const link of page.page) {
      if (!verificationRetentionSessionMatches(archive,link.sourceSessionId)) continue;
      const target = await resolveLink(ctx, archive, link, job.accountId);
      if (!target) {
        await stopWithLink(ctx, job, archive, link.bookingId, link._id);
        return;
      }
      if (!await addRental(ctx, archive, job, target._id)) {
        await stopWithAttention(ctx, job, "A linked rental has inconsistent account ownership. Keep the documents protected.");
        return;
      }
    }
    if (page.isDone) await ctx.db.patch(job._id, { stage: "cases", linkCursor: undefined, rentalCursor: undefined, caseCursor: undefined, caseBookingId: undefined, updatedAt: Date.now() });
    else await ctx.db.patch(job._id, { linkCursor: page.continueCursor, updatedAt: Date.now() });
    return;
  }
  if (job.stage === "cases") {
    let caseBookingId = job.caseBookingId;
    let rentalCursor = job.rentalCursor;
    if (!caseBookingId) {
      const rentalPage = await ctx.db.query("verification_archive_retention_review_rentals").withIndex("by_archive_generation", (q: any) => q.eq("archiveId", archive._id).eq("generation", job.generation)).order("asc").paginate({ cursor: rentalCursor ?? null, numItems: 1, maximumRowsRead: 1 });
      if (!rentalPage.page.length) {
        await ctx.db.patch(job._id, { stage: "done", rentalCursor: undefined, updatedAt: Date.now() });
        return;
      }
      caseBookingId = rentalPage.page[0].bookingId;
      rentalCursor = rentalPage.continueCursor;
    }
    const page = await ctx.db.query("rental_damage_cases").withIndex("by_booking", (q: any) => q.eq("bookingId", caseBookingId)).order("asc").paginate({ cursor: job.caseCursor ?? null, numItems: PAGE_SIZE, maximumRowsRead: PAGE_SIZE });
    let casesScanned = job.casesScanned, openCases = job.openCases, unknownCaseStatuses = job.unknownCaseStatuses;
    let closureNeedsReview = job.closureNeedsReview, latestCaseClosureAt = job.latestCaseClosureAt, reviewDetails = job.reviewDetails;
    for (const rentalCase of page.page) {
      casesScanned++;
      if (rentalCase.accountId && rentalCase.accountId !== job.accountId) {
        await stopWithAttention(ctx, job, "A case record has inconsistent account ownership. Keep the documents protected.");
        return;
      }
      if (rentalCase.status === "open") openCases++;
      else if (rentalCase.status === "closed") {
        const caseClosedAt = await retentionCaseClosedAt(ctx, rentalCase, job.accountId);
        if (!validDate(caseClosedAt)) {
          closureNeedsReview = true;
          reviewDetails ??= { bookingId: caseBookingId, caseId: rentalCase._id, openedAt: Number.isFinite(rentalCase.openedAt) ? rentalCase.openedAt : null, closedAt: Number.isFinite(rentalCase.closedAt) ? rentalCase.closedAt : null };
        } else latestCaseClosureAt = Math.max(latestCaseClosureAt ?? 0, caseClosedAt!);
      } else unknownCaseStatuses++;
    }
    await ctx.db.patch(job._id, { casesScanned, openCases, unknownCaseStatuses, closureNeedsReview, latestCaseClosureAt, reviewDetails, caseBookingId: page.isDone ? undefined : caseBookingId, caseCursor: page.isDone ? undefined : page.continueCursor, rentalCursor, updatedAt: Date.now() });
    return;
  }
}

export const run = internalMutation({ args: { archiveId: v.id("verification_archives"), generation: v.number() }, handler: async (ctx, args) => {
  const job = await latestReview(ctx, args.archiveId), archive = await ctx.db.get(args.archiveId);
  if (!job || !archive || job.state !== "running" || job.generation !== args.generation || archive.status === "deleted") return;
  if (await restartIfChanged(ctx, archive, job)) return;
  if (job.stage !== "done") {
    await collectStep(ctx, archive, job);
    const latest = await latestReview(ctx, archive._id);
    if (latest?.state === "running" && latest.generation === args.generation) await scheduleRun(ctx, archive._id, args.generation);
    return;
  }
  if (await restartIfChanged(ctx, archive, job)) return;
  if (job.unknownRentalStatuses || job.unknownCaseStatuses) {
    await stopWithAttention(ctx, job, "History contains a rental or case status that cannot be interpreted safely.");
    return;
  }
  await ctx.db.patch(job._id, { state: "complete", updatedAt: Date.now() });
  await audit(ctx, { archiveId: archive._id, accountId: job.accountId, generation: job.generation, event: "scan_completed", reason: "All linked rentals and cases were checked against current account history.", actorHash: "system" });
} });

export async function retentionReviewSnapshot(ctx: any, archive: any) {
  const job = await latestReview(ctx, archive._id);
  if (!job || job.state !== "complete" || !currentAlgorithm(job) || typeof job.missingRentalClosure !== "boolean") return null;
  const scopeKey = verificationRetentionScopeKey(archive.accountId ?? job.accountId);
  if (job.scopeKey !== scopeKey || job.revision !== await verificationRetentionRevision(ctx, scopeKey)) return null;
  return job;
}

export async function retentionReviewStatus(ctx: any, archive: any) {
  const job = await latestReview(ctx, archive._id);
  if (!job) return null;
  const revision = await verificationRetentionRevision(ctx, job.scopeKey);
  return { state: job.revision === revision && currentAlgorithm(job) ? job.state : "stale", generation: job.generation, stage: job.stage, linkedRentals: job.linkedRentals, casesScanned: job.casesScanned, activeRentals: job.activeRentals, openCases: job.openCases, ...(job.missingBookingId ? { missingBookingId: job.missingBookingId } : {}), ...(job.orphanLinkId ? { orphanLinkId: job.orphanLinkId } : {}), ...(job.error ? { error: job.error } : {}) };
}
