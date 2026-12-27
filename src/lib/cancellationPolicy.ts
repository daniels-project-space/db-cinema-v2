import { londonRentalInstant } from "../../shared/rentalWindow";

/** One policy for the cancellation action, account UI, and signed agreement. */
export const CANCELLATION_FULL_REFUND_DAYS = 14;
export const CANCELLATION_CREDIT_DAYS = 365;
export const SEVEN_DAY_CANCELLATION_VERSION = "2026-11-v18";
export const NO_REFUND_WITHIN_48_HOURS_CANCELLATION_VERSION = "2026-11-v21";
export const IMMEDIATE_CLAIM_CANCELLATION_VERSION = "2026-11-v22";
export const PREVIOUS_CANCELLATION_WINDOW_VERSION = "2026-11-v33";
export const INCLUSIVE_SEVEN_DAY_CANCELLATION_VERSION = "2026-12-v39";
export const INCLUSIVE_SEVEN_DAY_CANCELLATION_VERSIONS = ["2026-11-v23", "2026-11-v24", "2026-11-v25", "2026-11-v26", "2026-11-v27", "2026-11-v28", "2026-11-v29", "2026-11-v30", "2026-11-v31", "2026-11-v32", PREVIOUS_CANCELLATION_WINDOW_VERSION, "2026-11-v34", "2026-12-v35", "2026-12-v36", "2026-12-v37", "2026-12-v38", INCLUSIVE_SEVEN_DAY_CANCELLATION_VERSION] as const;
export const LESS_THAN_48_HOUR_CANCELLATION_VERSIONS = ["2026-11-v28", "2026-11-v29", PREVIOUS_CANCELLATION_WINDOW_VERSION] as const;
export const NO_REFUND_WITHIN_48_HOURS_CANCELLATION_VERSIONS = [
  NO_REFUND_WITHIN_48_HOURS_CANCELLATION_VERSION,
  IMMEDIATE_CLAIM_CANCELLATION_VERSION,
  ...INCLUSIVE_SEVEN_DAY_CANCELLATION_VERSIONS,
] as const;
export const SEVEN_DAY_CANCELLATION_VERSIONS = [
  "2026-10-v16",
  SEVEN_DAY_CANCELLATION_VERSION,
  "2026-11-v19",
  "2026-11-v20",
  ...INCLUSIVE_SEVEN_DAY_CANCELLATION_VERSIONS,
  ...NO_REFUND_WITHIN_48_HOURS_CANCELLATION_VERSIONS,
];

export function isNoRefundWithin48HoursCancellationVersion(version?: string | null): boolean {
  return !!version && (NO_REFUND_WITHIN_48_HOURS_CANCELLATION_VERSIONS as readonly string[]).includes(version);
}

export function isInclusiveSevenDayCancellationVersion(version?: string | null): boolean {
  return !!version && (INCLUSIVE_SEVEN_DAY_CANCELLATION_VERSIONS as readonly string[]).includes(version);
}

export function isLessThan48HoursCancellationVersion(version?: string | null): boolean {
  return !!version && (LESS_THAN_48_HOUR_CANCELLATION_VERSIONS as readonly string[]).includes(version);
}

export function cancellationPolicySummary(version?: string | null): string | undefined {
  if (!isNoRefundWithin48HoursCancellationVersion(version)) return undefined;
  const inclusiveSevenDayBoundary = isInclusiveSevenDayCancellationVersion(version);
  const creditIncludes48Hours = isLessThan48HoursCancellationVersion(version);
  const fullRefundWindow = inclusiveSevenDayBoundary ? "7+ London calendar days" : "More than 7 London calendar days";
  const middleWindow = creditIncludes48Hours ? "At least 48 hours" : "More than 48 hours";
  const middleSevenDayBoundary = inclusiveSevenDayBoundary ? "under 7 calendar days" : "7 or fewer calendar days";
  const noRefundWindow = creditIncludes48Hours ? "Under 48 hours" : "48 hours or less";
  return `${fullRefundWindow} before the first item starts: full refund or 100% credit · ${middleWindow} before scheduled pickup, but ${middleSevenDayBoundary} before the first item starts: credit only · ${noRefundWindow} before scheduled pickup: no rental refund or account credit.`;
}

/** Timing basis follows the exact policy version accepted by the renter. */
export function cancellationTimingBasis(
  kind: "full_refund" | "store_credit" | "no_refund" | undefined,
  version?: string | null,
): string | undefined {
  if (!isNoRefundWithin48HoursCancellationVersion(version) || !kind) return undefined;
  if (isInclusiveSevenDayCancellationVersion(version)) {
    if (kind === "full_refund") return "Seven or more London calendar days before the earliest equipment start";
    if (kind === "store_credit" && isLessThan48HoursCancellationVersion(version)) return version === PREVIOUS_CANCELLATION_WINDOW_VERSION
      ? "At least 48 hours before scheduled pickup, and fewer than seven London calendar days before the earliest equipment start"
      : "48 hours or more before scheduled pickup, and fewer than seven London calendar days before the earliest equipment start";
    if (kind === "store_credit") return "More than 48 hours before scheduled pickup, and fewer than seven London calendar days before the earliest equipment start";
    if (isLessThan48HoursCancellationVersion(version)) return "Less than 48 hours before scheduled pickup";
    return "48 hours or less before scheduled pickup";
  }
  if (kind === "full_refund") return "More than seven London calendar days before the earliest equipment start";
  if (kind === "store_credit") return "More than 48 hours before scheduled pickup, and seven or fewer London calendar days before the earliest equipment start";
  return "48 hours or less before scheduled pickup";
}

type CancellationBooking = {
  lineItems: { start: number; pickupTime?: string | null }[];
  removedItems?: { start: number; pickupTime?: string | null }[];
  cancellationPolicyStart?: number;
  pickupTime?: string;
  agreementDocs?: { kind: string; version: string }[];
};

export function assertCancellationRequestCurrent(booking: CancellationBooking, request: {
  cancellationTermsVersion?: string;
  cancellationKindAtRequest?: "full_refund" | "store_credit" | "no_refund";
  cancellationChoice?: "refund" | "credit";
  createdAt: number;
}, customerChoice?: "refund" | "credit") {
  const acceptedTermsVersion = booking.agreementDocs?.find(doc => doc.kind === "cancellation")?.version ?? "2026-10-v10";
  if (request.cancellationTermsVersion && request.cancellationTermsVersion !== acceptedTermsVersion)
    throw Error("The accepted cancellation terms changed since this request. Ask the renter to submit it again.");
  if (request.cancellationKindAtRequest && bookingCancelKind(booking, request.createdAt) !== request.cancellationKindAtRequest)
    throw Error("The rental dates changed since this cancellation request. Ask the renter to submit it again.");
  if (request.cancellationChoice !== customerChoice)
    throw Error("The settlement choice does not match the renter’s saved request.");
}

export function londonStartOfDay(ms: number): number {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date(ms));
  const year = Number(parts.find((part) => part.type === "year")!.value);
  const month = Number(parts.find((part) => part.type === "month")!.value);
  const day = Number(parts.find((part) => part.type === "day")!.value);
  return Date.UTC(year, month - 1, day);
}

export function cancelKind(start: number, now: number, fullRefundDays = CANCELLATION_FULL_REFUND_DAYS): "full_refund" | "store_credit" {
  const days = Math.round((londonStartOfDay(start) - londonStartOfDay(now)) / 86400000);
  return days >= fullRefundDays ? "full_refund" : "store_credit";
}

/** Preserve the more generous policy already agreed by earlier renters. */
export function cancellationDaysForBooking(booking: { agreementDocs?: { kind: string; version: string }[] }): number | null {
  const versions = [...new Set((booking.agreementDocs ?? []).filter(doc => doc.kind === "cancellation").map(doc => doc.version))];
  if (versions.length > 1) return null;
  const version = versions[0];
  if (!versions.length || ["2026-10-v8", "2026-10-v9", "2026-10-v10"].includes(version)) return 3;
  if (SEVEN_DAY_CANCELLATION_VERSIONS.includes(version)) return 7;
  if (["2026-10-v11", "2026-10-v12", "2026-10-v13", "2026-10-v14", "2026-10-v15", "2026-11-v17"].includes(version)) return CANCELLATION_FULL_REFUND_DAYS;
  return null;
}

export class CancellationTimingUnavailableError extends Error {}

export function bookingCancelKind(booking: CancellationBooking, now: number) {
  const fullRefundDays = cancellationDaysForBooking(booking);
  if (fullRefundDays === null) throw new CancellationTimingUnavailableError("Cancellation terms are unavailable or conflicting. Check the signed agreement before proceeding.");
  const dates = [...booking.lineItems, ...(booking.removedItems ?? [])].map(item => item.start);
  const validInstant = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && Number.isFinite(new Date(value).getTime());
  if (!dates.length || !dates.every(validInstant) || !validInstant(now) || (booking.cancellationPolicyStart !== undefined && !validInstant(booking.cancellationPolicyStart))) throw new CancellationTimingUnavailableError("Cancellation timing is unavailable. Check the rental dates before proceeding.");
  const cancellationVersion=booking.agreementDocs?.find(d=>d.kind==="cancellation")?.version;
  if(isNoRefundWithin48HoursCancellationVersion(cancellationVersion)){
    const start=rentalCancellationStart(booking);
    const validTime=(time:unknown):time is string=>typeof time==="string"&&/^([01]\d|2[0-3]):[0-5]\d$/.test(time);
    const firstDayItems=[...booking.lineItems,...(booking.removedItems??[])]
      .filter(item=>londonStartOfDay(item.start)===londonStartOfDay(start));
    if (!firstDayItems.length) throw new CancellationTimingUnavailableError("Cancellation timing is unavailable. Check the original scheduled pickup time before proceeding.");
    const times=firstDayItems.map(item=>item.pickupTime===undefined?booking.pickupTime:item.pickupTime);
    if (times.some(time=>!validTime(time))) throw new CancellationTimingUnavailableError("Cancellation timing is unavailable. Check the scheduled pickup time before proceeding.");
    const pickup=times.length?(times as string[]).sort((a,b)=>a.localeCompare(b))[0]:booking.pickupTime;
    if (!validTime(pickup)) throw new CancellationTimingUnavailableError("Cancellation timing is unavailable. Check the scheduled pickup time before proceeding.");
    let pickupInstant: number;
    try { pickupInstant = londonRentalInstant(londonStartOfDay(start), pickup); }
    catch { throw new CancellationTimingUnavailableError("Cancellation timing is unavailable. Check the scheduled pickup time before proceeding."); }
    const untilPickup=pickupInstant-now;
    if(isLessThan48HoursCancellationVersion(cancellationVersion)?untilPickup<48*60*60*1000:untilPickup<=48*60*60*1000)return "no_refund" as const;
    const days=Math.round((londonStartOfDay(start)-londonStartOfDay(now))/86400000);
    return (isInclusiveSevenDayCancellationVersion(cancellationVersion)?days>=7:days>7)?"full_refund" as const:"store_credit" as const;
  }
  if(booking.agreementDocs?.some(d=>d.kind==="cancellation"&&SEVEN_DAY_CANCELLATION_VERSIONS.includes(d.version))){
    const days=Math.round((londonStartOfDay(rentalCancellationStart(booking))-londonStartOfDay(now))/86400000);
    return days>7?"full_refund" as const:"store_credit" as const;
  }
  return cancelKind(rentalCancellationStart(booking), now, fullRefundDays);
}

export function bookingCancelKindOrNull(booking: CancellationBooking, now: number) {
  try { return bookingCancelKind(booking, now); }
  catch (error) { if (error instanceof CancellationTimingUnavailableError) return null; throw error; }
}

/** Amounts in pence. The card refund is bounded by Stripe's captured payment;
 * previously redeemed account credit is restored only after confirmation used it. */
export function cancellationSettlement(
  kind: "full_refund" | "store_credit" | "no_refund",
  paidPence: number,
  securityPence: number,
  redeemedCreditPence: number,
  restoreRedeemedCredit: boolean,
): { refundPence: number; creditPence: number } {
  if (![paidPence, securityPence, redeemedCreditPence].every((amount) =>
    Number.isSafeInteger(amount) && amount >= 0)) throw new Error("Invalid cancellation amount");
  const restored = restoreRedeemedCredit ? redeemedCreditPence : 0;
  if (kind === "full_refund") return { refundPence: paidPence, creditPence: restored };
  if (kind === "no_refund") return { refundPence: Math.min(paidPence, securityPence), creditPence: 0 };
  const refundPence = Math.min(paidPence, securityPence);
  return { refundPence, creditPence: paidPence - refundPence + restored };
}

/** Removing kit cannot silently move the agreed cancellation deadline. */
export function rentalCancellationStart(booking: { lineItems: { start: number }[]; removedItems?: { start: number }[]; cancellationPolicyStart?: number }): number {
  if (booking.cancellationPolicyStart !== undefined) return booking.cancellationPolicyStart;
  return Math.min(...booking.lineItems.map(line => line.start), ...(booking.removedItems ?? []).map(line => line.start));
}
