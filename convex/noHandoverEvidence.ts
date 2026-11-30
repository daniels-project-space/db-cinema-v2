import { action, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { assertAdminScopeSession } from "./adminAccountSessionV2";
import { hasRentalFinanceReadAccess, rentalFinanceSessionMigrationEnabled } from "./lib/adminRentalFinanceAccess";

async function current(ctx: any, token: string, bookingId: any) {
  if (!await hasRentalFinanceReadAccess(ctx, token)) throw Error("Unauthorized");
  if (rentalFinanceSessionMigrationEnabled()) await assertAdminScopeSession(ctx, token, "verification:read");
  const booking = await ctx.db.get(bookingId);
  if (!booking || booking.status !== "pending_verification" || !Number.isSafeInteger(booking.rmv2Revision) || booking.rmv2Revision < 1) throw Error("Booking revision needs review.");
  return booking;
}

export const request = internalQuery({ args: { token:v.string(), bookingId:v.id("bookings"), requestId:v.string() }, handler: async (ctx,args) => {
  if (process.env.RENTAL_NO_HANDOVER_INGEST_ENABLED !== "enabled" || !/^[A-Za-z0-9_-]{16,80}$/.test(args.requestId)) throw Error("Observation is unavailable.");
  const booking = await current(ctx,args.token,args.bookingId);
  return { requestId:args.requestId, bookingId:String(args.bookingId), bookingRevision:booking.rmv2Revision };
}});

export const ingest = internalMutation({ args: { token:v.string(), bookingId:v.id("bookings"), requestId:v.string(), bookingRevision:v.number(), response:v.any() }, handler: async (ctx,args) => {
  if (process.env.RENTAL_NO_HANDOVER_INGEST_ENABLED !== "enabled") throw Error("Observation is unavailable.");
  const booking = await current(ctx,args.token,args.bookingId), result = args.response;
  if (booking.rmv2Revision !== args.bookingRevision || !result || result.bookingId !== String(args.bookingId) || result.bookingRevision !== args.bookingRevision || result.requestId !== args.requestId || result.stockReleased !== false || !Number.isSafeInteger(result.observedAt) || result.observedAt <= 0 || result.observedAt > Date.now() || !Number.isSafeInteger(result.recordedAt) || result.recordedAt < result.observedAt || result.recordedAt > Date.now() || typeof result.reason !== "string" || result.reason.trim().length < 10 || result.reason.length > 500) throw Error("Observation needs review.");
  const previous = await ctx.db.query("rental_no_handover_evidence").withIndex("by_request",q=>q.eq("requestId",args.requestId)).unique();
  if (previous) {
    if (previous.bookingId !== args.bookingId || previous.bookingRevision !== args.bookingRevision || previous.observedAt !== result.observedAt || previous.recordedAt !== result.recordedAt || previous.reason !== result.reason) throw Error("Observation changed.");
    return { recorded:true, replayed:true };
  }
  const prior = await ctx.db.query("rental_no_handover_evidence").withIndex("by_booking_revision",q=>q.eq("bookingId",args.bookingId).eq("bookingRevision",args.bookingRevision)).unique();
  if (prior) throw Error("Another observation exists for this revision.");
  await ctx.db.insert("rental_no_handover_evidence",{bookingId:args.bookingId,bookingRevision:args.bookingRevision,requestId:args.requestId,observedAt:result.observedAt,recordedAt:result.recordedAt,reason:result.reason,ingestedAt:Date.now()});
  return {recorded:true,replayed:false};
}});

export const fetchObservation = action({ args: { token:v.string(), bookingId:v.id("bookings"), requestId:v.string() }, handler: async (ctx,args):Promise<{recorded:boolean;replayed:boolean}> => {
  const base=process.env.RMV2_WEBHOOK_URL, secret=process.env.RENTAL_NO_HANDOVER_READ_SECRET;
  if(process.env.RENTAL_NO_HANDOVER_INGEST_ENABLED!=="enabled"||!base||!secret||secret.length<32||!/^https:\/\/[a-z0-9.-]+\.convex\.site(?:\/.*)?$/i.test(base)) throw Error("Observation is unavailable.");
  const input=await ctx.runQuery((internal as any).noHandoverEvidence.request,args);
  const response=await fetch(`${new URL(base).origin}/dbcinema/no-handover-observation`,{method:"POST",headers:{"content-type":"application/json","x-no-handover-capability":secret},body:JSON.stringify(input),signal:AbortSignal.timeout(15000)});
  if(!response.ok || Number(response.headers.get("content-length")??0)>4096) throw Error("Observation could not be verified.");
  const text=await response.text();if(text.length>4096)throw Error("Observation could not be verified.");
  let payload:unknown;try{payload=JSON.parse(text);}catch{throw Error("Observation could not be verified.");}
  return await ctx.runMutation((internal as any).noHandoverEvidence.ingest,{...args,bookingRevision:input.bookingRevision,response:payload});
}});
