import { londonDateIso } from "../../src/lib/dates";
import type { bookingRentalCashLedger } from "./rentalRevenue";

type CashLedger = Awaited<ReturnType<typeof bookingRentalCashLedger>>;
type CashTotals = { receivedPence: number; refundedPence: number; count: number };
const MAX_TIMING_DAYS = 256;

/** Project verified dates without sending payment IDs, refund IDs or Stripe event data. */
export function rentalCashTiming(ledger: CashLedger) {
  if (!ledger.complete) return null;
  const days = new Map<string, CashTotals>();
  const undated: CashTotals = { receivedPence: 0, refundedPence: 0, count: 0 };
  let received = 0;
  let refunded = 0;
  for (const event of ledger.events) {
    const amount = event.amountPence;
    if (!Number.isSafeInteger(amount) || (event.kind === "payment" ? amount <= 0 : amount >= 0)) return null;
    if (event.occurredAt !== null && (!Number.isSafeInteger(event.occurredAt) || event.occurredAt <= 0)) return null;
    const date = event.occurredAt === null ? null : londonDateIso(new Date(event.occurredAt));
    const day = date ? days.get(date) ?? { receivedPence: 0, refundedPence: 0, count: 0 } : undated;
    if (amount > 0) {
      day.receivedPence += amount;
      received += amount;
    } else {
      day.refundedPence -= amount;
      refunded -= amount;
    }
    day.count += 1;
    if (date) days.set(date, day);
  }
  if (![received, refunded].every(Number.isSafeInteger) || received - refunded !== ledger.cashPence ||
      days.size > MAX_TIMING_DAYS) return null;
  return {
    version: 1 as const,
    currency: "GBP" as const,
    dated: [...days].sort(([left], [right]) => left.localeCompare(right)).map(([date, totals]) => ({ date, ...totals })),
    undated,
  };
}
