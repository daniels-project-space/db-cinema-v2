import { displayListingTitle } from "./verifiedRentalCopy";

/**
 * Clean, human display titles for cards, carousels, basket lines and listing
 * headings.
 *
 * The raw catalogue title is never changed: search, SEO <title>, JSON-LD,
 * analytics and backend listing records keep using it. This only shapes what
 * a renter reads. Model, mount, focal length, aperture and variant markers
 * (f/2.8 vs f/4, GM, II, Pro, 6K…) are always kept.
 */

export type DisplayTitleParts = { title: string; detail: string | null };

const ACRONYMS = new Set(["ARRI", "BMPCC", "CFAST", "DZOFILM", "HDMI", "OLED", "RGBW", "RGBWW", "SMPTE"]);
const ACCESSORIES = /\s*(?:[+&]|\band\b|\bwith\b)\s*(?:all\s+|full\s+)?accessor(?:y|ies)\b/i;
const MARKETING = [
  /\b(?:in\s+)?london\s+(?:hire|rental|rent)\b/gi,
  /\b(?:hire|rental|rent)\s+(?:in\s+)?london\b/gi,
  /\bfor\s+(?:hire|rent)\b!?/gi,
  /\(\s*(?:like|similar to|compatible with)\b[^)]*\)/gi,
];
const TRAILING = /[\s,;:+&/|\\–—-]+$/;
const LEADING = /^[\s,;:+&/|\\–—-]+/;
const DANGLING = /\s+(?:and|or|for|with|to|of|the|in)$/i;

function tidy(value: string): string {
  let text = value.replace(/\s+/g, " ").trim();
  // An unclosed "(like …" fragment is a truncated marketplace tail.
  const open = text.lastIndexOf("(");
  if (open > 0 && text.indexOf(")", open) < 0) text = text.slice(0, open);
  // A short trailing "… like Ecoflow" comparison is search bait, not the item.
  text = text.replace(/\s+\blike\b(?:\s+[^\s,|()]+){1,4}$/i, "");
  text = text.replace(/\s+([,;:!?])/g, "$1").replace(/([,;:])(?=[^\s\d])/g, "$1 ");
  for (let previous = ""; previous !== text;) {
    previous = text;
    text = text.replace(TRAILING, "").replace(DANGLING, "").trim();
  }
  return text.replace(LEADING, "").replace(/\s+/g, " ").trim();
}

function dedupeWords(value: string): string {
  const out: string[] = [];
  for (const word of value.split(" ")) {
    const previous = out[out.length - 1];
    if (previous && previous.toLowerCase() === word.toLowerCase() && /[a-z]/i.test(word)) continue;
    out.push(word);
  }
  // "Aputure 300x II … aputure": a trailing repeat of the leading brand.
  if (out.length > 2 && /^[a-z]{3,}$/i.test(out[0]) && out[out.length - 1].toLowerCase() === out[0].toLowerCase()) out.pop();
  return out.join(" ");
}

/** "HOLLYLAND MARS 4K WIRELESS" → "Hollyland Mars 4K Wireless"; a lone "RED GEMINI" stays. */
function calmCaps(value: string): string {
  const shouting = (word: string) => /^[A-Z]{4,}$/.test(word) && !ACRONYMS.has(word);
  const words = value.split(" ");
  if (words.filter(shouting).length < 2) return value;
  return words.map((word) => (shouting(word) ? word[0] + word.slice(1).toLowerCase() : word)).join(" ");
}

/**
 * Typographic polish that keeps every number: "f2.8"/"F2.8" → "f/2.8" and
 * "24-70 mm" → "24–70mm". A bare "F6" stays (e.g. the Zoom F6 recorder).
 */
function typeset(value: string): string {
  return value
    .replace(/(^|[\s(])f(\d{1,2}(?:\.\d)?)(?=$|[,)]|\s(?!\.))/g, "$1f/$2")
    .replace(/(^|[\s(])F(\d\.\d)(?=$|[\s,)])/g, "$1f/$2")
    .replace(/\b(\d{1,3})\s?-\s?(\d{1,3})\s?mm\b/gi, "$1–$2mm");
}

function capLength(value: string, fallback: string): string {
  if (value.length <= 96) return value;
  const words = value.split(/\s+/);
  if (words.some((word) => word.length > 40)) return fallback;
  return `${words.slice(0, 10).join(" ")}…`;
}

export function displayTitleParts(raw: unknown, fallback = "Equipment listing"): DisplayTitleParts {
  const base = displayListingTitle(raw);
  if (typeof base !== "string" || !base.trim()) return { title: fallback, detail: null };
  // Text after a pipe is marketplace keyword copy; the listing's contents list,
  // not its title, is the source of truth for what is included.
  const primary = base.split(/\s*\|\s*/, 1)[0];
  const accessories = ACCESSORIES.test(base);
  let text = primary.replace(new RegExp(ACCESSORIES.source, "gi"), "");
  for (const pattern of MARKETING) text = text.replace(pattern, "");
  text = typeset(calmCaps(dedupeWords(tidy(text))));
  return { title: text ? capLength(text, fallback) : fallback, detail: accessories ? "Accessories included" : null };
}

/** Crisp primary name for compact surfaces (cards, carousels, basket lines). */
export function displayTitle(raw: unknown, fallback = "Equipment listing"): string {
  return displayTitleParts(raw, fallback).title;
}
