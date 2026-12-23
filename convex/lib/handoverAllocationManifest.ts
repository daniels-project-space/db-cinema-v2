import { bookingStockLines } from "../../shared/rentalWindow";
import { stockWindow } from "./stockWindows";
import { inventoryCapacity } from "./inventoryCapacity";
import { stockAllocationFingerprint } from "./rentalAllocation";

/**
 * Capture evidence only at the transaction that creates the original
 * checkout rows. This is not a stock lease or a handover authorization.
 * Incomplete/legacy mappings are omitted without changing checkout behavior.
 */
export async function buildInitialHandoverAllocationManifest(ctx:any, booking:any, requested:any[], precise:boolean, stockHoldFingerprint:string) {
  if (!precise || booking.initialHandoverAllocationManifest !== undefined || !Array.isArray(booking.lineItems) || !booking.lineItems.length || booking.lineItems.length > 100 || !Array.isArray(requested) || !requested.length || requested.length > 512 || typeof stockHoldFingerprint !== "string") return null;
  const lines=bookingStockLines(booking) as any[], lineById=new Map<string,any>(), descriptors:any[]=[];
  // Where a line already contains a frozen component allocation, do not
  // capture a manifest unless every component and its full quantity appears.
  // Ordinary lines still rely on the validated checkout demand; this is
  // additional evidence checking, not a stock or handover authorization.
  const explicitRemaining=new Map<string,Map<string,number>>();
  for (const line of lines) {
    if (typeof line.lineInstanceId !== "string" || !line.lineInstanceId || lineById.has(line.lineInstanceId) || !line.listingId || !Number.isSafeInteger(line.qty) || line.qty < 1 || typeof line.pickupTime !== "string" || !line.pickupTime || typeof line.returnTime !== "string" || !line.returnTime) return null;
    let window; try { window=stockWindow(line,true); } catch { return null; }
    lineById.set(line.lineInstanceId,{line,window});
    const allocation=line.physicalAllocation;
    if (allocation) {
      if (!Array.isArray(allocation.components) || !allocation.components.length) return null;
      const expected=new Map<string,number>();
      for (const component of allocation.components) {
        const unit=typeof component?.inventoryUnitId === "string" ? component.inventoryUnitId : "";
        const quantity=component?.qty * line.qty;
        if (!unit || expected.has(unit) || !Number.isSafeInteger(component.qty) || component.qty < 1 || !Number.isSafeInteger(quantity) || quantity < 1) return null;
        expected.set(unit,quantity);
      }
      explicitRemaining.set(line.lineInstanceId,expected);
    }
    const allocationSnapshot=allocation ? JSON.stringify([allocation.version,allocation.id,allocation.replacementValuePence,allocation.extensionAdjustmentPence ?? null,
      allocation.components?.map((component:any)=>[String(component.inventoryUnitId),component.qty]) ?? null,
      allocation.substitution ? [allocation.substitution.originalName,allocation.substitution.replacementName,allocation.substitution.priceAdjustmentPence,allocation.substitution.weightGrams] : null]) : "";
    if (allocationSnapshot.length>65536) return null;
    descriptors.push({lineInstanceId:line.lineInstanceId,listingId:line.listingId,quantity:line.qty,start:line.start,end:line.end,pickupTime:line.pickupTime,returnTime:line.returnTime,allocationSnapshot});
  }
  const unitById=new Map<string,{managerItemId:string;inventoryUnitId:any;capacity:number}>(), managerIds=new Map<string,string>(), pairs=new Set<string>(), represented=new Set<string>(), rows:any[]=[];
  for (const row of requested) {
    const entry=lineById.get(row.lineInstanceId), unitKey=String(row.inventoryUnitId ?? "");
    if (!entry || !unitKey || String(row.listingId) !== String(entry.line.listingId) || !Number.isSafeInteger(row.qty) || row.qty < 1 || row.qty % entry.line.qty !== 0 || !Number.isSafeInteger(row.start) || !Number.isSafeInteger(row.end) || row.end <= row.start || row.endExclusive !== true || row.turnaroundBufferMinutes !== 60 || row.start !== entry.window.start || row.end !== entry.window.end) return null;
    const pair=JSON.stringify([row.lineInstanceId,unitKey]); if (pairs.has(pair)) return null; pairs.add(pair); represented.add(row.lineInstanceId);
    const explicit=explicitRemaining.get(row.lineInstanceId);
    if (explicit && (explicit.get(unitKey)!==row.qty || !explicit.delete(unitKey))) return null;
    let unit=unitById.get(unitKey);
    if (!unit) {
      if (unitById.size >= 128) return null;
      const current=await ctx.db.get(row.inventoryUnitId), managerItemId=current?.rmv2ItemId, capacity=inventoryCapacity(current);
      // This evidence cannot qualify a retired or malformed local unit. A
      // positive result still does not establish fresh Manager/Hygglo stock.
      if (current?.active !== true || capacity === null) return null;
      if (typeof managerItemId !== "string" || !managerItemId.trim() || managerItemId.length > 255 || managerItemId !== managerItemId.trim() || (managerIds.has(managerItemId) && managerIds.get(managerItemId)!==unitKey)) return null;
      const mappings=await ctx.db.query("inventory_units").withIndex("by_rmv2ItemId",(q:any)=>q.eq("rmv2ItemId",managerItemId)).take(2);
      if (mappings.length !== 1 || String(mappings[0]._id) !== unitKey) return null;
      unit={managerItemId,inventoryUnitId:row.inventoryUnitId,capacity}; unitById.set(unitKey,unit); managerIds.set(managerItemId,unitKey);
    }
    rows.push({lineInstanceId:row.lineInstanceId,listingId:row.listingId,inventoryUnitId:unit.inventoryUnitId,managerItemId:unit.managerItemId,quantity:row.qty,start:row.start,end:row.end});
  }
  if (represented.size !== lineById.size || [...explicitRemaining.values()].some(expected=>expected.size>0)) return null;
  // Reject a known local shortfall within the booking, including overlapping
  // lines that share a component. End events sort first: windows are exclusive.
  // Other reservations and cross-channel freshness require a separate check.
  const events=new Map<string,{at:number;delta:number}[]>();
  for (const row of rows) {
    const key=String(row.inventoryUnitId), unitEvents=events.get(key) ?? [];
    unitEvents.push({at:row.start,delta:row.quantity},{at:row.end,delta:-row.quantity}); events.set(key,unitEvents);
  }
  for (const [key,unitEvents] of events) {
    const capacity=unitById.get(key)?.capacity;
    if (capacity === undefined) return null;
    let used=0;
    for (const event of unitEvents.sort((a,b)=>a.at-b.at||a.delta-b.delta)) {
      used+=event.delta;
      if (!Number.isSafeInteger(used) || used < 0 || used > capacity) return null;
    }
  }
  descriptors.sort((a,b)=>a.lineInstanceId.localeCompare(b.lineInstanceId));
  rows.sort((a,b)=>a.lineInstanceId.localeCompare(b.lineInstanceId)||String(a.inventoryUnitId).localeCompare(String(b.inventoryUnitId)));
  return {version:1 as const,capturedAt:Date.now(),stockHoldFingerprint,lines:descriptors,rows};
}

/**
 * Read-only evidence consistency check; a true result is NOT current stock
 * authority, payment/verification clearance, or permission to hand over.
 * Changes and legacy/ambiguous ledgers deliberately return false.
 */
export async function initialHandoverAllocationManifestMatches(ctx:any, booking:any):Promise<boolean> {
  try {
    const saved=booking?.initialHandoverAllocationManifest;
    if (!saved || saved.version!==1 || !["confirmed","active"].includes(booking.status) || typeof booking.stockHoldFingerprint!=="string" || saved.stockHoldFingerprint!==booking.stockHoldFingerprint || !Array.isArray(saved.lines) || !Array.isArray(saved.rows) || !saved.lines.length || !saved.rows.length || saved.lines.length>100 || saved.rows.length>512) return false;
    const all=await ctx.db.query("reservations").withIndex("by_booking",(q:any)=>q.eq("bookingId",booking._id)).take(513);
    if (all.length>512) return false;
    const rows=all.filter((row:any)=>row.status!=="cancelled");
    if (!rows.length || rows.some((row:any)=>row.source!=="site" || !["confirmed","active"].includes(row.status) || row.extensionRequestId || row.externalRef)) return false;
    if (stockAllocationFingerprint(booking,rows)!==saved.stockHoldFingerprint) return false;
    const current=await buildInitialHandoverAllocationManifest(ctx,{...booking,initialHandoverAllocationManifest:undefined},rows,true,booking.stockHoldFingerprint);
    return !!current && JSON.stringify(current.lines)===JSON.stringify(saved.lines) && JSON.stringify(current.rows)===JSON.stringify(saved.rows);
  } catch { return false; }
}
