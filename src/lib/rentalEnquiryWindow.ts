import { en, type ParsedComponents } from "chrono-node";
import { requestedExtensionDays } from "../../shared/rentalExtensionConversation";

type ClockWindow = { from: string; to: string };
type Window = { start?: string; end?: string; pickupTime?: string; returnTime?: string; pickupTimeWindow?: ClockWindow; returnTimeWindow?: ClockWindow; ambiguous?: boolean; extraDaysNeedClarification?: boolean };
const pad = (n: number) => String(n).padStart(2, "0");
const day = (parts: ParsedComponents) => `${parts.get("year")}-${pad(parts.get("month")!)}-${pad(parts.get("day")!)}`;
const explicitDay = (parts: ParsedComponents) => parts.isCertain("day") || parts.isCertain("weekday");
const clock = (parts: ParsedComponents, text: string) => {
  if (!parts.isCertain("hour") || !(/\d[:.]\d{2}|\b(?:noon|midnight)\b|[ap]\.?m\.?\b/i.test(text) || parts.get("hour")! > 12)) return undefined;
  return `${pad(parts.get("hour")!)}:${pad(parts.get("minute") ?? 0)}`;
};
const addDays = (date: string, count: number) => new Date(Date.parse(`${date}T12:00:00Z`) + count * 86400000).toISOString().slice(0, 10);
const AFFIRMATIVE_REPLY_RE = /^\s*(?:yes|yeah|yep|correct|confirmed|that's\s+(?:right|correct)|that\s+works|those\s+dates\s+work)\b/i;
// A hyphenated pair such as "10-12 noon" is a clock window, not a numeric
// date. Only treat hyphenated input as an explicit date when it includes a
// year; slash/dot dates remain unambiguous without one.
const EXPLICIT_MONTH_OR_NUMERIC_DATE_RE = /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b|\b\d{1,2}[/.]\d{1,2}(?:[/.]\d{2,4})?\b|\b\d{1,2}-\d{1,2}-\d{2,4}\b|\b\d{4}-\d{1,2}-\d{1,2}\b/i;
const DATE_REFERENCE_RE = /\b(?:sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday|s)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?|today|tomorrow|yesterday|next\s+week|this\s+weekend)\b|\b\d{1,2}(?:st|nd|rd|th)\b/i;
const PICKUP_ENDPOINT = "(?:pickup|pick(?:\\s+(?:it|them))?\\s*up|collection|collect(?:ing)?)";
const RETURN_ENDPOINT = "(?:return(?:ing)?|drop(?:ping)?(?:\\s+(?:it|them))?\\s*off|bring(?:ing)?(?:\\s+(?:it|them))?\\s*back)";
const ENDPOINT = `(?:${PICKUP_ENDPOINT}|${RETURN_ENDPOINT})`;
const NEGATION = "(?:not|no|never|cancel|cannot|can['’]?t|don['’]?t|do\\s+not|won['’]?t|unable|wrong|incorrect)";
const rejectsEndpoint = (text: string) => new RegExp(`\\b(?:${NEGATION}\\b[^,.!?]{0,24}\\b${ENDPOINT}\\b|${ENDPOINT}\\b[^,.!?]{0,24}\\b${NEGATION}\\b)`, "i").test(text);

function mentionsDayOfDate(text: string, value: string): boolean {
  const date = new Date(`${value}T12:00:00Z`);
  const dayOfMonth = Number(value.slice(8));
  const weekday = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"][date.getUTCDay()];
  const shortWeekday = weekday.slice(0, 3);
  const weekdayAndDay = new RegExp(`\\b${shortWeekday}[a-z]*\\.?\\s+0?${dayOfMonth}(?:st|nd|rd|th)?\\b|\\b0?${dayOfMonth}(?:st|nd|rd|th)?\\s+${shortWeekday}[a-z]*\\b`, "i");
  const ordinalDay = new RegExp(`\\b0?${dayOfMonth}(?:st|nd|rd|th)\\b`, "i");
  return weekdayAndDay.test(text) || ordinalDay.test(text);
}

function timeWindowsFor(text: string): Partial<Pick<Window, "pickupTimeWindow" | "returnTimeWindow" | "pickupTime" | "returnTime">> {
  const ranges = /(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?\s*(?:-|–|—|\bto\b|\buntil\b)\s*(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?|noon|midday|midnight)?/gi;
  const labels = /\b(return(?:ing)?|drop(?:ping)?\s*off|bring(?:ing)?\s*back|until)\b|\b(pick\s*up|pickup|collection|collect(?:ing)?)\b/gi;
  const result: ReturnType<typeof timeWindowsFor> = {};
  const period = (value?: string) => {
    const normalized = value?.toLowerCase().replace(/\./g, "");
    if (normalized === "noon" || normalized === "midday") return "pm";
    if (normalized === "midnight") return "am";
    return normalized;
  };
  const clock = (hour: number, minute: number, meridiem?: string) => {
    if (hour < 0 || hour > 12 || minute < 0 || minute > 59 || !meridiem) return undefined;
    const adjusted = meridiem === "pm" ? (hour % 12) + 12 : hour % 12;
    return `${pad(adjusted)}:${pad(minute)}`;
  };
  for (const match of text.matchAll(ranges)) {
    const before = text.slice(0, match.index);
    const priorLabels = [...before.matchAll(labels)];
    const priorLabel = priorLabels.at(-1);
    const role = priorLabel?.[1] ? "return" : priorLabel?.[2] ? "pickup" : null;
    if (!role) continue;
    const explicitEndPeriod = period(match[6]);
    const explicitStartPeriod = period(match[3]);
    const nearbyPeriod = period(before.slice(-28).match(/\b(a\.?m\.?|p\.?m\.?)\b/i)?.[1]);
    const fromHour = Number(match[1]);
    const toHour = Number(match[4]);
    const startPeriod = explicitStartPeriod ?? nearbyPeriod ?? (explicitEndPeriod
      ? explicitEndPeriod === "pm" && fromHour !== 12 && (fromHour > toHour && toHour !== 12 || toHour === 12) ? "am"
        : explicitEndPeriod === "am" && fromHour > toHour ? "pm"
        : explicitEndPeriod === "pm" && (match[6]?.toLowerCase() === "noon" || match[6]?.toLowerCase() === "midday") ? "am"
            : explicitEndPeriod
      : undefined);
    const endPeriod = explicitEndPeriod ?? nearbyPeriod ?? (startPeriod && toHour === 12 && startPeriod === "am" ? "pm" : startPeriod);
    const from = clock(fromHour, Number(match[2] ?? 0), startPeriod);
    const to = clock(toHour, Number(match[5] ?? 0), endPeriod);
    if (!from || !to || to < from) continue;
    const key = role === "pickup" ? "pickupTimeWindow" : "returnTimeWindow";
    const timeKey = role === "pickup" ? "pickupTime" : "returnTime";
    result[key] = { from, to };
    // Availability and pricing must cover the full stated interval: use the
    // earliest pickup and latest return as the conservative rental envelope.
    result[timeKey] = role === "pickup" ? from : to;
  }
  return result;
}

/** Parse customer-authored dates, never a model's guessed or omitted window.
 * Read civil components in British English; checkout converts London clocks
 * to instants, including DST. Clock-only results cannot invent a rental date.
 */
export function rentalEnquiryWindow(messages: { role?: string; content?: unknown }[], today: string, subject = ""): Window {
  let window: Window = {};
  let duration: number | undefined;
  let extraDaysNeedClarification = false;
  let rangeExplicit = false;
  let derivedEnd = false;
  let pickupNeedsConfirmation = false;
  let returnNeedsConfirmation = false;
  let clockNeedsConfirmation = false;
  let pickupClockNeedsConfirmation = false;
  let returnClockNeedsConfirmation = false;
  let pendingClockValue: string | undefined;
  const confirmedClockRoles = new Set<"pickupTime" | "returnTime">();
  const markClockClarified = (role: "pickupTime" | "returnTime", value: string) => {
    if (!clockNeedsConfirmation) return;
    confirmedClockRoles.add(role);
    if (value === pendingClockValue || confirmedClockRoles.size === 2) {
      clockNeedsConfirmation = false;
      pendingClockValue = undefined;
      confirmedClockRoles.clear();
    }
  };
  const requireClockClarification = (value?: string) => {
    clockNeedsConfirmation = true;
    pendingClockValue = value;
    confirmedClockRoles.clear();
  };
  const reference = new Date(`${today}T12:00:00Z`);
  const userMessages = messages.filter(x => x.role === "user");
  const latestUserText = String(userMessages.at(-1)?.content ?? "");
  const texts = [subject, ...userMessages.map(x => String(x.content ?? ""))].filter(Boolean);
  for (let textIndex = 0; textIndex < texts.length; textIndex++) {
    const text = texts[textIndex];
    const withdrawn = /\b(?:(?:please\s+)?(?:ignore|disregard|forget)\s+(?:(?:my|the|our|that|those|these|previous|earlier|last|pickup|return)\s+)*(?:request|enquiry|inquiry|quote|dates?|days?|times?|booking|rental)|(?:please\s+)?cancel\s+(?:(?:my|the|our|that|this|previous)\s+)*(?:request|enquiry|inquiry|quote)|(?:i|we)\s+(?:no\s+longer|don['’]?t|do\s+not)\s+(?:need|want)\s+(?:(?:the|this|that|our|my)\s+)?(?:rental|booking|kit|gear|equipment)|(?:i|we)\s+changed\s+(?:my|our)\s+mind)\b/i.exec(text);
    if (withdrawn) {
      window = { ambiguous: true };
      duration = undefined;
      rangeExplicit = false;
      derivedEnd = false;
      pickupNeedsConfirmation = true;
      returnNeedsConfirmation = true;
      const remainder = text.slice(withdrawn.index + withdrawn[0].length).replace(/^[\s,;.!?]+/, "");
      if (remainder) texts.splice(textIndex + 1, 0, remainder);
      continue;
    }
    if (/\b(?:i|we)\s+(?:(?:cannot|can['’]?t|won['’]?t)\s+make|no\s+longer\s+need\s+it\s+on)\s+(?:the\s+)?\d{1,2}(?:st|nd|rd|th)?\b/i.test(text)) {
      pickupNeedsConfirmation = true;
      returnNeedsConfirmation = true;
      window = { ...window, ambiguous: true };
      continue;
    }
    let pickupRetainsReturn = false;
    let pickupRetainsDerivedReturn = false;
    let jointDay = false;
    const hasEndpoint = new RegExp(`\\b${ENDPOINT}\\b`, "i").test(text);
    const unspecifiedTentativeEndpoint = hasEndpoint && !EXPLICIT_MONTH_OR_NUMERIC_DATE_RE.test(text) && !/\b\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)\b/i.test(text) && /\b(?:provisional|tentative|(?:may|might|could)\s+change|(?:needs?\s+)?to\s+be\s+confirmed|yet\s+to\s+confirm)\b/i.test(text);
    if (unspecifiedTentativeEndpoint) {
      const pickupMentioned = new RegExp(`\\b${PICKUP_ENDPOINT}\\b`, "i").test(text);
      const returnMentioned = new RegExp(`\\b${RETURN_ENDPOINT}\\b`, "i").test(text);
      if (pickupMentioned || !returnMentioned) { pickupNeedsConfirmation = true; pickupClockNeedsConfirmation = true; }
      if (returnMentioned || !pickupMentioned) { returnNeedsConfirmation = true; returnClockNeedsConfirmation = true; }
      continue;
    }
    const uncertainDates = /\b(?:not\s+sure|unsure|uncertain|cannot\s+confirm|can['’]?t\s+confirm|(?:may|might)\s+need\s+different|(?:will|can)\s+confirm)\b[^.!?]{0,40}\b(?:dates?|days?)\b|\b(?:dates?|days?)\b[^.!?]{0,40}\b(?:undecided|unconfirmed|not\s+confirmed|not\s+sure|(?:may|might|could)\s+(?:still\s+)?change|to\s+be\s+confirmed)\b/i.test(text);
    const uncertainTimes = /\btimes?\b[^.!?]{0,40}\b(?:undecided|unconfirmed|not\s+confirmed|not\s+sure|flexible|to\s+be\s+confirmed|(?:may|might|could)\s+(?:still\s+)?(?:change|be\s+different))\b|\b(?:not\s+sure|unsure|uncertain|cannot\s+confirm|can['’]?t\s+confirm|(?:will|can)\s+confirm)\b[^.!?]{0,40}\btimes?\b/i.test(text) ||
      (/\b(?:maybe|perhaps|possibly|might|may|tentative|provisional)\b/i.test(text) && hasEndpoint && /\b\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)\b/i.test(text));
    const tentativeWindow = /\b(?:maybe|perhaps|possibly|might|may)\b/i.test(text) && (hasEndpoint || /\buntil\b/i.test(text)) && (EXPLICIT_MONTH_OR_NUMERIC_DATE_RE.test(text) || DATE_REFERENCE_RE.test(text));
    if (uncertainDates || uncertainTimes || tentativeWindow) {
      if (uncertainTimes) { pickupClockNeedsConfirmation = true; returnClockNeedsConfirmation = true; }
      if (uncertainDates || tentativeWindow) {
        const pickupMentioned = new RegExp(`\\b${PICKUP_ENDPOINT}\\b`, "i").test(text);
        const returnMentioned = new RegExp(`\\b${RETURN_ENDPOINT}\\b|\\buntil\\b`, "i").test(text);
        pickupNeedsConfirmation ||= pickupMentioned || !returnMentioned;
        returnNeedsConfirmation ||= returnMentioned || !pickupMentioned;
      }
      continue;
    }
    const relativeTimeChange = (/\b(?:earlier|later|forward)\b/i.test(text) || /\b(?:move|push|shift|set)\b[^.!?]{0,40}\bback\b/i.test(text)) && hasEndpoint;
    const unspecifiedTimeChange = /\b(?:change|move|adjust|reschedule)\s+(?:(?:the|my|our|those|these)\s+)?times?\b|\btimes?\b[^.!?]{0,30}\b(?:no\s+longer\s+work|don['’]?t\s+work|are\s+wrong)\b|^\s*(?:please\s+)?make\s+it\s+(?:earlier|later)\b/i.test(text) ||
      (new RegExp(`\\b${ENDPOINT}\\b[^.!?]{0,80}\\b(?:morning|afternoon|evening|lunch|lunchtime)\\b`, "i").test(text) && !/\b\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)\b/i.test(text));
    if (relativeTimeChange || unspecifiedTimeChange) {
      const pickupMentioned = new RegExp(`\\b${PICKUP_ENDPOINT}\\b`, "i").test(text);
      const returnMentioned = new RegExp(`\\b${RETURN_ENDPOINT}\\b`, "i").test(text);
      pickupClockNeedsConfirmation ||= pickupMentioned || !returnMentioned;
      returnClockNeedsConfirmation ||= returnMentioned || !pickupMentioned;
      continue;
    }
    const rejection = /\b(?:dates?|days?)\b[^,.!?;]{0,30}\b(?:don['’]?t\s+work|do\s+not\s+work|no\s+longer\s+work|won['’]?t\s+work|cannot\s+work|can['’]?t\s+work|(?:are|is)\s+(?:wrong|incorrect|not\s+right|no\s+good|not\s+possible)|(?:aren['’]?t|isn['’]?t)\s+possible)\b|\b(?:can['’]?t|cannot|unable\s+to|won['’]?t)\s+(?:do|make|use)\s+(?:(?:those|these|the|that)\s+)?(?:dates?|days?)\b|\b(?:not|no\s+longer)\s+available\s+(?:on|for)\s+(?:(?:those|these|the|that)\s+)?(?:dates?|days?)\b|\bcancel\s+(?:(?:those|these|the|that)\s+)?(?:dates?|days?)\b/i.exec(text);
    const endpointSpecific = rejection && new RegExp(`\\b${ENDPOINT}\\s*$`, "i").test(text.slice(0, rejection.index));
    if (rejection && !endpointSpecific) {
      pickupNeedsConfirmation = true;
      returnNeedsConfirmation = true;
      window = { ...window, ambiguous: true };
      const remainder = text.slice(rejection.index + rejection[0].length).replace(/^[\s,;.!?]+/, "");
      if (remainder) texts.splice(textIndex + 1, 0, remainder);
      continue;
    }
    if (/^\s*(?:actually[, ]+)?(?:i\s+)?(?:need|want)\s+(?:it|the\s+(?:kit|gear|equipment|rental|booking))\s+for\s+(?:a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|\d{1,3})\s+(?:extra|additional|more)\s+(?:days?|nights?|weeks?)(?:\s+please)?[.!]?\s*$/i.test(text)) {
      const extraDays = requestedExtensionDays(text);
      if (window.start && window.end && !window.ambiguous && extraDays !== null && extraDays > 0 && extraDays <= 365) {
        window = { ...window, end: addDays(window.end, extraDays) };
        duration = undefined;
        rangeExplicit = true;
        derivedEnd = false;
        extraDaysNeedClarification = false;
      } else { window = { ...window, ambiguous: true }; extraDaysNeedClarification = true; }
      continue;
    }
    if (window.start && window.end && /\b(?:extra|additional|more|another)\b/i.test(text) && /\b(?:it|kit|gear|equipment|rental|booking)\b/i.test(text) && requestedExtensionDays(text) !== null) {
      window = { ...window, ambiguous: true };
      returnNeedsConfirmation = true;
      extraDaysNeedClarification = true;
      continue;
    }
    const wholeWindowShift = /\b(?:move|push|shift|bring|delay)\b[^.!?]{0,45}\b(?:everything|both|it|them|(?:the|my|our)\s+(?:whole\s+)?(?:booking|rental|dates?|times?))\b[^.!?]{0,45}\b(?:back|forward|earlier|later|by)\b/i.test(text) && /\b(?:hours?|days?|weeks?|earlier|later)\b/i.test(text);
    const relativeDateChange = wholeWindowShift || /\b(?:the\s+)?day\s+(?:before|after)\b|\b(?:the\s+)?(?:previous|following|next)\s+day\b|\b(?:less|fewer)\s+days?\b|\bdays?\s+(?:less|fewer)\b/i.test(text) ||
      (/\bpostpone\s+(?:it|them|the\s+(?:rental|booking|pickup|return))\b/i.test(text) && !EXPLICIT_MONTH_OR_NUMERIC_DATE_RE.test(text)) ||
      (requestedExtensionDays(text) !== null && /\b(?:extra|additional|more|another)\b/i.test(text));
    if (window.start && window.end && relativeDateChange) {
      const pickupMentioned = new RegExp(`\\b${PICKUP_ENDPOINT}\\b`, "i").test(text);
      const returnMentioned = new RegExp(`\\b${RETURN_ENDPOINT}\\b`, "i").test(text);
      pickupNeedsConfirmation ||= pickupMentioned || !returnMentioned;
      returnNeedsConfirmation ||= returnMentioned || !pickupMentioned;
      extraDaysNeedClarification = true;
      continue;
    }
    // Chrono reads "the day" in "the day rate" as tomorrow. Mask billing
    // terminology without moving the offsets used to associate real clocks.
    const temporalText = text.replace(/\b(?:(?:the|a)\s+)?(?:(?:(?:multi|\d+)[-\s]*)?(?:day|week|month)|daily|weekly|monthly)[-\s]+(?:rates?|prices?|pricing|discounts?|thresholds?)\b/gi, phrase => " ".repeat(phrase.length))
      .replace(/\bbetween(\s+\d{1,2}(?:st|nd|rd|th)?\s+)and(\s+\d{1,2}(?:st|nd|rd|th)?\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b)/gi, (_match, first, second) => `from   ${first}to ${second}`);
    const month = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
    const weekday = "(?:sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?)";
    const writtenDate = `(?:\\d{1,2}(?:st|nd|rd|th)?\\s+${month}|${month}\\s+\\d{1,2}(?:st|nd|rd|th)?|\\d{1,2}[/.]\\d{1,2}(?:[/.]\\d{2,4})?|\\d{4}-\\d{1,2}-\\d{1,2})`;
    const alternateDates = new RegExp(`\\b(?:\\d{1,2}(?:st|nd|rd|th)?\\s+or\\s+\\d{1,2}(?:st|nd|rd|th)?\\s+${month}|${writtenDate}(?:\\s+\\d{4})?\\s+or\\s+${writtenDate}|${weekday}\\s+or\\s+${weekday})\\b`, "i");
    if (alternateDates.test(temporalText) || /\b(?:or|maybe|perhaps|possibly)\s+(?:(?:maybe|perhaps|possibly|until|the)\s+)*\d{1,2}(?:st|nd|rd|th)\b/i.test(temporalText)) {
      pickupNeedsConfirmation = true;
      returnNeedsConfirmation = true;
      window = { ...window, ambiguous: true };
      continue;
    }
    const parse = (value: string, offset = 0) => en.GB.parse(value, reference, { forwardDate: true })
      .filter(result => !/^(?:for\s+)?\d+\s+(?:days?|hours?|weeks?)$/i.test(result.text.trim()))
      .map(result => ({ ...result, index: result.index + offset }));
    let results = parse(temporalText);
    // Chrono can discard both clocks and the second written date when merging
    // "9 November at 10:00 until 10 November at 09:00". Independently parse
    // explicitly dated endpoints, retaining offsets for pickup/return labels.
    // Shared-month ranges and clock-only clauses keep the original parse.
    const separators = [...temporalText.matchAll(/\b(?:until|to|till|through)\b/gi)];
    if (separators.length) {
      const points = [0, ...separators.map(match => match.index! + match[0].length)];
      const pieces = points.map((offset, index) => parse(temporalText.slice(offset, separators[index]?.index ?? temporalText.length), offset));
      if (pieces.filter(piece => piece.some(result => explicitDay(result.start))).length >= 2) {
        const segmented = pieces.flat();
        const evidence = (items: typeof results) => items.flatMap(result => [result.start, result.end].filter((part): part is ParsedComponents => !!part))
          .reduce((total, part) => total + Number(explicitDay(part)) + Number(part.isCertain("hour")), 0);
        if (evidence(segmented) > evidence(results)) results = segmented;
      }
    }
    const dates = [...new Set(results.flatMap(result => [result.start, result.end].filter((p): p is ParsedComponents => !!p && explicitDay(p)).map(day)))];
    const negation = NEGATION;
    const negatedEndpoint = rejectsEndpoint(text);
    const negatedDate = results.some(result => new RegExp(`\\b${negation}\\b[^,.!?]{0,24}$`, "i").test(text.slice(Math.max(0, result.index - 40), result.index)));
    if (negatedEndpoint || (dates.length && negatedDate)) {
      const rejectedPickup = new RegExp(`\\b(?:${negation}\\b[^,.!?]{0,24}\\b${PICKUP_ENDPOINT}\\b|${PICKUP_ENDPOINT}\\b[^,.!?]{0,24}\\b${negation}\\b)`, "i").test(text);
      const rejectedReturn = new RegExp(`\\b(?:${negation}\\b[^,.!?]{0,24}\\b${RETURN_ENDPOINT}\\b|${RETURN_ENDPOINT}\\b[^,.!?]{0,24}\\b${negation}\\b)`, "i").test(text);
      pickupNeedsConfirmation ||= rejectedPickup || !rejectedReturn;
      returnNeedsConfirmation ||= rejectedReturn || !rejectedPickup;
      window = { ...window, ambiguous: true };
      continue;
    }
    if (dates.length > 2) { window = { ambiguous: true }; continue; }
    if (dates.length === 2) {
      const returnFirst = results.length === 2 && !results[0].end && !results[1].end &&
        /^\s*(?:please\s+)?(?:return(?:ing)?|drop(?:ping)?\s+off|bring(?:ing)?\s+back)\s*$/i.test(text.slice(0, results[0].index)) &&
        /^\s*(?:,|and)\s*(?:pickup|pick\s*up|collection|collect(?:ing)?)\s*$/i.test(text.slice(results[0].index + results[0].text.length, results[1].index));
      const uncertainReturnFirst = !returnFirst && results.length === 2 && !results[0].end && !results[1].end &&
        /\b(?:return(?:ing)?|drop(?:ping)?\s+off|bring(?:ing)?\s+back)\b/i.test(text.slice(0, results[0].index)) &&
        /\b(?:pickup|pick\s*up|collection|collect(?:ing)?)\b/i.test(text.slice(results[0].index + results[0].text.length, results[1].index));
      const start = returnFirst ? dates[1] : dates[0], end = returnFirst ? dates[0] : dates[1];
      window = { ...window, start, end, ambiguous: uncertainReturnFirst || start > end }; rangeExplicit = true; duration = undefined; derivedEnd = false;
      if (!window.ambiguous) { pickupNeedsConfirmation = false; returnNeedsConfirmation = false; }
    }
    if (dates.length === 1) {
      const result = results.find(x => explicitDay(x.start))!;
      const prefix = text.slice(Math.max(0, result.index - 35), result.index);
      const returnLabel = /\b(?:return(?:ing)?|until|drop(?:ping)?\s*off|bring(?:ing)?\s*back)\b[^.!?]*$/i.test(prefix);
      const pickupLabel = /\b(?:pickup|pick\s*up|collection|collect(?:ing)?)\b[^.!?]*$/i.test(prefix);
      const jointLabel = /\b(?:pickup|pick\s*up|collection|collect(?:ing)?)\s+and\s+(?:return(?:ing)?|drop(?:ping)?\s*off)\s+(?:(?:both|to|on|for)\s+)*$/i.test(prefix);
      if (returnLabel && !pickupLabel) { returnNeedsConfirmation = false; extraDaysNeedClarification = false; }
      if (pickupLabel && !returnLabel) pickupNeedsConfirmation = false;
      if (jointLabel) {
        jointDay = true;
        window = { ...window, start: dates[0], end: dates[0], ambiguous: false };
        pickupNeedsConfirmation = false;
        returnNeedsConfirmation = false;
        extraDaysNeedClarification = false;
        rangeExplicit = true;
        duration = undefined;
        derivedEnd = false;
      }
      else if (window.start && window.end && !returnLabel && !pickupLabel && !(window.start === window.end && dates[0] === window.start)) {
        window = { ...window, ambiguous: true };
      }
      else if (returnLabel) {
        window = window.start ? { ...window, end: dates[0], ambiguous: dates[0] < window.start } : { ...window, end: dates[0], ambiguous: true };
        rangeExplicit = true;
        duration = undefined;
        derivedEnd = false;
      }
      else if (window.end && (rangeExplicit || duration) && pickupLabel) {
        window = { ...window, start: dates[0], ambiguous: dates[0] > window.end };
        rangeExplicit = true;
        duration = undefined;
        pickupRetainsReturn = true;
        pickupRetainsDerivedReturn = derivedEnd;
        derivedEnd = false;
      }
      else {
        window = { ...window, start: dates[0], end: /\bweekend\b/i.test(result.text) ? addDays(dates[0], 1) : dates[0], ambiguous: /\bnext week\b/i.test(result.text) };
        rangeExplicit = /\bweekend\b/i.test(result.text);
        derivedEnd = false;
      }
    }
    const clocks = results.flatMap(result => [result.start, result.end].flatMap((parts, index) => {
      if (!parts) return [];
      const value = clock(parts, result.text);
      if (!value) return [];
      const prefix = text.slice(Math.max(0, result.index - 55), result.index);
      const label = [...prefix.matchAll(/\b(?:return(?:ing)?|drop(?:ping)?\s*off|bring(?:ing)?\s*back|until|pick\s*up|pickup|collect(?:ion|ing)?)\b/gi)].at(-1)?.[0];
      const role: "returnTime" | "pickupTime" | null = !label ? null : /return|drop|back|until/i.test(label) ? "returnTime" : "pickupTime";
      const rejected = /\b(?:not|instead\s+of|rather\s+than)\s*$/i.test(prefix);
      return [{ value, role, end: index === 1, rejected }];
    }));
    const rejectedClocks = clocks.filter(point => point.rejected);
    const acceptedClocks = clocks.filter(point => !point.rejected);
    const timeWindows = timeWindowsFor(text);
    const jointTimeRange = jointDay && !/\bor\b/i.test(text) ? timeWindows.returnTimeWindow : undefined;
    if (jointTimeRange && !rejectedClocks.length) {
      window.pickupTime = jointTimeRange.from;
      window.returnTime = jointTimeRange.to;
      delete window.pickupTimeWindow;
      delete window.returnTimeWindow;
      pickupClockNeedsConfirmation = false;
      returnClockNeedsConfirmation = false;
      clockNeedsConfirmation = false;
      pendingClockValue = undefined;
      confirmedClockRoles.clear();
    } else if (rejectedClocks.length) {
      const accepted = acceptedClocks.length === 1 ? acceptedClocks[0] : undefined;
      const rejected = rejectedClocks.length === 1 ? rejectedClocks[0] : undefined;
      const matchesPickup = !!rejected && window.pickupTime === rejected.value;
      const matchesReturn = !!rejected && window.returnTime === rejected.value;
      const role = accepted?.role ?? (matchesPickup !== matchesReturn ? matchesPickup ? "pickupTime" : "returnTime" : null);
      if (accepted && rejected && role && (!accepted.role || window[role] === rejected.value || !window[role])) {
        window[role] = accepted.value;
        if (role === "pickupTime") pickupClockNeedsConfirmation = false;
        else returnClockNeedsConfirmation = false;
        if (role === "pickupTime") delete window.pickupTimeWindow;
        else delete window.returnTimeWindow;
        markClockClarified(role, accepted.value);
      } else requireClockClarification(accepted?.value);
    } else if (clocks.length === 2 && clocks[0].role && clocks[0].role === clocks[1].role) {
      const role = clocks[0].role as "pickupTime" | "returnTime";
      const range = role === "pickupTime" ? timeWindows.pickupTimeWindow : timeWindows.returnTimeWindow;
      if (range && !/\bor\b/i.test(text)) {
        window[role] = role === "pickupTime" ? range.from : range.to;
        if (role === "pickupTime") pickupClockNeedsConfirmation = false;
        else returnClockNeedsConfirmation = false;
        markClockClarified(role, "");
      } else {
        if (role === "pickupTime") pickupClockNeedsConfirmation = true;
        else returnClockNeedsConfirmation = true;
      }
    } else if (clocks.length === 2) {
      window.pickupTime = (clocks.find(x => x.role === "pickupTime") ?? clocks[0]).value;
      window.returnTime = (clocks.find(x => x.role === "returnTime") ?? clocks[1]).value;
      pickupClockNeedsConfirmation = false;
      returnClockNeedsConfirmation = false;
      clockNeedsConfirmation = false;
      pendingClockValue = undefined;
      confirmedClockRoles.clear();
    }
    else if (clocks.length === 1) {
      const point = clocks[0];
      if (point.role) { window[point.role as "pickupTime" | "returnTime"] = point.value; if (point.role === "pickupTime") pickupClockNeedsConfirmation = false; else returnClockNeedsConfirmation = false; markClockClarified(point.role as "pickupTime" | "returnTime", point.value); }
      else if (point.end) window.returnTime = point.value;
      else if (dates.length === 1) window.pickupTime = point.value;
      else if (window.pickupTime || window.returnTime) requireClockClarification(point.value);
    } else if (clocks.length > 2) { window.pickupTime = undefined; window.returnTime = undefined; requireClockClarification(); }
    if (!jointTimeRange && timeWindows.pickupTimeWindow) Object.assign(window, { pickupTimeWindow: timeWindows.pickupTimeWindow, pickupTime: timeWindows.pickupTimeWindow.from });
    else if (clocks.some(point => point.role === "pickupTime")) delete window.pickupTimeWindow;
    if (!jointTimeRange && timeWindows.returnTimeWindow) Object.assign(window, { returnTimeWindow: timeWindows.returnTimeWindow, returnTime: timeWindows.returnTimeWindow.to });
    else if (clocks.some(point => point.role === "returnTime")) delete window.returnTimeWindow;
    const requestedDuration = text.match(/\bfor\s+(\d{1,2})\s+days?\b/i);
    if (requestedDuration && Number(requestedDuration[1]) > 0) duration = Number(requestedDuration[1]);
    if (pickupRetainsDerivedReturn && !requestedDuration) window.ambiguous = true;
    if ((pickupRetainsReturn || rangeExplicit) && duration && window.start && window.end) {
      const overnight = window.pickupTime && window.returnTime && window.returnTime <= window.pickupTime ? 1 : 0;
      if (addDays(window.start, duration - 1 + overnight) !== window.end) window.ambiguous = true;
    }
    if (duration && window.start && !rangeExplicit) {
      const overnight = window.pickupTime && window.returnTime && window.returnTime <= window.pickupTime ? 1 : 0;
      window.end = addDays(window.start, duration - 1 + overnight);
      derivedEnd = true;
    }
  }

  // A renter may simply confirm the exact dates we proposed in the previous
  // reply, then repeat only weekdays and day-of-month ("Yes, Sat 14th ...
  // Weds 18th"). Resolve those incomplete dates from that single confirmed
  // proposal instead of letting Chrono roll the weekday to the next match.
  const qualifiedDateConfirmation = AFFIRMATIVE_REPLY_RE.test(latestUserText) &&
    /\b(?:but|unless|except|if|provided|assuming)\b/i.test(latestUserText) &&
    /\b(?:pickup|pick\s*up|collection|collect|return|drop\s*off|dates?|days?|times?|later|earlier)\b/i.test(latestUserText);
  if (qualifiedDateConfirmation) {
    pickupNeedsConfirmation = true;
    returnNeedsConfirmation = true;
  }
  if (!qualifiedDateConfirmation && AFFIRMATIVE_REPLY_RE.test(latestUserText) && !EXPLICIT_MONTH_OR_NUMERIC_DATE_RE.test(latestUserText) && !rejectsEndpoint(latestUserText) &&
      !/\b(?:not|never|cannot|can['’]?t|don['’]?t|do\s+not)\b[^,.!?]{0,40}\b(?:pickup|pick\s*up|collection|collect|return|drop\s*off|date|time)\b/i.test(latestUserText)) {
    const latestUserIndex = messages.length - 1 - [...messages].reverse().findIndex(message => message.role === "user");
    const precedingAssistant = messages.slice(0, Math.max(0, latestUserIndex)).reverse().find(message => message.role === "assistant");
    const proposalText = String(precedingAssistant?.content ?? "");
    const isOneProposedRange = !/\bor\b/i.test(proposalText) &&
      (/\b(?:from|until|through)\b[\s\S]{0,120}\bto\b/i.test(proposalText) ||
        /\b(?:pickup|pick\s*up|collection|collect)\b[\s\S]{0,120}\b(?:return|drop(?:ping)?\s*off|bring(?:ing)?\s*back)\b/i.test(proposalText));
    if (precedingAssistant && isOneProposedRange) {
      const proposed = rentalEnquiryWindow([{ role: "user", content: proposalText }], today);
      const hasDateReference = DATE_REFERENCE_RE.test(latestUserText);
      const confirmedDays = !hasDateReference || (!!proposed.start && !!proposed.end &&
        mentionsDayOfDate(latestUserText, proposed.start) && mentionsDayOfDate(latestUserText, proposed.end));
      const lastQuestion = proposalText.split("?").slice(0, -1).at(-1)?.split(/[.!]/).at(-1) ?? "";
      const confirmsDates = hasDateReference || /\b(?:dates?|those\s+days)\b/i.test(latestUserText) ||
        (!/\b(?:delivery|deliver|courier|payment|insurance|membership)\b/i.test(lastQuestion) &&
          /\b(?:dates?|pickup|pick\s*up|collection|collect|return|drop\s*off|times?|when)\b/i.test(lastQuestion));
      if (proposed.start && proposed.end && !proposed.ambiguous && proposed.start !== proposed.end && confirmedDays && confirmsDates) {
        window = { ...window, start: proposed.start, end: proposed.end, ambiguous: false };
        pickupNeedsConfirmation = false;
        returnNeedsConfirmation = false;
      } else if (!confirmsDates && !window.start) {
        window = { ...window, ambiguous: true };
      }
    }
  }
  return window.ambiguous || pickupNeedsConfirmation || returnNeedsConfirmation || clockNeedsConfirmation || pickupClockNeedsConfirmation || returnClockNeedsConfirmation ? { ambiguous: true, ...(extraDaysNeedClarification ? { extraDaysNeedClarification: true } : {}) } : window;
}
