import { equipmentModelTokens, explicitCategoryQuantities, relativeEquipmentQuantity } from "./equipmentIdentity";
import { asksWhetherDbCinemaSetsUpEquipment } from "./deliveryScope";

function quantityCategoriesChanged(text: string): ("camera" | "lens")[] {
  if (!/\b(?:add|remove|exclude|replace|swap|instead|only|just)\b/i.test(text)) return [];
  const simple = text.trim().match(/^(?:please\s+)?(?:also\s+)?(?:add|remove|exclude)\s+(?:(?:a|an|the|one)\s+)?(camera|body|lens)(?:\s*,?\s*please)?[.!]?$/i);
  return simple ? [simple[1].toLowerCase() === "lens" ? "lens" : "camera"] : ["camera", "lens"];
}

export function clarifiedCategoryQuantities(messages: { role?: string; content?: unknown }[], requests: { subject: string; displaySubject?: string; itemType?: string }[]): { index: number; quantity: number }[] | null {
  const quantities: Partial<Record<"camera" | "lens", number>> = {};
  for (const message of messages) {
    if (message.role !== "user") continue;
    const content = String(message.content ?? "");
    for (const category of quantityCategoriesChanged(content)) delete quantities[category];
    Object.assign(quantities, explicitCategoryQuantities(content));
  }
  const result: { index: number; quantity: number }[] = [];
  for (const category of ["camera", "lens"] as const) {
    const quantity = quantities[category];
    if (quantity === undefined) continue;
    const matches = requests.map((request, index) => ({ request, index })).filter(({ request }) => request.itemType ? category === "camera" ? ["camera", "camera-body"].includes(request.itemType) : ["lens", "lenses"].includes(request.itemType) : category === "camera" ? /\b(?:camera|body)\b/i.test(request.displaySubject ?? request.subject) : /\blen(?:s|ses)\b/i.test(request.displaySubject ?? request.subject));
    if (matches.length !== 1) return null;
    result.push({ index: matches[0].index, quantity });
  }
  return result;
}

export function clarifiedRelativeEquipmentQuantity(messages: { role?: string; content?: unknown }[], requests: { subject: string; displaySubject?: string; itemType?: string }[]): { index: number; quantity: number } | undefined {
  const quantityIndex = messages.findLastIndex(message => message.role === "user" && relativeEquipmentQuantity(String(message.content ?? "")) !== undefined);
  if (quantityIndex < 0) return undefined;
  const quantityText = String(messages[quantityIndex].content ?? "");
  const category = /\blens(?:es)?\b/i.test(quantityText) ? "lens" : /\b(?:cameras?|bodies)\b/i.test(quantityText) ? "camera" : null;
  if (category && !messages.slice(quantityIndex + 1).some(message => message.role === "user" && quantityCategoriesChanged(String(message.content ?? "")).includes(category))) {
    const matching = requests.map((request, index) => ({ request, index })).filter(({ request }) => category === "lens" ? request.itemType ? ["lens", "lenses"].includes(request.itemType) : /\blen(?:s|ses)\b/i.test(request.displaySubject ?? request.subject) : request.itemType ? ["camera", "camera-body"].includes(request.itemType) : /\bcamera\b|\bbody\b/i.test(request.displaySubject ?? request.subject));
    const quantity = relativeEquipmentQuantity(quantityText);
    if (matching.length === 1 && quantity !== undefined) return { index: matching[0].index, quantity };
  }
  const questionIndex = messages.findLastIndex((message, index) => index > quantityIndex && message.role === "assistant" && /^which item should the new quantity apply to\?/i.test(String(message.content ?? "").trim()));
  const answer = questionIndex >= 0 && messages[questionIndex + 1]?.role === "user" ? String(messages[questionIndex + 1].content ?? "").trim() : "";
  const simple = answer.match(/^(?:the\s+)?(lens|camera|body)(?:\s+please)?[.!]?$/i)?.[1]?.toLowerCase();
  const named = /^(?:the\s+)?(?:(?:sony|canon|nikon|panasonic|blackmagic)\s+)?[a-z]+[\s-]*\d+[a-z0-9]*(?:\s+please)?[.!]?$/i.test(answer) ? equipmentModelTokens(answer) : [];
  const matches = requests.map((request, index) => ({ request, index })).filter(({request}) => simple === "lens" ? request.itemType ? ["lens", "lenses"].includes(request.itemType) : /\blen(?:s|ses)\b/i.test(request.subject) : simple === "camera" || simple === "body" ? request.itemType ? ["camera", "camera-body"].includes(request.itemType) : /\bcamera\b|\bbody\b/i.test(request.subject) : named.length === 1 && equipmentModelTokens(request.subject).includes(named[0]));
  if (messages.slice(questionIndex + 2).some(message => message.role === "user" && /\b(?:add|remove|exclude|replace|swap|instead|only|just)\b/i.test(String(message.content ?? "")))) return undefined;
  const quantity = relativeEquipmentQuantity(String(messages[quantityIndex].content ?? ""));
  return matches.length === 1 && quantity !== undefined ? { index: matches[0].index, quantity } : undefined;
}

export function explicitModelAdditionChain(messages: { role?: string; content?: unknown }[]): { model: string; source: string }[] | null {
  const entries: { model: string; source: string }[] = [];
  for (const message of messages) {
    if (message.role !== "user") continue;
    const text = String(message.content ?? "");
    const models = [...new Set(equipmentModelTokens(text))];
    if (models.length && /\b(?:alternatives?|substitutes?)\b/i.test(text) && !/\b(?:add|include|remove|exclude|replace|swap|instead|cancel)\b/i.test(text) && models.every(model => entries.some(entry => entry.model === model))) continue;
    if (!models.length) {
      if (/\b(?:add|include|remove|exclude|replace|swap|instead|cancel)\b/i.test(text)) return null;
      continue;
    }
    if (models.length !== 1 || /\b(?:remove|exclude|replace|swap|instead|cancel)\b/i.test(text) || /\b(?:and|with|plus)\s+(?:(?:a|an|the)\s+)?(?:camera|lens|mic|microphone|light|tripod|gimbal|filter|battery|accessory|accessories)\b/i.test(text)) return null;
    if (entries.some(entry => entry.model === models[0])) return null;
    if (entries.length && !isExplicitAdditiveModelFollowUp(entries.map(entry => entry.source).join("\n"), text)) return null;
    entries.push({ model: models[0], source: text });
    if (entries.length > 4) return null;
  }
  return entries.length >= 3 ? entries : null;
}

export function explicitSingleModelRemoval(messages: { role?: string; content?: unknown }[]): { removed: string; retained: string; source: string; removal: string } | null {
  const users = messages.filter(message => message.role === "user").map(message => String(message.content ?? ""));
  for (let index = users.length - 1; index >= 0; index--) {
    const models = equipmentModelTokens(users[index]);
    if (!models.length) {
      if (/\b(?:remove|exclude|replace|swap|instead|add|include|cancel)\b/i.test(users[index])) return null;
      continue;
    }
    if (models.length !== 1 || !/^\s*(?:please\s+)?(?:(?:remove|exclude)\s+|(?:i\s+)?(?:no\s+longer\s+(?:need|want)|don['’]?t\s+(?:need|want)|do\s+not\s+(?:need|want))\s+)(?:the\s+)?(?:sony\s+)?[\w\s-]+[.!]?\s*$/i.test(users[index])) return null;
    const source = users.slice(0, index).join("\n");
    const previous = [...new Set(equipmentModelTokens(source))];
    const retained = previous.filter(model => model !== models[0]);
    if (previous.length !== 2 || retained.length !== 1 || !previous.includes(models[0])) return null;
    return { removed: models[0], retained: retained[0], source, removal: users[index] };
  }
  return null;
}

export function explicitSingleModelReplacement(messages: { role?: string; content?: unknown }[]): { removed: string; retained: string; others: string[]; source: string; removal: string } | null {
  const users = messages.filter(message => message.role === "user").map(message => String(message.content ?? ""));
  for (let index = users.length - 1; index >= 0; index--) {
    const models = equipmentModelTokens(users[index]);
    if (!models.length) {
      if (/\b(?:remove|exclude|replace|swap|instead|add|include|cancel)\b/i.test(users[index])) return null;
      continue;
    }
    const match = users[index].match(/^\s*(?:please\s+)?replace\s+(?:the\s+)?(.+?)\s+with\s+(?:the\s+)?(.+?)[.!]?\s*$/i);
    if (!match) return null;
    const removed = equipmentModelTokens(match[1]), retained = equipmentModelTokens(match[2]);
    const source = users.slice(0, index).join("\n");
    const previous = [...new Set(equipmentModelTokens(source))];
    if (removed.length !== 1 || retained.length !== 1 || removed[0] === retained[0] || !previous.includes(removed[0]) || previous.includes(retained[0]) || previous.length > 4) return null;
    return { removed: removed[0], retained: retained[0], others: previous.filter(model => model !== removed[0]), source, removal: users[index] };
  }
  return null;
}

export function explicitSingleModelReaddition(messages: { role?: string; content?: unknown }[]): { added: string; retained: string; source: string; addition: string } | null {
  const users = messages.filter(message => message.role === "user");
  const index = users.map(message => equipmentModelTokens(String(message.content ?? "")).length > 0).lastIndexOf(true);
  const addition = String(users[index]?.content ?? "");
  if (users.slice(index + 1).some(message => /\b(?:remove|exclude|replace|swap|instead|add|include|cancel)\b/i.test(String(message.content ?? "")))) return null;
  const models = equipmentModelTokens(addition);
  if (models.length !== 1 || !/^\s*(?:please\s+)?(?:also\s+)?add\s+(?:back\s+)?(?:the\s+)?(?:sony\s+)?[\w\s-]+[.!]?\s*$/i.test(addition) || !/\bback\b/i.test(addition)) return null;
  const removal = explicitSingleModelRemoval(users.slice(0, index));
  return removal && removal.removed === models[0] ? { added: models[0], retained: removal.retained, source: removal.source, addition } : null;
}

/** Public, read-only enquiry evidence. A quote never creates a reservation. */
export type GafferEmailQuote = {
  start: string;
  end: string;
  pickupTime?: string;
  returnTime?: string;
  pickupTimeWindow?: { from: string; to: string };
  returnTimeWindow?: { from: string; to: string };
  /** Rates use the longest rental contained by customer-provided time windows. */
  timeWindowPricingConservative?: boolean;
  days: number;
  estimated: boolean;
  timed: boolean;
  stockVerified: boolean;
  availabilityIssue?: "no_common_window" | "combined_stock_changed" | "stock_check_failed";
  availabilityWindow?: { pickupTime: string; returnTime: string; suggested: true };
  requirementsComplete: boolean;
  complete: boolean;
  alternativeBudgetNeedsBasis?: boolean;
  /** Equipment before the same-day fee, retained for a clear price breakdown. */
  equipmentTotal?: number;
  /** 10% surcharge applied only to equipment picked up today in London. */
  sameDayFee?: number;
  total: number | null;
  /** One checkout-aligned rental benefit for this signed-in quote; account credit stays separate. */
  memberBenefit?: { kind: "weekend" | "loyalty"; label: string; saving: number; total: number; equipmentTotal?: number; sameDayFee?: number };
  /** A separately quoted, live-checked optional addition; never included in total. */
  recommendedAddOn?: {
    listingId: string;
    title: string;
    slug: string;
    itemType: string;
    label: string;
    fitNote: string;
    quantity: number;
    perDay: number;
    total: number;
    /** The optional item's equipment price does not include the same-day charge. */
    sameDayFeeApplies?: boolean;
    days: number;
    start: string;
    end: string;
    pickupTime: string;
    returnTime: string;
    compatibility: string;
    includedInTotal: false;
  };
  requests: {
    subject: string;
    /** Exact catalogue name used when a customer abbreviation resolved to an owned listing. */
    displaySubject?: string;
    quantity: number;
    quantityUnit?: string;
    includedInListingId?: string;
    fulfilled: number | null;
    availabilityIssue?: "no_common_window" | "combined_stock_changed" | "stock_check_failed" | "minimum_rental_days" | "configuration_conflict";
    /** Closest exact-model listing, when the only offer includes gear the renter excluded. */
    configurationConflict?: {
      title: string;
      slug: string;
      perDay: number;
      total: number;
      availableUnits: number | null;
      verifiedContents: string[];
    };
    /** An option for a longer minimum period; it is never added to the requested rental automatically. */
    minimumRentalOffer?: {
      title: string;
      slug: string;
      minimumDays: number;
      total: number;
      sameDayFee?: number;
      alternative: boolean;
      availability?: "available" | "unavailable" | "unverified";
      end?: string;
      returnTime?: string;
      rentalDays?: number;
      quantity?: number;
      providedUnits?: number;
      priceConservative?: boolean;
      listingId?: string;
    };
    lines: {
      listingId: string;
      title: string;
      /** Concise customer-facing label for an exact single-body request. */
      displayTitle?: string;
      slug: string;
      quantity: number;
      providedUnits?: number;
      perDay: number;
      total: number;
      alternative: boolean;
      inventoryReviewRequired?: boolean;
      verifiedContents?: string[];
    }[];
  }[];
};

type MinimumRentalOffer = NonNullable<GafferEmailQuote["requests"][number]["minimumRentalOffer"]>;

/** Keep email, chat and phone descriptions tied to the same checked option. */
export function minimumRentalOfferText(offer: MinimumRentalOffer, options: { links?: boolean; spoken?: boolean } = {}): string {
  const title = options.links && offer.slug
    ? `[${offer.title}](https://dbcinemarentals.com/gear/${encodeURIComponent(offer.slug)})`
    : offer.title;
  const plural = (offer.quantity ?? 1) > 1;
  const listing = plural ? `${offer.quantity} × ${title}` : title;
  const amount = new Intl.NumberFormat("en-GB", {
    style: "currency", currency: "GBP", minimumFractionDigits: options.spoken ? 0 : 2, maximumFractionDigits: 2,
  }).format(offer.total);
  const duration = offer.rentalDays ?? offer.minimumDays;
  const description = offer.alternative
    ? `An alternative is ${listing}. ${plural ? "These have" : "It has"} a ${offer.minimumDays}-day minimum.`
    : `${listing} ${plural ? "have" : "has"} a ${offer.minimumDays}-day minimum.`;
  if (offer.end && offer.returnTime && offer.availability === "available") {
    const date = new Date(`${offer.end}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" });
    const fee = offer.sameDayFee ? `, plus a ${new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(offer.sameDayFee)} same-day fee` : "";
    return `${description} ${plural ? "They're" : "It's"} available with return at ${offer.returnTime} on ${date}; gear hire is ${offer.priceConservative ? "up to " : ""}${amount}${fee} for ${duration} rental day${duration === 1 ? "" : "s"}.`;
  }
  if (offer.end && offer.returnTime && offer.availability === "unavailable") {
    const date = new Date(`${offer.end}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" });
    return `${description} ${plural ? "They aren't" : "It isn't"} available with the other requested gear through ${offer.returnTime} on ${date}.`;
  }
  return `${description} Minimum gear hire is ${amount} for ${offer.minimumDays} days; I couldn't confirm stock for that longer period.`;
}

export function minimumRentalCombinedTotal(quote: GafferEmailQuote): number | null {
  if (!quote.timed || quote.estimated || !quote.requirementsComplete || quote.availabilityIssue) return null;
  if (!quote.requests.some(request => request.minimumRentalOffer)) return null;
  const lines = quote.requests.flatMap(request => request.lines);
  if (lines.some(line => line.alternative) || (lines.length && (!quote.stockVerified || quote.total === null))) return null;
  for (const request of quote.requests) {
    if (request.fulfilled === null) return null;
    const remaining = request.quantity - request.fulfilled;
    if (remaining <= 0) continue;
    const offer = request.minimumRentalOffer;
    if (!offer || offer.availability !== "available" || offer.alternative || (offer.providedUnits ?? 0) < remaining) return null;
  }
  const extra = quote.requests.reduce((sum, request) => sum + (request.minimumRentalOffer?.availability === "available" ? request.minimumRentalOffer.total + (request.minimumRentalOffer.sameDayFee ?? 0) : 0), 0);
  return Math.round(((quote.total ?? 0) + extra) * 100) / 100;
}

export function minimumRentalNextStep(quote: GafferEmailQuote): string {
  if (quote.estimated) return "What pickup and return dates and times should I check?";
  if (!quote.timed) return "What pickup and return times should I check?";
  const offers = quote.requests.flatMap(request => request.minimumRentalOffer ? [request.minimumRentalOffer] : []);
  if (offers.some(offer => offer.availability === "available")) return "Would that later return work for you?";
  if (offers.some(offer => offer.availability !== "unavailable")) return "I can try checking that longer period again.";
  return "Would another date or a different item work?";
}

export function gafferQuotePriceBreakdown(quote: GafferEmailQuote): string {
  const member = quote.memberBenefit;
  if (member && member.sameDayFee && member.sameDayFee > 0) {
    const equipment = member.equipmentTotal ?? (quote.equipmentTotal ?? 0) - member.saving;
    return `£${equipment.toFixed(2)} equipment after ${member.label} (£${member.saving.toFixed(2)}) + £${member.sameDayFee.toFixed(2)} same-day fee = £${member.total.toFixed(2)}`;
  }
  if (!member && quote.sameDayFee && quote.sameDayFee > 0 && quote.total !== null) {
    const equipment = quote.equipmentTotal ?? quote.total - quote.sameDayFee;
    return `£${equipment.toFixed(2)} equipment + £${quote.sameDayFee.toFixed(2)} same-day fee = £${quote.total.toFixed(2)}`;
  }
  const total = member?.total ?? quote.total;
  if (total === null) return "";
  return `£${total.toFixed(2)}`;
}

/** Build only a fully checked proposal; opening the link is not a reservation. */
export function minimumRentalBasketLines(quote: GafferEmailQuote): { listingId: string; start: number; end: number; pickupTime: string; returnTime: string }[] | null {
  const validTime = (value?: string) => typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
  if (minimumRentalCombinedTotal(quote) === null || !quote.pickupTime || !quote.returnTime || !validTime(quote.pickupTime) || !validTime(quote.returnTime)) return null;
  const day = (date: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return NaN;
    const value = Date.parse(`${date}T00:00:00Z`);
    return Number.isFinite(value) && new Date(value).toISOString().slice(0, 10) === date ? value : NaN;
  };
  const start = day(quote.start), originalEnd = day(quote.end);
  if (!Number.isFinite(start) || !Number.isFinite(originalEnd) || originalEnd < start || originalEnd - start > 365 * 86400000) return null;
  const lines: { listingId: string; start: number; end: number; pickupTime: string; returnTime: string }[] = [];
  for (const request of quote.requests) {
    for (const line of request.lines) {
      if (!line.listingId || !Number.isSafeInteger(line.quantity) || line.quantity < 1 || lines.length + line.quantity > 100) return null;
      for (let i = 0; i < line.quantity; i++) lines.push({ listingId: line.listingId, start, end: originalEnd, pickupTime: quote.pickupTime, returnTime: quote.returnTime });
    }
    if ((request.fulfilled ?? 0) >= request.quantity) continue;
    const offer = request.minimumRentalOffer;
    if (!offer?.listingId || !offer.end || !offer.returnTime || !validTime(offer.returnTime) || !Number.isSafeInteger(offer.quantity) || (offer.quantity ?? 0) < 1 || lines.length + (offer.quantity ?? 0) > 100) return null;
    const end = day(offer.end);
    if (!Number.isFinite(end) || end < originalEnd || end - start > 365 * 86400000) return null;
    for (let i = 0; i < offer.quantity!; i++) lines.push({ listingId: offer.listingId, start, end, pickupTime: quote.pickupTime, returnTime: offer.returnTime });
  }
  return lines.length > 0 && lines.length <= 100 ? lines : null;
}

const INDEPENDENT_QUOTE_QUESTION_RE = /\b(?:where\s+(?:are|is)\s+(?:you|the\s+(?:shop|studio|office))|where(?:'s|\s+is)\s+(?:your|the)\s+(?:location|shop|studio|address)|where\s+can\s+i\s+(?:collect|pick\s+up)|can\s+i\s+(?:collect|pick\s+up)\s+from|(?:collection|pickup)\s+(?:point|location|address|instructions?)|how\s+does\s+collection\s+work|do\s+you\s+(?:offer|allow|provide)\s+collection|\b(?:location|address|delivery|deliver|courier|opening\s+hours|business\s+hours|cancell?ation|refund|deposit|security\s+(?:deposit|payment)|insurance|damage\s+cover|rental\s+terms|polic(?:y|ies)|parking)\b)/i;

const QUOTE_CONTENT_RE = /\b(?:your\s+rental\s+enquiry|indicative\s+proposal|proposal|equipment\s+options?|stock\s+(?:checked|confirmed)|availability\s+(?:checked|confirmed)|full\s+quantity|short\s+by\s+\d|multi[ -]day\s+rates?|rate\s+ladder|daily\s+rate|gear\s+hire(?:\s+(?:total|cost|is))?|rental\s+quote|rental\s+rates?|gear\s+rates?|(?:gear|rental|equipment)\s+(?:price|pricing|cost|total)|checkout|prepared\s+basket|per\s+(?:rental\s+)?day|\d+\s+rental\s+days?|what.{0,50}(?:pickup|return)\s+times?)\b/i;
const QUOTE_STATUS_RE = /\b(?:stock|availability|available|unavailable|confirmed|confirmation|quantity|substitution|alternative)\b/i;
const NON_QUOTE_AVAILABILITY_CONTEXT_RE = /\b(?:collection|collect|delivery|deliver|studio|location|address|opening\s+hours)\b/i;
const EQUIPMENT_SETUP_RE = /\b(?:set\s*up|setup|install)\b.{0,80}\b(?:gear|equipment|kit|cameras?|lights?|lighting)\b|\b(?:gear|equipment|kit|cameras?|lights?|lighting)\b.{0,80}\b(?:set\s*up|setup|install(?:ed)?)\b|\bassembl(?:e|ed|y)\b.{0,80}\b(?:on arrival|at (?:your|the) (?:location|address|door|venue))\b/i;

/**
 * Supplemental narration may answer a separate location, delivery, or policy
 * question, but the structured quote remains the only source for gear, stock,
 * and rental pricing. Drop quote-shaped model text at both narration and email
 * formatting boundaries so it cannot leak into the customer reply.
 */
export function sanitizeQuoteSupplementalAnswer(value: unknown, customerText: unknown): string {
  const source = String(value ?? "").trim();
  const question = String(customerText ?? "");
  const asksSelfSetup = /\b(?:how\s+(?:do|can|should)\s+(?:i|we)|myself|ourselves)\b/i.test(question) && EQUIPMENT_SETUP_RE.test(question) && !asksWhetherDbCinemaSetsUpEquipment(question);
  if (asksSelfSetup) return "You can set up the equipment yourself. Follow the manufacturer's guide, and ask us if you need help with a specific step.";
  const asksAboutSetup = asksWhetherDbCinemaSetsUpEquipment(question) || EQUIPMENT_SETUP_RE.test(question) || /\bset\s+(?:it|them)\s+up\b.{0,80}\b(?:deliver(?:y|ed)?|arrival|location|address|venue)\b|\b(?:deliver(?:y|ed)?|arrival|location|address|venue)\b.{0,80}\bset\s+(?:it|them)\s+up\b/i.test(question);
  if (!INDEPENDENT_QUOTE_QUESTION_RE.test(question) && !asksAboutSetup) return "";
  const asksPublicPickupArea = /\b(?:where\s+(?:are|is)\s+(?:you|your\s+(?:shop|studio|office|business))|where\s+can\s+(?:i|we)\s+(?:collect|pick\s+up)|(?:your|the)\s+(?:collection|pickup)\s+(?:area|location|point))\b/i.test(question);
  if (asksAboutSetup || /\b(?:delivery|deliver|courier)\b/i.test(question)) {
    const asksDeliveryPrice = /\b(?:how\s+much|cost|price|fee|charge)\b.{0,50}\b(?:delivery|deliver|courier)\b|\b(?:delivery|deliver|courier)\b.{0,50}\b(?:cost|price|fee|charge)\b/i.test(question);
    const deliveryAnswer = asksAboutSetup ? `We do not set up equipment at your location; delivery and collection cover transport only.${asksDeliveryPrice ? " Delivery is quoted at checkout using your postcode and selected delivery option." : ""}` : "Delivery is quoted at checkout using your postcode and selected delivery option.";
    return asksPublicPickupArea ? `${deliveryAnswer} In-person collection is in Trafalgar Square.` : deliveryAnswer;
  }
  if (asksPublicPickupArea) return "In-person collection is in Trafalgar Square.";

  const parts = source
    .replace(/\r/g, "")
    .split(/\n+|(?<=[.!?])\s+/)
    .map(part => part.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").replace(/^#{1,6}\s*/, "").trim())
    .filter(Boolean)
    .filter(part => !QUOTE_CONTENT_RE.test(part))
    .filter(part => !EQUIPMENT_SETUP_RE.test(part))
    .filter(part => !asksAboutSetup || !/\b(?:set\s+(?:it|them)\s+up|setup|install(?:ed)?|assembl(?:e|ed|y))\b/i.test(part))
    .filter(part => {
      if (QUOTE_STATUS_RE.test(part) && !NON_QUOTE_AVAILABILITY_CONTEXT_RE.test(part)) return false;
      if (/\b(?:free\s+(?:delivery|courier)|(?:delivery|courier)\s+(?:is|will be|would be|comes|remains)\s+(?:free|included|complimentary|at no (?:extra )?(?:cost|charge))|no\s+(?:extra\s+)?(?:delivery|courier)\s+(?:fee|charge|cost))\b/i.test(part)) return false;
      if (/£\s?\d|\b(?:\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\s?(?:GBP|pounds?|quid)\b|\b(?:(?:delivery|courier)\s+(?:costs?|fees?|price|charges?)|cost\s+to\s+deliver)\s*(?:is|of|:)?\s*\d/i.test(part)) return false;
      return true;
    });

  const safeAnswer = parts.join(" ").replace(/\s+/g, " ").trim().slice(0, 600);
  if (!safeAnswer && /\b(?:(?:delivery|courier)\s+(?:fee|cost|price)|cost\s+to\s+deliver|how much.{0,35}(?:deliver|courier))\b/i.test(question)) return "Delivery is quoted at checkout using your postcode and selected delivery option.";
  return safeAnswer;
}

const EXPLICIT_NO_ADD_ON_RE = /\b(?:no\s+(?:more\s+)?(?:extras?|additional|optional|accessor(?:y|ies)|add[ -]?ons?|lens(?:es)?|mics?|microphones?)|without\s+(?:any\s+)?(?:extras?|additional|optional|accessor(?:y|ies)|add[ -]?ons?|lens(?:es)?|mics?|microphones?)|(?:camera|body|kit|package)\s+only|(?:just|only)\s+(?:the\s+)?(?:camera|body|requested\s+(?:item|gear)|kit)\b)/i;
const REMOVE_ALL_LENSES_RE = /^\s*(?:please\s+)?(?:also\s+)?(?:remove|exclude)\s+(?:(?:the|any|all|all\s+the)\s+)?lens(?:es)?(?:\s+please)?[.!]?\s*$/i;

export function lensRemovedInConversation(messages: { role?: string; content?: unknown }[]): boolean {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message.role !== "user") continue;
    const text = String(message.content ?? "");
    if (REMOVE_ALL_LENSES_RE.test(text)) return true;
    if (equipmentModelTokens(text).length === 1 && explicitlyRequiresOriginal(text) && !/\b\d{1,3}(?:\s*[-–—]\s*\d{1,3})?\s*mm\b/i.test(text)) return true;
    if (/\b(?:add|include|also want|also need)\b.{0,60}(?:\blens(?:es)?\b|\b\d{1,3}(?:\s*[-–—]\s*\d{1,3})?\s*mm\b)/i.test(text)) return false;
  }
  return false;
}

export function removedLensFocals(messages: { role?: string; content?: unknown }[]): string[] {
  const actions = new Map<string, boolean>();
  for (const message of messages) {
    if (message.role !== "user") continue;
    const text = String(message.content ?? "");
    if (!/^\s*(?:please\s+)?(?:also\s+)?(?:remove|exclude|add|include)\s+/i.test(text)) continue;
    const removed = /^\s*(?:please\s+)?(?:also\s+)?(?:remove|exclude)\b/i.test(text);
    if (removed ? /\b(?:add|include)\b/i.test(text) : /\b(?:remove|exclude)\b/i.test(text)) continue;
    for (const match of text.matchAll(/\b(\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?\s*mm\b/gi)) {
      actions.set([match[1], match[2]].filter(Boolean).join("-"), removed);
    }
  }
  return [...actions].filter(([, removed]) => removed).map(([focal]) => focal);
}

export function explicitAddedLensInConversation(messages: { role?: string; content?: unknown }[]): string | undefined {
  const removedFocals = new Set<string>();
  const focal = (value: string) => value.match(/\b(\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?\s*mm\b/i)?.slice(1).filter(Boolean).join("-");
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message.role !== "user") continue;
    const text = String(message.content ?? "").trim();
    if (REMOVE_ALL_LENSES_RE.test(text)) return undefined;
    if (equipmentModelTokens(text).length === 1 && explicitlyRequiresOriginal(text) && !/\b\d{1,3}(?:\s*[-–—]\s*\d{1,3})?\s*mm\b/i.test(text)) return undefined;
    if (/\b(?:camera|body)\s+only\b|\b(?:only|just)\s+(?:the\s+)?(?:camera|body)\b/i.test(text)) return undefined;
    if (/\b(?:remove|exclude)\b/i.test(text)) { const removed = focal(text); if (removed) removedFocals.add(removed); }
    const match = text.match(/^(?:please\s+)?(?:also\s+)?(?:add|include)\s+(?:(?:a|an|the)\s+)?((?:(?:sony|canon|nikon|sigma|tamron|panasonic|zeiss)\s+)?\d{1,3}(?:\s*[-–—]\s*\d{1,3})?\s*mm(?:\s+f\s*\/?\s*\d+(?:\.\d+)?)?(?:\s+lens)?)(?:\s+please)?[.!]?$/i);
    if (match && !removedFocals.has(focal(match[1]) ?? "")) return match[1].trim();
  }
  return undefined;
}

export function isExplicitAdditiveModelFollowUp(priorText: string, latestText: string): boolean {
  return /\b(?:also\s+(?:add|include|need|want)|(?:add|include)\b.{0,80}\b(?:too|as\s+well))\b/i.test(latestText) &&
    !/\b(?:instead|replace|swap|remove|without|exclude|not|don't|dont)\b/i.test(`${priorText} ${latestText}`);
}

const EXPLICIT_OPTIONAL_ADD_ON_REQUEST_RE = /\b(?:what\s+else\s+(?:do\s+i\s+need|should\s+i\s+(?:get|add|include|bring))|(?:which|what)\s+(?:compatible\s+)?(?:lens(?:es)?|cameras?|mics?|microphones?|audio|lighting|gimbal|tripods?|monitors?|filters?|batter(?:y|ies)|accessories|extras?|upgrades?)\s+(?:would|should|do|can)|(?:recommend|suggest).{0,48}\b(?:lens|lenses|cameras?|mic|mics|microphones?|audio|lighting|gimbal|tripods?|monitors?|filters?|batter(?:y|ies)|accessories|extras?|add[ -]?ons?|upgrades?)\b|\b(?:build|make|put\s+together|assemble|plan)\b.{0,40}\bkit\b|\b(?:full|complete)\s+(?:gear\s+|camera\s+|interview\s+|production\s+|film\s+|video\s+)?kit\b|\b(?:interview|camera|production|film|video)\s+kit\b)/i;
const NO_OPTIONAL_RECOMMENDATIONS_RE = /\b(?:don't|dont|do\s+not|never|please\s+do\s+not)\s+(?:recommend|suggest|offer|add|include|want|need)\s+(?:me\s+)?(?:any\s+|more\s+|additional\s+|optional\s+)*(?:accessories|extras?|add[ -]?ons?|lenses?|mics?|microphones?|gimbals?|tripods?|monitors?|filters?|batter(?:y|ies))\b/i;

/** Deterministically respect a customer's request to limit a quote to named gear. */
export function explicitlyNoOptionalAddOns(value: unknown): boolean {
  const text = String(value ?? "");
  const alternativeText = text.replace(/\b(?:no|without)\s+(?:any\s+)?lens(?:es)?\b(?=[\s\S]{0,100}\b(?:recommend|suggest)\s+(?:(?:me|a|an|the|some|any|compatible|matching)\s+)*(?:batter(?:y|ies)|gimbals?)\b)/i, "");
  return EXPLICIT_NO_ADD_ON_RE.test(alternativeText)
    || /\b(?:no|without)\s+(?:any\s+)?(?:paid|chargeable)\s+(?:extras?|accessor(?:y|ies)|add[ -]?ons?)\b/i.test(text)
    || /\b(?:don't|dont|do\s+not|won't|wont|will\s+not)\s+(?:want\s+to\s+)?pay\s+(?:extra\s+)?for\s+(?:any\s+)?(?:extras?|accessor(?:y|ies)|add[ -]?ons?)\b/i.test(text)
    || /\b(?:nothing|none)\s+that\s+(?:costs?|charges?)\s+(?:me\s+)?extra\b/i.test(text)
    || optionalAddOnBudget(text) === null;
}

export function optionalAddOnBudget(value: unknown, allowFollowup = false): { limit: number; basis: "day" | "total"; inclusive: boolean } | null | undefined {
  const text = String(value ?? "");
  if (!EXPLICIT_OPTIONAL_ADD_ON_REQUEST_RE.test(text) && !(allowFollowup && /^(?:(?:and|but|also)\s+)?(?:(?:it|that|the\s+(?:lens|battery|accessory|extra|add[ -]?on))\s+(?:must|should|needs?\s+to|has\s+to)\s+(?:cost|be)|only\s+if\s+(?:it|that)\s+(?:costs?|is)|(?:under|below|less\s+than|up\s+to|no\s+more\s+than))\b/i.test(text.trim()))) return undefined;
  const budgets = [...text.matchAll(/\b(under|below|less\s+than|no\s+more\s+than|up\s+to|maximum|max|budget|only\s+if)\b[^.!?£\d]{0,50}(?:£\s*(\d+(?:\.\d{1,2})?)|(\d+(?:\.\d{1,2})?)\s*(?:pounds?|gbp|quid)\b)/gi)];
  if (!budgets.length) return undefined;
  if (budgets.length !== 1) return null;
  const match = budgets[0];
  const tail = text.slice((match.index ?? 0) + match[0].length, (match.index ?? 0) + match[0].length + 60);
  const basisMatch = tail.match(/^\s*(?:per\s+(day|rental)|a\s+(day)|(?:in\s+)?(total)|for\s+the\s+(?:whole|entire)\s+(rental|hire))\b/i);
  const limit = Number(match[2] ?? match[3]);
  if (!basisMatch || !Number.isFinite(limit) || limit < 0 || limit > 100000) return null;
  const basis = /day/i.test(basisMatch[0]) ? "day" : "total";
  return { limit, basis, inclusive: !/^(?:under|below|less\s+than)$/i.test(match[1]) };
}

export function optionalAddOnBudgetInConversation(messages: { role?: string; content?: unknown }[]): ReturnType<typeof optionalAddOnBudget> {
  let budget: ReturnType<typeof optionalAddOnBudget>;
  let priorRequestedExtra = false;
  let ambiguousText = "";
  let askedBasis = false;
  for (const message of messages) {
    if (message.role === "assistant") {
      askedBasis = /\bper\s+day\b[^?]{0,80}\b(?:whole|entire|total)\s+(?:rental|hire)\b|\b(?:whole|entire|total)\s+(?:rental|hire)\b[^?]{0,80}\bper\s+day\b/i.test(String(message.content ?? ""));
      continue;
    }
    if (message.role !== "user") continue;
    const text = String(message.content ?? "");
    const clarification: boolean = askedBasis && budget === null && /^(?:for\s+the\s+(?:whole|entire)\s+(?:rental|hire)|(?:in\s+)?total|per\s+day|a\s+day)[.?!\s]*$/i.test(text.trim());
    const parsed: ReturnType<typeof optionalAddOnBudget> = clarification ? optionalAddOnBudget(`${ambiguousText.replace(/[.?!\s]+$/, "")} ${text}`, true) : optionalAddOnBudget(text, priorRequestedExtra);
    if (parsed !== undefined) budget = parsed;
    if (parsed === null) ambiguousText = text;
    priorRequestedExtra = explicitlyRequestsOptionalAddOns(text) || (priorRequestedExtra && parsed !== undefined);
    askedBasis = false;
  }
  return budget;
}

/** Clear production contexts can justify one optional, live-checked addition. */
export function explicitlyRequestsOptionalAddOns(value: unknown): boolean {
  const text = String(value ?? "");
  return EXPLICIT_OPTIONAL_ADD_ON_REQUEST_RE.test(text) && !explicitlyNoOptionalAddOns(text) && !NO_OPTIONAL_RECOMMENDATIONS_RE.test(text);
}

export function requestedOptionalAddOnTypes(messages: { role?: string; content?: unknown }[]): string[] | null {
  const types: [RegExp, string][] = [
    [/\b(?:lens(?:es)?|glass)\b/i, "lens"], [/\bcameras?\b/i, "camera-body"], [/\bbatter(?:y|ies)\b/i, "battery"],
    [/\bgimbals?\b/i, "gimbal"], [/\b(?:nd\s+)?filters?\b/i, "nd-filter"],
    [/\b(?:mics?|microphones?|audio)\b/i, "wireless-mic"], [/\b(?:lights?|lighting)\b/i, "light"],
    [/\btripods?\b/i, "tripod"], [/\bmonitors?\b/i, "monitor"],
  ];
  for (const message of [...messages].reverse()) {
    if (message.role !== "user") continue;
    const text = String(message.content ?? "");
    const request = text.match(/\b(?:recommend|suggest)\s+(?:me\s+)?(?:a|an|the|some|any|compatible|matching|good|suitable|best|another|different|new|one|two|three|and|or|\s)*(?:lens(?:es)?|cameras?|glass|batter(?:y|ies)|gimbals?|(?:nd\s+)?filters?|mics?|microphones?|audio|lights?|lighting|tripods?|monitors?)\b/i)
      ?? text.match(/\b(?:which|what)\s+(?:compatible\s+|matching\s+)?(?:lens(?:es)?|cameras?|glass|batter(?:y|ies)|gimbals?|(?:nd\s+)?filters?|mics?|microphones?|audio|lights?|lighting|tripods?|monitors?)\b/i);
    if (request) {
      const remainder = text.slice((request.index ?? 0) + request[0].length);
      const additional = remainder.match(/^(?:\s*(?:,|and|or)\s*(?:(?:a|an|the|some|any|compatible|matching)\s+)?(?:lens(?:es)?|cameras?|glass|batter(?:y|ies)|gimbals?|(?:nd\s+)?filters?|mics?|microphones?|audio|lights?|lighting|tripods?|monitors?)\b)*/i)?.[0] ?? "";
      return types.filter(([pattern]) => pattern.test(request[0] + additional)).map(([, type]) => type);
    }
    if (explicitlyRequestsOptionalAddOns(text)) return null;
  }
  return null;
}

const CLEAR_SHOOT_CONTEXT_RE = /\b(?:interview|documentary|commercial|music video|wedding|podcast|live stream|livestream|conference|event|concert|performance|sports?|wildlife|run[ -]and[ -]gun|handheld|low[ -]light|studio shoot|talking head|corporate (?:film|video|shoot)|product shoot|night shoot)\b/i;

function directPreferenceAnswer(value: string): boolean | null {
  const text = value.trim();
  const dated = text.match(/^(yes(?:\s+please)?|yeah|yep|sure(?:\s+please)?|please|no(?:\s*,?\s*(?:thanks|thank\s+you))?)[,.!]\s*(.+)$/i);
  const dateWords = /^(?:(?:for|on|from|to|until|at|the|of|and|am|pm|today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|\d{1,4}(?:st|nd|rd|th)?)\s*|[:,.\/-])+$/i;
  const hasDate = dated && /\d|\b(?:today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(dated[2]);
  const answer = (dated && hasDate && dateWords.test(dated[2]) ? dated[1] : text).replace(/[,!.]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
  if (/^(?:yes|yeah|yep|sure|please|yes please|sure please)$/.test(answer)) return true;
  if (/^(?:no|no thanks|no thank you)$/.test(answer)) return false;
  return null;
}

/** Offer at most one optional add-on for an explicit ask or a clear shoot need.
 * A camera-only or no-extras instruction always wins over contextual selling.
 */
export function shouldSuggestOptionalAddOns(value: unknown): boolean {
  const text = String(value ?? "");
  if (explicitlyNoOptionalAddOns(text) || NO_OPTIONAL_RECOMMENDATIONS_RE.test(text)) return false;
  return explicitlyRequestsOptionalAddOns(text) || CLEAR_SHOOT_CONTEXT_RE.test(text);
}

export function optionalAddOnsAllowedInConversation(messages: { role?: string; content?: unknown }[]): boolean {
  let contextualNeed = false;
  const budget = optionalAddOnBudgetInConversation(messages);
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message.role !== "user") continue;
    const text = String(message.content ?? "");
    if ((explicitlyNoOptionalAddOns(text) && !(optionalAddOnBudget(text) === null && budget != null)) || NO_OPTIONAL_RECOMMENDATIONS_RE.test(text)) return false;
    const previous = messages[index - 1];
    const question = previous?.role === "assistant" ? String(previous.content ?? "").trim() : "";
    const asksForOneExtra = /(?:would|can|could|shall|may)\s+(?:you|i|we)\s+(?:like\s+(?:me\s+)?to\s+(?:see|suggest|recommend|offer)\s+|like\s+|(?:suggest|recommend|offer)\s+(?:you\s+)?)(?:(?:a|an|any|some|the|compatible|matching)\s+){0,3}(?:accessories|extras?|add[ -]?ons?)\s*\?\s*$/i.test(question);
    const answer = directPreferenceAnswer(text);
    if (asksForOneExtra && (question.match(/\?/g) ?? []).length === 1) {
      if (answer !== null) return answer;
      if (/^\s*(?:yes|yeah|yep|sure|no)\b/i.test(text) && /\b(?:but|if|unless|only|except|not)\b/i.test(text)) return false;
    }
    if (explicitlyRequestsOptionalAddOns(text) || (budget != null && EXPLICIT_OPTIONAL_ADD_ON_REQUEST_RE.test(text) && optionalAddOnBudget(text) === null)) return true;
    if (CLEAR_SHOOT_CONTEXT_RE.test(text)) contextualNeed = true;
  }
  return contextualNeed;
}

const EXPLICIT_ALTERNATIVES_RE = /\b(?:alternatives?\s+(?:are\s+)?(?:welcome|fine|okay|ok|acceptable)|substitutes?\s+(?:are\s+)?(?:welcome|fine|okay|ok|acceptable)|(?:open|happy|willing)\s+to\s+(?:(?:consider|accept|use)\s+)?(?:(?:a|an|the|any|some|closest)\s+)?(?:[a-z0-9-]+\s+){0,2}(?:alternatives?|substitutes?)|(?:show|suggest|recommend|offer|find|check)\s+(?:me\s+)?(?:some\s+|any\s+|the\s+closest\s+)?(?:alternatives?|substitutes?|similar(?:\s+(?:items?|models?|gear|cameras?))?|equivalent(?:s)?|other\s+options)|closest\s+(?:matches|options)|any\s+(?:similar|comparable|equivalent|other)\s+(?:items?|models?|options|gear|cameras?))\b/i;
const EXPLICIT_NO_ALTERNATIVES_RE = /\b(?:no|without|not|don't|dont|do\s+not|never|can't|cannot)\s+(?:any\s+)?(?:alternatives?|substitutes?|other\s+options)\b|\b(?:not|don't|dont|do\s+not|never|can't|cannot)\s+(?:(?:be|feel)\s+)?(?:open|happy|willing|interested)\s+(?:to|in)\s+(?:(?:consider|accept|use|see)\s+)?(?:(?:a|an|the|any|some|closest)\s+)?(?:[a-z0-9-]+\s+){0,2}(?:alternatives?|substitutes?|other\s+options)\b|\b(?:don't|dont|do\s+not|never|can't|cannot)\s+(?:show|suggest|recommend|offer|find|check|want|need)\s+(?:me\s+)?(?:any\s+|some\s+)?(?:alternatives?|substitutes?|other\s+options)\b|\bexact\s+(?:model|item|configuration)\s+only\b/i;

function alternativeQuestionScope(question: string): string | null | undefined {
  if ((question.match(/\?/g) ?? []).length !== 1) return undefined;
  if (/\bwould you like me to check alternatives\?\s*$/i.test(question)) return null;
  const match = question.match(/(?:would|could|can|shall|should|may)\s+(?:you|i|we)\s+(?:like\s+(?:(?:me\s+)?to\s+(?:(?:see|suggest|recommend|offer)\s+)?)?|be\s+open\s+to\s+|consider\s+|accept\s+|see\s+|show\s+(?:you\s+)?|suggest\s+|recommend\s+|offer\s+(?:you\s+)?)(?:(?:a|an|any|some|the|similar|compatible|available)\s+){0,3}(?:alternatives?|substitutes?|other\s+options)(?:\s+for\s+(?:the\s+)?([^?.!]+))?\s*\?\s*$/i);
  return match ? match[1] ?? null : undefined;
}

function hasAlternativeFollowupRestriction(text: string): boolean {
  return /\b(?:nothing|none|not|no\s+item|no\s+alternative|no\s+substitute)\s+(?:costing\s+)?(?:over|above|more\s+than|exceeding)\s+(?:£\s*\d|\d+(?:\.\d+)?\s*(?:gbp|pounds?|quid)\b)/i.test(text)
    || /^\s*(?:(?:yes|sure|okay|ok)[,.!]?\s*)?(?:(?:but\s+)?(?:only\s+if|provided(?:\s+that)?|as\s+long\s+as|unless)\b|(?:but\s+)?(?:no|not|except|excluding|other\s+than)\s+(?:the\s+)?(?:[a-z]+[\s-]*\d|£\s*\d)|(?:but\s+)?(?:only\s+)?(?:under|below|less\s+than|no\s+more\s+than|maximum|max)\s+£\s*\d|(?:they|those|these|alternatives|substitutes)\s+(?:must|need\s+to|have\s+to|should)\s+(?:be|have|include|support|cost)\b|(?:but\s+)?only\s+(?:sony|canon|nikon|panasonic|blackmagic|sigma|tamron|full[-\s]frame)\b)/i.test(text);
}

function hasUnverifiedAlternativeCondition(text: string): boolean {
  const sentences = text.split(/[.!?\n]+/);
  const permissionIndex = sentences.findIndex(sentence => EXPLICIT_ALTERNATIVES_RE.test(sentence));
  if (permissionIndex >= 0 && sentences.slice(permissionIndex + 1).some(hasAlternativeFollowupRestriction)) return true;
  return sentences.some(sentence => {
    if (!EXPLICIT_ALTERNATIVES_RE.test(sentence)) return false;
    sentence = sentence.replace(/^\s*if\s+(?:(?:that|the)\s+)?(?:requested|original|exact)\s+(?:item|camera|body|model|gear|equipment)\s+(?:is|are)\s+(?:unavailable|out\s+of\s+stock)\s*,\s*/i, "");
    if (/\b(?:except|excluding|other\s+than|but\s+not)\b/i.test(sentence)) return true;
    if (/(?:£\s*\d|\b\d+(?:\.\d+)?\s*(?:gbp|pounds?|quid)\b|\b(?:budget|cheaper|less\s+expensive|maximum\s+price|price\s+limit)\b)/i.test(sentence)) return true;
    if (/\b(?:must|need\s+to|have\s+to|should)\s+(?:be|have|include|support)\b|\bonly\s+(?!for\b)(?:sony|canon|nikon|panasonic|blackmagic|sigma|tamron|full[-\s]frame|[a-z]+\s+mount)\b/i.test(sentence)) return true;
    const conditional = sentence.match(/\b(?:only\s+if|if|provided(?:\s+that)?|as\s+long\s+as|unless)\b(.+)/i);
    if (!conditional) return false;
    return !/^(?:\s+(?:the\s+)?(?:requested|original|exact)\s+(?:item|camera|model|gear|equipment)\s+(?:is|are)\s+(?:unavailable|out\s+of\s+stock))\s*$/i.test(conditional[1]);
  });
}

function explicitlyRequiresOriginal(text: string): boolean {
  if (/\b(?:only|just)\s+(?:(?:the|a|an)\s+)?(?:(?:sony|canon|nikon|panasonic|blackmagic)\s+)?[a-z]+[\s-]*\d[\w-]*\s+(?:alternatives?|substitutes?)\b/i.test(text)) return false;
  if (/\b(?:only|just)\s+(?:(?:the|a|an)\s+)?\d{1,3}(?:\s*[-–—]\s*\d{1,3})?\s*mm\s+(?:lens\s+)?(?:alternatives?|substitutes?)\b/i.test(text)) return false;
  if (/\b(?:only|just)\s+(?:(?:want|need|quote|hire|rent|the|a|an)\s+){0,3}(?:original|requested|exact)(?:\s+(?:item|model|camera|gear|equipment))?\b/i.test(text)) return true;
  if (/\b(?:only|just)\s+(?:(?:want|need|quote|hire|rent|the|a|an)\s+){0,3}\d{1,3}(?:\s*[-–—]\s*\d{1,3})?\s*mm\b/i.test(text)) return true;
  return equipmentModelTokens(text).length > 0 && /\b(?:only|just)\s+(?:(?:want|need|quote|hire|rent|the|a|an)\s+){0,3}(?:(?:sony|canon|nikon|panasonic|blackmagic)\s+)?[a-z]+[\s-]*\d/i.test(text);
}

/** Substitutions are used only when the customer explicitly welcomes them. */
export function explicitlyAllowsAlternatives(value: unknown): boolean {
  const text = String(value ?? "");
  return EXPLICIT_ALTERNATIVES_RE.test(text) && !EXPLICIT_NO_ALTERNATIVES_RE.test(text) && !explicitlyRequiresOriginal(text) && !hasUnverifiedAlternativeCondition(text);
}

export function alternativesAllowedInConversation(messages: { role?: string; content?: unknown }[]): boolean {
  const earlierRestriction = (beforeIndex: number) => messages.slice(0, beforeIndex).some(message =>
    message.role === "user" && (hasUnverifiedAlternativeCondition(String(message.content ?? "")) ||
      String(message.content ?? "").split(/[.!?\n]+/).some(hasAlternativeFollowupRestriction)),
  );
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message.role !== "user") continue;
    const text = String(message.content ?? "");
    if (EXPLICIT_NO_ALTERNATIVES_RE.test(text) || explicitlyRequiresOriginal(text)) return false;
    if (EXPLICIT_ALTERNATIVES_RE.test(text)) return !hasUnverifiedAlternativeCondition(text);
    if (hasAlternativeFollowupRestriction(text)) return false;
    const preceding = messages[index - 1];
    const question = preceding?.role === "assistant" ? String(preceding.content ?? "").trim() : "";
    const questionScope = alternativeQuestionScope(question);
    const answer = directPreferenceAnswer(text);
    if (questionScope !== undefined && answer !== null) return answer && !earlierRestriction(index);
  }
  return false;
}

export type AlternativeBudgetCap = {
  amountPence: number;
  basis: "per_day" | "rental_total" | "per_item";
  inclusive: boolean;
};

function normalizeAlternativeBudget(value: string): string {
  return value.replace(/\b(?:nothing\s+over|not\s+over|not\s+more\s+than|(?:(?:my|our|the)\s+)?(?:(?:maximum|max)\s+)?budget\s*(?:is|of|:))(?=\s*£)/i, "no more than");
}

function alternativeBudgetBasisAnswer(value: unknown): string | null {
  const answer = String(value ?? "").trim().match(/^(?:it(?:'s| is)\s+)?(?:per|each|a|the|for the)\s+(day|item|rental|booking|whole rental|entire rental|full rental|whole booking|entire booking|full booking)(?:\s*,?\s+please)?[.!]?$/i);
  if (!answer) return null;
  return answer[1].toLowerCase() === "day" ? "per day" : answer[1].toLowerCase() === "item" ? "per item" : "for the whole rental";
}

export function parseAlternativeBudgetCap(value: unknown): AlternativeBudgetCap | null {
  if (typeof value !== "string") return null;
  const text = normalizeAlternativeBudget(value.trim());
  const amounts = [...text.matchAll(/£\s*(\d+(?:\.\d{1,2})?)(?!\d|[.,]\d)/g)];
  if (amounts.length !== 1 || /\b(?:or|between)\b|\b\d+(?:\.\d+)?\s*(?:gbp|pounds?|quid)\b/i.test(text)) return null;
  const amount = amounts[0];
  const before = text.slice(0, amount.index);
  const relation = before.match(/\b(no\s+more\s+than|at\s+most|up\s+to|maximum(?:\s+of)?|max(?:imum)?|under|below|less\s+than)\s*$/i);
  if (!relation || /[-\d.]\s*$/.test(before)) return null;
  const after = text.slice((amount.index ?? 0) + amount[0].length);
  const perDay = /\b(?:per\s+day|a\s+day|daily)\b/i.test(after);
  const rentalTotal = /\b(?:for\s+(?:the\s+)?(?:whole|entire|full)\s+(?:rental|booking)|(?:rental|booking)\s+total|total\s+(?:for\s+the\s+)?(?:rental|booking))\b/i.test(after);
  const perItem = /\b(?:per\s+item|each\s+item)\b/i.test(after);
  if (Number(perDay) + Number(rentalTotal) + Number(perItem) !== 1) return null;
  const [whole, fraction = ""] = amount[1].split(".");
  const amountPence = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(amountPence) || amountPence <= 0) return null;
  return { amountPence, basis: perDay ? "per_day" : perItem ? "per_item" : "rental_total", inclusive: !/^(?:under|below|less\s+than)$/i.test(relation[1]) };
}

export function alternativeBudgetCapsInConversation(messages: { role?: string; content?: unknown }[]): AlternativeBudgetCap[] {
  let caps: AlternativeBudgetCap[] = [];
  let pending: { amount: string; relation: string; revision: boolean } | null = null;
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index];
    if (message.role !== "user") continue;
    const text = normalizeAlternativeBudget(String(message.content ?? ""));
    const price = text.match(/\b(nothing\s+over|not\s+over|no\s+more\s+than|at\s+most|up\s+to|maximum(?:\s+of)?|max(?:imum)?|under|below|less\s+than)\s*£\s*(\d+(?:\.\d{1,2})?)(?!\d|[.,]\d)/i);
    const parsed = parseAlternativeBudgetCap(text);
    if (price) {
      const revision = /\b(?:actually|instead|change|raise|increase|lower|reduce|new\s+budget)\b/i.test(text);
      pending = { amount: price[2], relation: /^(?:under|below|less\s+than)$/i.test(price[1]) ? "under" : "no more than", revision };
      if (parsed) {
        if (revision) caps = caps.filter(cap => cap.basis !== parsed.basis);
        caps.push(parsed);
        pending = null;
      }
      continue;
    }
    const question = messages[index - 1];
    if (!pending || question?.role !== "assistant" || !/alternative budget per day, per item, or for the full rental\?/i.test(String(question.content ?? ""))) continue;
    const basis = alternativeBudgetBasisAnswer(text);
    if (!basis) continue;
    const cap = parseAlternativeBudgetCap(`${pending.relation} £${pending.amount} ${basis}`);
    if (cap) {
      if (pending.revision) caps = caps.filter(existing => existing.basis !== cap.basis);
      caps.push(cap);
    }
    pending = null;
  }
  return caps;
}

export function alternativeBudgetConsentHistory(messages: { role?: string; content?: unknown }[]): { role?: string; content?: unknown }[] {
  return messages.map((message, index) => {
    if (message.role !== "user") return message;
    let text = normalizeAlternativeBudget(String(message.content ?? ""));
    const question = messages[index + 1];
    const answer = messages[index + 2];
    const clarified = answer?.role === "user" && question?.role === "assistant" && /alternative budget per day, per item, or for the full rental\?/i.test(String(question.content ?? ""))
      ? alternativeBudgetBasisAnswer(answer.content)
      : null;
    if (clarified && !parseAlternativeBudgetCap(text)) {
      text = text.replace(/\b(no\s+more\s+than|at\s+most|up\s+to|maximum(?:\s+of)?|max(?:imum)?|under|below|less\s+than)\s*(£\s*\d+(?:\.\d{1,2})?)(?!\d|[.,]\d)/i, `$1 $2 ${clarified}`);
    }
    if (!parseAlternativeBudgetCap(text)) return message;
    const bound = String.raw`(?:no\s+more\s+than|at\s+most|up\s+to|maximum(?:\s+of)?|max(?:imum)?|under|below|less\s+than)\s*£\s*\d+(?:\.\d{1,2})?\s+(?:per\s+day|a\s+day|daily|per\s+item|each\s+item|for\s+(?:the\s+)?(?:whole|entire|full)\s+(?:rental|booking)|(?:rental|booking)\s+total|total\s+(?:for\s+the\s+)?(?:rental|booking))`;
    const adjacentConsent = new RegExp(String.raw`(alternatives?\s+(?:are\s+)?(?:welcome|fine|okay|ok|acceptable))\s+${bound}`, "i");
    const requestedConsent = new RegExp(String.raw`((?:show|suggest|recommend|offer|find|check)\s+(?:me\s+)?(?:some\s+|any\s+|the\s+closest\s+)?(?:alternatives?|substitutes?|other\s+options))\s+${bound}`, "i");
    const boundOnly = new RegExp(String.raw`^\s*(?:actually[, ]+)?${bound}(?:\s+please)?[.!]?\s*$`, "i");
    const normalized = text.replace(adjacentConsent, "$1").replace(requestedConsent, "$1");
    return { ...message, content: boundOnly.test(normalized) ? "" : normalized };
  });
}

export function alternativeQuoteWithinBudget(quote: GafferEmailQuote, cap: AlternativeBudgetCap): boolean {
  if (quote.requests.some(request => !!request.minimumRentalOffer)) {
    if (!quote.timed || quote.estimated || !quote.requirementsComplete || quote.availabilityIssue) return false;
    const lines = quote.requests.flatMap(request => request.lines);
    if (lines.length && (!quote.stockVerified || quote.total === null)) return false;
    const offers: MinimumRentalOffer[] = [];
    for (const request of quote.requests) {
      if (request.fulfilled === null || !Number.isSafeInteger(request.fulfilled) || request.fulfilled < 0 || request.fulfilled > request.quantity) return false;
      const remaining = request.quantity - request.fulfilled;
      if (!remaining) continue;
      const offer = request.minimumRentalOffer;
      if (!offer || offer.availability !== "available" || !offer.listingId || !offer.end || !offer.returnTime ||
          !Number.isSafeInteger(offer.rentalDays) || offer.rentalDays! < 1 || !Number.isSafeInteger(offer.quantity) || offer.quantity! < 1 ||
          (offer.providedUnits ?? 0) < remaining || !Number.isFinite(offer.total) || offer.total < 0 ||
          !Number.isFinite(offer.sameDayFee) || offer.sameDayFee! < 0) return false;
      offers.push(offer);
    }
    if (!offers.length) return false;
    const extraPence = offers.reduce((sum, offer) => sum + Math.round((offer.total + offer.sameDayFee!) * 100), 0);
    const totalPence = Math.round((quote.total ?? 0) * 100) + extraPence;
    if (!Number.isSafeInteger(totalPence)) return false;
    if (cap.basis === "per_item") {
      const items = [
        ...lines.filter(line => line.alternative).map(line => ({ quantity: line.quantity, total: line.total, fee: quote.sameDayFee ? Math.ceil(Math.round(line.total * 100) / 10) / 100 : 0 })),
        ...offers.filter(offer => offer.alternative).map(offer => ({ quantity: offer.quantity!, total: offer.total, fee: offer.sameDayFee! })),
      ];
      return items.length > 0 && items.every(item => {
        const cost = Math.round((item.total + item.fee) * 100);
        const limit = cap.amountPence * item.quantity;
        return Number.isSafeInteger(item.quantity) && item.quantity > 0 && Number.isSafeInteger(cost) && cost >= 0 && Number.isSafeInteger(limit) && (cap.inclusive ? cost <= limit : cost < limit);
      });
    }
    const days = offers[0].rentalDays!;
    if (cap.basis === "per_day" && (offers.some(offer => offer.rentalDays !== days) || (lines.length > 0 && quote.days !== days))) return false;
    const limit = cap.amountPence * (cap.basis === "per_day" ? days : 1);
    return Number.isSafeInteger(limit) && (cap.inclusive ? totalPence <= limit : totalPence < limit);
  }
  if (!quote.timed || !quote.stockVerified || !quote.complete || quote.total === null ||
      !Number.isSafeInteger(quote.days) || quote.days < 1 || !Number.isFinite(quote.total) || quote.total < 0 ||
      quote.requests.some(request => !!request.minimumRentalOffer)) return false;
  const totalPence = Math.round(quote.total * 100);
  if (!Number.isSafeInteger(totalPence)) return false;
  if (cap.basis === "per_item") {
    const alternatives = quote.requests.flatMap(request => request.lines.filter(line => line.alternative));
    if (!alternatives.length) return false;
    return alternatives.every(line => {
      if (!Number.isSafeInteger(line.quantity) || line.quantity < 1 || !Number.isFinite(line.total) || line.total < 0) return false;
      const linePence = Math.round(line.total * 100);
      const limit = cap.amountPence * line.quantity;
      if (!Number.isSafeInteger(linePence) || !Number.isSafeInteger(limit)) return false;
      const conservativePence = quote.sameDayFee ? Math.ceil(linePence * 1.1) : linePence;
      return Number.isSafeInteger(conservativePence) && (cap.inclusive ? conservativePence <= limit : conservativePence < limit);
    });
  }
  const limit = cap.basis === "per_day" ? cap.amountPence * quote.days : cap.amountPence;
  return Number.isSafeInteger(limit) && (cap.inclusive ? totalPence <= limit : totalPence < limit);
}

export function alternativeBudgetNeedsBasis(messages: { role?: string; content?: unknown }[]): boolean {
  let alternativesRequested = false;
  let ambiguousBudget = false;
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index];
    if (message.role !== "user") continue;
    const text = String(message.content ?? "");
    const previous = messages[index - 1];
    const priceBound = /(?:£\s*\d|\b\d+(?:\.\d+)?\s*(?:gbp|pounds?|quid)\b)/i.test(text) && /\b(?:budget|limit|maximum|max|under|below|over|above|more\s+than|less\s+than|cost)\b/i.test(text);
    if (EXPLICIT_NO_ALTERNATIVES_RE.test(text) && !priceBound) {
      alternativesRequested = false;
      ambiguousBudget = false;
      continue;
    }
    if (EXPLICIT_ALTERNATIVES_RE.test(text) || (previous?.role === "assistant" && alternativeQuestionScope(String(previous.content ?? "")) !== undefined && directPreferenceAnswer(text) === true)) alternativesRequested = true;
    if (priceBound) {
      const normalizedCap = parseAlternativeBudgetCap(text);
      ambiguousBudget = !normalizedCap;
    } else if (ambiguousBudget && previous?.role === "assistant" && /alternative budget per day, per item, or for the full rental\?/i.test(String(previous.content ?? "")) && alternativeBudgetBasisAnswer(text)) {
      ambiguousBudget = false;
    }
  }
  return alternativesRequested && ambiguousBudget;
}

function alternativeScopeMatchesSubject(scope: string, subject: string): boolean {
  const models = [...new Set(equipmentModelTokens(scope))];
  if (models.length) return models.length === 1 && equipmentModelTokens(subject).includes(models[0]);
  const focal = (value: string) => [...value.matchAll(/\b(\d{1,3})\s*(?:[-–—]\s*(\d{1,3})\s*)?mm\b/gi)]
    .map(match => `${match[1]}${match[2] ? `-${match[2]}` : ""}`);
  const scopedFocals = focal(scope), subjectFocals = focal(subject);
  if (scopedFocals.length !== 1 || subjectFocals.length !== 1 || scopedFocals[0] !== subjectFocals[0]) return false;
  if (/\b(?:cameras?|bodies|body)\b/i.test(subject) || equipmentModelTokens(subject).length) return false;
  const brand = scope.match(/\b(?:sony|canon|nikon|panasonic|blackmagic|sigma|tamron)\b/i)?.[0];
  if (brand && !new RegExp(`\\b${brand}\\b`, "i").test(subject)) return false;
  const mount = scope.match(/\b(?:e|rf|ef|pl|l|z)[-\s]?mount\b/i)?.[0];
  if (mount && !new RegExp(`\\b${mount.replace(/[-\s]+/g, "[-\\s]?")}\\b`, "i").test(subject)) return false;
  const aperture = scope.match(/\bf\s*\/?\s*(\d+(?:\.\d+)?)/i)?.[1];
  if (aperture && subject.match(/\bf\s*\/?\s*(\d+(?:\.\d+)?)/i)?.[1] !== aperture) return false;
  return true;
}

export function alternativesAllowedForSubject(messages: { role?: string; content?: unknown }[], subject: string): boolean {
  if (!alternativesAllowedInConversation(messages)) return false;
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message.role !== "user") continue;
    const text = String(message.content ?? "");
    const previous = messages[index - 1];
    const questionScope = previous?.role === "assistant" ? alternativeQuestionScope(String(previous.content ?? "").trim()) : undefined;
    if (questionScope !== undefined && directPreferenceAnswer(text) === true) {
      if (questionScope === null) return true;
      return alternativeScopeMatchesSubject(questionScope, subject);
    }
    if (!EXPLICIT_ALTERNATIVES_RE.test(text)) continue;
    const sentence = text.split(/[.!?\n]+/).find(part => EXPLICIT_ALTERNATIVES_RE.test(part)) ?? text;
    const scope = sentence.match(/\bonly\s+(?:the\s+)?([^,;.!?\n]+?)\s+(?:alternatives?|substitutes?)\b/i) ?? sentence.match(/\bonly\s+for\s+(?:the\s+)?([^,;.!?\n]+)/i) ?? sentence.match(/\bfor\s+(?:the\s+)?([^,;.!?\n]+?)\s+only\b/i) ?? sentence.match(/\bfor\s+(?:the\s+)?([^,;.!?\n]+)/i);
    if (!scope) return true;
    return alternativeScopeMatchesSubject(scope[1], subject);
  }
  return true;
}

/** The email lead is evidence, not an LLM availability assurance. */
export function gafferEmailQuoteIntro(quote: GafferEmailQuote): string {
  const name = (request: GafferEmailQuote["requests"][number]) => request.displaySubject || request.subject;
  const requested = quote.requests.map(request => request.quantity === 1 ? name(request) : request.quantity + " × " + name(request)).join(", ") || "the requested items";
  const count = (request: GafferEmailQuote["requests"][number]) => request.fulfilled === null
    ? "I couldn't verify stock for " + name(request)
    : request.fulfilled === 0
      ? "I couldn't find " + name(request) + " available"
      : request.fulfilled < request.quantity
        ? "I can supply " + request.fulfilled + " of the " + request.quantity + " requested " + name(request)
        : request.quantity === 1
          ? "I have the requested " + name(request) + " available"
          : "I can supply all " + request.quantity + " requested " + name(request);
  const date = (value: string) => new Date(value + "T12:00:00Z").toLocaleDateString("en-GB", {
    day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London",
  });
  const period = quote.start === quote.end ? date(quote.start) : date(quote.start) + " to " + date(quote.end);
  const duration = quote.days + " rental day" + (quote.days === 1 ? "" : "s");
  const quotedTotal = quote.memberBenefit?.total ?? quote.total;
  const memberSaving = quote.memberBenefit
    ? ` This includes one ${quote.memberBenefit.label} saving of £${quote.memberBenefit.saving.toFixed(2)}; no member benefits are stacked.`
    : "";
  const priceBreakdown = gafferQuotePriceBreakdown(quote);
  const maximumCostLabel = quote.complete && !quote.requests.some(request => request.lines.some(line => line.alternative))
    ? "The maximum gear hire cost across those time windows"
    : "The maximum hire cost for the listed gear across those time windows";
  const price = quotedTotal === null ? "" : quote.timeWindowPricingConservative
    ? " " + maximumCostLabel + " is " + priceBreakdown + " for " + duration + "; the final amount may be lower once the exact times are set." + (quote.sameDayFee ? "" : memberSaving)
    : " Gear hire is " + priceBreakdown + " for " + duration + "." + (quote.sameDayFee ? "" : memberSaving);
  const timeWindow = quote.timeWindowPricingConservative
    ? " I checked " +
      (quote.pickupTimeWindow ? "the pickup window (" + quote.pickupTimeWindow.from + "–" + quote.pickupTimeWindow.to + ")" : "pickup at " + quote.pickupTime) +
      " and " +
      (quote.returnTimeWindow ? "the return window (" + quote.returnTimeWindow.from + "–" + quote.returnTimeWindow.to + ")" : "return at " + quote.returnTime) +
      ", using the earliest pickup and latest return."
    : "";

  const minimumPeriodRequests = quote.requests.filter(request => request.minimumRentalOffer);
  if (minimumPeriodRequests.length) {
    const offers = minimumPeriodRequests.map(request => {
      const offer = request.minimumRentalOffer!;
      const partial = request.fulfilled === null
        ? ` I couldn't confirm the requested ${request.displaySubject ?? request.subject} for the current rental period.`
        : request.fulfilled > 0 && request.fulfilled < request.quantity
          ? ` I can supply ${request.fulfilled} of ${request.quantity} ${request.displaySubject ?? request.subject} for the current ${quote.days}-day rental.`
          : "";
      const remaining = request.fulfilled === null ? 0 : request.quantity - request.fulfilled;
      const partialOption = offer.availability === "available" && offer.providedUnits && offer.providedUnits < remaining
        ? ` It covers ${offer.providedUnits} of the ${remaining} still needed.` : "";
      return `${partial} ${minimumRentalOfferText(offer, { links: true })}${partialOption}`.trim();
    });
    const otherRequests = quote.requests.filter(request => !request.minimumRentalOffer);
    const otherConfirmed = otherRequests.filter(request => request.fulfilled !== null && request.fulfilled > 0).map(count);
    const otherStatus = otherConfirmed.length ? `For the other gear, I can supply ${otherConfirmed.join("; ")}. ` : "";
    const baseTotal = quote.memberBenefit?.total ?? quote.total;
    const basePrice = baseTotal !== null ? ` Gear hire for the confirmed items is ${quote.timeWindowPricingConservative ? "up to " : ""}£${baseTotal.toFixed(2)} for ${duration}.${quote.memberBenefit ? ` This includes one ${quote.memberBenefit.label} saving of £${quote.memberBenefit.saving.toFixed(2)}; no member benefits are stacked.` : ""}` : "";
    const combined = minimumRentalCombinedTotal(quote);
    const combinedPrice = combined !== null && quote.total !== null ? quote.memberBenefit
      ? ` Together, gear hire before membership savings would be ${quote.timeWindowPricingConservative ? "up to " : ""}£${combined.toFixed(2)}. Checkout confirms any eligible saving.`
      : ` Together, gear hire would be ${quote.timeWindowPricingConservative ? "up to " : ""}£${combined.toFixed(2)}.` : "";
    return otherStatus + offers.join(" ") + timeWindow + basePrice + combinedPrice + " " + minimumRentalNextStep(quote);
  }

  if (quote.estimated) return "What pickup and return dates would work? I can check " + requested + ".";
  if (quote.availabilityIssue === "no_common_window") {
    return "I couldn't find one pickup and return window for all the requested gear on " + period + ". Would different times work?";
  }
  if (quote.availabilityIssue === "combined_stock_changed" || quote.requests.some(request => request.availabilityIssue === "combined_stock_changed")) {
    const supplied = quote.requests.filter(request => request.fulfilled !== null && request.fulfilled > 0).map(count).join("; ");
    const shortfalls = quote.requests.filter(request => request.fulfilled !== null && request.fulfilled < request.quantity)
      .map(request => (request.quantity - (request.fulfilled ?? 0)) + " more " + name(request)).join("; ");
    return "The final basket check couldn't fit the full request. " + (supplied || "No quantity was confirmed") + "." +
      (shortfalls ? " Short by " + shortfalls + "." : "") + " Would another pickup or return time work?";
  }
  const stockFailed = quote.availabilityIssue === "stock_check_failed" || quote.requests.some(request => request.availabilityIssue === "stock_check_failed");
  if (stockFailed) {
    const confirmed = quote.requests.filter(request => request.fulfilled !== null && request.fulfilled > 0 && request.availabilityIssue !== "stock_check_failed").map(count).join("; ");
    const unresolved = quote.requests.filter(request => request.fulfilled === null || request.availabilityIssue === "stock_check_failed");
    const items = unresolved.length ? unresolved.map(request => request.quantity + " × " + name(request)).join(", ") : requested;
    return (confirmed ? confirmed + ". " : "") +
      "I couldn't verify stock for " + items + " on " + period + ". No quantity is confirmed for those items; I can recheck.";
  }
  if (!quote.stockVerified) {
    if (!quote.timed && !quote.availabilityWindow) return "What pickup and return times would suit on " + period + "? I need both to check " + requested + ".";
    return "I couldn't verify stock for " + requested + " on " + period + ". No quantity is confirmed yet; I can recheck.";
  }

  if (quote.availabilityWindow?.suggested && !quote.timed) {
    const coverage = quote.requests.map(request => request.fulfilled === request.quantity
      ? count(request)
      : request.fulfilled === 0
        ? "none of the " + request.quantity + " requested " + name(request)
        : request.fulfilled === null
          ? "stock not verified for " + request.quantity + " × " + name(request)
          : request.fulfilled + " of " + request.quantity + " requested " + name(request)).join("; ");
    const lead = quote.complete ? "I can quote " + requested : "The date-only check covers " + coverage;
    const estimateTotal = quote.memberBenefit?.total ?? quote.total;
    const estimate = estimateTotal === null ? "" : " Indicative gear hire is £" + estimateTotal.toFixed(2) + " for " + duration + "." + memberSaving;
    return lead + " for " + period + "." + estimate + " A possible window is pickup at " + quote.availabilityWindow.pickupTime +
      " and return at " + quote.availabilityWindow.returnTime + ". Would that suit? I'll confirm availability once you confirm those times.";
  }

  const partial = quote.requests.filter(request => request.fulfilled !== null && request.fulfilled < request.quantity);
  if (partial.length) {
    const supplied = quote.requests.filter(request => request.fulfilled !== null && request.fulfilled > 0).map(count).join("; ");
    const shortfalls = partial.map(request => (request.quantity - (request.fulfilled ?? 0)) + " more " + name(request)).join("; ");
    return "For " + period + ", " + (supplied || "I couldn't confirm any of the requested quantity") + "." +
      (shortfalls ? " Short by " + shortfalls + "." : " The full basket did not fit at those times.") +
      " Would another pickup or return time work?" + timeWindow + price;
  }

  if (!quote.requirementsComplete) {
    return "The listed items are available for " + period + ". What else should I include?" + timeWindow + price;
  }
  if (quote.availabilityWindow && quote.timed && !quote.availabilityWindow.suggested) {
    const supply = quote.requests.length === 1 ? count(quote.requests[0]) : "I found the requested gear available";
    return supply + " on " + period + ". Pickup at " + quote.availabilityWindow.pickupTime +
      " and return at " + quote.availabilityWindow.returnTime + " are available. Would those times work?" + price;
  }
  const alternatives = quote.requests.some(request => request.lines.some(line => line.alternative));
  if (alternatives) {
    return "I can cover " + requested + " for " + period + " with the listed alternatives. Please confirm the substitutions." + timeWindow + price;
  }
  const supply = quote.requests.length === 1
    ? count(quote.requests[0])
    : "I have all the requested gear available";
  const times = quote.timeWindowPricingConservative
    ? " across your requested time windows"
    : quote.timed ? " at your requested times" : "";
  return supply + " for " + period + times + "." + timeWindow + price;
}
