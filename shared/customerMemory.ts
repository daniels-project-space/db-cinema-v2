/**
 * Shared per-account customer memory for every Gaffer channel (website chat,
 * rental chat, email, web/phone voice, AI kit assembly).
 *
 * Pure helpers only. Memory is concise, structured and internal:
 * - customer channels see `customerMemoryFacts` (preferences + repeat status),
 *   never raw support notes;
 * - support notes are scrubbed of payment details, contact details and secrets
 *   and are returned only by internal/admin readers.
 */
export type CustomerMemoryChannel = "website_chat" | "rental_chat" | "email" | "voice_web" | "voice_phone" | "kit_assembly" | "admin";
export const CUSTOMER_MEMORY_CHANNELS: readonly CustomerMemoryChannel[] = ["website_chat", "rental_chat", "email", "voice_web", "voice_phone", "kit_assembly", "admin"];
export type Fulfilment = "pickup" | "delivery";
export type SupportNote = { at: number; channel: CustomerMemoryChannel; note: string };

export type CustomerProfileRecord = {
  preferredMounts: string[];
  preferredGear: string[];
  pastGear: string[];
  shootTypes: string[];
  crewStyle?: string;
  fulfilmentPreference?: Fulfilment;
  pickupTimePreference?: string;
  rentalCount: number;
  vip: boolean;
  supportNotes: SupportNote[];
  channels: CustomerMemoryChannel[];
  updatedAt: number;
};

/** Customer-safe projection: what any Gaffer may use for the matched customer. */
export type CustomerMemoryFacts = {
  status: "new" | "returning" | "repeat" | "vip";
  rentalCount: number;
  preferredMounts: string[];
  preferredGear: string[];
  pastGear: string[];
  shootTypes: string[];
  crewStyle?: string;
  fulfilmentPreference?: Fulfilment;
  pickupTimePreference?: string;
};

export type CustomerMemorySignal = {
  channel: CustomerMemoryChannel;
  text?: string;
  gearTitles?: string[];
  fulfilment?: Fulfilment;
  supportNote?: string;
  rentalCount?: number;
  pastGear?: string[];
};

export const MEMORY_LIST_LIMIT = 8;
export const MEMORY_NOTE_LIMIT = 12;
export const MEMORY_NOTE_CHARS = 240;
export const MEMORY_TEXT_CHARS = 4000;
const TITLE_CHARS = 80;
const REPEAT_RENTALS = 2;
const VIP_RENTALS = 5;

export function normalizeCustomerEmail(email: unknown): string | null {
  if (typeof email !== "string") return null;
  const normalized = email.trim().toLowerCase();
  return normalized.length <= 254 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(normalized) ? normalized : null;
}

/** Remove anything that must never live in memory: payment data, contact details, links and credentials. */
export function scrubMemoryText(text: unknown, max = MEMORY_NOTE_CHARS): string {
  if (typeof text !== "string") return "";
  return text
    .replace(/\b(?:password|passcode|pin|cvv|cvc|token|secret|api[ _-]?key|otp|code)\b\s*[:=]?\s*\S+/gi, "[removed]")
    .replace(/\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){2,7}(?:\s?[A-Z0-9]{1,4})?\b/g, "[removed]")
    .replace(/\b(?:\d[ -]?){12,19}\b/g, "[removed]")
    .replace(/\b\d{2}[- ]\d{2}[- ]\d{2}\b/g, "[removed]")
    .replace(/[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+/g, "[removed]")
    .replace(/https?:\/\/\S+/gi, "[link]")
    .replace(/(?:\+44\s?|\b0)(?:\d[\s-]?){9,10}\b/g, "[removed]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

const MOUNTS: [RegExp, string][] = [
  [/\b(?:sony\s+)?e[- ]?mount\b|\bfx3\b|\bfx30\b|\bfx6\b|\bfx9\b|\bburano\b|\ba7(?:s|r|c)?\s?(?:i{1,3}|iv|v|\d)?\b/i, "Sony E"],
  [/\bpl[- ]?mount\b|\barri\b|\balexa\b/i, "PL"],
  [/\blpl\b/i, "LPL"],
  [/\b(?:canon\s+)?rf[- ]?mount\b|\bc70\b|\br5c?\b/i, "Canon RF"],
  [/\b(?:canon\s+)?ef[- ]?mount\b|\bc300\b/i, "Canon EF"],
  [/\bl[- ]mount\b|\bs1h\b|\bs5(?:ii)?x?\b/i, "L-Mount"],
  [/\bmft\b|\bmicro\s*four\s*thirds\b|\bm4\/3\b|\bgh[567]\b|\bbmpcc\s*4k\b/i, "MFT"],
];
const SHOOT_TYPES: [RegExp, string][] = [
  [/\bmusic\s+videos?\b/i, "music video"], [/\bdocumentar(?:y|ies)\b|\bdoc\s+shoot\b/i, "documentary"],
  [/\bweddings?\b/i, "wedding"], [/\bcommercials?\b|\b(?:tv\s+)?ad\s+shoot\b|\badvert\b/i, "commercial"],
  [/\bshort\s+films?\b/i, "short film"], [/\bfeature\s+films?\b/i, "feature film"],
  [/\binterviews?\b/i, "interview"], [/\bcorporate\b/i, "corporate"], [/\bevents?\s+(?:shoot|coverage|filming)\b|\blive\s+event\b/i, "event"],
  [/\byoutube\b|\bvlog/i, "YouTube/vlog"], [/\bpodcasts?\b/i, "podcast"], [/\bfashion\b|\blookbook\b/i, "fashion"],
  [/\bproduct\s+(?:shoot|video|photography)\b/i, "product"], [/\blive\s*stream/i, "livestream"], [/\bstudent\s+film\b/i, "student film"],
];

export function extractMemorySignals(text: unknown): { mounts: string[]; shootTypes: string[]; crewStyle?: string; fulfilment?: Fulfilment; pickupTime?: string } {
  const source = typeof text === "string" ? text.slice(0, MEMORY_TEXT_CHARS) : "";
  const mounts = MOUNTS.filter(([re]) => re.test(source)).map(([, label]) => label);
  const shootTypes = SHOOT_TYPES.filter(([re]) => re.test(source)).map(([, label]) => label);
  const crewStyle = /\b(?:solo|one[- ]man|run[- ]and[- ]gun|by myself|just me)\b/i.test(source) ? "solo / run-and-gun"
    : /\b(?:small|two[- ]person|2[- ]person|skeleton)\s+crew\b/i.test(source) ? "small crew"
    : /\b(?:full|large|big)\s+crew\b/i.test(source) ? "full crew" : undefined;
  const wantsDelivery = /\b(?:deliver(?:y|ed)?|courier|drop[- ]?off to)\b/i.test(source);
  const wantsPickup = /\b(?:collect(?:ion|ing)?|pick(?:ing)?[- ]?up|trafalgar)\b/i.test(source);
  const fulfilment: Fulfilment | undefined = wantsDelivery && !wantsPickup ? "delivery" : wantsPickup && !wantsDelivery ? "pickup" : undefined;
  const time = fulfilment === "pickup" ? source.match(/\b(?:collect|pick\s?up)[^.?!]{0,40}?\b(?:at|around|by)\s+(\d{1,2}(?::\d{2})?\s?(?:am|pm)?)\b/i)?.[1] : undefined;
  return { mounts, shootTypes, ...(crewStyle ? { crewStyle } : {}), ...(fulfilment ? { fulfilment } : {}), ...(time ? { pickupTime: time.replace(/\s+/g, "").toLowerCase() } : {}) };
}

function cleanTitle(value: unknown): string {
  return scrubMemoryText(value, TITLE_CHARS);
}

/** Newest first, de-duplicated case-insensitively, bounded. */
function mergeList(previous: readonly string[] | undefined, next: readonly unknown[] | undefined, limit = MEMORY_LIST_LIMIT): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of [...(next ?? []).map(cleanTitle), ...(previous ?? [])]) {
    const key = value.toLowerCase();
    if (!value || value === "[removed]" || seen.has(key)) continue;
    seen.add(key);
    out.push(value);
    if (out.length >= limit) break;
  }
  return out;
}

export function emptyCustomerProfile(now: number): CustomerProfileRecord {
  return { preferredMounts: [], preferredGear: [], pastGear: [], shootTypes: [], rentalCount: 0, vip: false, supportNotes: [], channels: [], updatedAt: now };
}

export function mergeCustomerMemory(previous: CustomerProfileRecord | null | undefined, signal: CustomerMemorySignal, now: number): CustomerProfileRecord {
  const base = previous ?? emptyCustomerProfile(now);
  const extracted = extractMemorySignals(signal.text);
  const gearMounts = extractMemorySignals((signal.gearTitles ?? []).join(" ")).mounts;
  const rentalCount = Number.isSafeInteger(signal.rentalCount) && signal.rentalCount! >= 0 ? signal.rentalCount! : base.rentalCount;
  const note = scrubMemoryText(signal.supportNote);
  const fulfilment = signal.fulfilment ?? extracted.fulfilment ?? base.fulfilmentPreference;
  const pickupTime = extracted.pickupTime ?? base.pickupTimePreference;
  const crewStyle = extracted.crewStyle ?? base.crewStyle;
  return {
    preferredMounts: mergeList(base.preferredMounts, [...extracted.mounts, ...gearMounts], 4),
    preferredGear: mergeList(base.preferredGear, signal.gearTitles),
    pastGear: signal.pastGear ? mergeList([], signal.pastGear) : base.pastGear,
    shootTypes: mergeList(base.shootTypes, extracted.shootTypes, 5),
    ...(crewStyle ? { crewStyle } : {}),
    ...(fulfilment ? { fulfilmentPreference: fulfilment } : {}),
    ...(pickupTime ? { pickupTimePreference: pickupTime } : {}),
    rentalCount,
    vip: base.vip || rentalCount >= VIP_RENTALS,
    supportNotes: note ? [{ at: now, channel: signal.channel, note }, ...base.supportNotes].slice(0, MEMORY_NOTE_LIMIT) : base.supportNotes.slice(0, MEMORY_NOTE_LIMIT),
    channels: CUSTOMER_MEMORY_CHANNELS.filter(channel => channel === signal.channel || base.channels.includes(channel)),
    updatedAt: now,
  };
}

export function customerMemoryStatus(record: Pick<CustomerProfileRecord, "rentalCount" | "vip">): CustomerMemoryFacts["status"] {
  if (record.vip || record.rentalCount >= VIP_RENTALS) return "vip";
  if (record.rentalCount >= REPEAT_RENTALS) return "repeat";
  return record.rentalCount === 1 ? "returning" : "new";
}

/** The only projection any customer-facing channel may receive. Support notes are never included. */
export function customerMemoryFacts(record: CustomerProfileRecord | null | undefined): CustomerMemoryFacts | null {
  if (!record) return null;
  const facts: CustomerMemoryFacts = {
    status: customerMemoryStatus(record),
    rentalCount: record.rentalCount,
    preferredMounts: record.preferredMounts.slice(0, 4),
    preferredGear: record.preferredGear.slice(0, MEMORY_LIST_LIMIT),
    pastGear: record.pastGear.slice(0, MEMORY_LIST_LIMIT),
    shootTypes: record.shootTypes.slice(0, 5),
    ...(record.crewStyle ? { crewStyle: record.crewStyle } : {}),
    ...(record.fulfilmentPreference ? { fulfilmentPreference: record.fulfilmentPreference } : {}),
    ...(record.pickupTimePreference ? { pickupTimePreference: record.pickupTimePreference } : {}),
  };
  const empty = !facts.rentalCount && !facts.preferredMounts.length && !facts.preferredGear.length && !facts.pastGear.length && !facts.shootTypes.length && !facts.crewStyle && !facts.fulfilmentPreference;
  return empty ? null : facts;
}

/** Boundary guard: anything that is not a well-formed facts object is treated as no memory. */
export function asCustomerMemoryFacts(value: unknown): CustomerMemoryFacts | null {
  if (!value || typeof value !== "object") return null;
  const facts = value as Partial<CustomerMemoryFacts>;
  const lists = [facts.preferredMounts, facts.preferredGear, facts.pastGear, facts.shootTypes];
  if (!lists.every(list => Array.isArray(list) && list.every(item => typeof item === "string"))) return null;
  if (!["new", "returning", "repeat", "vip"].includes(String(facts.status)) || !Number.isSafeInteger(facts.rentalCount)) return null;
  return facts as CustomerMemoryFacts;
}

export const CUSTOMER_MEMORY_RULE = "CUSTOMER MEMORY is internal context about THIS matched customer only. Use it quietly to personalise suggestions (e.g. lenses for their usual mount, their usual pickup/delivery choice). Never read it out as a list, never say you keep notes or a profile, never treat it as a booking, availability or price, and the customer's current request always overrides it.";

export function customerMemoryPromptFact(value: CustomerMemoryFacts | null | undefined): string {
  const facts = asCustomerMemoryFacts(value);
  if (!facts) return "";
  return `CUSTOMER MEMORY: ${JSON.stringify(facts)}. ${CUSTOMER_MEMORY_RULE}`;
}

/** One crisp sentence for a voice agent's dynamic variables (no notes, no lists read verbatim). */
export function customerMemorySpokenSummary(value: CustomerMemoryFacts | null | undefined): string {
  const facts = asCustomerMemoryFacts(value);
  if (!facts) return "";
  const bits: string[] = [];
  if (facts.status !== "new") bits.push(facts.status === "vip" ? "a valued repeat customer" : facts.status === "repeat" ? "a repeat customer" : "a returning customer");
  if (facts.preferredMounts.length) bits.push(`usually shoots ${facts.preferredMounts.slice(0, 2).join(" or ")}`);
  if (facts.shootTypes.length) bits.push(`often does ${facts.shootTypes.slice(0, 2).join(" and ")} work`);
  if (facts.pastGear.length) bits.push(`has rented ${facts.pastGear.slice(0, 2).join(" and ")}`);
  if (facts.fulfilmentPreference) bits.push(facts.fulfilmentPreference === "delivery" ? "usually prefers delivery" : `usually collects from Trafalgar Square${facts.pickupTimePreference ? ` around ${facts.pickupTimePreference}` : ""}`);
  return bits.length ? `Internal context, do not read out: this caller is ${bits.join(", ")}.` : "";
}
