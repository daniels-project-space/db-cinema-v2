import { londonStartOfDay } from "./cancellationPolicy";
import { londonRentalInstant } from "../../shared/rentalWindow";

export type CalendarLine = { title: string; start: number; end: number; qty: number; handedOver?: number; listingId?: string; heroImage?: string | null; imageSources?: string[]; pickupTime?: string | null; returnTime?: string | null };
export type CalendarRental = { _id: string; status: string; lineItems: CalendarLine[]; fulfilment?: "pickup" | "delivery" | null; deliveryLegs?: "one_way" | "round_trip" | null; pickupTime?: string | null; returnTime?: string | null; stockReviewPending?: boolean; checkoutPaidAt?: number | null; returnRecord?: { at: number; estimated: boolean } | null };
export type CalendarEntry = { rental: CalendarRental; lines: CalendarLine[]; pickup: boolean; pickups: CalendarLine[]; returns: CalendarLine[]; returnRecorded: boolean; recordedReturnLines?: CalendarLine[] };

export function calendarLineTime(itemTime: string | null | undefined, rentalTime: string | null | undefined, date?: number): string {
  const saved = itemTime === undefined ? rentalTime : itemTime;
  if (!saved) return "time not recorded";
  if (date === undefined) return saved;
  try { londonRentalInstant(date, saved); return saved; }
  catch { return "time not recorded"; }
}

export type CalendarPeriodGroup = { start: number; end: number; lines: CalendarLine[] };

/** Collapse duplicate rows for the same catalogue listing while preserving
 * distinct listings, even when they happen to share the same photo. */
export function groupCalendarLinesByListing(lines: CalendarLine[]): CalendarLine[] {
  const grouped = new Map<string, CalendarLine>();
  for (const line of lines) {
    const identity = line.listingId ? `listing:${line.listingId}` : `title:${line.title.trim().toLocaleLowerCase()}`;
    const previous = grouped.get(identity);
    if (previous) {
      previous.qty += line.qty || 1;
      if (!previous.heroImage) previous.heroImage = line.heroImage;
      if (line.imageSources?.length) previous.imageSources = [...new Set([...(previous.imageSources ?? []), ...line.imageSources])];
    } else grouped.set(identity, { ...line, qty: line.qty || 1 });
  }
  return [...grouped.values()];
}

export type OperationalCalendarRental = { _id: string; status: string; calendarLines: CalendarLine[]; stockReviewPending?: boolean };

/**
 * Include every stock-bearing website booking in the operations calendar.
 * Paid rentals still waiting on verification reserve stock, so they must be
 * visible alongside confirmed and active rentals. If a stale projection
 * contains the same booking in more than one group, keep its furthest-forward
 * operational state rather than rendering duplicate bars.
 */
export function combineOperationalCalendarRentals(
  ongoing: OperationalCalendarRental[],
  awaitingCollection: OperationalCalendarRental[],
  paidPendingVerification: OperationalCalendarRental[],
): OperationalCalendarRental[] {
  const rank: Record<string, number> = { pending_verification: 1, confirmed: 2, active: 3 };
  const rows = new Map<string, OperationalCalendarRental>();
  for (const rental of [...paidPendingVerification, ...awaitingCollection, ...ongoing]) {
    if (!rental || typeof rental._id !== "string" || !rental._id || !Array.isArray(rental.calendarLines)) continue;
    const previous = rows.get(rental._id);
    if (!previous || (rank[rental.status] ?? 0) >= (rank[previous.status] ?? 0)) rows.set(rental._id, rental);
  }
  return [...rows.values()];
}

/** Group same-booking lines that occupy the same London calendar span. */
export function groupCalendarLinesByPeriod(lines: CalendarLine[]): CalendarPeriodGroup[] {
  const groups = new Map<string, CalendarPeriodGroup>();
  for (const line of lines) {
    if (!Number.isFinite(line.start) || !Number.isFinite(line.end) || line.end < line.start) continue;
    const start = londonStartOfDay(line.start), end = londonStartOfDay(line.end);
    const key = `${start}:${end}`;
    const group = groups.get(key);
    if (group) group.lines.push(line);
    else groups.set(key, { start, end, lines: [line] });
  }
  return [...groups.values()].sort((a, b) => a.start - b.start || a.end - b.end);
}

/** London civil dates, bounded by the viewed month, rather than a booking's
 * earliest/latest union. One entry per rental/day retains every actual line. */
function calendarCollectedQuantity(line: CalendarLine) {
  const quantity = line.handedOver;
  return typeof quantity === "number" && Number.isSafeInteger(quantity) && quantity >= 0 && quantity <= line.qty ? quantity : undefined;
}

export function calendarMonth(rentals: CalendarRental[], year: number, month: number) {
  const first = Date.UTC(year, month, 1), last = Date.UTC(year, month + 1, 0);
  const cover = new Map<number, CalendarEntry[]>();
  for (const rental of rentals) {
    const days = new Map<number, CalendarEntry>();
    for (const line of rental.lineItems) {
      if (!Number.isFinite(line.start) || !Number.isFinite(line.end) || line.end < line.start) continue;
      const start = londonStartOfDay(line.start), end = londonStartOfDay(line.end);
      const collected = rental.status === "active" || rental.status === "returned" ? calendarCollectedQuantity(line) : undefined;
      const pickupQuantity = collected === undefined ? line.qty : rental.status === "active" ? line.qty - collected : collected;
      const returnQuantity = collected ?? line.qty;
      for (let day = Math.max(first, start); day <= Math.min(last, end); day += 86400000) {
        let entry = days.get(day);
      if (!entry) { entry = { rental, lines: [], pickup: false, pickups: [], returns: [], returnRecorded: false }; days.set(day, entry); }
        entry.lines.push(line);
        if (day === start && pickupQuantity > 0) { entry.pickup = true; entry.pickups.push({ ...line, qty: pickupQuantity }); }
        if (day === end && returnQuantity > 0) entry.returns.push({ ...line, qty: returnQuantity });
      }
    }
    if (rental.status === "returned" && rental.returnRecord && Number.isFinite(rental.returnRecord.at)) {
      const eventDay = londonStartOfDay(rental.returnRecord.at);
      if (eventDay >= first && eventDay <= last) {
        const recordedReturnLines = rental.lineItems.flatMap(line => {
          const qty = calendarCollectedQuantity(line) ?? line.qty;
          return qty > 0 ? [{ ...line, qty }] : [];
        });
        const entry = days.get(eventDay);
        if (entry) {
          entry.returnRecorded = true;
          entry.recordedReturnLines = recordedReturnLines;
        } else days.set(eventDay, { rental, lines: recordedReturnLines, pickup: false, pickups: [], returns: [], returnRecorded: true, recordedReturnLines });
      }
    }
    for (const [day, entry] of days) { if (!cover.has(day)) cover.set(day, []); cover.get(day)!.push(entry); }
  }
  return cover;
}
