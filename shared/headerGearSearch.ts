import { quote, type Pricing } from "./rentalPricing";

/** A public catalogue card as returned by catalog.listListings. */
export type SearchableListing = {
  _id: string;
  slug: string;
  title: string;
  category: string;
  pricing: Pricing;
  depositAmount?: number;
  minimumRentalDays?: number;
  heroImage?: string | null;
  imageSources?: string[];
  marketingOnly?: boolean | null;
  bookable?: boolean;
  displayOnly?: boolean | null;
  inventoryFacts?: { contents?: string[] } | null;
  rentalContents?: { included?: string[] } | null;
};

export type HeaderSearchHit<T extends SearchableListing> = {
  listing: T;
  /** "set" when at least one search word was only found among the set's contents. */
  via: "title" | "set";
  setItem: string | null;
  score: number;
};

/** The basket window a quick-add joins: an existing line's dates and priced day count. */
export type QuickAddWindow = { start: string; end: string; days: number; pickupTime?: string; returnTime?: string };

const STOP_WORDS = new Set(["a", "an", "and", "the", "for", "with", "hire", "rent", "rental", "rentals", "london", "kit", "in", "to", "of"]);

const fold = (value: string) => value
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/[øØ]/g, "o")
  .toLowerCase()
  .replace(/(\d)\s+mm\b/g, "$1mm");

export const searchWords = (value: string) => fold(value).split(/[^a-z0-9]+/).filter(Boolean);
const compact = (value: string) => searchWords(value).join("");

function withinOneEdit(a: string, b: string) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else if (a[i + 1] === b[j] && a[i] === b[j + 1]) { i += 2; j += 2; }
    else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/** 2 = exact word or prefix, 1 = one typo away, 0 = no match. */
function tokenMatch(token: string, words: string[]) {
  if (words.some(word => word.startsWith(token))) return 2;
  if (token.length >= 4 && words.some(word => withinOneEdit(token, word) || withinOneEdit(token, word.slice(0, token.length)))) return 1;
  return 0;
}

const setContents = (listing: SearchableListing) =>
  [...new Set([...(listing.inventoryFacts?.contents ?? []), ...(listing.rentalContents?.included ?? [])].map(item => item.trim()).filter(Boolean))];

/**
 * Forgiving, set-aware header search: every query word must match the title,
 * or the title plus one item inside the set's contents. Typos of one letter are
 * tolerated on words of 4+ characters, and "fx 3" still finds "FX3".
 */
export function headerGearSearch<T extends SearchableListing>(query: string, listings: readonly T[], options: { category?: string; limit?: number } = {}): HeaderSearchHit<T>[] {
  const tokens = searchWords(query).filter(token => !STOP_WORDS.has(token));
  const joined = tokens.join("");
  if (!tokens.length) return [];
  const hits: HeaderSearchHit<T>[] = [];
  for (const listing of listings) {
    if (options.category && options.category !== "All" && listing.category !== options.category) continue;
    const titleWords = searchWords(listing.title);
    const titleScores = tokens.map(token => tokenMatch(token, titleWords));
    const compactTitle = joined.length >= 3 && compact(listing.title).includes(joined);
    if (compactTitle || titleScores.every(Boolean)) {
      const exact = compactTitle ? tokens.length * 2 : titleScores.reduce((n: number, s) => n + s, 0);
      hits.push({ listing, via: "title", setItem: null, score: 100 + exact * 5 + (titleWords[0]?.startsWith(tokens[0]) ? 10 : 0) });
      continue;
    }
    for (const item of setContents(listing)) {
      const itemWords = searchWords(item);
      const itemScores = tokens.map(token => tokenMatch(token, itemWords));
      if (!tokens.every((_, i) => titleScores[i] || itemScores[i])) continue;
      if (!itemScores.some((score, i) => score && !titleScores[i])) continue;
      const exact = tokens.reduce((n, _, i) => n + Math.max(titleScores[i], itemScores[i]), 0);
      hits.push({ listing, via: "set", setItem: item, score: 50 + exact * 5 });
      break;
    }
  }
  return hits
    .sort((a, b) => b.score - a.score || Number(canQuickAdd(b.listing)) - Number(canQuickAdd(a.listing)) || a.listing.title.localeCompare(b.listing.title))
    .slice(0, options.limit ?? 8);
}

export const canQuickAdd = (listing: SearchableListing) =>
  listing.bookable !== false && !listing.marketingOnly && !listing.displayOnly;

/** The basket line a 1-tap add creates, or null when the renter must open the listing to choose dates. */
export function quickAddLine(listing: SearchableListing, window: QuickAddWindow | null) {
  if (!window || !canQuickAdd(listing) || window.days < (listing.minimumRentalDays ?? 1)) return null;
  const priced = quote(listing.pricing, window.days);
  return {
    listingId: listing._id,
    slug: listing.slug,
    title: listing.title,
    heroImage: listing.heroImage ?? null,
    imageSources: listing.imageSources,
    start: window.start,
    end: window.end,
    ...(window.pickupTime ? { pickupTime: window.pickupTime } : {}),
    ...(window.returnTime ? { returnTime: window.returnTime } : {}),
    days: window.days,
    perDay: Math.round(priced.total / window.days * 100) / 100,
    total: priced.total,
    deposit: listing.depositAmount ?? 0,
    minimumRentalDays: listing.minimumRentalDays ?? 1,
    marketingOnly: false,
  };
}
