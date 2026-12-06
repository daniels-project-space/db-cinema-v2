import { londonRentalInstant } from "./rentalWindow";

type DeliveryItemClock = { pickupTime?: string; returnTime?: string };
type DeliveryPeriod = { start: number; end: number; listingIds: readonly string[]; itemClocks?: readonly DeliveryItemClock[] };
export type DeliveryCargoPosition = { groupIndex: number; itemIndex: number };
type Tariff = { oneWayFee: number; roundTripFee: number };

function addToTrip(trips: Map<number, DeliveryCargoPosition[]>, instant: number, position: DeliveryCargoPosition) {
  const cargo = trips.get(instant);
  if (cargo) cargo.push(position);
  else trips.set(instant, [position]);
}

function chronologicalTrips(trips: Map<number, DeliveryCargoPosition[]>) {
  return [...trips.entries()].sort(([left], [right]) => left - right).map(([, cargo]) => cargo);
}

function cargoKey(cargo: readonly DeliveryCargoPosition[]) {
  // Both maps are populated in the same canonical period/item order.
  return cargo.map(({ groupIndex, itemIndex }) => `${groupIndex}:${itemIndex}`).join(",");
}

function validateTariff(tariff: Tariff) {
  if (!Number.isSafeInteger(tariff.oneWayFee) || !Number.isSafeInteger(tariff.roundTripFee) || tariff.oneWayFee < 0 || tariff.roundTripFee < tariff.oneWayFee)
    throw Error("Delivery pricing returned an invalid charge.");
}

function allocateTripFee(
  fee: number,
  cargo: readonly DeliveryCargoPosition[],
  totals: number[],
  periods: readonly DeliveryPeriod[],
) {
  const counts = new Map<number, number>();
  for (const { groupIndex } of cargo) counts.set(groupIndex, (counts.get(groupIndex) ?? 0) + 1);

  // Allocate integer pounds by item count. Split the whole-item share first to
  // avoid multiplying a complete fee by the count before rounding.
  const units = Math.floor(fee / cargo.length);
  const remainder = fee % cargo.length;
  const shares = [...counts].map(([groupIndex, count]) => ({
    groupIndex,
    amount: units * count + Math.floor(remainder * count / cargo.length),
    fraction: remainder * count % cargo.length,
  }));
  let unallocated = fee - shares.reduce((sum, share) => sum + share.amount, 0);
  shares.sort((left, right) => right.fraction - left.fraction ||
    periods[left.groupIndex].start - periods[right.groupIndex].start ||
    periods[left.groupIndex].end - periods[right.groupIndex].end || left.groupIndex - right.groupIndex);
  for (const { groupIndex, amount } of shares) {
    const extra = unallocated > 0 ? 1 : 0;
    const total = totals[groupIndex] + amount + extra;
    if (!Number.isSafeInteger(total)) throw Error("Delivery pricing returned an invalid charge.");
    totals[groupIndex] = total;
    unallocated -= extra;
  }
}

/** Price each actual courier trip once. Keep the existing reporting periods and
 * their order. A period's vehicle and load describe its earliest outbound trip,
 * including equipment in other periods sharing that trip. The returned fare
 * fields describe only that period's share of the trip charges. Return null if
 * any clock is missing so estimates retain the existing date-only tariff. */
export function priceScheduledDeliveryGroups<T extends Tariff>(
  periods: readonly DeliveryPeriod[],
  priceCargo: (cargo: readonly DeliveryCargoPosition[]) => T,
): Array<Omit<T, keyof Tariff> & Tariff> | null {
  for (const period of periods) {
    if (!period.listingIds.length || (period.itemClocks && period.itemClocks.length !== period.listingIds.length))
      throw Error("Delivery equipment details need a fresh check.");
    if (!period.itemClocks || period.itemClocks.some(clock => !clock.pickupTime || !clock.returnTime)) return null;
  }

  const outbound = new Map<number, DeliveryCargoPosition[]>();
  const collections = new Map<number, DeliveryCargoPosition[]>();
  periods.forEach((period, groupIndex) => period.itemClocks!.forEach((clock, itemIndex) => {
    const pickup = londonRentalInstant(period.start, clock.pickupTime!);
    const collection = londonRentalInstant(period.end, clock.returnTime!);
    if (collection <= pickup) throw Error("Return must be after pickup.");
    const position = { groupIndex, itemIndex };
    addToTrip(outbound, pickup, position);
    addToTrip(collections, collection, position);
  }));

  const outboundFees = periods.map(() => 0);
  const collectionFees = periods.map(() => 0);
  const metadata = new Map<number, T>();
  const outboundByCargo = new Map<string, T>();
  for (const cargo of chronologicalTrips(outbound)) {
    const tariff = priceCargo(cargo);
    validateTariff(tariff);
    outboundByCargo.set(cargoKey(cargo), tariff);
    for (const { groupIndex } of cargo) if (!metadata.has(groupIndex)) metadata.set(groupIndex, tariff);
    allocateTripFee(tariff.oneWayFee, cargo, outboundFees, periods);
  }
  for (const cargo of chronologicalTrips(collections)) {
    const paired = outboundByCargo.get(cargoKey(cargo));
    if (paired) {
      allocateTripFee(paired.roundTripFee - paired.oneWayFee, cargo, collectionFees, periods);
    } else {
      const tariff = priceCargo(cargo);
      validateTariff(tariff);
      allocateTripFee(tariff.oneWayFee, cargo, collectionFees, periods);
    }
  }
  return periods.map((_, index) => {
    const oneWayFee = outboundFees[index];
    const roundTripFee = oneWayFee + collectionFees[index];
    if (!Number.isSafeInteger(roundTripFee)) throw Error("Delivery pricing returned an invalid charge.");
    return { ...metadata.get(index)!, oneWayFee, roundTripFee };
  });
}
