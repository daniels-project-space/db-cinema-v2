import { sameDayRentalFeePence } from "../../shared/sameDayRentalFee";
import { rentalPricingDays } from "../../shared/rentalDuration";
import { alternativeBudgetConsentHistory, alternativesAllowedInConversation, explicitlyAllowsAlternatives } from "../../shared/gafferEmailQuote";
import { EQUIPMENT_QUOTE_QUESTIONS, explicitCategoryQuantities, normalizeEquipmentQuantityAnswers, type EquipmentQuoteField } from "../../shared/equipmentIdentity";

export function shouldRunRentalPlanner(messages: { sender?: string; text?: unknown }[]): boolean {
  const ownerIndex = messages.findLastIndex(message => message.sender === "owner");
  const latestRenterIndex = messages.findLastIndex(message => message.sender === "renter");
  if (latestRenterIndex <= ownerIndex) return false;
  const current = messages.slice(ownerIndex + 1, latestRenterIndex + 1);
  const latest = current.at(-1);
  if (latest?.sender !== "renter") return false;
  const text = String(latest.text ?? "");
  const rawConversation = current.filter(message => message.sender !== "system").map(message => ({ role: message.sender === "renter" ? "user" : message.sender === "bot" ? "assistant" : "system", content: message.sender === "renter" ? String(message.text ?? "").replace(/\b(?:check|find)\s+(?=(?:me\s+)?(?:some\s+|any\s+)?(?:alternatives?|substitutes?|similar\b|equivalents?|other\s+options)\b)/gi, "show ") : message.text }));
  const conversation = alternativeBudgetConsentHistory(rawConversation);
  const direct = explicitlyAllowsAlternatives(conversation.at(-1)?.content);
  const previous = conversation.at(-2);
  const answer = conversation.at(-1)!;
  const currentPairAllowed = previous?.role === "assistant" && alternativesAllowedInConversation([previous, conversation[conversation.length - 1]]);
  const dateQuestion = previous?.role === "assistant" && /^(?:what|which)\s+(?:(?:pickup\s+and\s+return|rental|alternative)\s+)?(?:dates?|times?)(?:\s+(?:would\s+you\s+like|do\s+you\s+need|for\s+(?:the\s+)?alternatives?))?\s*\?\s*$/i.test(String(previous.content ?? "").trim());
  const dateAnswer = /\b(?:\d{1,2}(?:st|nd|rd|th)?\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)|\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?|\d{1,2}(?::\d{2})?\s*(?:am|pm))\b/i.test(text) && !/\b(?:no|not|never|don't|dont|cancel|instead)\b/i.test(text);
  const prior = conversation.slice(0, -2);
  const clarifiedDates = previous?.role === "assistant" && (dateQuestion || previous.content === EQUIPMENT_QUOTE_QUESTIONS.duration) && dateAnswer;
  const quantityField = (["camera", "lens", "items"] as const)
    .find(field => previous?.content === EQUIPMENT_QUOTE_QUESTIONS[field]);
  const clarifiedQuantity = previous?.role === "assistant" && quantityField !== undefined && (
    normalizeEquipmentQuantityAnswers([previous, answer])[1].content !== answer.content ||
    (quantityField !== "items" && explicitCategoryQuantities(text)[quantityField] !== undefined)
  );
  const clarifiedOffer = (clarifiedDates || clarifiedQuantity) && prior.at(-1)?.role === "user" && alternativesAllowedInConversation(prior);
  return (direct || currentPairAllowed || clarifiedOffer) && alternativesAllowedInConversation(conversation);
}

export function plannerClarificationQuestion(result: unknown, generation: number): string | null {
  if (!result || typeof result !== "object") return null;
  const value = result as Record<string, unknown>;
  const field = value.quoteClarification;
  if (value.generation !== generation || value.enquiry !== null || !Array.isArray(value.cards) || value.cards.length ||
      typeof field !== "string" || !Object.hasOwn(EQUIPMENT_QUOTE_QUESTIONS, field)) return null;
  return EQUIPMENT_QUOTE_QUESTIONS[field as EquipmentQuoteField];
}

export async function readPlannerResponse(response: Response): Promise<unknown> {
  const limit = 500_000;
  const length = response.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > limit)) return null;
  if (!response.body) return null;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); return null; }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch { return null; }
}

function plannerImageSource(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048 || value !== value.trim() || /[\u0000-\u001f\u007f\\]/.test(value)) return null;
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? value : null;
  } catch { return null; }
}

export function plannerAlternativeCards(result: any, generation: number, now = Date.now()) {
  const enquiry = result?.enquiry;
  if (result?.generation !== generation || enquiry?.stockVerified !== true || enquiry?.timed !== true || !Array.isArray(enquiry.requests) || !Array.isArray(result.cards)) return [];
  const date = (value: unknown) => {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
    const parsed = Date.parse(`${value}T00:00:00Z`);
    return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value ? parsed : NaN;
  };
  const start = date(enquiry.start), end = date(enquiry.end);
  const time = (value: unknown) => typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || !time(enquiry.pickupTime) || !time(enquiry.returnTime) || (end === start && enquiry.returnTime <= enquiry.pickupTime) || enquiry.days !== rentalPricingDays(start, end, enquiry.pickupTime, enquiry.returnTime)) return [];
  const linesByListing = new Map<string, any>();
  for (const line of enquiry.requests.flatMap((request: any) => Array.isArray(request?.lines) ? request.lines : [])) {
    if ((line?.alternative !== true && line?.alternative !== false) || typeof line.listingId !== "string" || !line.listingId || line.listingId.length > 128) continue;
    const current = linesByListing.get(line.listingId);
    if (!current || line.alternative === false && current.alternative === true) linesByListing.set(line.listingId, line);
  }
  const available: any[] = [];
  for (const line of linesByListing.values()) {
    const item = result.cards.find((card: any) => String(card?.item?.listingId) === line.listingId)?.item;
    if (!item || typeof item.title !== "string" || !item.title.trim() || item.title.length > 500 || typeof item.slug !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/.test(item.slug) || !Number.isSafeInteger(item.availableUnits) || item.availableUnits < 1 || typeof item.total !== "number" || !Number.isFinite(item.total) || item.total <= 0 || !Number.isSafeInteger(Math.round(item.total * 100)) || item.start !== enquiry.start || item.end !== enquiry.end || item.pickupTime !== enquiry.pickupTime || item.returnTime !== enquiry.returnTime) continue;
    const equipmentPence = Math.round(item.total * 100);
    const feePence = sameDayRentalFeePence([{ pickupAt: start, discountedEquipmentAmount: item.total }], now);
    if (!Number.isSafeInteger(equipmentPence + feePence)) continue;
    const fee = feePence / 100;
    const heroImage = plannerImageSource(item.image);
    const imageSources = Array.isArray(item.imageSources) ? item.imageSources.slice(0, 10).map(plannerImageSource).filter((value: string | null): value is string => value !== null) : [];
    available.push({ optionType: line.alternative === true ? "alternative" : "requested", listingId: line.listingId, title: item.title, slug: item.slug, daily: typeof item.perDay === "number" && Number.isFinite(item.perDay) && item.perDay >= 0 ? item.perDay : null, total: (equipmentPence + feePence) / 100, equipmentTotal: equipmentPence / 100, sameDayFee: fee, days: enquiry.days, availability: "available", availableUnits: item.availableUnits, start, end, pickupTime: enquiry.pickupTime, returnTime: enquiry.returnTime, ...(heroImage ? { heroImage } : {}), ...(imageSources.length ? { imageSources } : {}) });
  }
  const requested = available.filter(option => option.optionType === "requested");
  const alternatives = available.filter(option => option.optionType === "alternative");
  if (requested.length && alternatives.length) {
    const selected = [requested[0], alternatives[0]];
    const selectedIds = new Set(selected.map(option => String(option.listingId)));
    for (const option of available) {
      if (selected.length >= 4) break;
      if (!selectedIds.has(String(option.listingId))) { selected.push(option); selectedIds.add(String(option.listingId)); }
    }
    return selected;
  }
  return available.slice(0, 4);
}

export function originalReturnDeadlineNote(lines: unknown): string {
  if (!Array.isArray(lines)) return "Current return deadlines are shown in your booking.";
  const deadlines = lines.flatMap((line: any) => {
    if (!Number.isSafeInteger(line?.end) || line.end < 0 || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(line?.returnTime ?? ""))) return [];
    const date = new Date(line.end);
    if (!Number.isFinite(date.getTime())) return [];
    const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(date);
    const title = String(line.title ?? "Rental item").replace(/[\x00-\x1f\x7f]+/g, " ").trim().slice(0, 100) || "Rental item";
    return [`${title} due ${day} at ${line.returnTime} London`];
  });
  const unique = [...new Set(deadlines)];
  if (!unique.length) return "Current return deadlines are shown in your booking.";
  const shown = unique.slice(0, 4).join("; ");
  const more = unique.length > 4 ? `; and ${unique.length - 4} more shown in your booking` : "";
  return `Current return deadlines: ${shown}${more}.`;
}

export function plannerServiceUrl(value: string | undefined) {
  try {
    const url = new URL(value ?? "");
    return url.protocol === "https:" && url.hostname === "dbcinemarentals.com" && !url.username && !url.password && !url.port && url.pathname === "/api/internal/gaffer-rental-planner" && !url.search && !url.hash ? url.toString() : null;
  } catch { return null; }
}
