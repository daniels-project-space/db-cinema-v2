/** Explicit marketing-only models from rental-manager's pricing-catalog.ts and
 * marketing-redirects.ts; verified against RMv2 items:listActive 2026-10-06.
 * hygglo_products.isMarketingOnly also marks owned kits, so cannot be used here.
 * Owner inventory decisions (26 Dec 2026): DB Cinema owns the 5-lens DZOFilm
 * Vespid set (16/25/50/75/125mm); the 100mm single is retired. The "70-200 f4 G"
 * listing stays marketing-only (the owned lens is the 70-200 f/2.8 GM). A Manager
 * marketing tag still wins over these automatic rules (isMarketingOnly).
 * Storefront selection is deliberately independent of checkout eligibility.
 */
import { displayListingTitle } from "../../shared/verifiedRentalCopy";
import { deriveItemType } from "./taxonomy";
const redirects: { match: RegExp; types: string[]; alternative: RegExp }[] = [
  { match: /\bx100\s*vi\b/i, types: ["camera-body", "accessory"], alternative: /\ba7[ -]?(v|5)\b/i },
  { match: /\bmackie\s*thump\s*go\b/i, types: ["speaker"], alternative: /\b(jbl|speaker)\b/i },
  { match: /\b(aputure\s*mc\s*pro|aputure\s*light\s*dome)\b/i, types: ["light"], alternative: /\b(tube|softbox)\b/i },
  { match: /\b7artisans\s*7[.,]5\s*mm\b|\bcanon\s*8[ -]?15.*fisheye/i, types: ["lens"], alternative: /\b11\s*mm\b/i },
  { match: /\bfx[ -]?6\b/i, types: ["camera-body"], alternative: /\bfx[ -]?3\b/i },
  { match: /\ba7s[ -]?(iii|3)\b/i, types: ["camera-body"], alternative: /\ba7[ -]?(v|5)\b/i },
  { match: /\bcan+on\s*(r5|c70)\b/i, types: ["camera-body"], alternative: /\b(fx[ -]?3|a7[ -]?(v|5))\b/i },
  { match: /\bkomodo\b|\bpyxis\b/i, types: ["camera-body"], alternative: /\b(bmpcc|blackmagic|pocket cinema).*6k/i },
  { match: /\bronin\s*4d\b/i, types: ["camera-body", "gimbal"], alternative: /\bfx[ -]?3\b/i },
  { match: /\bsony\s*a1\b|\bpanasonic\s*s5\s*(ii|2)\b/i, types: ["camera-body"], alternative: /\ba7[ -]?(v|5)\b/i },
  { match: /\b(venice|alexa|amira|fx[ -]?30|a7[ -]?(iv|4)|a7r\w*|x100\s*vi|bmpcc\s*4k|bmpcc4k)\b/i, types: ["camera-body"], alternative: /\bfx[ -]?3\b|\b(bmpcc|blackmagic).*6k/i },
  { match: /\b(air\s*3|inspire\s*3|mavic\s*4)\b/i, types: ["drone"], alternative: /\bmavic\s*3\s*pro\b/i },
  { match: /\b(aputure\b.{0,80}\b(?:600\s*[dxc]|300\s*[dx])|amaran\s*300c|(?:nanlite\s*)?(?:forza\s*)60c)\b/i, types: ["light"], alternative: /\bnanlite.*(forza\s*300|500b)\b/i },
  { match: /\b(rs[ -]?4\s*pro|tilta\s*float)\b/i, types: ["gimbal", "accessory"], alternative: /\brs[ -]?3\s*pro\b/i },
  { match: /\bsennheiser\s*ew\s*500\b|\brode\s*wireless\s*go\s*(ii|2)\b/i, types: ["wireless-mic"], alternative: /\brode.*(wireless|mic).*pro\b/i },
  { match: /\bntg[ -]?5\b/i, types: ["boom-mic"], alternative: /\bsennheiser\b/i },
  { match: /\bsigma\s*(?:art\s*)?24[ -]?70(?:\s*mm)?\b/i, types: ["lens"], alternative: /\bsony\b.*24[ -]?70/i },
  { match: /\b135\s*mm.*f\s*1[.,]8\b/i, types: ["lens"], alternative: /\b90\s*mm\b/i },
  { match: /\b50\s*mm.*f\s*1[.,]2\b|\b35\s*mm.*f\s*1[.,]4\b/i, types: ["lens"], alternative: /24[ -]?70/i },
  { match: /\b14\s*mm.*f\s*1[.,]8\b|\bsigma\s*14[ -]?24(?:\s*mm)?\b|\bsony\b.*12[ -]?24/i, types: ["lens"], alternative: /16[ -]?35/i },
  { match: /\b(great\s*joy|zeiss\s*prime)\b/i, types: ["lens"], alternative: /\b(blazar|remus)\b/i },
  { match: /\bcanon\s*rf\s*24[ -]?70/i, types: ["lens"], alternative: /\bcanon\s*ef\s*24[ -]?105/i },
  { match: /\bsmallhd\s*cine\s*7\b/i, types: ["monitor"], alternative: /\batomos\s*ninja\b/i },
  { match: /\bxdj[ -]?rx2\b/i, types: ["dj-deck"], alternative: /\brx3\b/i },
  // Imported lens titles often derive as "camera-body"; anchor on the primary product.
  { match: /^(?:dzo\s*film\s*|dzofilm\s*|dzo\s*)*vespid\s*(?:prime\s*)?100\s*mm\b/i, types: ["lens", "camera-body"], alternative: /\bvespid\b.*\b(?:5|five|set|kit)\b/i },
  { match: /^(?:sony\s*)?(?:fe\s*)?70\s*-?\s*200\s*(?:mm)?\b(?:(?!\bgm\b|g\s*master|2[.,]8).){0,40}\bf\s*\/?\s*4(?![.,]\d)/i, types: ["lens", "camera-body"], alternative: /\b70\s*-?\s*200\b.*\b(?:gm|g\s*master)\b/i },
];
export function marketingRedirect(listing: { title: string; itemType?: string | null }) {
  if (!listing.title) return undefined;
  // Search tags are discovery aliases. Classify the advertised equipment.
  const advertisedTitle = displayListingTitle(listing.title);
  const type = listing.itemType ?? deriveItemType(advertisedTitle);
  const title = advertisedTitle.replace(/[–—−]/g, "-");
  // The live FX3 listing includes "A7SIII" later in its SEO title. Ignore that
  // alias when FX3 is the primary model, while still honoring other explicit
  // marketing-only models elsewhere in the title.
  const primaryFx3 = type === "camera-body" && /^\s*(?:\d+\s*[x×]\s*)?(?:sony\s+)?fx[ -]?3\b/i.test(title);
  const marketingTitle = primaryFx3 ? title.replace(/\ba7s[ -]?(?:iii|3)\b/ig, "") : title;
  // Owned Nanlite kits use competitor names in SEO comparison text. Their
  // advertised primary model, rather than a comparison, owns classification.
  if (type === "light" && /^(?:\d+\s*[x×]\s*)?nanlite\s*(?:forza\s*300\b|500\b|500b\b|pavotube\b)/i.test(title)) return undefined;
  const advertised = marketingTitle.split(/\b(?:like|similar to|equivalent to|compatible with|same sensor as|same as)\b/i)[0];
  return redirects.find(r => r.types.includes(type) && r.match.test(advertised));
}
type MarketingListing = { title: string; itemType?: string | null; marketingOnly?: boolean; marketingOnlySource?: "auto" | "admin" | "rental_manager"; marketingOnlyMode?: "automatic" | "manual"; marketingOnlyUpdatedAt?: number };
export function isMarketingOnly(listing: MarketingListing) {
  if (listing.marketingOnlySource === "admin" || listing.marketingOnlySource === "rental_manager") return !!listing.marketingOnly;
  return !!listing.marketingOnly || !!marketingRedirect(listing);
}
export function conflictsWithCurrentManagerTag(existing: MarketingListing, incoming: { marketingOnly: boolean; marketingOnlyMode: "automatic" | "manual"; marketingOnlyUpdatedAt: number }) {
  if (existing.marketingOnlySource !== "rental_manager") return false;
  const savedAt = existing.marketingOnlyUpdatedAt ?? 0;
  return savedAt > incoming.marketingOnlyUpdatedAt ||
    savedAt === incoming.marketingOnlyUpdatedAt &&
    (existing.marketingOnlyMode === "manual" || incoming.marketingOnlyMode === "manual") &&
    (existing.marketingOnly !== incoming.marketingOnly || existing.marketingOnlyMode !== incoming.marketingOnlyMode);
}
/** Catalog imports classify new models without overwriting an owner's choice. */
export function automaticMarketingFields(listing: MarketingListing, existing?: MarketingListing | null) {
  if (listing.marketingOnlySource === "rental_manager" && typeof listing.marketingOnly === "boolean") {
    const incomingAt = listing.marketingOnlyUpdatedAt ?? 0;
    if (existing && listing.marketingOnlyMode && conflictsWithCurrentManagerTag(existing, {
      marketingOnly: listing.marketingOnly, marketingOnlyMode: listing.marketingOnlyMode, marketingOnlyUpdatedAt: incomingAt,
    })) return {};
    if (existing?.marketingOnlySource === "rental_manager" &&
        existing.marketingOnly === listing.marketingOnly &&
        existing.marketingOnlyMode === listing.marketingOnlyMode &&
        existing.marketingOnlyUpdatedAt === listing.marketingOnlyUpdatedAt) return {};
    return {
      marketingOnly: listing.marketingOnly,
      marketingOnlyMode: listing.marketingOnlyMode,
      marketingOnlySource: "rental_manager" as const,
      marketingOnlyUpdatedAt: incomingAt,
    };
  }
  if (existing?.marketingOnlySource === "admin" || existing?.marketingOnlySource === "rental_manager") return {};
  const marketingOnly = !!marketingRedirect(listing);
  if (existing?.marketingOnlySource === "auto" && existing.marketingOnly === marketingOnly) return {};
  return { marketingOnly, marketingOnlySource: "auto" as const, marketingOnlyUpdatedAt: Math.max(Date.now(), (existing?.marketingOnlyUpdatedAt ?? 0) + 1) };
}
export function rentalUnavailable(listing: MarketingListing & { active?: boolean; suppressed?: boolean; stockMappingStatus?: string }) {
  return !listing.active || !!listing.suppressed || isMarketingOnly(listing) ||
    (listing.stockMappingStatus !== undefined && listing.stockMappingStatus !== "complete");
}
