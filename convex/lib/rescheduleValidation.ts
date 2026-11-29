import { londonRentalInstant, RENTAL_TIME_SLOTS } from "../../shared/rentalWindow";
import { londonStartOfDay } from "../../src/lib/cancellationPolicy";

export function assertFutureReschedulePickups(lines: { start: number; pickupTime?: string | null }[], now = Date.now()) {
  const today = londonStartOfDay(now);
  if (!lines.length || lines.some(line => !Number.isSafeInteger(line.start) || line.start % 86400000 !== 0 || line.start < today))
    throw Error("Choose a future start date");
  for (const line of lines) {
    if (line.start === today && (!line.pickupTime || !RENTAL_TIME_SLOTS.includes(line.pickupTime) || londonRentalInstant(line.start, line.pickupTime) <= now))
      throw Error("Choose a future pickup time before rescheduling to today.");
  }
}
