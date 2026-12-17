import { displayListingTitle } from "../../shared/verifiedRentalCopy";

/**
 * Compact marketing cards use the catalogue's primary name, not keyword text
 * appended after a pipe. The original catalogue title remains untouched for
 * search and the listing detail page, where the complete kit name is visible.
 */
export function publicMarketingListingTitle(value: string, fallback = "Equipment listing"): string {
  const cleaned = displayListingTitle(value);
  if (typeof cleaned !== "string") return fallback;
  const primaryName = cleaned.split(/\s*\|\s*/, 1)[0].trim();
  if (!primaryName) return fallback;

  // Catalogue imports sometimes contain malformed, unbroken text. Keep normal
  // model names intact, but never let a corrupt token dominate a public card.
  if (primaryName.length > 96) {
    const words = primaryName.split(/\s+/);
    if (words.some((word) => word.length > 40)) return fallback;
    return `${words.slice(0, 10).join(" ")}…`;
  }

  return primaryName;
}
