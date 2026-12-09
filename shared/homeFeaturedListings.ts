type ListingDescriptor = {
  title: string;
  category?: string | null;
  itemType?: string | null;
  hyggloProductId?: number;
};

// Exact public product identities. Keep the display names short without
// changing the catalogue's canonical title, slug, or terms.
export const CAMERA_HIRE_SPOTLIGHT = [
  { productId: 947433, name: "Sony VENICE 6K", category: "Cameras", label: "Cinema camera" },
  { productId: 1029181, name: "Atlas Orion Anamorphic Set", category: "Lenses", label: "Anamorphic lenses" },
  { productId: 1029213, name: "RED KOMODO-X 6K", category: "Cameras", label: "Cinema camera" },
] as const;

export type CameraHireSpotlightItem = {
  name: string;
  label: string;
  slug: string;
  photo: string;
  bookable: boolean;
};

const isCamera = (listing: ListingDescriptor) =>
  listing.itemType === "camera-body" || listing.category === "Cameras" ||
  (listing.category === "Packages" && /camera|body|set|kit|komodo|venice|v-?raptor/i.test(listing.title));

const spotlightGroups = [
  { productId: CAMERA_HIRE_SPOTLIGHT[0].productId, matches: (listing: ListingDescriptor) => /\bvenice\b/i.test(listing.title) && isCamera(listing), limit: 2 },
  { productId: CAMERA_HIRE_SPOTLIGHT[1].productId, matches: (listing: ListingDescriptor) => /\batlas\b/i.test(listing.title) && /\borion\b/i.test(listing.title) && (listing.itemType === "lens" || listing.category === "Lenses" || (listing.itemType !== "camera-body" && listing.category === "Packages" && /\blens(?:es)?\b/i.test(listing.title))), limit: 2 },
  { productId: CAMERA_HIRE_SPOTLIGHT[2].productId, matches: (listing: ListingDescriptor) => /\bred\b/i.test(listing.title) && isCamera(listing), limit: 2 },
] as const;

export function selectHomeFeaturedListings<T extends ListingDescriptor>(rankedListings: T[], limit: number): T[] {
  const maximum = Math.max(0, Math.trunc(limit));
  if (maximum === 0) return [];

  const pinned = new Map<number, T>();
  const ambiguous = new Set<number>();
  const curatedProductIds = new Set<number>(spotlightGroups.map(group => group.productId));
  for (const listing of rankedListings) {
    const productId = listing.hyggloProductId;
    if (productId === undefined || !curatedProductIds.has(productId)) continue;
    if (pinned.has(productId)) ambiguous.add(productId);
    pinned.set(productId, listing);
  }

  const eligible = rankedListings.filter(listing => listing.hyggloProductId === undefined || !ambiguous.has(listing.hyggloProductId));
  const selected = new Set<T>();
  const candidates = spotlightGroups.map(group => {
    const exact = ambiguous.has(group.productId) ? undefined : pinned.get(group.productId);
    const matches = eligible.filter(listing => listing !== exact && group.matches(listing));
    return (exact ? [exact, ...matches] : matches).slice(0, group.limit);
  });
  const maximumRounds = Math.max(0, ...candidates.map(group => group.length));
  for (let round = 0; round < maximumRounds && selected.size < maximum; round++) {
    for (const group of candidates) {
      const listing = group[round];
      if (listing && selected.size < maximum) selected.add(listing);
    }
  }
  for (const listing of eligible) {
    if (selected.size >= maximum) break;
    selected.add(listing);
  }
  return [...selected];
}
