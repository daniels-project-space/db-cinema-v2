"use node";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { createHash } from "node:crypto";
import { verificationReadSnapshot } from "./lib/verificationReadProof";
import { matchesDiditProviderBinding } from "./lib/diditProviderBinding";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";

export function documentMedia(report: any): { kind: string; url: string }[] {
  const media: { kind: string; url: string }[] = [];
  for(const key of ["id_verifications","poa_verifications","liveness_checks","face_matches"]){
    const rows=report[key];
    if(rows!=null&&(!Array.isArray(rows)||rows.some((row:any)=>!row||typeof row!=="object"||Array.isArray(row))))throw Error("Malformed provider media collection");
  }
  for(const [key,fields] of [["id_verifications",["front_image","back_image","full_front_image","full_back_image","portrait_image","front_image_camera_front","back_image_camera_front"]],["poa_verifications",["document_file"]],["liveness_checks",["reference_image"]],["face_matches",["source_image","target_image"]]] as const)
    for(const row of report[key]??[])for(const field of fields)if(row[field]!=null&&typeof row[field]!=="string")throw Error("Malformed provider media field");
  for (const [i, row] of (report.id_verifications ?? []).entries()) {
    for (const field of ["front_image", "back_image", "full_front_image", "full_back_image"])
      if (typeof row[field] === "string" && row[field]) media.push({ kind: `identity-${i}-${field}`, url: row[field] });
    for (const field of ["portrait_image", "front_image_camera_front", "back_image_camera_front"])
      if (typeof row[field] === "string" && row[field]) media.push({ kind: `id-extra-${i}-${field}`, url: row[field] });
  }
  for (const [i, row] of (report.poa_verifications ?? []).entries())
    if (typeof row.document_file === "string" && row.document_file) media.push({ kind: `address-${i}`, url: row.document_file });
  for (const [i, row] of (report.liveness_checks ?? []).entries())
    if (typeof row.reference_image === "string" && row.reference_image) media.push({ kind: `selfie-${i}-reference_image`, url: row.reference_image });
  for (const [i, row] of (report.face_matches ?? []).entries())
    for (const field of ["source_image", "target_image"])
      if (typeof row[field] === "string" && row[field]) media.push({ kind: `face-match-${i}-${field}`, url: row[field] });
  return media;
}
export function trustedMediaUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:" && !url.username && !url.password && (!url.port || url.port === "443") &&
      (host.endsWith(".didit.me") || host.endsWith(".cloudfront.net") || /^[a-z0-9.-]+\.s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/.test(host) || host.endsWith(".r2.cloudflarestorage.com") || (process.env.DIDIT_ARCHIVE_MEDIA_HOSTS ?? "").split(",").map(h => h.trim()).filter(Boolean).includes(host));
  } catch { return false; }
}
export function providerReportMatchesArchive(report:any,archive:any,workflowId:string|undefined):boolean {
  if(!workflowId||typeof archive.email!=="string"||report?.workflow_id!==workflowId)return false;
  if (archive.laterHandoverClaimId) return !archive.shadowId && !!archive.laterHandoverAttemptId && matchesDiditProviderBinding(report,{kind:"later_handover",claimId:String(archive.laterHandoverClaimId),sessionId:archive.sessionId,email:archive.email,attemptId:archive.laterHandoverAttemptId,workflowId});
  return archive.shadowId
    ? !!archive.shadowAttemptId&&matchesDiditProviderBinding(report,{kind:"proposal",shadowId:String(archive.shadowId),sessionId:archive.sessionId,email:archive.email,attemptId:archive.shadowAttemptId,workflowId})
    : matchesDiditProviderBinding(report,{kind:"booking",bookingId:String(archive.bookingId),sessionId:archive.sessionId,email:archive.email});
}
export function verificationDocumentType(bytes:Buffer):string|null {
  if(bytes.subarray(0,5).toString()==="%PDF-")return "application/pdf";
  if(bytes.length>=4&&bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff&&bytes[bytes.length-2]===0xff&&bytes[bytes.length-1]===0xd9)return "image/jpeg";
  if(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return "image/png";
  if(bytes.subarray(0,4).toString()==="RIFF"&&bytes.subarray(8,12).toString()==="WEBP")return "image/webp";
  return null;
}
export const capture = internalAction({ args: { archiveId: v.id("verification_archives"), supplemental:v.optional(v.boolean()) }, handler: async (ctx, { archiveId,supplemental }) => {
  const archive = await ctx.runMutation(supplemental ? internal.verificationArchive.claimSupplemental : internal.verificationArchive.claim, { archiveId });
  if (!archive) return;
  const generation=archive.generation,documents=archive.documents;
  let complete = false;
  let imagesPresent = false;
  let observedKinds:string[] = [];
  let observedSaved=false;
  let observedResponse=false;
  try {
    const key = process.env.DIDIT_API_KEY;
    if (!key || !/^[A-Za-z0-9_-]{8,100}$/.test(archive.sessionId)) throw Error("Provider configuration unavailable");
    const response = await fetch(`https://verification.didit.me/v3/session/${archive.sessionId}/decision/`, { headers: { "x-api-key": key }, signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw Error("Provider decision unavailable");
    const report = await response.json();
    if (!providerReportMatchesArchive(report,archive,process.env.DIDIT_WORKFLOW_ID)) throw Error("Verification case mismatch");
    const media = documentMedia(report).filter(file=>!supplemental || /^(selfie-|face-match-|id-extra-)/.test(file.kind));
    observedResponse=true;
    imagesPresent=media.some(m=>m.kind.startsWith("selfie-"))&&media.some(m=>m.kind.startsWith("face-match-")&&m.kind.endsWith("source_image"))&&media.some(m=>m.kind.startsWith("face-match-")&&m.kind.endsWith("target_image"));
    if (media.length > 30) {
      if(supplemental){observedKinds=media.slice(0,30).map(file=>file.kind);await ctx.runMutation(internal.verificationArchive.markSupplementalExpected,{archiveId,generation,kinds:observedKinds});}
      throw Error("Too many provider documents");
    }
    if(supplemental){
      observedKinds=media.map(file=>file.kind);
      if(observedKinds.length && !await ctx.runMutation(internal.verificationArchive.markSupplementalExpected,{archiveId,generation,kinds:observedKinds}))throw Error("Archive revision changed");
    }
    async function saveFile(file:{kind:string;url:string}) {
      if (!trustedMediaUrl(file.url)) throw Error("Unapproved provider media host");
      // Never follow arbitrary redirects or expose provider URLs in public queries.
      const downloaded = await fetch(file.url, { redirect: "error", signal: AbortSignal.timeout(20000) });
      if (!downloaded.ok) throw Error("Document download failed");
      const declaredSize = Number(downloaded.headers.get("content-length") ?? 0);
      if (declaredSize > 15 * 1024 * 1024) throw Error("Document exceeds limit");
      const reader = downloaded.body?.getReader();
      if (!reader) throw Error("Empty document");
      const chunks: Uint8Array[] = []; let size = 0;
      while (true) { const { done, value } = await reader.read(); if (done) break; size += value.byteLength; if (size > 15 * 1024 * 1024) { await reader.cancel(); throw Error("Document exceeds limit"); } chunks.push(value); }
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
      const type = verificationDocumentType(Buffer.from(bytes.buffer));
      if (!type) throw Error("Unexpected document format");
      if (/^(selfie-|face-match-|id-extra-)/.test(file.kind) && !type.startsWith("image/")) throw Error("Unexpected verification image format");
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const previous = documents.find(d => d.kind === file.kind && d.sha256 === sha256);
      if (previous) {
        const stored = await ctx.storage.get(previous.storageId);
        if (previous.contentType === type && previous.size === size && stored && stored.type === type && stored.size === size && createHash("sha256").update(Buffer.from(await stored.arrayBuffer())).digest("hex") === sha256) return;
      }
      const storageId = await ctx.storage.store(new Blob([bytes], { type }));
      try {
        const stored = await ctx.storage.get(storageId);
        if (!stored || stored.type !== type || stored.size !== size || createHash("sha256").update(Buffer.from(await stored.arrayBuffer())).digest("hex") !== sha256) throw Error("Stored document integrity check failed");
        const saved=await ctx.runMutation(internal.verificationArchive.save, { archiveId,generation,kind: file.kind, storageId, sha256, size, contentType: type, ...(supplemental?{supplemental:true}:{}), ...(previous ? { replaceStorageId: previous.storageId } : {}) });
        if(!saved)throw Error("Archive revision changed");
      }
      catch (error) { if(await ctx.storage.get(storageId))await ctx.storage.delete(storageId); throw error; }
    }
    // Keep healthy documents even when a sibling download fails. Three bounded
    // downloads at once bound memory use and reduce download latency.
    let failed=false;
    for(let offset=0;offset<media.length;offset+=3){
      const results=await Promise.allSettled(media.slice(offset,offset+3).map(saveFile));
      if(results.some(r=>r.status==="rejected"))failed=true;
    }
    observedSaved=!failed&&observedKinds.length>0;
    complete = !failed && (supplemental ? imagesPresent : media.some(m=>m.kind.startsWith("identity-")) && media.some(m=>m.kind.startsWith("address-")));
  } catch { /* Persist a bounded, non-sensitive failure; cron/admin retries fetch fresh URLs. */ }
  await ctx.runMutation(supplemental ? internal.verificationArchive.finishSupplemental : internal.verificationArchive.finish, { archiveId,generation:archive.generation,complete,...(supplemental?{observedKinds,observedSaved,observedResponse}:{imagesPresent}) });
} });
export const retryDue = internalAction({ args: {}, handler: async ctx => {
    if (!backgroundJobsEnabled()) return;
  let scheduled = 0;
  for (const supplemental of [false, true]) {
    let jobs;
    try {
      jobs = await ctx.runQuery(supplemental ? internal.verificationArchive.supplementalDue : internal.verificationArchive.due, {});
    } catch {
      console.error("Verification archive retry query failed");
      continue;
    }
    for (const job of jobs) {
      try {
        await ctx.scheduler.runAfter(scheduled++ * 2000, internal.verificationArchiveWorker.capture, { archiveId: job._id, ...(supplemental ? { supplemental:true } : {}) });
      } catch {
        console.error("Verification archive retry could not be scheduled");
      }
    }
  }
} });
export const checkReadability=internalAction({args:{archiveId:v.id("verification_archives"),proofGeneration:v.number()},handler:async(ctx,args)=>{
  const candidate=await ctx.runQuery(internal.verificationArchive.readProofCandidate,args);
  if(!candidate){await ctx.runMutation(internal.verificationArchive.readProofUnavailable,args);return;}
  try{
    for(const document of candidate.documents){
      const blob=await ctx.storage.get(document.storageId);
      if(!blob||blob.size!==document.size||blob.type!==document.contentType)throw Error("Required verification copy unavailable");
      const bytes=Buffer.from(await blob.arrayBuffer());
      if(verificationDocumentType(bytes)!==document.contentType||createHash("sha256").update(bytes).digest("hex")!==document.sha256)throw Error("Required verification copy unavailable");
    }
  }catch{
    await ctx.runMutation(internal.verificationArchive.reuseReadFailure,{archiveId:args.archiveId,generation:candidate.generation,proofGeneration:args.proofGeneration});return;
  }
  await ctx.runMutation(internal.verificationArchive.recordReadProof,{archiveId:args.archiveId,generation:candidate.generation,proofGeneration:args.proofGeneration,snapshot:verificationReadSnapshot(candidate.documents)});
}});
