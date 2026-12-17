const DAY = 86_400_000;
export const MAX_RENTAL_DATE_SPAN_DAYS = 365;

export class PickupTimePassedError extends Error {
  constructor() {
    super("The pickup time has passed. Choose a future date or time.");
    this.name = "PickupTimePassedError";
  }
}

export function validNewRentalDateRange(start: unknown, end: unknown): boolean {
  return typeof start === "number" && typeof end === "number"
    && Number.isSafeInteger(start) && Number.isSafeInteger(end)
    && start > 0 && start % DAY === 0 && end % DAY === 0
    && Number.isFinite(new Date(start).getTime()) && Number.isFinite(new Date(end).getTime())
    && end >= start && end - start <= MAX_RENTAL_DATE_SPAN_DAYS * DAY;
}
import { londonRentalInstant } from "./rentalWindow";
import { londonDateKey } from "./sameDayRentalFee";


export function assertNewRentalPickups(lines: { start: number; pickupTime?: string | null }[], now = Date.now()): void {
  const today = londonDateKey(now);
  for (const line of lines) {
    if (!Number.isSafeInteger(line.start) || line.start <= 0 || line.start % DAY !== 0 ||
        !Number.isFinite(new Date(line.start).getTime())) throw new Error("Choose valid rental dates.");
    const date = new Date(line.start).toISOString().slice(0, 10);
    if (date < today || line.pickupTime && londonRentalInstant(line.start, line.pickupTime) <= now)
      throw new PickupTimePassedError();
  }
}
