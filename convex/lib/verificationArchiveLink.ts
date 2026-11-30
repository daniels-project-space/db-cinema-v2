import { bumpVerificationRetentionRevision } from "./verificationRetentionRevision";
import { LATER_HANDOVER_REVERIFICATION_READY } from "../../shared/laterHandoverRollout";

export function verificationRetentionSessionMatches(archive:any, sourceSessionId:unknown):boolean {
  if (!LATER_HANDOVER_REVERIFICATION_READY || !archive?.laterHandoverClaimId || typeof archive.sessionId !== "string" || !/^[A-Za-z0-9_-]{8,100}$/.test(archive.sessionId)) return true;
  return typeof sourceSessionId !== "string" || !/^[A-Za-z0-9_-]{8,100}$/.test(sourceSessionId) || sourceSessionId === archive.sessionId;
}

export async function retainVerificationArchiveLink(ctx:any, booking:any, sourceId = booking?.verificationReusedFrom, sourceSessionId = booking?.verificationReusedFrom === sourceId ? booking?.verificationReusedSourceSessionId : undefined) {
  if (!booking?._id || !sourceId || sourceId === booking._id) return;
  if (sourceSessionId !== undefined && (typeof sourceSessionId !== "string" || !sourceSessionId)) throw Error("Invalid verification source session.");
  const links = await ctx.db.query("verification_archive_links").withIndex("by_source_booking",(q:any)=>q.eq("sourceBookingId",sourceId).eq("bookingId",booking._id)).take(101);
  if (links.length > 100) throw Error("Verification archive history needs review.");
  const existing = links.find((link:any)=>sourceSessionId === undefined || link.sourceSessionId === sourceSessionId);
  if (!existing) {
    await ctx.db.insert("verification_archive_links",{sourceBookingId:sourceId,bookingId:booking._id,...(sourceSessionId ? {sourceSessionId} : {}),createdAt:Date.now()});
    const source = await ctx.db.get(sourceId);
    await bumpVerificationRetentionRevision(ctx, source ?? booking);
  }
}
