import {stockWindow} from "./stockWindows";
import {bookingStockLines,rentalWindow} from "../../shared/rentalWindow";
import { authorizeCompleteAllocationLines, createBookingAllocationReader, storedBookingComponents } from "./bookingComponentAllocation";
import { assertSignedSubstitutionEvidence, readAgreementSnapshot } from "../../shared/rentalAgreement";
export function assertScheduleInventoryResolved(reservations: any[]) {
  if (reservations.some(row => row.status === "hold"))
    throw Error("Resolve the open stock hold before changing this rental.");
  if (reservations.some(row => ["confirmed", "active"].includes(row.status) && (row.extensionRequestId !== undefined || row.externalRef !== undefined)))
    throw Error("This rental has an unresolved inventory reference. Reconcile the physical allocation before changing it.");
}
export function stockAllocationFingerprint(booking:any,rows:any[]) {
 const lines=bookingStockLines<any>(booking).map(li=>[String(li.listingId),li.start,li.end,li.pickupTime??null,li.returnTime??null,li.qty]).map(line=>JSON.stringify(line)).sort();
 const physical=rows.map(r=>JSON.stringify([String(r.inventoryUnitId),String(r.listingId),r.start,r.end,r.qty,r.endExclusive===true,r.turnaroundBufferMinutes??0])).sort();
 return JSON.stringify({lines,physical});
}
/** Verify the current catalogue still describes the physical units reserved for this hire.
 * Aggregate equal periods/components; do not guess a replacement for missing legacy evidence. */
export async function assertRentalAllocation(ctx: any, booking: any, reservations: any[]) {
  const expected = new Map<string, number>(), exact = new Map<string,number>(), days = new Map<string,number>(), actual = new Map<string, number>();
  const lines = bookingStockLines<any>(booking);
  const hasSubstitution = lines.some(line => !!line.physicalAllocation?.substitution);
  const compareLineIdentity = hasSubstitution && lines.some(line => !!line.lineInstanceId);
  const add = (map: Map<string, number>, listing: any, unit: any, start: number, end: number, qty: number, lineInstanceId?: string) => {
    if (!listing || !unit || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start || !Number.isSafeInteger(qty) || qty < 1) throw Error("The kit inventory mapping needs a team check.");
    const key = JSON.stringify([listing, unit, start, end, compareLineIdentity ? lineInstanceId ?? null : null]);
    const total = (map.get(key) ?? 0) + qty;
    if (!Number.isSafeInteger(total)) throw Error("The kit inventory mapping needs a team check.");
    map.set(key, total);
  };
  if (!booking.lineItems?.length) throw Error("The kit inventory mapping needs a team check.");
  assertSignedSubstitutionEvidence(booking.lineItems, readAgreementSnapshot(booking.agreementSnapshot), booking.retiredLineInstanceIds);
  const allocationReader = createBookingAllocationReader(ctx, booking._id);
  await authorizeCompleteAllocationLines(ctx, booking._id, allocationReader, lines);
  for (const line of lines) {
    const listing = await ctx.db.get(line.listingId);
    const components = await storedBookingComponents(ctx, line, booking._id, allocationReader) ?? listing?.components;
    if (!components?.length || !Number.isSafeInteger(line.qty) || line.qty < 1) throw Error("The kit inventory mapping needs a team check.");
    for (const component of components) {
      if (!Number.isSafeInteger(component.qty) || component.qty < 1) throw Error("The kit inventory mapping needs a team check.");
      add(expected, line.listingId, component.inventoryUnitId, line.start, line.end, component.qty * line.qty, line.lineInstanceId);
      const precise=stockWindow(line,true),full=stockWindow(line,false);
      add(exact,line.listingId,component.inventoryUnitId,precise.start,precise.end,component.qty*line.qty,line.lineInstanceId);
      add(days,line.listingId,component.inventoryUnitId,full.start,full.end,component.qty*line.qty,line.lineInstanceId);
    }
  }
  for (const reservation of reservations) if (!reservation.extensionRequestId && ["confirmed", "active"].includes(reservation.status)) {
    if (reservation.source !== "site") throw Error("Manage this rental through its original booking platform.");
    add(actual, reservation.listingId, reservation.inventoryUnitId, reservation.start, reservation.end+(reservation.endExclusive&&reservation.turnaroundBufferMinutes!==60?3600000:0), reservation.qty, reservation.lineInstanceId);
  }
  const fingerprint = (map: Map<string, number>) => JSON.stringify([...map.entries()].sort(([a], [b]) => a.localeCompare(b)));
  const preciseLedger=reservations.some(r=>!r.extensionRequestId&&["confirmed","active"].includes(r.status)&&r.endExclusive);
  if(hasSubstitution&&!preciseLedger)throw Error("The replacement kit needs a precise inventory window before it can proceed.");
  const wanted=preciseLedger?(hasSubstitution?[exact]:[exact,days]):[expected];
  if (!wanted.some(map=>fingerprint(map)===fingerprint(actual))) throw Error("The kit inventory mapping changed. The team must reconcile the current rental before changing it.");
  return preciseLedger?(fingerprint(exact)===fingerprint(actual)?"precise":"day"):"legacy";
}
