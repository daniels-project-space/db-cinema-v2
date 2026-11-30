type SavedLine = { listingId: string; deposit?: number };
type PublicListing = { _id: string; bookable?: boolean; depositAmount?: number };

function validValue(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && Number.isSafeInteger(Math.round(value * 100));
}

export function refreshMissingCartValue<T extends SavedLine>(item: T, listing: PublicListing | undefined): T {
  if (validValue(item.deposit) || !listing || String(listing._id) !== item.listingId || listing.bookable !== true || !validValue(listing.depositAmount)) return item;
  return { ...item, deposit: listing.depositAmount };
}
