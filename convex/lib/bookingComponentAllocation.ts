import { agreementRequestFingerprint } from "../../shared/rentalAgreement";
import { assertBookingLineIdentities, identifyNewBookingLines } from "./bookingLineIdentity";

const transactionAllocations = new WeakMap<object, {ctx:any;index:number;lineFingerprints:string[];allocation:any}>();
const bookingAllocationReaders = new WeakMap<object, {ctx:any;bookingId:any;booking?:Promise<any>;verifiedOrdinaryLines?:WeakMap<object,string>;verifiedBasket?:{lines:any[];fingerprints:string[]}}>();

export function assertDistinctComponentAllocations(lines: any[]) {
  assertBookingLineIdentities(lines);
  const seen = new Set<string>();
  for (const line of lines) {
    const allocation = line?.physicalAllocation;
    if (!allocation) continue;
    if (!validComponentAllocation(allocation) || seen.has(allocation.id))
      throw Error("Booking component allocation needs review.");
    seen.add(allocation.id);
  }
}

function validComponentAllocation(allocation: any) {
  if (!allocation || allocation.version !== "component-allocation-v1" || typeof allocation.id !== "string" || !allocation.id ||
      !Number.isSafeInteger(allocation.replacementValuePence) || allocation.replacementValuePence < 1 ||
      (allocation.substitution !== undefined && (!allocation.substitution || typeof allocation.substitution.originalName !== "string" || !allocation.substitution.originalName.trim() || allocation.substitution.originalName.length > 200 || typeof allocation.substitution.replacementName !== "string" || !allocation.substitution.replacementName.trim() || allocation.substitution.replacementName.length > 200 || !Number.isSafeInteger(allocation.substitution.priceAdjustmentPence) || !Number.isSafeInteger(allocation.substitution.weightGrams) || allocation.substitution.weightGrams < 1)) ||
      (allocation.extensionAdjustmentPence !== undefined && (!Array.isArray(allocation.extensionAdjustmentPence) || allocation.extensionAdjustmentPence.length !== 30 || allocation.extensionAdjustmentPence.some((amount: any) => !Number.isSafeInteger(amount) || Math.abs(amount) > 100000000))) ||
      !Array.isArray(allocation.components) || !allocation.components.length || allocation.components.length > 100) return false;
  const seen = new Set<string>();
  for (const component of allocation.components) {
    if (!component || typeof component.inventoryUnitId !== "string" || !component.inventoryUnitId || !Number.isSafeInteger(component.qty) || component.qty < 1 || component.qty > 100) return false;
    const key = String(component.inventoryUnitId);
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}

export function createBookingAllocationReader(ctx: any, bookingId: any) {
  const reader = Object.freeze({});
  bookingAllocationReaders.set(reader, { ctx, bookingId });
  return reader;
}

async function readAllocationBooking(ctx: any, bookingId: any, reader?: object) {
  if (!reader) return ctx.db.get(bookingId);
  const record = bookingAllocationReaders.get(reader);
  if (!record || record.ctx !== ctx || record.bookingId !== bookingId) throw Error("Invalid booking allocation reader.");
  return record.booking ??= ctx.db.get(bookingId);
}

export async function authorizeCompleteAllocationLines(ctx: any, bookingId: any, reader: object, lines: any[]) {
  if (!bookingId) return;
  const record = bookingAllocationReaders.get(reader);
  if (!record || record.ctx !== ctx || record.bookingId !== bookingId) throw Error("Invalid booking allocation reader.");
  const booking = await readAllocationBooking(ctx, bookingId, reader);
  if (!booking || !Array.isArray(booking.lineItems)) throw Error("Booking component allocation needs review.");
  assertDistinctComponentAllocations(booking.lineItems);
  assertDistinctComponentAllocations(lines);
  const verified = new WeakMap<object,string>();
  const listingIds = new Set<string>(booking.lineItems.filter((line: any) => line.physicalAllocation).map((line: any) => String(line.listingId)));
  for (const listingId of listingIds) {
    const saved = booking.lineItems.filter((line: any) => String(line.listingId) === listingId);
    const proposed = lines.filter((line: any) => String(line.listingId) === listingId);
    if (saved.length < 2 || !proposed.some((line: any) => !line.physicalAllocation)) continue;
    if (saved.length !== proposed.length || saved.some((line: any) => !line.lineInstanceId)) throw Error("Booking component allocation needs review.");
    for (const original of saved) {
      const candidate = proposed.find((line: any) => line.lineInstanceId === original.lineInstanceId);
      if (!candidate || candidate.qty !== original.qty || agreementRequestFingerprint(candidate.physicalAllocation ?? null) !== agreementRequestFingerprint(original.physicalAllocation ?? null))
        throw Error("Booking component allocation needs review.");
      if (!original.physicalAllocation) verified.set(candidate, agreementRequestFingerprint(candidate));
    }
  }
  record.verifiedOrdinaryLines = verified;
  record.verifiedBasket = { lines, fingerprints: lines.map(agreementRequestFingerprint) };
}

export function issueTransactionComponentAllocation(ctx: any, index: number, lines: any[], allocation: any) {
  if (!validComponentAllocation(allocation) || !Array.isArray(lines) || !Number.isSafeInteger(index) || index < 0 || index >= lines.length ||
      lines.some(line => !line || Object.prototype.hasOwnProperty.call(line, "physicalAllocation")))
    throw Error("Invalid transaction component allocation.");
  const capability = Object.freeze({});
  transactionAllocations.set(capability, { ctx, index, lineFingerprints: lines.map(agreementRequestFingerprint), allocation: structuredClone(allocation) });
  return capability;
}

export function transactionComponentAllocation(ctx: any, capability: object, index: number, line: any) {
  const record = transactionAllocations.get(capability);
  if (!record || record.ctx !== ctx) throw Error("Invalid transaction component allocation.");
  if (!Number.isSafeInteger(index) || index < 0 || index >= record.lineFingerprints.length || !line ||
      Object.prototype.hasOwnProperty.call(line, "physicalAllocation") || agreementRequestFingerprint(line) !== record.lineFingerprints[index])
    throw Error("The replacement booking line changed.");
  if (record.index !== index) return null;
  return structuredClone(record.allocation);
}

export function materializeTransactionComponentAllocation(ctx: any, capability: object, lines: any[]) {
  const record = transactionAllocations.get(capability);
  if (!record || record.ctx !== ctx || !Array.isArray(lines) || record.lineFingerprints.length !== lines.length ||
      lines.some(line => Object.prototype.hasOwnProperty.call(line, "physicalAllocation")))
    throw Error("Invalid transaction component allocation.");
  for (let index = 0; index < lines.length; index++) transactionComponentAllocation(ctx, capability, index, lines[index]);
  const allocation = transactionComponentAllocation(ctx, capability, record.index, lines[record.index]);
  return lines.map((line, index) => index === record.index
    ? { ...line, physicalAllocation: structuredClone(allocation) }
    : { ...line });
}

export function prepareReplacementBookingLines(ctx: any, capability: object, lines: any[]) {
  const identified = identifyNewBookingLines(materializeTransactionComponentAllocation(ctx, capability, lines));
  assertDistinctComponentAllocations(identified);
  return identified;
}

export function prepareReplacementBookingValuation(ctx: any, capability: object, lines: any[]) {
  const record = transactionAllocations.get(capability);
  if (!record || record.ctx !== ctx) throw Error("Invalid transaction component allocation.");
  const bookingLines = prepareReplacementBookingLines(ctx, capability, lines);
  const valuationLines = bookingLines.map(({ physicalAllocation: _physicalAllocation, ...line }) => line);
  const valuationCapability = issueTransactionComponentAllocation(ctx, record.index, valuationLines, record.allocation);
  return { bookingLines, valuationLines, valuationCapability };
}

export async function storedBookingAllocation(ctx: any, line: any, bookingId: any, reader?: object) {
  const allocation = line.physicalAllocation;
  if (!allocation) {
    if (bookingId) {
      const booking = await readAllocationBooking(ctx, bookingId, reader);
      if (!booking || !Array.isArray(booking.lineItems))
        throw Error("Booking component allocation needs review.");
      assertBookingLineIdentities(booking.lineItems);
      if (booking.lineItems.some((saved: any) => saved.physicalAllocation && String(saved.listingId) === String(line.listingId))) {
        const record = reader && bookingAllocationReaders.get(reader);
        const basket = record?.verifiedBasket;
        if (!basket || basket.lines.length !== basket.fingerprints.length || basket.lines.some((candidate, index) => agreementRequestFingerprint(candidate) !== basket.fingerprints[index]) ||
            record?.verifiedOrdinaryLines?.get(line) !== agreementRequestFingerprint(line))
          throw Error("Booking component allocation needs review.");
      }
    }
    return null;
  }
  if (!bookingId || !validComponentAllocation(allocation))
    throw Error("Booking component allocation needs review.");
  const booking = await readAllocationBooking(ctx, bookingId, reader);
  if (!booking || !Array.isArray(booking.lineItems)) throw Error("Booking component allocation needs review.");
  assertBookingLineIdentities(booking.lineItems);
  const matches = booking?.lineItems?.filter((saved: any) => saved.physicalAllocation?.id === allocation.id) ?? [];
  if (matches.length !== 1 || String(matches[0].listingId) !== String(line.listingId) || matches[0].qty !== line.qty ||
      matches[0].lineInstanceId !== line.lineInstanceId ||
      agreementRequestFingerprint(matches[0].physicalAllocation) !== agreementRequestFingerprint(allocation))
    throw Error("Booking component allocation needs review.");
  if (line.lineInstanceId === undefined && booking.lineItems.filter((saved: any) => String(saved.listingId) === String(line.listingId)).length !== 1)
    throw Error("Booking component allocation needs review.");
  return allocation as { version: "component-allocation-v1"; id: string; replacementValuePence: number; extensionAdjustmentPence?: number[]; components: { inventoryUnitId: any; qty: number }[] };
}

export async function storedBookingComponents(ctx: any, line: any, bookingId: any, reader?: object) {
  return (await storedBookingAllocation(ctx, line, bookingId, reader))?.components ?? null;
}
