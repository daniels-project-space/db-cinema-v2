export function hasRepeatedReplacementListing(items: readonly { listingId: unknown }[]): boolean {
  return new Set(items.map(item => String(item.listingId))).size !== items.length;
}
