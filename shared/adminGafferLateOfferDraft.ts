import { RENTAL_TIME_SLOTS } from "./rentalWindow";
export type AdminGafferLateOfferDraft = { days: number; returnDate: string; returnTime: string };

export function validAdminGafferLateOfferDraft(value: unknown): value is AdminGafferLateOfferDraft {
  if (!value || typeof value !== "object") return false;
  const { days, returnDate, returnTime } = value as AdminGafferLateOfferDraft;
  if (!Number.isSafeInteger(days) || days < 1 || days > 30 ||
      typeof returnDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(returnDate) ||
      typeof returnTime !== "string" || !RENTAL_TIME_SLOTS.includes(returnTime)) return false;
  const date = Date.parse(`${returnDate}T00:00:00Z`);
  return Number.isFinite(date) && new Date(date).toISOString().slice(0, 10) === returnDate;
}

/** Explicit draft only. The existing late-offer form calculates and confirms the quote. */
export function parseAdminGafferLateOfferDraft(question: string): AdminGafferLateOfferDraft | null {
  const match = /^(?:please\s+)?(?:prepare|draft|preview)\s+(?:a\s+)?late\s+(?:rental\s+)?offer\s+for\s+(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s+days?\s+until\s+(\d{4}-\d{2}-\d{2}|\d{2}\/\d{2}\/\d{4})\s+(?:at\s+)?(?:(\d{1,2}:\d{2})|(\d{1,2})(?::(\d{2}))?\s*(am|pm))\s*[.!]?$/i.exec(question.trim());
  if (!match) return null;
  const words: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
  const days = words[match[1].toLowerCase()] ?? Number(match[1]);
  const ukDate = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(match[2]);
  const returnDate = ukDate ? `${ukDate[3]}-${ukDate[2]}-${ukDate[1]}` : match[2];
  const hour = match[4] ? Number(match[4]) : 0;
  if (match[4] && (hour < 1 || hour > 12)) return null;
  const returnTime = match[3]?.padStart(5, "0") ?? `${String(hour % 12 + (match[6].toLowerCase() === "pm" ? 12 : 0)).padStart(2, "0")}:${match[5] ?? "00"}`;
  const draft = { days, returnDate, returnTime };
  return validAdminGafferLateOfferDraft(draft) ? draft : null;
}
