import { displayListingTitle } from "../../shared/verifiedRentalCopy";

export const RENTAL_STAGES = [
  "pending_payment",
  "pending_verification",
  "confirmed",
  "active",
  "returned",
  "cancelled",
] as const;
export const RENTAL_STAGE_LABELS: Record<string, string> = {
  pending_payment: "Awaiting payment",
  pending_verification: "Verification pending",
  confirmed: "Upcoming",
  active: "On hire",
  returned: "Returned",
  cancelled: "Cancelled",
};
export function rentalTitle(title: string): string {
  return displayListingTitle(title);
}
export function requestDate(value: unknown): Date | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < Date.UTC(2000, 0, 1) || !Number.isFinite(new Date(value).getTime())) return null;
  return new Date(value);
}
export function rentalDate(start: number, end: number): string {
  const f = (d: number) =>
    new Date(d).toLocaleDateString("en-GB", {
      timeZone: "Europe/London",
      day: "numeric",
      month: "short",
    });
  return `${f(start)} – ${f(end)}`;
}
