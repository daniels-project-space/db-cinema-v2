import { equipmentModelTokens } from "../../shared/equipmentIdentity";

const categories: Array<[RegExp, string]> = [
  [/\b(?:camera|cameras|camera body|bodies)\b/i, "Cameras"],
  [/\b(?:lens|lenses|glass)\b/i, "Lenses"],
  [/\b(?:light|lights|lighting)\b/i, "Lighting"],
  [/\b(?:microphone|microphones|mic|mics|audio)\b/i, "Audio"],
  [/\b(?:drone|drones)\b/i, "Drones"],
  [/\b(?:gimbal|gimbals|stabiliser|stabilizer)\b/i, "Stabilizers"],
  [/\b(?:tripod|tripods|grip)\b/i, "Grip"],
  [/\b(?:battery|batteries|charger)\b/i, "Power"],
  [/\b(?:monitor|monitors)\b/i, "Monitors"],
];
const modelWord = /\b(?:fx[\s-]?3|fx[\s-]?6|a7\s?s?\s?(?:iii|iv|v|3|4|5)|bmpcc\s?6k|komodo|pyxis|ronin|rs\s?[34]|pavotube)\b/i;
const brandWord = /\b(?:nanlite|aputure|amaran|blackmagic|canon|sony|sigma|dji|rode)\b/i;
const ask = /\b(?:available|availability|stock|hire|rent|renting|rental|book|booking|price|pricing|cost|rate|recommend|suggest|options|range|catalogue|catalog|equipment|gear|what|which|how much|looking for|do you (?:have|carry)|have you got|replace|swap)\b/i;
const alternativeFollowUp = /^(?:and|or)\b.*\?\s*$|^(?:how about|what about)\b|\b(?:instead|rather)\s*\??\s*$/i;

export function catalogueRequestNeedsSelection(messages: string[], intent: { category?: string; search?: string }): boolean {
  if (intent.category && !intent.search) return true;
  const text = messages.join(" ");
  const mentionedCategories = new Set(categories.filter(([pattern]) => pattern.test(text)).map(([, category]) => category));
  const mentionedModels = new Set(equipmentModelTokens(text));
  return mentionedCategories.size > 1 || mentionedModels.size > 1;
}

export function gafferCatalogIntent(message: string): { category?: string; search?: string } | null {
  const text = message.trim().slice(0, 1200);
  const historicalRentalPrice = /\b(?:did|was|were|paid|charged)\b/i.test(text) && /\b(?:my|our)\b/i.test(text) && /\b(?:pay|paid|charged|cost|price|total)\b/i.test(text) && !/\b(?:compare|current|now|today|instead|new|another|additional|difference)\b/i.test(text);
  if (historicalRentalPrice) return null;
  const replacement = text.match(/\b(?:replace|swap)\s+(?:the\s+)?(?:sony\s+)?(?:fx[\s-]?[36]|a7\s?s?\s?(?:iii|iv|v|3|4|5)|bmpcc\s?6k|komodo|pyxis|ronin|rs\s?[34]|pavotube)\s+(?:with|for)\s+/i);
  const replacementStart = replacement ? (replacement.index ?? 0) + replacement[0].length : null;
  const model = replacementStart === null
    ? text.match(modelWord)
    : [...text.matchAll(new RegExp(modelWord.source, "ig"))].find(candidate => (candidate.index ?? 0) >= replacementStart && /^(?:(?:the|a|an)\s+)?(?:sony\s+)?$/i.test(text.slice(replacementStart, candidate.index))) ?? null;
  if (replacement && !model) return null;
  const conciseModelFollowUp = model && /^(?:and|or)\s+(?:(?:the|a|an)\s+)?(?:(?:nanlite|aputure|amaran|blackmagic|canon|sony|sigma|dji|rode)\s+)?$/i.test(text.slice(0, model.index)) && /^(?:\s+(?:camera|body|kit|please))?\s*[.!]?$/i.test(text.slice((model.index ?? 0) + model[0].length));
  const conciseInsteadFollowUp = model && /^(?:(?:the|a|an)\s+)?(?:sony\s+)?$/i.test(text.slice(0, model.index)) && /^\s+instead\s+of\b/i.test(text.slice((model.index ?? 0) + model[0].length));
  const categoryMatches = categories.flatMap(([pattern, category]) => {
    const match = text.match(pattern);
    return match ? [{ match, category }] : [];
  }).sort((first, second) => (first.match.index ?? 0) - (second.match.index ?? 0));
  const firstCategory = categoryMatches[0];
  const secondCategory = categoryMatches[1];
  const requestedCategory = firstCategory?.category === "Cameras" && secondCategory?.category === "Lenses"
    && /^\s*$/.test(text.slice((firstCategory.match.index ?? 0) + firstCategory.match[0].length, secondCategory.match.index))
    ? secondCategory : firstCategory;
  const categoryMatch = requestedCategory?.match;
  const conciseCategoryFollowUp = categoryMatch && /^(?:and|or)\s+(?:(?:the|a|an|some)\s+)?$/i.test(text.slice(0, categoryMatch.index)) && /^(?:\s+please)?\s*[.!]?$/i.test(text.slice((categoryMatch.index ?? 0) + categoryMatch[0].length));
  if (!ask.test(text) && !alternativeFollowUp.test(text) && !conciseModelFollowUp && !conciseInsteadFollowUp && !conciseCategoryFollowUp) return null;
  const category = requestedCategory?.category;
  const redCamera = category === "Cameras" && /\bred\b/i.test(text) ? "red" : undefined;
  const redLens = category === "Lenses" && /\bred\s+(?:lens|lenses)\b/i.test(text) ? "red" : undefined;
  const isCompatibilityContext = (word: RegExpMatchArray | null) => category && word && (word.index ?? 0) > (categoryMatch?.index ?? 0)
    && /\b(?:for|with|fits?|compatible with|works? with)\s+(?:(?:my|the|a|an|our)\s+)?(?:(?:nanlite|aputure|amaran|blackmagic|canon|sony|sigma|dji|rode|red)\s+)?$/i.test(text.slice(0, word.index));
  const brand = text.match(brandWord);
  const productWord = model && !isCompatibilityContext(model) ? model : brand && !isCompatibilityContext(brand) ? brand : null;
  const search = (productWord?.[0] ?? redCamera ?? redLens)?.replace(/[\s-]+/g, "").toLowerCase();
  if (!category && !search) return null;
  return { ...(category ? { category } : {}), ...(search ? { search } : {}) };
}
