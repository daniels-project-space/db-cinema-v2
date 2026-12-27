/** Forgiving gear search for the live dropdown: aliases, digit-safe compact
 * matching ("2470" finds "24-70mm", "fx3" never finds "FX30"), one or two
 * typos on longer words, and set contents so kits match what they include. */
export type SearchableGear = {
  _id: string;
  slug: string;
  title: string;
  category?: string | null;
  inventoryFacts?: { contents?: string[] } | null;
  rentalContents?: { included?: string[] } | null;
};
export type GearMatchField = "title" | "category" | "contents";
export type GearSearchResult<T> = { item: T; score: number; matchedIn: GearMatchField };

type Field = { words: string[]; compact: string; weight: number };
type Entry<T> = { item: T; fields: Record<GearMatchField, Field> };
export type GearSearchIndex<T> = Entry<T>[];

/** Same model spelled several ways: both the query and listings fold to one token. */
const SYNONYMS: [RegExp, string][] = [
  [/\bblack\s*magic\b/g, "blackmagic"],
  [/\b(?:blackmagic\s+)?pocket\s+cinema(?:\s+camera)?\b|\bblackmagic\s+pocket\b/g, "bmpcc"],
  [/\ba7\s*s\s*(?:iii|3|mk\s*iii|mark\s*iii)\b/g, "a7s3"],
  [/\ba7\s*(?:iv|4|mk\s*iv)\b/g, "a7iv"],
  [/\bfx\s+(3|30|6|9)\b/g, "fx$1"],
  [/\bdzo\s*film\b|\bdzo\b/g, "dzofilm"],
  [/\bv\s*-?\s*mount\b/g, "vmount"],
  [/\bninja\s*v\b/g, "ninjav"],
];
/** Query-only fixes for misspellings too far from the brand for edit distance. */
const QUERY_TYPOS: [RegExp, string][] = [
  [/\b(?:aperture|apature|apeture|aputur|apurture)\b/g, "aputure"],
  [/\b(?:senheiser|sennhieser|senhieser|sennheisser|senheisser)\b/g, "sennheiser"],
  [/\b(?:bmcc|bmpc|bmpcc6k)\b/g, "bmpcc"],
];
const STOP = new Set("a an and the for with to of rent rental rentals hire kit please need want".split(" "));

export function foldGearText(value: string): string {
  let text = value.toLowerCase().replace(/ø/g, "o").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[–—]/g, "-");
  for (const [pattern, replacement] of SYNONYMS) text = text.replace(pattern, replacement);
  return text;
}
const words = (folded: string) => folded.split(/[^a-z0-9]+/).filter(Boolean);
const field = (texts: (string | null | undefined)[], weight: number): Field => {
  const list = words(foldGearText(texts.filter(Boolean).join(" ")));
  return { words: list, compact: list.join(""), weight };
};

export function buildGearSearchIndex<T extends SearchableGear>(items: readonly T[]): GearSearchIndex<T> {
  return items.map(item => ({
    item,
    fields: {
      title: field([item.title, item.slug.replace(/-/g, " ")], 1),
      category: field([item.category], 0.6),
      contents: field([...(item.inventoryFacts?.contents ?? []), ...(item.rentalContents?.included ?? [])], 0.5),
    },
  }));
}

export function gearQueryTokens(query: string): string[] {
  let text = foldGearText(query);
  for (const [pattern, replacement] of QUERY_TYPOS) text = text.replace(pattern, replacement);
  return words(text).filter(token => !STOP.has(token));
}

const isDigit = (c: string | undefined) => !!c && c >= "0" && c <= "9";
/** A digit at either end of the token must not run into more digits ("fx3" ≠ "fx30", "24" ≠ "240"). */
function digitSafe(text: string, at: number, token: string) {
  if (isDigit(token[token.length - 1]) && isDigit(text[at + token.length])) return false;
  if (isDigit(token[0]) && isDigit(text[at - 1])) return false;
  return true;
}
function compactHit(compact: string, token: string) {
  for (let at = compact.indexOf(token); at !== -1; at = compact.indexOf(token, at + 1)) if (digitSafe(compact, at, token)) return true;
  return false;
}
/** Optimal string alignment distance, stopping early once it exceeds max. */
export function editDistance(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2: number[] = [], prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) value = Math.min(value, prev2[j - 2] + 1);
      row.push(value);
      best = Math.min(best, value);
    }
    if (best > max) return max + 1;
    prev2 = prev; prev = row;
  }
  return prev[b.length];
}
function subsequence(token: string, word: string) {
  let i = 0;
  for (const letter of word) if (letter === token[i]) i++;
  return i === token.length;
}

/** Best strength of one query token against one field (0 = no match). */
function tokenScore(token: string, f: Field): number {
  let best = 0;
  const alpha = /^[a-z]+$/.test(token);
  const typos = token.length >= 8 ? 2 : 1;
  for (const word of f.words) {
    if (word === token) return 10;
    if (word.startsWith(token) && digitSafe(word, 0, token)) best = Math.max(best, 8);
    else if (alpha && token.length >= 4) {
      if (editDistance(token, word, typos) <= typos) best = Math.max(best, 5);
      else if (token.length >= 5 && word.length > token.length && editDistance(token, word.slice(0, token.length), 1) <= 1) best = Math.max(best, 4);
      else if (token.length >= 5 && token[0] === word[0] && token.length >= word.length * 0.7 && subsequence(token, word)) best = Math.max(best, 3);
    }
  }
  if (best < 7 && token.length >= 3 && compactHit(f.compact, token)) best = 7;
  return best;
}

export function searchGear<T extends SearchableGear>(index: GearSearchIndex<T>, query: string, limit = 8): GearSearchResult<T>[] {
  const tokens = gearQueryTokens(query);
  if (!tokens.length) return [];
  const results: GearSearchResult<T>[] = [];
  for (const entry of index) {
    let score = 0;
    let matchedAll = true;
    for (const token of tokens) {
      let tokenBest = 0;
      for (const name of ["title", "category", "contents"] as const) {
        const f = entry.fields[name];
        const value = tokenScore(token, f) * f.weight;
        tokenBest = Math.max(tokenBest, value);
      }
      if (!tokenBest) { matchedAll = false; break; }
      score += tokenBest;
    }
    if (!matchedAll) continue;
    if (entry.fields.title.compact.startsWith(tokens.join(""))) score += 2;
    const inTitle = tokens.every(t => tokenScore(t, entry.fields.title) > 0);
    const inCategory = tokens.every(t => tokenScore(t, entry.fields.title) > 0 || tokenScore(t, entry.fields.category) > 0);
    results.push({ item: entry.item, score, matchedIn: inTitle ? "title" : inCategory ? "category" : "contents" });
  }
  return results
    .sort((a, b) => b.score - a.score || a.item.title.length - b.item.title.length || a.item.slug.localeCompare(b.item.slug))
    .slice(0, Math.max(0, limit));
}

export function searchGearListings<T extends SearchableGear>(items: readonly T[], query: string, limit = 8): GearSearchResult<T>[] {
  return searchGear(buildGearSearchIndex(items), query, limit);
}
