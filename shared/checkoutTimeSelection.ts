import { dayMs, isCalendarDate } from "../src/lib/dates";
import { isAllowedReturnTime, londonRentalInstant } from "./rentalWindow";
import { rentalPricingDays } from "./rentalDuration";
import { londonDateKey } from "./sameDayRentalFee";

export type SharedTimePair = { pickupTime: string; returnTime: string };
type BasketClocks = { start: string; end: string; pickupTime?: string; returnTime?: string };

export function nextBasketPickupExpiry(items: readonly BasketClocks[], now: number): number | undefined {
  const today = londonDateKey(now);
  let next: number | undefined;
  for (const { start, pickupTime } of items) {
    if (start !== today || !pickupTime || !isAllowedReturnTime(pickupTime)) continue;
    const instant = londonRentalInstant(dayMs(start), pickupTime);
    if (instant > now && (next === undefined || instant < next)) next = instant;
  }
  return next;
}

export function validBasketClocks(item: BasketClocks, cutoff?: number) {
  const pickupTime = item.pickupTime && isAllowedReturnTime(item.pickupTime) ? item.pickupTime : undefined;
  const returnTime = item.returnTime && isAllowedReturnTime(item.returnTime) ? item.returnTime : undefined;
  const invalidOrder = item.start === item.end && !!pickupTime && !!returnTime && returnTime <= pickupTime;
  const sameDayCutoff = cutoff !== undefined && item.start === londonDateKey(cutoff) ? cutoff : undefined;
  const pickupExpired = sameDayCutoff !== undefined && !!pickupTime &&
    londonRentalInstant(dayMs(item.start), pickupTime) <= sameDayCutoff;
  const returnExpired = sameDayCutoff !== undefined && pickupExpired && item.start === item.end && !!returnTime &&
    londonRentalInstant(dayMs(item.end), returnTime) <= sameDayCutoff;
  return {
    pickupTime: pickupExpired ? undefined : pickupTime,
    returnTime: invalidOrder || returnExpired ? undefined : returnTime,
    invalidOrder,
    pickupExpired,
  };
}

export function needsClockRepair(item: BasketClocks, cutoff?: number) {
  const clocks = validBasketClocks(item, cutoff);
  return clocks.pickupTime !== (item.pickupTime || undefined) || clocks.returnTime !== (item.returnTime || undefined);
}

export function shouldStartSharedCheckoutTimes(items: ReadonlyArray<{ pickupTime?: string | null; returnTime?: string | null }>): boolean {
  return items.some(item => !item.pickupTime || !item.returnTime);
}

export function checkoutSameDayPickupBoundary(
  items: ReadonlyArray<{ start: string; end: string; pickupTime?: string | null }>,
  selectedPickup: string,
): string {
  if (!items.some(item => item.start === item.end)) return "";
  if (selectedPickup) return selectedPickup;
  return items.reduce((latest, item) => item.pickupTime && item.pickupTime > latest ? item.pickupTime : latest, "");
}

export function assertCheckoutTimeMode(expectedVersion: number, currentVersion: number): void {
  if (expectedVersion !== currentVersion) throw new Error("Schedule setting changed while checking the price. Choose your times again.");
}
export type SharedTimeLine = {
  key: string;
  listingId: string;
  start: string;
  end: string;
  days: number;
  perDay: number;
  total: number;
  pickupTime?: string;
  returnTime?: string;
  offerType?: string;
  [key: string]: unknown;
};

export function uniqueCheckoutTimeKey(baseKey: string, existingKeys: Iterable<string>): string {
  const keys = new Set(existingKeys);
  let key = baseKey, suffix = 1;
  while (keys.has(key)) key = `${baseKey}|${suffix++}`;
  return key;
}

export function repairDuplicateCartKeys<T extends {key:string}>(items: T[]): T[] {
  const reserved = new Set(items.map(item => item.key));
  const seen = new Set<string>();
  return items.map(item => {
    if (!seen.has(item.key)) { seen.add(item.key); return item; }
    const key = uniqueCheckoutTimeKey(item.key, reserved);
    reserved.add(key);
    seen.add(key);
    return { ...item, key };
  });
}

export function selectSharedTimePair(pairs: SharedTimePair[], pickupTime?: string, returnTime?: string, prefer: "pickup" | "return" = "pickup"): SharedTimePair | null {
  if (!pairs.length) return null;
  const nearest = (candidates: SharedTimePair[], field: "pickupTime" | "returnTime", target?: string) => {
    if (!candidates.length) return null;
    if (!target || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(target)) return candidates[0];
    const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
    const targetMinutes = minutes(target);
    return [...candidates].sort((first, second) =>
      Math.abs(minutes(first[field]) - targetMinutes) - Math.abs(minutes(second[field]) - targetMinutes) || first[field].localeCompare(second[field])
    )[0];
  };
  if (pickupTime && returnTime) {
    const exact = pairs.find(pair => pair.pickupTime === pickupTime && pair.returnTime === returnTime);
    if (exact) return exact;
  }
  if (prefer === "pickup" && pickupTime) {
    const matchingPickup = nearest(pairs.filter(pair => pair.pickupTime === pickupTime), "returnTime", returnTime);
    return matchingPickup ?? null;
  }
  if (prefer === "return" && returnTime) {
    const matchingReturn = nearest(pairs.filter(pair => pair.returnTime === returnTime), "pickupTime", pickupTime);
    return matchingReturn ?? null;
  }
  if (pickupTime) {
    const matchingPickup = pairs.find(pair => pair.pickupTime === pickupTime);
    if (matchingPickup) return matchingPickup;
  }
  if (returnTime) {
    const matchingReturn = pairs.find(pair => pair.returnTime === returnTime);
    if (matchingReturn) return matchingReturn;
  }
  return pairs[0];
}

export function applySharedTimePair<T extends SharedTimeLine>(items: T[], totals: number[], pickupTime: string, returnTime: string): T[] {
  if (!items.length || totals.length !== items.length) throw new Error("Your kit changed while checking times. Refresh and try again.");
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(pickupTime) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(returnTime)) throw new Error("Choose valid collection times for your kit.");
  const keys = new Set<string>();
  return items.map((item, index) => {
    const total = totals[index];
    if (!Number.isFinite(total) || total < 0) throw new Error("The updated price could not be verified. Please try again.");
    for (const date of [item.start, item.end]) {
      if (!isCalendarDate(date))
        throw new Error("Choose valid rental dates for your kit.");
    }
    const days = rentalPricingDays(dayMs(item.start), dayMs(item.end), pickupTime, returnTime);
    const baseKey = `${item.listingId}|${item.start}|${days}|${item.offerType ?? ""}|${pickupTime}|${returnTime}`;
    const key = uniqueCheckoutTimeKey(baseKey, keys);
    keys.add(key);
    return { ...item, key, pickupTime, returnTime, days, total, perDay: Math.round(total / days * 100) / 100 };
  });
}
