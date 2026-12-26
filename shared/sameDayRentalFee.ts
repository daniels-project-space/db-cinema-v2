import { toLondonDayKey } from "./londonTime";

export function londonDateKey(timestamp: number): string {
  if (!Number.isSafeInteger(timestamp) || timestamp < 0) throw new Error("Invalid rental date.");
  return toLondonDayKey(timestamp);
}

export function nextLondonDay(timestamp: number): number {
  const today = londonDateKey(timestamp);
  let lower = timestamp;
  let upper = timestamp + 36 * 60 * 60 * 1000;
  while (upper - lower > 1) {
    const middle = lower + Math.floor((upper - lower) / 2);
    if (londonDateKey(middle) === today) lower = middle;
    else upper = middle;
  }
  return upper;
}

export function isSameLondonRentalDay(pickupAt: number, now: number): boolean {
  return londonDateKey(pickupAt) === londonDateKey(now);
}

export function sameDayRentalFeePence(
  lines: { pickupAt: number; discountedEquipmentAmount: number }[],
  now: number,
): number {
  const sameDayPence = lines.reduce((sum, line) => {
    const amountPence = Math.round(line.discountedEquipmentAmount * 100);
    if (!Number.isFinite(line.discountedEquipmentAmount) || line.discountedEquipmentAmount < 0 || !Number.isSafeInteger(amountPence))
      throw new Error("Invalid same-day rental amount.");
    if (!isSameLondonRentalDay(line.pickupAt, now)) return sum;
    return sum + amountPence;
  }, 0);
  if (!Number.isSafeInteger(sameDayPence)) throw new Error("Invalid same-day rental total.");
  return Math.floor(sameDayPence / 10) + (sameDayPence % 10 >= 5 ? 1 : 0);
}
