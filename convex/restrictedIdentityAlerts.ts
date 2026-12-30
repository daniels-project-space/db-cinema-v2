import { internalAction, internalMutation, internalQuery, mutation, query, type QueryCtx, type MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { assertAdmin, checkAdminToken } from "./adminAuth";
import { approvedRestrictedIdentitySource, notifyRestrictedIdentityMatch, restrictedIdentitySourcePending } from "./lib/restrictedIdentityMatch";
import { queueOwnerNotification } from "./lib/adminPush";
import { adminSessionMigrationReady, assertAdminScopeSession } from "./adminAccountSessionV2";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";

async function identityAdminRead(ctx: QueryCtx, token: string): Promise<boolean> {
  if (process.env.ADMIN_SESSION_IDENTITY_ALERTS_V2 === "enabled") {
    if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
    await assertAdminScopeSession(ctx, token, "verification:read"); return true;
  }
  return checkAdminToken(token);
}
async function identityAdminWrite(ctx: MutationCtx, token: string, fn: string): Promise<void> {
  if (process.env.ADMIN_SESSION_IDENTITY_ALERTS_V2 === "enabled") {
    if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
    await assertAdminScopeSession(ctx, token, "verification:write");
    await ctx.db.insert("admin_audit_log", { at: Date.now(), success: true, limited: false, fn }); return;
  }
  await assertAdmin(ctx, token, fn);
}

const retentionMs = 90 * 86400000;
const maxAttempts = 5;

async function resolveCheckFailureNotification(ctx: any, job: any) {
  const eventKey = `restricted-identity-check-failed:${job._id}:${job.generation}`;
  const notification = await ctx.db.query("admin_notifications").withIndex("by_event", (q: any) => q.eq("eventKey", eventKey)).first();
  if (notification && notification.bookingId === job.bookingId && notification.kind === "identity_match" &&
      notification.title === "Identity check needs attention" && !notification.read)
    await ctx.db.patch(notification._id, { read: true });
}

async function resolveAccountRecheckFailureNotification(ctx: any, job: any) {
  const eventKey = `restricted-account-recheck-failed:${job._id}:${job.generation}`;
  const notification = await ctx.db.query("admin_notifications").withIndex("by_event", (q: any) => q.eq("eventKey", eventKey)).first();
  if (notification && notification.kind === "identity_match" && notification.title === "Restricted identity check needs attention" && !notification.read)
    await ctx.db.patch(notification._id, { read: true });
}

export async function queueRestrictedIdentityCheck(ctx: any, bookingId: any, sessionId: string, eventId: string, preserveUnavailable = false) {
  const existing = await ctx.db.query("restricted_identity_alert_jobs").withIndex("by_booking", (q: any) => q.eq("bookingId", bookingId)).unique();
  if (preserveUnavailable && existing?.sessionId === sessionId && ["pending", "attention"].includes(existing.state)) return;
  const sameAttempt = existing?.sessionId === sessionId && existing.eventId === eventId;
  if (sameAttempt && (existing.state === "complete" || existing.state === "pending" && existing.attempts === 0)) return;
  const now = Date.now();
  if (existing) await resolveCheckFailureNotification(ctx, existing);
  const data = { bookingId, sessionId, eventId, state: "pending" as const, generation: (existing?.generation ?? 0) + 1, attempts: 0, dueAt: now, updatedAt: now, expiresAt: now + retentionMs };
  if (existing) await ctx.db.patch(existing._id, data);
  else await ctx.db.insert("restricted_identity_alert_jobs", { ...data, createdAt: now });
  await ctx.scheduler.runAfter(0, internal.restrictedIdentityAlerts.dispatchDue, {});
}

export async function queueRestrictedAccountRecheck(ctx:any, accountId:any, blockedAt:number) {
  const existing=await ctx.db.query("restricted_identity_recheck_jobs").withIndex("by_account_block",(q:any)=>q.eq("accountId",accountId).eq("blockedAt",blockedAt)).unique();
  const now=Date.now();
  if(existing?.state==="pending")return;
  if(existing){
    if(existing.state==="attention"){
      const eventKey=`restricted-account-recheck-failed:${existing._id}:${existing.generation}`;
      const notification=await ctx.db.query("admin_notifications").withIndex("by_event",(q:any)=>q.eq("eventKey",eventKey)).first();
      if(notification&&!notification.read)await ctx.db.patch(notification._id,{read:true});
    }
    await ctx.db.patch(existing._id,{state:"pending",generation:existing.generation+1,attempts:0,stage:0,cursor:undefined,dueAt:now,updatedAt:now,expiresAt:now+retentionMs});
  }else await ctx.db.insert("restricted_identity_recheck_jobs",{accountId,blockedAt,state:"pending",generation:1,attempts:0,stage:0,dueAt:now,createdAt:now,updatedAt:now,expiresAt:now+retentionMs});
  await ctx.scheduler.runAfter(0,internal.restrictedIdentityAlerts.dispatchDue,{});
}

export async function cancelRestrictedAccountRecheck(ctx:any, accountId:any, blockedAt:number) {
  const job=await ctx.db.query("restricted_identity_recheck_jobs").withIndex("by_account_block",(q:any)=>q.eq("accountId",accountId).eq("blockedAt",blockedAt)).unique();
  if(!job||job.state==="complete")return false;
  if(job.state==="attention"){
    const eventKey=`restricted-account-recheck-failed:${job._id}:${job.generation}`;
    const notification=await ctx.db.query("admin_notifications").withIndex("by_event",(q:any)=>q.eq("eventKey",eventKey)).first();
    if(notification&&!notification.read)await ctx.db.patch(notification._id,{read:true});
  }
  const now=Date.now();
  // Incrementing the generation makes any already scheduled page stale. The
  // completed row remains available for audit until the normal expiry sweep.
  await ctx.db.patch(job._id,{state:"complete",generation:job.generation+1,attempts:0,cursor:undefined,dueAt:now,updatedAt:now,expiresAt:now+retentionMs});
  return true;
}

export const dueRechecks=internalQuery({args:{},handler:async ctx=>ctx.db.query("restricted_identity_recheck_jobs").withIndex("by_state_due",q=>q.eq("state","pending").lte("dueAt",Date.now())).take(10)});
export const processRecheckPage=internalMutation({args:{id:v.id("restricted_identity_recheck_jobs"),generation:v.number(),attempt:v.number()},handler:async(ctx,args)=>{
  const job=await ctx.db.get(args.id);
  if(!job||job.state!=="pending"||job.generation!==args.generation||job.attempts!==args.attempt||job.dueAt>Date.now())return;
  const account=await ctx.db.get(job.accountId);
  if(!account||account.blockedAt!==job.blockedAt||account.restrictionClass!=="identity_safety_blacklist"&&account.restrictionClass!=null){const now=Date.now();await ctx.db.patch(job._id,{state:"complete",updatedAt:now,expiresAt:now+retentionMs});return;}
  const personKey=account.renterPersonKey;if(!personKey||!/^[a-f0-9]{64}$/.test(personKey))throw Error("Restricted identity signal unavailable");
  const statuses=["pending_verification","confirmed","active"] as const,status=statuses[job.stage];
  if(!status)throw Error("Invalid identity recheck stage");
  const page=await ctx.db.query("bookings").withIndex("by_person_status",q=>q.eq("renterPersonKey",personKey).eq("status",status)).order("asc").paginate({cursor:job.cursor??null,numItems:25,maximumRowsRead:25});
  for(const booking of page.page){
    if(booking.accountId===account._id||!await approvedRestrictedIdentitySource(ctx,booking))continue;
    const source=booking.idVerificationSource==="reused_didit"&&booking.verificationReusedFrom?await ctx.db.get(booking.verificationReusedFrom):booking;
    if(source?.diditSessionId)await queueRestrictedIdentityCheck(ctx,booking._id,source.diditSessionId,`restriction:${account._id}:${job.blockedAt}`);
  }
  const done=page.isDone&&job.stage===statuses.length-1,stage=page.isDone?job.stage+1:job.stage;
  const now=Date.now();
  await ctx.db.patch(job._id,{state:done?"complete":"pending",stage,cursor:page.isDone?undefined:page.continueCursor,generation:job.generation+1,attempts:0,dueAt:now,updatedAt:now,...(done?{expiresAt:now+retentionMs}:{})});
  if(!done)await ctx.scheduler.runAfter(0,internal.restrictedIdentityAlerts.dispatchDue,{});
}});
export const recordRecheckFailure=internalMutation({args:{id:v.id("restricted_identity_recheck_jobs"),generation:v.number(),attempt:v.number()},handler:async(ctx,args)=>{
  const job=await ctx.db.get(args.id);if(!job||job.state!=="pending"||job.generation!==args.generation||job.attempts!==args.attempt)return;
  const attempts=job.attempts+1,now=Date.now();await ctx.db.patch(job._id,{attempts,state:attempts>=maxAttempts?"attention":"pending",dueAt:now+Math.min(60,2**(attempts-1))*60000,updatedAt:now});
  if(attempts>=maxAttempts)await queueOwnerNotification(ctx,{eventKey:`restricted-account-recheck-failed:${job._id}:${job.generation}`,kind:"identity_match",title:"Restricted identity check needs attention",body:"A check of upcoming rentals could not finish. Review the restricted account and retry the identity scan."});
}});

export const due = internalQuery({ args: {}, handler: async ctx => ctx.db.query("restricted_identity_alert_jobs").withIndex("by_state_due", q => q.eq("state", "pending").lte("dueAt", Date.now())).take(20) });

export const processOne = internalMutation({ args: { id: v.id("restricted_identity_alert_jobs"), eventId: v.string(), generation: v.number(), attempt: v.number() }, handler: async (ctx, args) => {
  const job = await ctx.db.get(args.id);
  if (!job || job.state !== "pending" || job.eventId !== args.eventId || job.generation !== args.generation || job.attempts !== args.attempt || job.dueAt > Date.now()) return;
  const booking = await ctx.db.get(job.bookingId);
  if (await restrictedIdentitySourcePending(ctx, booking)) {
    const now = Date.now();
    await ctx.db.patch(job._id, { dueAt: now + 60_000, updatedAt: now });
    await ctx.scheduler.runAfter(60_000, internal.restrictedIdentityAlerts.dispatchDue, {});
    return;
  }
  if (booking?.idVerifyStatus === "verified" && booking.idVerificationSource === "didit" && booking.diditSessionId === job.sessionId &&
      !["identity", "selfie", "address"].every(key => booking.verificationChecks?.[key as "identity" | "selfie" | "address"] === "approved"))
    throw Error("Verified identity checks are inconsistent; review the provider decision");
  if (booking?.idVerifyStatus === "verified" && booking.identityRiskNotice === "The verified person could not be linked to the rental identity record.") throw Error("Verified identity signal unavailable");
  // A warning on the exact Didit event being scanned means that approval did
  // not provide an identity signal. Older queued/recheck jobs may see a stale
  // warning after a later bound approval supplied the trusted key, so compare
  // the provider event before deciding to fail closed.
  if (booking?.idVerifyStatus === "verified" && booking.idVerificationSource === "didit" && booking.diditSessionId === job.sessionId &&
      booking.diditEventId === job.eventId && booking.identityRiskNotice === "Didit approved the identity, but cross-account identity matching is unavailable.")
    throw Error("Verified identity signal unavailable");
  if (booking?.idVerifyStatus === "verified" && ["didit","reused_didit"].includes(booking.idVerificationSource ?? "") && !booking.renterPersonKey) throw Error("Verified identity signal unavailable");
  if (!booking || !await approvedRestrictedIdentitySource(ctx,booking,job.sessionId)) {
    const now = Date.now(); await ctx.db.patch(job._id, { state: "complete", updatedAt: now, expiresAt: now + retentionMs });
    return;
  }
  const personKey=booking.renterPersonKey;if (!personKey || !/^[a-f0-9]{64}$/.test(personKey)) throw Error("Verified identity signal unavailable");
  if (booking.identityRiskNotice === "Didit approved the identity, but cross-account identity matching is unavailable.")
    await ctx.db.patch(booking._id, { identityRiskNotice: undefined });
  await notifyRestrictedIdentityMatch(ctx, booking, personKey);
  await resolveCheckFailureNotification(ctx, job);
  const now = Date.now(); await ctx.db.patch(job._id, { state: "complete", updatedAt: now, expiresAt: now + retentionMs });
} });

export const recordFailure = internalMutation({ args: { id: v.id("restricted_identity_alert_jobs"), eventId: v.string(), generation: v.number(), attempt: v.number() }, handler: async (ctx, args) => {
  const job = await ctx.db.get(args.id);
  if (!job || job.state !== "pending" || job.eventId !== args.eventId || job.generation !== args.generation || job.attempts !== args.attempt) return;
  const attempts = job.attempts + 1, now = Date.now();
  await ctx.db.patch(job._id, { attempts, state: attempts >= maxAttempts ? "attention" : "pending", dueAt: now + Math.min(60, 2 ** (attempts - 1)) * 60000, updatedAt: now });
  if (attempts >= maxAttempts) await queueOwnerNotification(ctx, { eventKey: `restricted-identity-check-failed:${job._id}:${job.generation}`, kind: "identity_match", bookingId: job.bookingId, title: "Identity check needs attention", body: "A restricted-identity check could not finish. Review the rental and retry the check." });
} });

export const purge = internalMutation({ args: {}, handler: async ctx => {
  if (!backgroundJobsEnabled()) return;
  const rows = await ctx.db.query("restricted_identity_alert_jobs").withIndex("by_state_expiry", q => q.eq("state", "complete").lte("expiresAt", Date.now())).take(50);
  for (const row of rows) await ctx.db.delete(row._id);
  const rechecks=await ctx.db.query("restricted_identity_recheck_jobs").withIndex("by_state_expiry",q=>q.eq("state","complete").lte("expiresAt",Date.now())).take(50);
  for(const row of rechecks)await ctx.db.delete(row._id);
} });

export const dispatchDue = internalAction({ args: {}, handler: async ctx => {
    if (!backgroundJobsEnabled()) return;
  const rechecks=await ctx.runQuery(internal.restrictedIdentityAlerts.dueRechecks,{});
  for(const job of rechecks){
    try{await ctx.runMutation(internal.restrictedIdentityAlerts.processRecheckPage,{id:job._id,generation:job.generation,attempt:job.attempts});}
    catch{try{await ctx.runMutation(internal.restrictedIdentityAlerts.recordRecheckFailure,{id:job._id,generation:job.generation,attempt:job.attempts});}catch{console.error("Could not record a restricted-account recheck retry.");}}
  }
  const jobs = await ctx.runQuery(internal.restrictedIdentityAlerts.due, {});
  for (const job of jobs) {
    try { await ctx.runMutation(internal.restrictedIdentityAlerts.processOne, { id: job._id, eventId: job.eventId, generation: job.generation, attempt: job.attempts }); }
    catch {
      try { await ctx.runMutation(internal.restrictedIdentityAlerts.recordFailure, { id: job._id, eventId: job.eventId, generation: job.generation, attempt: job.attempts }); }
      catch { console.error("Could not record a restricted identity alert retry."); }
    }
  }
} });

function liveScanRental(booking: Doc<"bookings"> | null, sessionId: string): booking is Doc<"bookings"> {
  return !!booking && ["pending_payment", "pending_verification", "confirmed", "active"].includes(booking.status) &&
    (booking.idVerificationSource !== "didit" || booking.diditSessionId === sessionId);
}

function liveRestrictedAccount(account: Doc<"accounts"> | null, blockedAt: number): account is Doc<"accounts"> {
  return !!account && account.blockedAt === blockedAt &&
    (account.restrictionClass == null || account.restrictionClass === "identity_safety_blacklist");
}

export const attention = query({ args: { token: v.string(), readAttempt: v.optional(v.number()) }, handler: async (ctx, args) => {
  if (!await identityAdminRead(ctx, args.token)) return [];
  const jobs = await ctx.db.query("restricted_identity_alert_jobs").withIndex("by_state_due", q => q.eq("state", "attention")).take(100);
  const current = await Promise.all(jobs.map(async job => {
    const booking = await ctx.db.get(job.bookingId);
    // A current scan with missing identity evidence still needs review.
    if (!liveScanRental(booking, job.sessionId)) return null;
    const account = booking.accountId ? await ctx.db.get(booking.accountId) : null;
    return {
      id: job._id,
      generation: job.generation,
      bookingId: job.bookingId,
      renterName: account?.name?.trim() || booking.guestName?.trim() || booking.guestEmail || "Renter",
      attempts: job.attempts,
      updatedAt: job.updatedAt,
    };
  }));
  return current.filter(job => job !== null).slice(0,20);
} });
export const recheckAttention=query({args:{token:v.string(),readAttempt:v.optional(v.number())},handler:async(ctx,args)=>{
  if(!await identityAdminRead(ctx,args.token))return [];
  const jobs=await ctx.db.query("restricted_identity_recheck_jobs").withIndex("by_state_due",q=>q.eq("state","attention")).take(100);
  const current=await Promise.all(jobs.map(async job=>{
    const account=await ctx.db.get(job.accountId);
    if (!liveRestrictedAccount(account, job.blockedAt)) return null;
    return {id:job._id,generation:job.generation,accountId:job.accountId,accountName:account.name?.trim()||account.email||"Restricted account",attempts:job.attempts,updatedAt:job.updatedAt};
  }));
  return current.filter(job => job !== null).slice(0,20);
}});
export const retryRecheck=mutation({args:{token:v.string(),id:v.id("restricted_identity_recheck_jobs"),generation:v.optional(v.number())},handler:async(ctx,args)=>{
  await identityAdminWrite(ctx,args.token,"restrictedIdentityAlerts.retryRecheck");const job=await ctx.db.get(args.id);if(!job||job.state!=="attention")throw Error("This account recheck does not need retrying.");
  if(args.generation!==undefined&&job.generation!==args.generation)throw Error("This account recheck changed. Review the current alert.");
  if (!liveRestrictedAccount(await ctx.db.get(job.accountId), job.blockedAt)) throw Error("This account recheck is no longer current.");
  await resolveAccountRecheckFailureNotification(ctx, job);
  await ctx.db.patch(job._id,{state:"pending",generation:job.generation+1,attempts:0,dueAt:Date.now(),updatedAt:Date.now()});
  await ctx.scheduler.runAfter(0, internal.restrictedIdentityAlerts.dispatchDue, {});
}});

export const retry = mutation({ args: { token: v.string(), id: v.id("restricted_identity_alert_jobs"), generation: v.optional(v.number()) }, handler: async (ctx, args) => {
  await identityAdminWrite(ctx, args.token, "restrictedIdentityAlerts.retry");
  const job = await ctx.db.get(args.id);
  if (!job || job.state !== "attention") throw Error("This identity check does not need retrying.");
  if (args.generation !== undefined && job.generation !== args.generation) throw Error("This identity check changed. Review the current alert.");
  if (!liveScanRental(await ctx.db.get(job.bookingId), job.sessionId)) throw Error("This identity check is no longer current.");
  await resolveCheckFailureNotification(ctx, job);
  await ctx.db.patch(job._id, { state: "pending", generation: job.generation + 1, attempts: 0, dueAt: Date.now(), updatedAt: Date.now() });
  await ctx.scheduler.runAfter(0, internal.restrictedIdentityAlerts.dispatchDue, {});
} });
