const UTC_DAY_MS = 86_400_000;

export function normalizeRentalDateTimestamp(value: number): number {
  if (!Number.isSafeInteger(value) || value <= 0 || !Number.isFinite(new Date(value).getTime())) return 0;
  return value - value % UTC_DAY_MS;
}

export function normalizeRentalLineTimes<T extends {start: number; end: number; pickupTime?: string; returnTime?: string}>(lines: T[], times: {pickupTime?: string; returnTime?: string}): T[] {
  return lines.map(line => ({
    ...line,
    start: normalizeRentalDateTimestamp(line.start),
    end: normalizeRentalDateTimestamp(line.end),
    pickupTime: line.pickupTime ?? times.pickupTime,
    returnTime: line.returnTime ?? times.returnTime,
  }));
}
