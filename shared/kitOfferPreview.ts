import { quote, type Pricing } from "./rentalPricing";
import { rentalPricingDays } from "./rentalDuration";

/** Admin kit/package offer price preview. Equipment only: delivery, security and same-day charges are added at checkout. */
export type KitOfferLineInput = { listingId: string; title: string; qty: number; pricing?: Pricing | null; bookable?: boolean };
export type KitOfferPreview = {
  ok: boolean;
  errors: string[];
  days: number | null;
  lines: { listingId: string; title: string; qty: number; perDay: number | null; unitTotal: number | null; lineTotal: number | null }[];
  total: number | null;
};

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function kitOfferDays(startDate: string, endDate: string): number | null {
  if (!ISO.test(startDate) || !ISO.test(endDate)) return null;
  let days: number;
  try { days = rentalPricingDays(Date.parse(startDate + "T00:00:00Z"), Date.parse(endDate + "T00:00:00Z")); } catch { return null; }
  return Number.isSafeInteger(days) && days >= 1 ? days : null;
}

export function kitOfferPreview(lines: KitOfferLineInput[], dates: { startDate?: string; endDate?: string; todayIso: string }): KitOfferPreview {
  const errors: string[] = [];
  if (!lines.length) errors.push("Add at least one item.");
  if (lines.length > 100) errors.push("Add at most 100 items.");
  if (new Set(lines.map((line) => line.listingId)).size !== lines.length) errors.push("Each listing can appear only once.");
  for (const line of lines) {
    if (!Number.isSafeInteger(line.qty) || line.qty < 1 || line.qty > 10) errors.push(`Choose a quantity from 1 to 10 for ${line.title}.`);
    if (line.bookable === false) errors.push(`${line.title} is not bookable online.`);
  }
  const { startDate = "", endDate = "", todayIso } = dates;
  const hasDates = !!startDate || !!endDate;
  if (hasDates && (!startDate || !endDate)) errors.push("Add both rental dates, or leave both blank.");
  if (startDate && startDate < todayIso) errors.push("The start date is in the past.");
  if (startDate && endDate && endDate < startDate) errors.push("The end date is before the start date.");
  const days = startDate && endDate ? kitOfferDays(startDate, endDate) : null;
  const priced = lines.map((line) => {
    const valid = days !== null && !!line.pricing && typeof line.pricing.daily === "number" && Number.isFinite(line.pricing.daily) && line.pricing.daily > 0;
    const q = valid ? quote(line.pricing as Pricing, days!) : null;
    const qty = Number.isSafeInteger(line.qty) ? line.qty : 1;
    return { listingId: line.listingId, title: line.title, qty, perDay: q ? q.perDay : null, unitTotal: q ? q.total : null, lineTotal: q ? Math.round(q.total * qty * 100) / 100 : null };
  });
  const total = days !== null && priced.length && priced.every((line) => line.lineTotal !== null) ? Math.round(priced.reduce((sum, line) => sum + (line.lineTotal as number), 0) * 100) / 100 : null;
  return { ok: errors.length === 0, errors, days, lines: priced, total };
}
