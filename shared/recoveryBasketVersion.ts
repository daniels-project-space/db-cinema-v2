export function recoveryBasketVersion(row: { _id: unknown; basketRevision?: number } | null | undefined) {
  return row ? JSON.stringify([String(row._id), row.basketRevision ?? 0]) : "none";
}

export function recoveryBasketSnapshot(lines: {listingId:unknown;start:number;end:number;pickupTime?:string;returnTime?:string;offerType?:string;qty:number}[]) {
  return JSON.stringify(lines.map(line=>[String(line.listingId),line.start,line.end,line.pickupTime??null,line.returnTime??null,line.qty,line.offerType??null]));
}

export async function recoveryBasketFingerprint(lines: Parameters<typeof recoveryBasketSnapshot>[0]) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(recoveryBasketSnapshot(lines)));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}
