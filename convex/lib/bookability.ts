import { isMarketingOnly, rentalUnavailable } from "./marketingInventory";

export const isPubliclyBookable = (listing: any): listing is {components: any[]; [key:string]: any} =>
  !!listing && !rentalUnavailable(listing) && Array.isArray(listing.components) && listing.components.length > 0 &&
  listing.components.every((component: any) => !!component && typeof component.inventoryUnitId === "string" && component.inventoryUnitId.length > 0 && Number.isSafeInteger(component.qty) && component.qty > 0);

export function hasUnknownBasketInventory(listing: any): boolean {
  if (!listing) return true;
  if (!listing.active || listing.suppressed || isMarketingOnly(listing) || listing.stockMappingStatus === "not_owned") return false;
  return listing.stockMappingStatus === "incomplete" || !isPubliclyBookable(listing);
}
