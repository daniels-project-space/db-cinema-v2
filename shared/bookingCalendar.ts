/** Post-payment "What happens next" timeline and calendar export.
 * Times are London civil times resolved to exact instants (DST-safe), written
 * as UTC in .ics and Google links. Only the public meeting area is shared;
 * the exact landmark stays behind the confirmed-handover gate. */
import { londonRentalInstant } from "./rentalWindow";
import { DEFAULT_PICKUP_TIME, DEFAULT_RETURN_TIME, LONDON_TIME_ZONE, londonFormatter } from "./londonTime";
import { TRAFALGAR_PICKUP_AREA } from "./pickupLocation";

export const PUBLIC_PICKUP_LOCATION = `${TRAFALGAR_PICKUP_AREA}, London`;
const HANDOVER_MINUTES = 30;

type Line = { title: string; start: number; end: number; pickupTime?: string | null; returnTime?: string | null };
export type ConfirmationBooking = {
  _id: string;
  status: string;
  idVerifyStatus?: string | null;
  paidConfirmedAt?: number | null;
  fulfilment?: string | null;
  lineItems: readonly Line[];
};
export type TimelineStep = { key: "paid" | "id" | "handover"; title: string; detail: string; state: "done" | "current" | "upcoming" };
export type CalendarEvent = { uid: string; title: string; description: string; location: string; start: number; end: number };

const PAID = ["pending_verification", "confirmed", "active", "returned"];
const validTime = (time: string | null | undefined, fallback: string) => typeof time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : fallback;

/** Earliest pickup and latest return across the rental's lines. */
export function rentalHandoverWindow(lines: readonly Line[]): { pickupAt: number; returnAt: number } | null {
  const valid = lines.filter(l => Number.isFinite(l.start) && Number.isFinite(l.end));
  if (!valid.length) return null;
  const first = valid.reduce((a, b) => (b.start < a.start ? b : a));
  const last = valid.reduce((a, b) => (b.end > a.end ? b : a));
  try {
    return {
      pickupAt: londonRentalInstant(first.start, validTime(first.pickupTime, DEFAULT_PICKUP_TIME)),
      returnAt: londonRentalInstant(last.end, validTime(last.returnTime, DEFAULT_RETURN_TIME)),
    };
  } catch {
    return null;
  }
}

export function formatLondonHandover(at: number): string {
  const parts = londonFormatter("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(p => p.type === type)?.value ?? "";
  return `${part("weekday")} ${part("day")} ${part("month")} ${part("year")} at ${part("hour")}:${part("minute")} (London)`;
}

export function whatHappensNextSteps(booking: ConfirmationBooking): TimelineStep[] {
  const paid = !!booking.paidConfirmedAt || PAID.includes(booking.status);
  const verified = booking.idVerifyStatus === "verified";
  const delivery = booking.fulfilment === "delivery";
  const window = rentalHandoverWindow(booking.lineItems);
  const when = window ? formatLondonHandover(window.pickupAt) : "at your booked time";
  return [
    { key: "paid", title: "Booking & payment confirmed", state: paid ? "done" : "current",
      detail: paid ? "Your payment is recorded and the kit is reserved for your dates." : "We’re confirming your payment. Please don’t pay again." },
    { key: "id", title: verified ? "ID verified" : "Quick ID check", state: verified ? "done" : paid ? "current" : "upcoming",
      detail: verified ? "You’re verified, so there’s nothing more to do." : "A 2-minute ID check if we need one. We release the kit once it’s approved." },
    { key: "handover", title: delivery ? "Courier delivery" : `Pickup at ${TRAFALGAR_PICKUP_AREA}`, state: paid && verified ? "current" : "upcoming",
      detail: delivery
        ? `Delivered to your address ${window ? "from " + when : when}. Your rental conversation has the courier slot.`
        : `${when}. The exact meeting point is in your rental conversation once confirmed.` },
  ];
}

export function bookingCalendarEvents(booking: ConfirmationBooking): CalendarEvent[] {
  const window = rentalHandoverWindow(booking.lineItems);
  if (!window) return [];
  const delivery = booking.fulfilment === "delivery";
  const kit = booking.lineItems.map(l => l.title).slice(0, 6).join(", ");
  const location = delivery ? "Courier delivery to your address" : PUBLIC_PICKUP_LOCATION;
  const note = "Details and the exact meeting point: https://dbcinemarentals.com/account";
  const minutes = HANDOVER_MINUTES * 60_000;
  return [
    { uid: `${booking._id}-pickup@dbcinemarentals.com`, title: delivery ? "DB Cinema Rentals: kit delivery" : "DB Cinema Rentals: kit pickup",
      description: `Pickup for: ${kit}\nBring your photo ID.\n${note}`, location, start: window.pickupAt, end: window.pickupAt + minutes },
    { uid: `${booking._id}-return@dbcinemarentals.com`, title: "DB Cinema Rentals: kit return",
      description: `Return: ${kit}\n${note}`, location: delivery ? location : PUBLIC_PICKUP_LOCATION, start: window.returnAt - minutes, end: window.returnAt },
  ];
}

/** 20260330T080000Z */
export const icsUtc = (at: number) => new Date(at).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const icsText = (value: string) => value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
/** RFC 5545 folding: lines over 75 octets continue with CRLF + space. */
function fold(line: string): string {
  const bytes = new TextEncoder();
  if (bytes.encode(line).length <= 75) return line;
  const out: string[] = [];
  let current = "";
  for (const char of line) {
    if (bytes.encode(current + char).length > (out.length ? 74 : 75)) { out.push(current); current = ""; }
    current += char;
  }
  out.push(current);
  return out.join("\r\n ");
}

export function bookingIcs(events: readonly CalendarEvent[], now = Date.now()): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//DB Cinema Rentals//Rental//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"];
  for (const event of events) {
    lines.push("BEGIN:VEVENT", `UID:${event.uid}`, `DTSTAMP:${icsUtc(now)}`, `DTSTART:${icsUtc(event.start)}`, `DTEND:${icsUtc(event.end)}`,
      `SUMMARY:${icsText(event.title)}`, `DESCRIPTION:${icsText(event.description)}`, `LOCATION:${icsText(event.location)}`,
      "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:-PT2H", `DESCRIPTION:${icsText(event.title)}`, "END:VALARM", "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}

export function googleCalendarUrl(event: CalendarEvent): string {
  const params = new URLSearchParams({
    action: "TEMPLATE", text: event.title, dates: `${icsUtc(event.start)}/${icsUtc(event.end)}`,
    details: event.description, location: event.location, ctz: LONDON_TIME_ZONE,
  });
  return `https://calendar.google.com/calendar/render?${params}`;
}
