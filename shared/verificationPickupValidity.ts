import { verificationPickupInstants } from "./rentalWindow";
export const PROPOSED_DATE_REVERIFICATION_READY = false;

export function verificationValidUntil(verification?: { idVerifiedAt?: number | null; verifiedAt?: number | null; verificationExpiresAt?: number | null; expiresAt?: number | null } | null) {
  if (!verification) return null;
  const verifiedAt = verification.idVerifiedAt ?? verification.verifiedAt;
  if (Number.isSafeInteger(verifiedAt) && verifiedAt! > 0) {
    const expiresAt = verifiedAt! + 90 * 86400000;
    return Number.isSafeInteger(expiresAt) ? expiresAt : null;
  }
  return null;
}

export function verificationCoversPickups(booking: Parameters<typeof verificationPickupInstants>[0] & Parameters<typeof verificationValidUntil>[0]) {
  const expiresAt = verificationValidUntil(booking);
  const pickups = verificationPickupInstants(booking);
  return expiresAt != null && pickups != null && pickups.every(pickup => pickup < expiresAt);
}

export function verificationCoversSelectedPickups(booking:any,items: Array<{lineInstanceId:string;quantity:number}>) {
  if (!Array.isArray(booking?.lineItems) || !Array.isArray(items) || !items.length || items.length>100) return false;
  const seen=new Set<string>(),lines:any[]=[];
  for (const item of items) {
    if (!item || typeof item.lineInstanceId!=="string" || !item.lineInstanceId || seen.has(item.lineInstanceId) || !Number.isSafeInteger(item.quantity) || item.quantity<=0) return false;
    const matches=booking.lineItems.filter((line:any)=>line.lineInstanceId===item.lineInstanceId);
    if(matches.length!==1 || !Number.isSafeInteger(matches[0].qty) || item.quantity>matches[0].qty) return false;
    seen.add(item.lineInstanceId);lines.push(matches[0]);
  }
  return verificationCoversPickups({...booking,lineItems:lines});
}

export function verificationProposalSnapshot(booking: any) {
  if (!Array.isArray(booking?.lineItems) || !booking.lineItems.length) return null;
  const clock = (value: unknown) => value === undefined ? ["inherit"] : ["explicit", value];
  return JSON.stringify([booking.pickupTime ?? null, booking.returnTime ?? null, booking.lineItems.map((line: any) => [String(line.listingId ?? ""), line.start, line.end ?? null, line.qty ?? null, clock(line.pickupTime), clock(line.returnTime)])]);
}

export function proposedVerificationRenewalAllowed(booking: any, start: number, now = Date.now()) {
  if (!Number.isSafeInteger(start) || start % 86400000 !== 0 || !Array.isArray(booking?.lineItems) || !booking.lineItems.length) return false;
  const existing = verificationPickupInstants(booking), expiry = verificationValidUntil(booking);
  if (!existing || expiry == null || !existing.every(pickup => pickup > now)) return false;
  const first = Math.min(...booking.lineItems.map((line: any) => line.start));
  if (!Number.isSafeInteger(first)) return false;
  const shifted = booking.lineItems.map((line: any) => ({ ...line, start: line.start + start - first }));
  const proposed = verificationPickupInstants({ ...booking, lineItems: shifted });
  return !!proposed && proposed.some(pickup => pickup >= expiry) &&
    [...existing, ...proposed].every(pickup => pickup > now && pickup < now + 90 * 86400000);
}

export function verificationProposalStillValid(booking: any, now = Date.now()) {
  const proposal = booking?.verificationRenewalProposal;
  return PROPOSED_DATE_REVERIFICATION_READY && !!proposal && proposal.snapshot === verificationProposalSnapshot(booking) &&
    proposedVerificationRenewalAllowed(booking, proposal.start, now);
}
