export function recoveryBasketVersion(row: { _id: unknown; basketRevision?: number } | null | undefined) {
  return row ? JSON.stringify([String(row._id), row.basketRevision ?? 0]) : "none";
}

export function recoveryBasketSnapshot(lines: {listingId:unknown;start:number;end:number;pickupTime?:string;returnTime?:string;offerType?:string;qty:number}[]) {
  return JSON.stringify(lines.map(line=>[String(line.listingId),line.start,line.end,line.pickupTime??null,line.returnTime??null,line.qty,line.offerType??null]));
}
