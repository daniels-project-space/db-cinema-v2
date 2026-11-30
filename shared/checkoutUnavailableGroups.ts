type GroupableLine = { key: string; listingId: string; start: string; end: string; pickupTime?: string; returnTime?: string };

export function unavailableGroupLeaders<T extends GroupableLine>(items: T[], availability?: Array<{ ok: boolean | null }> | null): T[] {
  const sameGroup = (first: T, second: T) => first.listingId === second.listingId && first.start === second.start && first.end === second.end && first.pickupTime === second.pickupTime && first.returnTime === second.returnTime;
  return items.filter((item, index) => items.findIndex(other => sameGroup(item, other)) === index &&
    items.some((other, otherIndex) => sameGroup(item, other) && availability?.[otherIndex]?.ok === false));
}
