import { dateLabel, londonRentalInstant, rentalWindow } from "./rentalWindow";

export type ExchangeTime = { day: number; time: string };

export function validateExchangeTime(
  exchange: ExchangeTime,
  rental: { start: number; end: number; pickupTime?: string | null; returnTime?: string | null },
  now: number,
): number {
  if (!exchange || !Number.isSafeInteger(exchange.day) || dateLabel(exchange.day) !== exchange.day ||
      typeof exchange.time !== "string" || !Number.isSafeInteger(now) ||
      typeof rental.pickupTime !== "string" || typeof rental.returnTime !== "string") {
    throw Error("A valid exchange time and rental times are required.");
  }
  const { start: pickup, end: returned } = rentalWindow(rental);
  const at = londonRentalInstant(exchange.day, exchange.time);
  if (returned <= pickup || at <= now || at < pickup || at >= returned) {
    throw Error("Choose a future exchange time within the rental period.");
  }
  return at;
}
