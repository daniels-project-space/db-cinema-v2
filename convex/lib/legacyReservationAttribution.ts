import { bookingStockLines } from "../../shared/rentalWindow";
import { agreementRequestFingerprint, readAgreementSnapshot } from "../../shared/rentalAgreement";
import { assertDistinctComponentAllocations } from "./bookingComponentAllocation";

export async function attributableLegacyLine(ctx:any, booking:any, row:any, candidates:any[]) {
  if (!booking?._id || !["confirmed", "active"].includes(booking.status) || row.source !== "site" || row.endExclusive || row.extensionRequestId || row.externalRef || !row._id || !row.inventoryUnitId || candidates.length < 2 || candidates.length > 100) return null;
  const snapshot = readAgreementSnapshot(booking.agreementSnapshot);
  if (!snapshot || snapshot.replacementAcceptance || snapshot.particulars.lineItems.length !== booking.lineItems.length ||
      !Number.isSafeInteger(booking.agreementSignedAt) || booking.agreementSignedAt <= 0 || booking.agreementSignedAt > Date.now() ||
      booking.agreementSignedAt !== snapshot.acceptedAt || typeof booking.agreementName !== "string" || booking.agreementName.trim() !== snapshot.signer.trim() ||
      !Array.isArray(booking.agreementDocs) || booking.agreementDocs.length !== snapshot.documents.length ||
      !snapshot.documents.some(document=>document.kind === "rental-agreement") ||
      snapshot.documents.some(document=>booking.agreementDocs.filter((accepted:any)=>accepted.kind===document.kind && accepted.version===document.version).length!==1)) return null;
  const signed = bookingStockLines(snapshot.particulars as any) as any[];
  const current = bookingStockLines(booking) as any[];
  const identity = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const project = (line:any) => ({lineInstanceId:line.lineInstanceId, listingId:String(line.listingId), start:line.start, end:line.end, qty:line.qty, pickupTime:line.pickupTime ?? null, returnTime:line.returnTime ?? null, physicalAllocation:line.physicalAllocation ?? null});
  if (current.some(line=>!identity.test(line.lineInstanceId ?? "")) || signed.some(line=>!identity.test(line.lineInstanceId ?? "")) ||
      new Set(current.map(line=>line.lineInstanceId)).size !== current.length || new Set(signed.map(line=>line.lineInstanceId)).size !== signed.length) return null;
  try { assertDistinctComponentAllocations(current); assertDistinctComponentAllocations(signed); } catch { return null; }
  const signedById = new Map(signed.map(line=>[line.lineInstanceId, agreementRequestFingerprint(project(line))]));
  if (current.some(line=>signedById.get(line.lineInstanceId) !== agreementRequestFingerprint(project(line)))) return null;
  const demands = candidates.map(line=>{
    const components = line.physicalAllocation?.components;
    if (!Number.isSafeInteger(line.qty) || line.qty < 1 || line.physicalAllocation?.substitution || !Array.isArray(components)) return null;
    const matching = components.filter((component:any)=>String(component.inventoryUnitId)===String(row.inventoryUnitId));
    return matching.length === 1 && Number.isSafeInteger(matching[0].qty) && matching[0].qty > 0 ? line.qty * matching[0].qty : null;
  });
  if (demands.some(value=>!Number.isSafeInteger(value) || value! < 1) || new Set(demands).size !== candidates.length) return null;
  const allRows = await ctx.db.query("reservations").withIndex("by_booking",(query:any)=>query.eq("bookingId",booking._id)).take(201);
  if (allRows.length > 200) return null;
  const group = allRows.filter((item:any)=>String(item.listingId)===String(row.listingId) && String(item.inventoryUnitId)===String(row.inventoryUnitId) && item.start===row.start && item.end===row.end);
  if (group.length !== candidates.length || group.some((item:any)=>item.source!=="site" || !["confirmed","active"].includes(item.status) || item.endExclusive || item.extensionRequestId || item.externalRef || !Number.isSafeInteger(item.qty) || item.qty < 1)) return null;
  if (group.filter((item:any)=>item._id===row._id).length !== 1) return null;
  const expected = [...demands].sort((left,right)=>left!-right!);
  const actual = group.map((item:any)=>item.qty).sort((left:number,right:number)=>left-right);
  if (expected.some((value,index)=>!Number.isSafeInteger(value) || value!==actual[index])) return null;
  const matches = candidates.filter((line,index)=>demands[index]===row.qty);
  return matches.length===1 ? matches[0] : null;
}
