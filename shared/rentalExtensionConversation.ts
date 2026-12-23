import { equipmentModelTokens, normalizeEquipmentName } from "./equipmentIdentity";
import { isAllowedReturnTime } from "./rentalWindow";

const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
  eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
  fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  twentyone: 21, twentytwo: 22, twentythree: 23, twentyfour: 24, twentyfive: 25,
  twentysix: 26, twentyseven: 27, twentyeight: 28, twentynine: 29, thirty: 30,
};

export type RentalExtensionIntent = {
  requested: boolean;
  extraDays: number | null;
};

function numberValue(value: string): number | null {
  const normalized = value.toLowerCase().replace(/[ -]/g, "");
  if (/^\d{1,3}$/.test(normalized)) return Number(normalized);
  return NUMBER_WORDS[normalized] ?? null;
}

function hasFractionalDuration(text: string): boolean {
  return /\b\d+\s*(?:[.,]\s*\d+|\/\s*\d+)\s*(?:(?:more|extra|additional)\s+)?(?:days?|nights?|weeks?)\b|\b(?:days?|nights?|weeks?)\s+and\s+(?:a\s+)?(?:half|quarter)\b|\b(?:half|quarter)\s+(?:(?:a|an|of\s+a)\s+)?(?:days?|nights?|weeks?)\b|\b(?:and\s+)?(?:a\s+)?(?:half|quarter)\s+(?:more\s+|extra\s+|additional\s+)?(?:days?|nights?|weeks?)\b/i.test(text);
}

function hasSubdayDuration(text: string): boolean {
  return /\b(?:hours?|hrs?|minutes?|mins?)\b/i.test(text);
}

function hasNegativeDuration(text: string): boolean {
  return /(?:-\s*\d+|\b(?:minus|negative)\s+(?:\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty(?:[ -]\w+)?|thirty))\s*(?:(?:more|extra|additional)\s+)?(?:days?|nights?|weeks?)\b/i.test(text);
}

function hasUncertainDuration(text: string): boolean {
  const count = "(?:\\d{1,3}|a|an|another|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty(?:[ -](?:one|two|three|four|five|six|seven|eight|nine))?|thirty)";
  const unit = "(?:days?|nights?|weeks?)";
  return new RegExp(`\\b${count}\\s+(?:to|or)\\s+${count}\\s*${unit}\\b|\\b\\d{1,3}\\s*[-–—]\\s*\\d{1,3}\\s*${unit}\\b|\\b(?:about|around|approximately|roughly|up to|at least|over|more than|less than)\\s+${count}\\s*${unit}\\b|\\b${count}\\s*${unit}\\s+(?:or more|or less)\\b`, "i").test(text);
}

function extensionDurations(text: string): number[] {
  const normalized = String(text ?? "").toLowerCase().replace(/[’']/g, "'");
  if (hasFractionalDuration(normalized) || hasSubdayDuration(normalized) || hasNegativeDuration(normalized)) return [];
  const matches = [...normalized.matchAll(
    /\b(a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty(?:[ -]one|[ -]two|[ -]three|[ -]four|[ -]five|[ -]six|[ -]seven|[ -]eight|[ -]nine)?|thirty|\d{1,3})\s*(?:(?:more|extra|additional)\s+)?(days?|nights?|weeks?)\b/g,
  )];
  const durations = matches.map(match => {
    const count = numberValue(match[1]);
    return count === null ? null : count * (match[2].startsWith("week") ? 7 : 1);
  }).filter((count): count is number => count !== null);
  const singularDurations = [...normalized.matchAll(/\b(?:another|extra|additional|further)\s+(day|night|week)\b/g)]
    .filter(match => !matches.some(counted => match.index >= counted.index! && match.index < counted.index! + counted[0].length))
    .map(match => match[1] === "week" ? 7 : 1);
  durations.push(...singularDurations);
  return durations;
}

/** Parse an explicit duration without guessing dates or rental-time changes. */
export function requestedExtensionDays(text: string): number | null {
  if (hasUncertainDuration(text)) return null;
  if (/\b(?:days?|nights?|weeks?)\s+(?:and|plus)\s+(?:(?:an?|one|another|extra|additional|more)\s+)?(?:day|night|week)\b/i.test(text)) return null;
  const durations = extensionDurations(text);
  return durations.length === 1 ? durations[0] : null;
}

const extensionMonth = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const extensionNamedDate = "\\d{1,2}(?:st|nd|rd|th)?\\s+" + extensionMonth + "(?:\\s+\\d{4})?";
const extensionSupportedDate = "(?:\\d{4}-\\d{2}-\\d{2}|" + extensionNamedDate + ")";
const extensionDateExpression = new RegExp("\\b(?:" + extensionSupportedDate + "|" + extensionMonth + "\\s+\\d{1,2})\\b", "gi");
const extensionDatedTarget = new RegExp("(\\b(?:until|till|til|through|to)\\s+)" + extensionSupportedDate + "\\b", "gi");
const extensionNumericDate = /\b\d{1,2}[\/.]\d{1,2}(?:[\/.]\d{2,4})?\b/;
const extensionMonths = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

export function hasExplicitExtensionDate(text: string): boolean {
  return !text.matchAll(extensionDateExpression).next().done || extensionNumericDate.test(text);
}

const revisedExtensionDatePattern = new RegExp(
  "^(?:actually[ ,]+)?((?:until|till|til|through|to)\\s+" + extensionSupportedDate +
    "(?:\\s+at\\s+(?:\\d{1,2}(?::\\d{2})?\\s*(?:am|pm)?|noon)(?:\\s+London\\s+time)?)?)(?:\\s+instead)?(?:\\s*,?\\s+please)?[?.!]*$",
  "i",
);

export function revisedExtensionDateRequest(text: string): string | null {
  return revisedExtensionDatePattern.exec(text.trim())?.[1] ?? null;
}

const extensionClockCue = /\b(?:\d{1,2}:\d{2}|\d{1,2}\s*(?:am|pm)|noon|midnight|(?:at|before|after|around|between)\s+\d{1,2}\b)\b/i;
const extensionReturnClockTail = /(?:\s*[,.;]?\s*(?:and\s+)?(?:return(?:ing)?|bring(?:ing)?\s+it\s+back|drop(?:ping)?\s+it\s+off)\s+(?:at|around|between|before|after|by)\s+|\s+(?:at|around|between|before|after)\s+)(?=\d|noon\b|midnight\b)/i;

export function extensionReturnClock(text: string):
  { kind: "none" | "clarify" } | { kind: "exact"; time: string; dateText: string } {
  const suffix = /(?:\s*[,.;]?\s*(?:and\s+)?(?:return(?:ing)?|bring(?:ing)?\s+it\s+back|drop(?:ping)?\s+it\s+off)\s+at\s+|\s+at\s+)(?:(\d{1,2})(?::(\d{2}))?\s*(am|pm)?|(noon))(?:\s+london(?:\s+time)?)?(?:\s*[,]?\s+please)?[?.!]*$/i.exec(text);
  const prefix = suffix ? text.slice(0, suffix.index).trim() : text;
  if (!suffix) return { kind: extensionClockCue.test(text) ? "clarify" : "none" };
  if (extensionClockCue.test(prefix) || /\b(?:pickup|pick\s+up|collect(?:ion)?)\b/i.test(prefix) ||
      (!hasExplicitExtensionDate(prefix) && requestedExtensionDays(prefix) === null)) return { kind: "clarify" };
  if (suffix[4]) return { kind: "exact", time: "12:00", dateText: prefix };
  const minutes = suffix[2];
  const meridiem = suffix[3]?.toLowerCase();
  let hour = Number(suffix[1]);
  if ((!meridiem && minutes === undefined) || (meridiem && (hour < 1 || hour > 12))) return { kind: "clarify" };
  if (meridiem) hour = hour % 12 + (meridiem === "pm" ? 12 : 0);
  const time = `${String(hour).padStart(2, "0")}:${minutes ?? "00"}`;
  return isAllowedReturnTime(time) ? { kind: "exact", time, dateText: prefix } : { kind: "clarify" };
}

export function clarifyExtensionReturnClock(original: string, answer: string): string | null {
  const marker = extensionReturnClockTail.exec(original);
  const parsed = extensionReturnClock(original);
  if (parsed.kind === "clarify" && !marker) return null;
  const clock = /^\s*(?:actually\s*[,]?\s+)?(?:(?:return\s+)?at\s+)?(\d{1,2}(?::\d{2})?\s*(?:am|pm)?|noon)(?:\s+london(?:\s+time)?)?(?:\s+instead)?(?:\s*[,]?\s+please)?[?.!]*\s*$/i.exec(answer);
  if (!clock) return null;
  const originalScope = parsed.kind === "exact" ? parsed.dateText : original.slice(0, marker?.index ?? original.length).trim();
  const revised = `${originalScope.replace(/[?.!]+$/, "")} at ${clock[1].toLowerCase() === "noon" ? "12:00" : clock[1].trim()}`;
  return extensionReturnClock(revised).kind === "exact" ? revised : null;
}

export function requestedExtensionDateDays(text: string, ends: number[]): number | null {
  const value = String(text ?? "").trim();
  const dates = [...value.matchAll(extensionDateExpression)];
  if (dates.length !== 1) return null;
  const date = dates[0][0];
  const prefix = value.slice(0, dates[0].index);
  const suffix = value.slice((dates[0].index ?? 0) + date.length);
  if (!/\b(?:until|till|til|through|to)\s+$/i.test(prefix) ||
      /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tomorrow|yesterday)\b/i.test(value) ||
      /\bor\b/i.test(suffix) || /^\s+\d/.test(suffix) ||
      /\b(?:noon|midnight)\b/i.test(value) ||
      extensionNumericDate.test(value) ||
      /\b\d{1,2}\s*(?:am|pm)\b/i.test(value) ||
      /\b(?:at|before|after)\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?\b/i.test(value) ||
      /\b\d{1,2}:\d{2}\b/.test(value) || hasFractionalDuration(value) || hasSubdayDuration(value) || hasNegativeDuration(value) || hasUncertainDuration(value) || extensionDurations(value).length > 0 || !ends.length) return null;
  if (!ends.every(end => Number.isSafeInteger(end) && end % 86400000 === 0 && end === ends[0])) return null;
  const originalYear = new Date(ends[0]).getUTCFullYear();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const named = /^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)(?:\s+(\d{4}))?$/i.exec(date);
  if (!iso && !named) return null;
  const day = Number(iso?.[3] ?? named?.[1]);
  const month = iso ? Number(iso[2]) - 1 : extensionMonths.indexOf(named![2].slice(0, 3).toLowerCase());
  const specifiedYear = iso?.[1] ?? named?.[3];
  const years = specifiedYear ? [Number(specifiedYear)] : [originalYear, originalYear + 1];
  for (const year of years) {
    const destination = new Date(Date.UTC(year, month, day));
    if (destination.getUTCFullYear() !== year || destination.getUTCMonth() !== month || destination.getUTCDate() !== day) continue;
    const days = (destination.getTime() - ends[0]) / 86400000;
    if (Number.isSafeInteger(days) && days >= 1 && days <= 30) return days;
  }
  return null;
}

export function isKeepRentalExtensionIntent(text: string): boolean {
  const value = String(text ?? "").toLowerCase();
  const keepMatch = /\b(?:keep|hold)\b/.exec(value);
  return !!keepMatch && (extensionDurations(value.slice(keepMatch.index)).length > 0 || hasFractionalDuration(value.slice(keepMatch.index)) ||
    /\b(?:keep|hold)\b.{0,45}\b(?:it|them|booking|rental|hire|kit|gear|equipment|items?|camera|lens|lenses)\b.{0,30}\b(?:a\s+few|a\s+couple(?:\s+of)?|several)\s+(?:(?:more|extra|additional)\s+)?(?:days?|nights?|weeks?)\b/.test(value) ||
    /\b(?:keep|hold)\b.{0,45}\b(?:it|them|booking|rental|hire|kit|gear|equipment|items?|camera|lens|lenses)\b.{0,30}\b(?:over|for|through)\s+(?:the\s+)?weekend\b/.test(value));
}

/** Only activate the extension workflow for rental-time language in a rental chat. */
export function parseRentalExtensionIntent(text: string, precedingAssistantText = ""): RentalExtensionIntent {
  const value = String(text ?? "").trim().toLowerCase().replace(/’/g, "'").replace(/,\s*(please)\s*([.!]?)$/, " $1$2");
  if (!value) return { requested: false, extraDays: null };
  if (/\b(?:not|never|cannot|can't|cant|won't|wont|don't|dont|doesn't|doesnt|didn't|didnt|isn't|isnt|shouldn't|shouldnt|no longer|no more)\b[^,;.!?]{0,80}\b(?:extend|extension|keep|hold|return|extra|additional|another|more)\b/.test(value) ||
      /\b(?:another|extra|additional|more)\b.{0,40}\b(?:to decide|to think|to consider|to choose|to confirm|to respond|to reply|to let you know|to upload|to submit|to verify)\b/.test(value)) {
    return { requested: false, extraDays: null };
  }
  if (/\b(?:extension\s+(?:cords?|cables?|leads?|warranty|trial)|(?:cords?|cables?|leads?)\s+extension|(?:extend(?:s|ed|ing)?|extension)\s+(?:my\s+|the\s+)?(?:subscription|verification|document|upload|id)(?:\s+(?:deadline|time|window|period))?)\b/.test(value)) {
    return { requested: false, extraDays: null };
  }
  const durationPrompt = /\bhow many\b.{0,32}\b(?:extra\s+|more\s+|additional\s+)?(?:days?|nights?|weeks?)\b/i.test(precedingAssistantText);
  if (durationPrompt) {
    const conversationalAnswer = /^(?:(?:can|could|would)\s+(?:we|i)\s+(?:do|have|get)|make\s+it|how\s+much\s+for|what\s+about|how\s+about|just|only)\s+(.+?)[?.!]*$/.exec(value);
    const answer = conversationalAnswer ? conversationalAnswer[1].trim() : value;
    const durationAnswer = /^(?:for\s+)?(?:(?:another|extra|additional)\s+)?(?:a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty(?:[ -](?:one|two|three|four|five|six|seven|eight|nine))?|thirty|\d{1,3})\s*(?:(?:more|extra|additional)\s+)?(?:days?|nights?|weeks?)(?:\s+(?:longer|more|please|for\s+(?:(?:the|my|both|all|booked)\s+)*(?:items?|kit|gear|camera|lens|lenses|equipment)))?(?:\s+instead)?[.!]?$/;
    const explicitDays = durationAnswer.test(answer) ? requestedExtensionDays(answer) : null;
    const bareAnswer = /^(?:for\s+)?([a-z]+(?:[ -][a-z]+)?|\d{1,3})(?:\s+(?:please))?[.!]?$/.exec(value);
    const multipleUnits = /\b(?:days?|nights?)\b/i.test(precedingAssistantText) && /\bweeks?\b/i.test(precedingAssistantText);
    if (bareAnswer && multipleUnits && numberValue(bareAnswer[1]) !== null) return { requested: true, extraDays: null };
    const bareCount = bareAnswer && !multipleUnits ? numberValue(bareAnswer[1]) : null;
    const count = explicitDays ?? (bareCount !== null && /\bweeks?\b/i.test(precedingAssistantText) ? bareCount * 7 : bareCount);
    if (count !== null && count > 0 && count <= 365) return { requested: true, extraDays: count };
  }
  const requested =
    /^(?:(?:and|also|so|then|but|okay|ok)\s+)*(?:(?:can|could|would)\s+(?:i|we)\s+|please\s+|(?:i|we)\s+(?:want|need)\s+to\s+)add\s+(?:an?|another|one|two|three|four|five|six|seven|\d{1,3})\s+(?:days?|nights?|weeks?)\s*[?.!]*$/.test(value) ||
    /\bextend(?:s|ed|ing)?\b/.test(value) ||
    /\bextension\b/.test(value) ||
    (/\b(?:need|want|like|add|book|take|hire|rent|request|have|get)\b.{0,60}\b(?:extra|additional|another|more)\b/.test(value) &&
      /\b(?:extra|additional|another|more)\s+(?:(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty(?:[ -](?:one|two|three|four|five|six|seven|eight|nine))?|thirty|\d{1,3})\s+)?(?:days?|nights?|weeks?|time)\b/.test(value)) ||
    /\b(?:keep|hold)\b.{0,45}\b(?:longer|until|till|til|through|another\s+day)\b/.test(value) ||
    isKeepRentalExtensionIntent(value) ||
    /\breturn\b.{0,35}\b(?:later|another\s+day|on\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b/.test(value) ||
    /\bmore\s+time\b.{0,35}\b(?:rental|booking|hire|camera|lens|kit|gear|items?)\b/.test(value);
  return { requested, extraDays: requested ? requestedExtensionDays(value) : null };
}

const ITEM_SCOPE_FILLER = new Set([
  "a", "an", "the", "my", "our", "your", "this", "that", "these", "those", "it", "them", "to", "next",
  "rental", "booking", "order", "kit", "gear", "equipment", "item", "items", "whole", "entire",
  "all", "both", "each", "every", "one", "another", "extra", "additional", "more", "day", "days",
  "night", "nights", "week", "weeks", "weekend", "time", "times", "date", "dates", "later", "until", "till", "til", "through",
  "by", "for", "with", "and", "or", "but", "can", "could", "would", "please", "i", "we", "you",
  "want", "need", "like", "extend", "extends", "extended", "extending", "extension", "keep", "hold",
  "return", "check", "available", "availability", "maybe", "if", "possible", "fine", "just", "only",
]);

function itemScopeTokens(value: string): string[] {
  return (normalizeEquipmentName(value).match(/[a-z0-9]+/g) ?? [])
    .filter(token => !/^\d+$/.test(token) && !ITEM_SCOPE_FILLER.has(token));
}

export type RentalExtensionItemSelection =
  | { kind: "all" }
  | { kind: "selected"; lineIndexes: number[] }
  | { kind: "clarify"; titles: string[]; reason?: "quantity" };

/** Resolve a renter's named item(s) against the exact lines in the focused booking. */
export function rentalExtensionItemSelection(
  text: string,
  items: Array<{ index: number; title: string; slug?: string | null }>,
): RentalExtensionItemSelection {
  const clock = extensionReturnClock(text);
  if (clock.kind === "exact") text = clock.dateText;
  text = text.replace(/\bfx[\s-]+(?=\d)/gi, "fx").replace(extensionDatedTarget, "$1");
  const requestedModels = [...new Set(equipmentModelTokens(text))];
  const bookedModels = new Set(items.flatMap(item => equipmentModelTokens(`${item.title} ${item.slug ?? ""}`)));
  if (requestedModels.some(model => !bookedModels.has(model))) return { kind: "clarify", titles: [] };
  const focalLengths = (value: string) => [...value.matchAll(/\b(\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?\s*mm\b/gi)].map(match => match[2] ? `${Number(match[1])}-${Number(match[2])}` : `${Number(match[1])}`);
  const requestedFocals = [...new Set(focalLengths(text))];
  const bookedFocals = new Set(items.flatMap(item => focalLengths(item.title)));
  if (requestedFocals.some(focal => !bookedFocals.has(focal))) return { kind: "clarify", titles: [] };
  const identityMatches = (item: { title: string; slug?: string | null }, clause: string) => {
    const focals = focalLengths(clause);
    const models = equipmentModelTokens(clause);
    const candidateModels = new Set(equipmentModelTokens(`${item.title} ${item.slug ?? ""}`));
    const candidateFocals = new Set(focalLengths(item.title));
    if (focals.some(focal => !candidateFocals.has(focal)) || models.some(model => !candidateModels.has(model))) return false;
    const brands = focals.length || models.length ? [...clause.matchAll(/\b(?:sony|canon|nikon|sigma|tamron|panasonic|blackmagic|fujifilm|dji|zeiss)\b/gi)].map(match => match[0].toLowerCase()) : [];
    const itemWords = new Set(`${item.title} ${item.slug ?? ""}`.toLowerCase().match(/[a-z0-9]+/g) ?? []);
    return brands.every(brand => itemWords.has(brand));
  };
  const exclusion = /\b(?:all|everything|both|entire\s+(?:kit|rental|order)|whole\s+(?:kit|rental|order))\b[^.!?]{0,60}?\b(?:except|excluding|without|other than|but not)\s+(.+)/i.exec(text);
  if (exclusion) {
    const excludedText = exclusion[1].split(/\b(?:for|by|until|till|til|through|starting|from)\b/i, 1)[0];
    if (/\b(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+(?:of\s+)?(?:the\s+|my\s+)?[a-z]/i.test(excludedText)) {
      return { kind: "clarify", titles: [] };
    }
    const clauses = excludedText.split(/\s*(?:,|\band\b)\s*/i);
    const excluded = new Set<number>();
    for (const clause of clauses) {
      const tokens = [...new Set(itemScopeTokens(clause))];
      if (!tokens.length) return { kind: "clarify", titles: [] };
      const matches = items.filter(item => {
        const candidate = new Set([...itemScopeTokens(item.title), ...itemScopeTokens(item.slug ?? "")]);
        return identityMatches(item, clause) && tokens.every(token => candidate.has(token));
      });
      if (matches.length !== 1) return { kind: "clarify", titles: matches.map(item => item.title) };
      excluded.add(matches[0].index);
    }
    const remaining = items.filter(item => !excluded.has(item.index)).map(item => item.index).sort((first, second) => first - second);
    return remaining.length ? { kind: "selected", lineIndexes: remaining } : { kind: "clarify", titles: [] };
  }
  const explicitExclusion = /\bbut\s+not\s+(.+)/i.exec(text);
  if (explicitExclusion && explicitExclusion.index !== undefined) {
    const positive = rentalExtensionItemSelection(text.slice(0, explicitExclusion.index), items);
    const negativeText = explicitExclusion[1].split(/\b(?:for|by|until|till|til|through|starting|from)\b/i, 1)[0];
    const negative = rentalExtensionItemSelection(negativeText, items);
    if (positive.kind !== "selected" || negative.kind !== "selected" ||
        positive.lineIndexes.some(index => negative.lineIndexes.includes(index))) {
      return { kind: "clarify", titles: [] };
    }
    return positive;
  }
  if (/\b(?:except|excluding|without|other than|not|no)\b/i.test(text)) {
    return { kind: "clarify", titles: [] };
  }
  if (/\b(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+(?:of\s+)?(?:the\s+|my\s+)?(?!(?:days?|nights?|weeks?|more|extra|additional)\b)[a-z][a-z0-9-]*/i.test(text)) {
    return { kind: "clarify", titles: [], reason: "quantity" };
  }
  const alternatives = text.split(/\s+or\s+/i).map(clause => {
    const tokens = new Set(itemScopeTokens(clause));
    return { tokens, matches: items.filter(item => identityMatches(item, clause) && [...itemScopeTokens(item.title), ...itemScopeTokens(item.slug ?? "")].some(token => tokens.has(token))) };
  });
  if (alternatives.length > 1) {
    const matches = new Map(alternatives.flatMap(group => group.matches).map(item => [item.index, item]));
    if (matches.size > 1 || (matches.size > 0 && alternatives.some(group => group.tokens.size > 0 && group.matches.length === 0))) {
      return { kind: "clarify", titles: [...matches.values()].map(item => item.title) };
    }
  }
  const clauses = text.split(/\s+and\s+/i);
  if (clauses.length > 1) {
    const clauseMatches = clauses.map(clause => {
      const tokens = new Set(itemScopeTokens(clause));
      const scores = items.map(item => ({ item, score: identityMatches(item, clause) ? [...new Set([...itemScopeTokens(item.title), ...itemScopeTokens(item.slug ?? "")])].filter(token => tokens.has(token)).length : 0 }));
      const highest = Math.max(0, ...scores.map(row => row.score));
      return { tokens, matches: highest > 0 ? scores.filter(row => row.score === highest).map(row => row.item) : [] };
    });
    const groups = clauseMatches.map(clause => clause.matches).filter(group => group.length > 0);
    const matched = new Map(groups.flat().map(item => [item.index, item]));
    if (matched.size && clauseMatches.some(clause => clause.tokens.size > 0 && clause.matches.length === 0)) {
      return { kind: "clarify", titles: [...matched.values()].map(item => item.title) };
    }
    if (groups.length > 1 && matched.size > 1) {
      if (groups.some(group => group.length > 1)) return { kind: "clarify", titles: [...matched.values()].map(item => item.title) };
      return { kind: "selected", lineIndexes: [...matched.keys()].sort((first, second) => first - second) };
    }
  }
  if (requestedFocals.length > 1 || requestedModels.length > 1) return { kind: "clarify", titles: [] };
  const requestedTokens = new Set(itemScopeTokens(text));
  const scored = items.map(item => {
    const itemTokens = new Set([...itemScopeTokens(item.title), ...itemScopeTokens(item.slug ?? "")]);
    return { item, score: identityMatches(item, text) ? [...itemTokens].filter(token => requestedTokens.has(token)).length : 0 };
  });
  const highestScore = Math.max(0, ...scored.map(row => row.score));
  if (highestScore > 0) {
    const matches = scored.filter(row => row.score === highestScore);
    const explicitAll = /\b(?:all|each|every)\b/i.test(text);
    const exactlyBoth = /\bboth\b/i.test(text) && matches.length === 2;
    if (matches.length > 1 && !explicitAll && !exactlyBoth) {
      return { kind: "clarify", titles: matches.map(row => row.item.title) };
    }
    return { kind: "selected", lineIndexes: matches.map(row => row.item.index).sort((a, b) => a - b) };
  }

  const target = /\b(?:extend(?:s|ed|ing)?|keep|hold)\s+(?:(?:only|just)\s+)?(?:(?:the|my|your)\s+)?([a-z][a-z0-9 -]{0,40})/i.exec(text)?.[1] ?? "";
  const targetBeforeDates = target.split(/\b(?:by|for|over|until|till|til|through|on|another|extra|additional|more|to)\b/i, 1)[0];
  if (itemScopeTokens(targetBeforeDates).length > 0) return { kind: "clarify", titles: [] };
  if (/\bboth\b/i.test(text) && items.length !== 2) {
    return { kind: "clarify", titles: items.map(item => item.title), reason: "quantity" };
  }
  return { kind: "all" };
}
