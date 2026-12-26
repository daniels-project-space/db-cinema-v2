/** /gear grid card: only what GearCard, the catalogue filters and
 * AssemblyShowcase render. Drops knowledge copy, component-content evidence,
 * demand score and rental-content sources (checkedAt and excerpts), so syncs
 * that only touch those fields leave the subscribed result unchanged. */
type Card = {
  _id: string; slug: string; title: string; category: string; itemType: string | null; isPackage: boolean;
  specs: unknown; heroImage: string | null; imageSources: string[]; pricing: unknown; depositAmount: number;
  minimumRentalDays: number; marketingOnly: boolean; bookable: boolean; displayOnly: boolean;
  components: { inventoryUnitId: string; qty: number }[];
  inventoryFacts: { contents?: string[]; reviewRequired?: boolean; owned?: boolean | null } | null;
  rentalContents: { included?: string[] } | null;
};

export function gearGridCard<C extends Card>(card: C) {
  const { inventoryFacts: facts, rentalContents: contents } = card;
  return {
    _id: card._id,
    slug: card.slug,
    title: card.title,
    category: card.category,
    itemType: card.itemType,
    isPackage: card.isPackage,
    specs: card.specs as C["specs"],
    heroImage: card.heroImage,
    imageSources: card.imageSources,
    pricing: card.pricing as C["pricing"],
    depositAmount: card.depositAmount,
    minimumRentalDays: card.minimumRentalDays,
    marketingOnly: card.marketingOnly,
    bookable: card.bookable,
    displayOnly: card.displayOnly,
    components: card.components.map(({ inventoryUnitId, qty }) => ({ inventoryUnitId, qty })) as C["components"],
    inventoryFacts: facts ? { contents: facts.contents, reviewRequired: facts.reviewRequired, owned: facts.owned } : null,
    rentalContents: contents ? { included: contents.included } : null,
  };
}
