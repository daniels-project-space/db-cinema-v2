import { displayTitle } from "../../shared/displayTitle";

/**
 * Compact marketing cards use the catalogue's clean primary name. The original
 * catalogue title remains untouched for search, SEO and backend records.
 */
export function publicMarketingListingTitle(value: string, fallback = "Equipment listing"): string {
  return displayTitle(value, fallback);
}
