import { bookingStockLines, dateLabel, londonRentalInstant, rentalWindow, type RentalWindowInput } from "./rentalWindow";

export type LaterPickupStatus = "ready" | "needs_verification" | "unknown" | null;

export function laterPickupBlocked(status?: LaterPickupStatus): boolean {
  return status === "needs_verification" || status === "unknown";
}

export function returnHandoverAddress(fulfilment: unknown, deliveryLegs: unknown, deliveryAddress: string | null, pickupAddress: string): string | null {
  if (fulfilment !== "delivery" || deliveryLegs === "one_way") return pickupAddress;
  return deliveryLegs === "round_trip" ? deliveryAddress : null;
}

export function returnHandoverDescription(fulfilment: unknown, deliveryLegs: unknown): "courier collection" | "return" {
  return fulfilment === "delivery" && deliveryLegs === "round_trip" ? "courier collection" : "return";
}

export function rentalClockLabel(time?: string | null) {
  return typeof time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : "Time to confirm";
}

/** Display the same inherited/explicit clocks used for stock. Never replace an
 * explicitly unknown line time with the booking-wide time or a default. */
export function rentalHandoverLabel(booking: {lineItems:RentalWindowInput[];pickupTime?:string|null;returnTime?:string|null}, kind:"pickup"|"return", includeSingleDate = false) {
  const groups = new Map<string, {day:number;time:string}>();
  for (const line of bookingStockLines(booking)) {
    let startDay: number, endDay: number;
    try {
      startDay = dateLabel(line.start);
      endDay = dateLabel(line.end);
      rentalWindow({ start: startDay, end: endDay });
    } catch { return "Dates need review"; }
    const day = kind === "pickup" ? startDay : endDay;
    const pickup = rentalClockLabel(line.pickupTime);
    const returned = rentalClockLabel(line.returnTime);
    let time = kind === "pickup" ? pickup : returned;
    if (time !== "Time to confirm") {
      try {
        londonRentalInstant(day, time);
        if (pickup !== "Time to confirm" && returned !== "Time to confirm" && startDay === endDay && returned <= pickup)
          time = "Time to confirm";
      } catch { time = "Time to confirm"; }
    }
    groups.set(JSON.stringify([day,time]), {day,time});
  }
  if (!groups.size) return "Dates need review";
  const rows=[...groups.values()].sort((a,b)=>a.day-b.day||a.time.localeCompare(b.time));
  return rows.map(row=>rows.length===1&&!includeSingleDate?row.time:`${new Date(row.day).toLocaleDateString("en-GB",{timeZone:"UTC",day:"numeric",month:"short",year:"numeric"})} · ${row.time}`).join(" / ");
}
