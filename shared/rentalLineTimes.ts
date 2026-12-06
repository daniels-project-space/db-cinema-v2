const UTC_DAY_MS = 86_400_000;

export type RentalLineTimes = { start: number; end: number; pickupTime?: string; returnTime?: string };

export class InvalidRentalTimeOrderError extends Error {
  constructor() {
    super("Return time must be later than collection time on the same day.");
    this.name = "InvalidRentalTimeOrderError";
  }
}

export function normalizeRentalDateTimestamp(value: number): number {
  if (!Number.isSafeInteger(value) || value <= 0 || !Number.isFinite(new Date(value).getTime())) return 0;
  return value - value % UTC_DAY_MS;
}

export function normalizeRentalLineTimes<T extends RentalLineTimes>(lines: T[], times: {pickupTime?: string; returnTime?: string}): T[] {
  const normalizedLines = lines.map(line => ({
    ...line,
    start: normalizeRentalDateTimestamp(line.start),
    end: normalizeRentalDateTimestamp(line.end),
    pickupTime: line.pickupTime ?? times.pickupTime,
    returnTime: line.returnTime ?? times.returnTime,
  }));
  const validClock = (time: string | undefined) => typeof time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
  if (normalizedLines.some(line => line.start > 0 && line.start === line.end && validClock(line.pickupTime) && validClock(line.returnTime) && line.returnTime! <= line.pickupTime!)) {
    throw new InvalidRentalTimeOrderError();
  }
  return normalizedLines;
}
