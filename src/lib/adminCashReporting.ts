import type { FunctionReturnType } from "convex/server";
import type { api } from "@cvx/_generated/api";

export type SignedCashData = Extract<FunctionReturnType<typeof api.analytics.verifiedCashByMonth>, { authorized: true }>;
export type CashPage = FunctionReturnType<typeof api.analytics.verifiedCashPage>["page"][number];

export function combineCashPages(pages: CashPage[], now: number, complete: boolean): SignedCashData & {
  credit: { pence: number; undatedPence: number; incomplete: boolean };
  attributed: {
    months: { at: number; cashPence: number; creditPence: number; count: number }[];
    cashPence: number; creditPence: number; undatedCount: number; incomplete: boolean;
  };
} {
  const [year, month] = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit" })
    .formatToParts(new Date(now)).filter(part => part.type === "year" || part.type === "month")
    .sort((a, b) => a.type === "year" ? -1 : b.type === "year" ? 1 : 0).map(part => Number(part.value));
  const months = Array.from({ length: 6 }, (_, index) => ({
    at: Date.UTC(year, month - 6 + index, 1), receivedPence: 0, refundedPence: 0, cashPence: 0, count: 0,
  }));
  const buckets = new Map(months.map(row => [new Date(row.at).toISOString().slice(0, 7), row]));
  const attributedMonths = months.map(({ at }) => ({ at, cashPence: 0, creditPence: 0, count: 0 }));
  const attributedBuckets = new Map(attributedMonths.map(row => [new Date(row.at).toISOString().slice(0, 7), row]));
  let attributedCash = 0, attributedCredit = 0, attributedUndated = 0, attributedIncomplete = !complete;
  const undated = { receivedPence: 0, refundedPence: 0, count: 0 };
  let incompleteBookings = 0, checkedBookings = 0;
  let creditPence = 0, undatedCreditPence = 0, creditIncomplete = !complete;
  for (const row of pages) {
    if ("irrelevant" in row && row.irrelevant) continue;
    checkedBookings++;
    const { timing } = row;
    if (!timing) { incompleteBookings++; creditIncomplete = true; attributedIncomplete = true; continue; }
    if (!("bookingAttribution" in row) || !row.bookingAttribution ||
        !Number.isSafeInteger(row.bookingAttribution.cashPence) || !Number.isSafeInteger(row.bookingAttribution.creditPence) ||
        row.bookingAttribution.creditPence < 0) {
      attributedIncomplete = true;
    } else {
      const { date, cashPence, creditPence: bookingCredit } = row.bookingAttribution;
      const bucket = date === null ? undefined : attributedBuckets.get(date.slice(0, 7));
      if (date === null && (cashPence !== 0 || bookingCredit !== 0)) { attributedUndated++; attributedIncomplete = true; }
      if (bucket) {
        if (![attributedCash + cashPence, attributedCredit + bookingCredit,
          bucket.cashPence + cashPence, bucket.creditPence + bookingCredit].every(Number.isSafeInteger)) attributedIncomplete = true;
        else {
          attributedCash += cashPence; attributedCredit += bookingCredit;
          bucket.cashPence += cashPence; bucket.creditPence += bookingCredit;
          if (cashPence !== 0 || bookingCredit !== 0) bucket.count++;
        }
      }
    }
    if (!("creditAttribution" in row) || !row.creditAttribution ||
        !Number.isSafeInteger(row.creditAttribution.pence) || row.creditAttribution.pence < 0) {
      creditIncomplete = true;
    } else {
      const { date, pence } = row.creditAttribution;
      if (pence > 0) {
        const dated = date !== null && buckets.has(date.slice(0, 7));
        if (date === null || dated) {
          if (!Number.isSafeInteger(creditPence + pence) || !Number.isSafeInteger(undatedCreditPence + pence)) creditIncomplete = true;
          else if (dated) creditPence += pence;
          else { undatedCreditPence += pence; creditIncomplete = true; }
        }
      }
    }
    const updates = timing.dated.map(day => ({ day, bucket: buckets.get(day.date.slice(0, 7)) }));
    if (![undated.receivedPence + timing.undated.receivedPence, undated.refundedPence + timing.undated.refundedPence,
      ...updates.flatMap(({ day, bucket }) => bucket ? [bucket.receivedPence + day.receivedPence, bucket.refundedPence + day.refundedPence] : [])
    ].every(Number.isSafeInteger)) { incompleteBookings++; continue; }
    undated.receivedPence += timing.undated.receivedPence;
    undated.refundedPence += timing.undated.refundedPence;
    undated.count += timing.undated.count;
    for (const { day, bucket } of updates) {
      if (!bucket) continue;
      bucket.receivedPence += day.receivedPence;
      bucket.refundedPence += day.refundedPence;
      bucket.cashPence = bucket.receivedPence - bucket.refundedPence;
      bucket.count += day.count;
    }
  }
  return { authorized: true, months, undated, checkedBookings, incompleteBookings, truncated: !complete,
    credit: { pence: creditPence, undatedPence: undatedCreditPence, incomplete: creditIncomplete },
    attributed: { months: attributedMonths, cashPence: attributedCash, creditPence: attributedCredit,
      undatedCount: attributedUndated, incomplete: attributedIncomplete } };
}
