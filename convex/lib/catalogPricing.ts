import { quote } from "./pricing";
import { weekendDays } from "../../shared/membership";
import { assertMinimumRentalDays, rentalPricingDays } from "../../shared/rentalDuration";
import { isMarketingOnly } from "./marketingInventory";
import { deriveItemType } from "./taxonomy";
import { CHECKOUT_ACCESSORY_OFFER } from "../../shared/checkoutAccessoryOffer";
import { accessoryReviewReadBudget, reviewedAccessoryOnly } from "./checkoutAccessoryReview";

export async function repriceRentalLines(ctx: any, items: { listingId: any; start: number; end: number; pickupTime?: string; returnTime?: string; offerType?: string }[]) {
  const listings = await Promise.all(items.map(item => ctx.db.get(item.listingId)));
  const budget = accessoryReviewReadBudget();
  const accessoryChecks: boolean[] = [];
  for (let index = 0; index < items.length; index++) {
    accessoryChecks[index] = items[index].offerType === CHECKOUT_ACCESSORY_OFFER
      ? await reviewedAccessoryOnly(ctx, listings[index], budget) : false;
  }
  return items.map((item, index) => {
    const listing: any = listings[index];
    if (!listing || !listing.active) return null;
    const marketingOnly = isMarketingOnly(listing);
    const displayOnly = !!listing.suppressed && !marketingOnly;
    if (listing.stockMappingStatus === "not_owned") {
      // A reviewed missing-original replacement still needs its catalogue base price.
      const canPriceReviewedReplacement = listing.componentReplacementEvidence?.checkoutAvailable === false &&
        listing.componentReplacementEvidence.reviewedSubstitutions?.some((rule: { declaredMissingOriginal?: unknown }) => !!rule.declaredMissingOriginal);
      if (!canPriceReviewedReplacement) return null;
    }
    const days = rentalPricingDays(item.start, item.end, item.pickupTime, item.returnTime);
    if (!marketingOnly && !displayOnly) assertMinimumRentalDays(days, listing.minimumRentalDays, listing.title);
    const priced = marketingOnly || displayOnly ? null : quote(listing.pricing, days);
    return { title: listing.title, total: priced?.total ?? 0, deposit: listing.depositAmount ?? 0, dailyRate: priced ? quote(listing.pricing, 1).perDay : 0,
      weekendSaving: priced && weekendDays(item.start, item.end) ? Math.max(0, priced.total - quote(listing.pricing, days - 1).total) : 0,
      itemType: listing.itemType ?? deriveItemType(listing.title), catalogItemType: listing.itemType ?? null, sizeScore: listing.sizeScore ?? 2, weightKg: listing.weightKg ?? 1, category: listing.category, specs: listing.specs ?? null,
      components: listing.components ?? [], inventoryFacts: listing.inventoryFacts ?? null, rentalContents: listing.rentalContents ?? null,
      verifiedComponentContents: listing.verifiedComponentContents ?? [], marketingOnly, displayOnly, stockMappingStatus: listing.stockMappingStatus,
      accessoryOnlyVerified: accessoryChecks[index] };
  });
}
