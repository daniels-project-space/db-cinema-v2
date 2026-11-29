import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { DIDIT_INBOX_MAX_OUTSTANDING_GLOBAL, DIDIT_INBOX_MAX_OUTSTANDING_PER_SESSION, validDiditInboxChunks } from "./lib/diditInboxLimits";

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
    if(args.vendorData.startsWith("dbc-booking-")){
      const id=ctx.db.normalizeId("bookings",args.vendorData.slice("dbc-booking-".length));
      const booking=id?await ctx.db.get(id):null;
      if(!booking||booking.verificationProvider!=="didit"||booking.diditSessionId!==args.sessionId) return "binding_error";
    }else if(args.vendorData.startsWith("dbc-proposal-")){
      const id=ctx.db.normalizeId("didit_shadow_verifications",args.vendorData.slice("dbc-proposal-".length));
      const shadow=id?await ctx.db.get(id):null;
      if(!shadow||shadow.sessionId!==args.sessionId) return "binding_error";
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
    const inboxId=await ctx.db.insert("didit_webhook_inbox",{...binding,chunkCount:chunks.length,receivedAt:now,status:"pending",dueAt:now,attempts:0,generation:0});
    for(const [ordinal,ciphertext] of chunks.entries()) await ctx.db.insert("didit_webhook_inbox_chunks",{inboxId,ordinal,ciphertext});
    return "stored";
  },
});
