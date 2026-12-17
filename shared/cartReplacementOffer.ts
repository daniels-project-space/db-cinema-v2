type ReplacementOffer = {
  listingId: string;
  title: string;
  total: number;
  originalTotal?: number;
  priceDeltaPence?: number;
  days: number;
  included?: string[];
  verifiedComponentContents?: string[];
};

export function sameVisibleReplacementOffers(shown: ReplacementOffer[] | undefined, current: ReplacementOffer[] | undefined): boolean {
  if (!shown || !current) return false;
  const visible = (offers: ReplacementOffer[]) => offers.map(offer => ({
    listingId: offer.listingId,
    title: offer.title,
    total: offer.total,
    originalTotal: offer.originalTotal ?? null,
    priceDeltaPence: offer.priceDeltaPence ?? null,
    days: offer.days,
    included: offer.included ?? [],
    verifiedComponentContents: offer.verifiedComponentContents ?? [],
  }));
  return JSON.stringify(visible(shown)) === JSON.stringify(visible(current));
}
