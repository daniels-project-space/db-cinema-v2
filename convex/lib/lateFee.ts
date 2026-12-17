import { rentalPricingDays } from "../../shared/rentalDuration";

/** Deterministic late-time quote. Booking dates are UTC-midnight labels for
 * London civil dates; each commenced local rental day after the return slot
 * costs the daily rate captured at booking. Old rows without a rate are not
 * automatically charged. */
const london = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

type Line = { title: string; start: number; end: number; lineInstanceId?: string; qty?: number; dailyRate?: number; lateRateBasis?: "unit-v1" | "line-v1"; physicalAllocation?: unknown; checkoutAccessoryOffer?: boolean; checkoutAccessoryOfferSaving?: number; pickupTime?: string | null; returnTime?: string | null };

type BookingRates = { lineItems: Line[]; pickupTime?: string | null; returnTime?: string | null; discount?: number };

export type ReturnCustody = { lineInstanceId: string; handedOver: number }[];

/** Include custody in return review identity without changing legacy snapshots. */
export function returnControlsSnapshot(snapshot: string | undefined, custody?: ReturnCustody) {
  return snapshot && custody ? JSON.stringify([snapshot, custody.map(item => [item.lineInstanceId, item.handedOver])]) : snapshot;
}

export function returnCustodyPricing<T extends BookingRates>(booking: T, custody?: ReturnCustody) {
  if (!custody) return booking;
  const quantities = new Map(custody.map(item => [item.lineInstanceId, item.handedOver]));
  if (quantities.size !== custody.length || quantities.size !== booking.lineItems.length)
    throw Error("The recorded handover needs review.");
  const lineItems = booking.lineItems.flatMap(line => {
    const qty = quantities.get(line.lineInstanceId ?? "");
    if (qty === undefined || !Number.isSafeInteger(qty) || qty < 0 || !Number.isSafeInteger(line.qty) || qty > line.qty!)
      throw Error("The recorded handover needs review.");
    if (!qty) return [];
    if (qty === line.qty || line.lateRateBasis === "unit-v1") return [{ ...line, qty }];
    // An aggregate charge can be apportioned only at exact penny precision.
    const pence = Math.round((line.dailyRate ?? NaN) * 100);
    const perUnit = pence / line.qty!;
    const dailyRate = line.lateRateBasis === "line-v1" && Number.isSafeInteger(perUnit) && Number.isSafeInteger(perUnit * qty)
      ? perUnit * qty / 100 : undefined;
    return [{ ...line, qty, dailyRate }];
  });
  if (!lineItems.length) throw Error("No equipment handover is recorded for this rental.");
  return { ...booking, lineItems };
}

export function lateDailyRate(line: Line): number | null {
  if (line.physicalAllocation != null) return null;
  if (!Number.isSafeInteger(line.qty) || line.qty! < 1 || !Number.isFinite(line.dailyRate) || line.dailyRate! < 0) return null;
  if (line.lateRateBasis !== "unit-v1" && line.lateRateBasis !== "line-v1" && line.qty !== 1) return null;
  if (line.dailyRate === 0 && line.lateRateBasis !== "unit-v1" && line.lateRateBasis !== "line-v1") return null;
  const pence = Math.round(line.dailyRate! * 100);
  const total = pence * (line.lateRateBasis === "unit-v1" ? line.qty! : 1);
  return Number.isSafeInteger(total) && total >= 0 ? total / 100 : null;
}

function actualParts(at: number) {
  const p = Object.fromEntries(london.formatToParts(new Date(at)).map((x) => [x.type, Number(x.value)]));
  return {
    day: Date.UTC(p.year, p.month - 1, p.day) / 86400000,
    minutes: p.hour * 60 + p.minute,
    millisecondsIntoMinute: ((at % 60000) + 60000) % 60000,
  };
}

export function lateFeeQuote(lines: Line[], returnTime: string | null, actualReturnedAt: number, precision: "minute" | "exact" = "minute") {
  const actual = actualParts(actualReturnedAt);
  const breakdown = lines.map((line) => {
    // A partial extension only changes the selected equipment's deadline.
    const slot = line.returnTime === undefined ? returnTime : line.returnTime;
    if (!slot) return { title: line.title, days: 0, dailyRate: 0, amount: 0 };
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(slot)) throw new Error("Invalid agreed return time");
    const [h, m] = slot.split(":").map(Number);
    const dueMinutes = h * 60 + m;
    const dueDay = Date.UTC(new Date(line.end).getUTCFullYear(), new Date(line.end).getUTCMonth(), new Date(line.end).getUTCDate()) / 86400000;
    const minuteDifference = (actual.day - dueDay) * 1440 + actual.minutes - dueMinutes;
    const subMinute = precision === "exact" ? actual.millisecondsIntoMinute : 0;
    const days = Math.max(0, Math.ceil((minuteDifference * 60000 + subMinute) / 86400000));
    const dailyRate = lateDailyRate(line) ?? (Number.isFinite(line.dailyRate) ? Math.max(0, Math.round(line.dailyRate! * 100) / 100) : 0);
    return { title: line.title, days, dailyRate, amount: Math.round(days * dailyRate * 100) / 100 };
  }).filter((line) => line.days > 0);
  return { amount: Math.round(breakdown.reduce((sum, line) => sum + line.amount, 0) * 100) / 100, breakdown };
}

export function hasAmbiguousLateRate(lines: Line[], returnTime: string | null, actualReturnedAt: number) {
  return lines.some(line => lateDailyRate(line) === null && lateFeeQuote([line], returnTime, actualReturnedAt).breakdown.length > 0);
}

export function bookingLineLateDailyRate(booking: BookingRates, line: Line): number | null {
  if ((booking.discount ?? 0) > 0 || line.checkoutAccessoryOffer || (line.checkoutAccessoryOfferSaving ?? 0) > 0) return null;
  if (!Number.isSafeInteger(line.start) || !Number.isSafeInteger(line.end)) return null;
  const pickupTime = line.pickupTime === undefined ? booking.pickupTime : line.pickupTime;
  const returnTime = line.returnTime === undefined ? booking.returnTime : line.returnTime;
  if (pickupTime != null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(pickupTime) || returnTime != null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(returnTime)) return null;
  try { const days = rentalPricingDays(line.start, line.end, pickupTime, returnTime); if (!Number.isSafeInteger(days) || days >= 3) return null; }
  catch { return null; }
  return lateDailyRate(line);
}

export function hasAmbiguousBookingLateRate(booking: BookingRates, actualReturnedAt: number): boolean {
  try {
    const actualDay = actualParts(actualReturnedAt).day;
    return booking.lineItems.some(line => {
      const slot = line.returnTime === undefined ? booking.returnTime : line.returnTime;
      if (!slot) {
        const end = new Date(line.end);
        const dueDay = Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()) / 86400000;
        return !Number.isFinite(dueDay) || actualDay >= dueDay;
      }
      return bookingLineLateDailyRate(booking, line) === null && lateFeeQuote([line], booking.returnTime ?? null, actualReturnedAt).breakdown.length > 0;
    });
  }
  catch { return true; }
}
