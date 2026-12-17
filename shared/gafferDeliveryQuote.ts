import { formatDeliveryPostcode, normalizeDeliveryPostcode } from "./deliveryPostcode";

export const GAFFER_DELIVERY_POSTCODE_PROMPT_MARKER = "I can quote delivery for the items in your basket.";
export const GAFFER_DELIVERY_POSTCODE_INVALID = "That doesn’t look like a full UK postcode. Please send the complete postcode and I’ll check delivery.";
export const GAFFER_DELIVERY_POSTCODE_AMBIGUOUS = "Please send one delivery postcode so I can price the right address.";
export const GAFFER_DELIVERY_QUOTE_MARKER = "Here’s a delivery price preview for your basket to ";
const previousGafferDeliveryQuoteReply = "Here’s a delivery price preview for your basket. Choose one option to continue to checkout, where we’ll recheck the full address, stock and exact times. Nothing has been reserved.";

const ukPostcodePattern = /\b(?:GIR\s*0AA|[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})\b/gi;

export type DeliveryPostcodeParse =
  | { status: "valid"; postcode: string }
  | { status: "missing" | "invalid" | "ambiguous" };

function asksForDeliveryQuote(text: string): boolean {
  return /\b(?:delivery|deliver(?:ed|ing)?|courier)\b/i.test(text) &&
    (/(?:\b(?:quote|price|cost|fee|postcode|one[ -]?way|round[ -]?trip|collection|both ways|how much)\b)/i.test(text) ||
      /\b(?:can|could|do|would)\s+you\s+deliver\b/i.test(text) ||
      /\bdeliver(?:y)?\s+to\s+(?:my|this|that|the)\s+(?:area|address|postcode)\b/i.test(text));
}

export function gafferDeliveryQuoteCorrection(history: readonly any[]) {
  const [lastAnswer, latestUser] = history.slice(-2);
  if (latestUser?.role !== "user" || lastAnswer?.role !== "assistant") return null;
  const answer = String(lastAnswer.content ?? "");
  const quotePostcode = answer.startsWith(GAFFER_DELIVERY_QUOTE_MARKER)
    ? formatDeliveryPostcode(answer.slice(GAFFER_DELIVERY_QUOTE_MARKER.length).split(".")[0])
    : "";
  if (!quotePostcode && answer !== previousGafferDeliveryQuoteReply) return null;
  const text = String(latestUser.content ?? "").trim();
  const postcode = parseGafferDeliveryPostcode(text);
  const routeOnly = /^(?:(?:actually|please)[,\s]+)*(?:one[ -]?way(?: delivery)?|deliver(?:y)? only|round[ -]?trip|both ways|delivery (?:and|&|\+) collection)(?:\s+(?:instead|please))*[.!?]?$/i.test(text);
  if (routeOnly) {
    const previousUser = history.at(-3);
    const previousPostcode = parseGafferDeliveryPostcode(previousUser?.role === "user" ? String(previousUser.content ?? "") : "");
    const postcode = quotePostcode || (previousPostcode.status === "valid" ? previousPostcode.postcode : "");
    return postcode ? { postcode, preferredLeg: requestedGafferDeliveryLeg(text) } : null;
  }
  const remaining = text.replace(ukPostcodePattern, "").replace(/[^a-z ]/gi, " ").trim().replace(/\s+/g, " ");
  const addressCorrection = /^(?:(?:actually|sorry|please)\s+)*(?:(?:use|try|change it to)\s*|(?:my|the|our)\s+(?:delivery\s+)?postcode\s+is\s*)?(?:please|instead|thanks)?$/i.test(remaining) &&
    /\b(?:actually|sorry|use|try|change|postcode|instead)\b/i.test(remaining);
  if (postcode.status !== "valid" || !addressCorrection) return null;
  return { postcode: postcode.postcode, preferredLeg: requestedGafferDeliveryLegFromHistory(history) };
}

/** Keep a postcode prompt active through a delivery choice, but close it on the next answer. */
export function isGafferDeliveryQuoteRequest(history: readonly any[]): boolean {
  const messages = Array.isArray(history) ? history : [];
  let latestIndex = messages.length - 1;
  while (latestIndex >= 0 && messages[latestIndex]?.role !== "user") latestIndex--;
  if (latestIndex < 0) return false;
  const text = String(messages[latestIndex].content ?? "").trim();
  if (asksForDeliveryQuote(text) || gafferDeliveryQuoteCorrection(messages)) return true;
  const previousAnswer = messages.slice(0, latestIndex).reverse().find(message => message?.role === "assistant" || message?.role === "owner");
  if (previousAnswer?.role !== "assistant") return false;
  const previousCopy = String(previousAnswer.content ?? "");
  const awaitingPostcode = previousCopy.startsWith(GAFFER_DELIVERY_POSTCODE_PROMPT_MARKER) ||
    previousCopy === GAFFER_DELIVERY_POSTCODE_INVALID || previousCopy === GAFFER_DELIVERY_POSTCODE_AMBIGUOUS;
  if (!awaitingPostcode) return false;
  const postcode = parseGafferDeliveryPostcode(text);
  const remaining = text.replace(ukPostcodePattern, "").replace(/[^a-z0-9 ]/gi, " ").trim().replace(/\s+/g, " ");
  const streetAddress = postcode.status === "valid" && remaining.length <= 160 &&
    /^(?:(?:flat|unit|suite|apartment)\s+[a-z0-9]+\s+)?\d+[a-z]?\s+(?:[a-z][a-z0-9]*\s+){1,6}(?:street|st|road|rd|avenue|ave|lane|ln|close|drive|dr|way|place|square|crescent|terrace|court|mews|gardens|walk)\b(?:\s+[a-z]+){0,5}$/i.test(remaining);
  const addressReply = remaining.length === 0 ||
    /^(?:(?:sorry|actually)\s*)?(?:please\s+)?(?:(?:use|try|it is|the correct one is)\b\s*)?(?:please|thanks)?$/i.test(remaining) ||
    /^(?:(?:my|the|our)\s+)?(?:post\s*code|zip)(?:\s+is)?\b/i.test(remaining) ||
    /^[a-z]{1,2}\d[a-z\d]?$/i.test(remaining) || streetAddress;
  return deliveryLegSelection(text).mentioned || (addressReply && postcode.status !== "missing");
}

export function parseGafferDeliveryPostcode(text: string): DeliveryPostcodeParse {
  const matches = String(text ?? "").match(ukPostcodePattern) ?? [];
  const postcodes = [...new Set(matches.map(normalizeDeliveryPostcode).filter(Boolean))];
  if (postcodes.length > 1) return { status: "ambiguous" };
  if (postcodes.length === 1) return { status: "valid", postcode: formatDeliveryPostcode(postcodes[0]) };
  const value = String(text ?? "").trim();
  const postcodeLike = /\b(?:post\s*code|postcode|zip)\b/i.test(value) || /\b[A-Z]{1,2}\d[A-Z\d]?\b/i.test(value);
  return { status: postcodeLike ? "invalid" : "missing" };
}

function deliveryLegSelection(text: string): { mentioned: boolean; leg?: "one_way" | "round_trip" } {
  const oneWay = /\b(?:one[ -]?way|deliver(?:y)?\s+only|return\s+(?:it|the\s+(?:kit|equipment|gear))\s+in\s+trafalgar|i(?:'ll|\s+will)\s+return\s+(?:it|the\s+(?:kit|equipment|gear))\s+in\s+trafalgar)\b/i.test(text);
  const roundTrip = /\b(?:round[ -]?trip|both\s+ways|delivery\s*(?:\+|and|&)\s*collection|deliver\s+and\s+collect|delivery\s+and\s+return\s+collection)\b/i.test(text);
  return { mentioned: oneWay || roundTrip, leg: oneWay === roundTrip ? undefined : oneWay ? "one_way" : "round_trip" };
}

/** Return a choice only when the renter clearly named exactly one delivery leg. */
export function requestedGafferDeliveryLeg(text: string): "one_way" | "round_trip" | undefined {
  return deliveryLegSelection(text).leg;
}

export function requestedGafferDeliveryLegFromHistory(history: readonly any[]): "one_way" | "round_trip" | undefined {
  for (let index = history.length - 1; index >= 0; index--) {
    const message = history[index];
    if (message?.role !== "user") continue;
    const text = String(message.content ?? "");
    const selection = deliveryLegSelection(text);
    if (selection.mentioned) return selection.leg;
    if (asksForDeliveryQuote(text)) return undefined;
  }
  return undefined;
}

export type DeliveryFingerprintLine = {
  listingId: string;
  start: string;
  end: string;
  pickupTime?: string;
  returnTime?: string;
};

export function deliveryBasketFingerprint(lines: readonly DeliveryFingerprintLine[]): string {
  return JSON.stringify(lines.map(line => [line.listingId, line.start, line.end, line.pickupTime ?? "", line.returnTime ?? ""])
    .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right))));
}

export function deliveryBasketMatchesFingerprint(
  fingerprint: string,
  lines: readonly DeliveryFingerprintLine[],
): boolean {
  return !!fingerprint && fingerprint === deliveryBasketFingerprint(lines);
}

/** The URL carries only user selections; it never carries a quote, price or payment URL. */
export function gafferDeliveryCheckoutHref(legs: "one_way" | "round_trip", postcode: string): string {
  const normalized = normalizeDeliveryPostcode(postcode);
  if (!normalized || !["one_way", "round_trip"].includes(legs)) return "/checkout";
  return `/checkout?deliveryLegs=${legs}&deliveryPostcode=${encodeURIComponent(normalized)}`;
}

export function gafferDeliveryCheckoutPrefill(search: string): { legs: "one_way" | "round_trip"; postcode: string } | null {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const legs = params.getAll("deliveryLegs");
  const postcodes = params.getAll("deliveryPostcode");
  if (legs.length !== 1 || postcodes.length !== 1 || (legs[0] !== "one_way" && legs[0] !== "round_trip")) return null;
  const postcode = normalizeDeliveryPostcode(postcodes[0]);
  return postcode ? { legs: legs[0], postcode } : null;
}
