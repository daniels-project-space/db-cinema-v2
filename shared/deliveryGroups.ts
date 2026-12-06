export const TIMED_DELIVERY_PRICING_VERSION = "timed-trips-v1";
type DeliveryItemClocks = { pickupTime?: string; returnTime?: string };

export type DeliveryDateGroup<TListingId extends string = string, TDate extends string | number = string | number> = {
  start: TDate;
  end: TDate;
  listingIds: TListingId[];
  itemClocks?: DeliveryItemClocks[];
};

/** Keep the reporting periods and listing order, including for timed trip pricing. */
export function groupDeliveryItems<TListingId extends string, TDate extends string | number>(
  items: readonly ({ listingId: TListingId; start: TDate; end: TDate } & DeliveryItemClocks)[],
  includeItemClocks = false,
): DeliveryDateGroup<TListingId, TDate>[] {
  const groups = new Map<string, DeliveryDateGroup<TListingId, TDate>>();
  for (const item of items) {
    const key = JSON.stringify([item.start, item.end]);
    let group = groups.get(key);
    if (!group) {
      group = { start: item.start, end: item.end, listingIds: [], ...(includeItemClocks ? { itemClocks: [] } : {}) };
      groups.set(key, group);
    }
    group.listingIds.push(item.listingId);
    group.itemClocks?.push({
      ...(item.pickupTime ? { pickupTime: item.pickupTime } : {}),
      ...(item.returnTime ? { returnTime: item.returnTime } : {}),
    });
  }
  const order = (date: string | number) => typeof date === "number" ? date : Date.parse(`${date}T00:00:00Z`);
  return [...groups.values()].sort((a, b) => order(a.start) - order(b.start) || order(a.end) - order(b.end));
}

export function groupReturnCollectionItems<TListingId extends string>(
  items: readonly { listingId: TListingId; start: number; end: number; returnTime?: string | null }[],
): DeliveryDateGroup<TListingId, number>[] {
  if (items.length > 1 && items.some(item => !item.returnTime || !/^([01]\d|2[0-3]):[0-5]\d$/.test(item.returnTime)))
    throw Error("Confirm each item's return time before quoting courier collection.");
  const groups = new Map<string, DeliveryDateGroup<TListingId, number>>();
  for (const item of items) {
    const key = JSON.stringify([item.end, item.returnTime ?? null]);
    const group = groups.get(key);
    if (group) {
      group.listingIds.push(item.listingId);
      group.start = Math.min(group.start, item.start);
    } else groups.set(key, { start: item.start, end: item.end, listingIds: [item.listingId] });
  }
  return [...groups.values()].sort((left, right) => left.end - right.end || left.start - right.start);
}
