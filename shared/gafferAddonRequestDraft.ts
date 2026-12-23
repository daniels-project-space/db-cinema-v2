import { rentalPricingDays } from "./rentalDuration";

type GafferAddonRequestItem = {
  addonBookingId?: unknown;
  addonStart?: unknown;
  addonEnd?: unknown;
  addonPickupTime?: unknown;
  addonReturnTime?: unknown;
  title?: unknown;
};

function rentalDateKey(value: unknown): string | null {
  if (typeof value === "number" && Number.isSafeInteger(value)) {
    try { return new Date(value).toISOString().slice(0, 10); }
    catch { return null; }
  }
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const timestamp = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value ? value : null;
}

export function gafferAddonRequestDraftKey(accountId: string, bookingId: string): string {
  return `dbc-gaffer-addon-draft-v1:${encodeURIComponent(accountId)}:${encodeURIComponent(bookingId)}`;
}

export function buildGafferAddonRequestDraft(item: GafferAddonRequestItem): { bookingId: string; text: string } | null {
  const bookingId = typeof item.addonBookingId === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(item.addonBookingId)
    ? item.addonBookingId
    : null;
  const title = typeof item.title === "string" ? item.title.replace(/\s+/g, " ").trim().slice(0, 200) : "";
  const start = rentalDateKey(item.addonStart);
  const end = rentalDateKey(item.addonEnd);
  const pickupTime = typeof item.addonPickupTime === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(item.addonPickupTime)
    ? item.addonPickupTime
    : null;
  const returnTime = typeof item.addonReturnTime === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(item.addonReturnTime)
    ? item.addonReturnTime
    : null;
  // The chat response intentionally omits saved handover times. Preserve the
  // item and dates in the editable request; the rental team confirms timing.
  if (bookingId && title && start && end && end >= start && item.addonPickupTime === undefined && item.addonReturnTime === undefined) {
    return { bookingId, text: `Could you check whether ${title} can be added to my rental for ${start} to ${end}? Please confirm the current rental times, availability and added price before anything changes. I understand this is only a request.` };
  }
  if (!bookingId || !title || !start || !end || end < start || !pickupTime || !returnTime) return null;
  try {
    const days = rentalPricingDays(Date.parse(`${start}T00:00:00.000Z`), Date.parse(`${end}T00:00:00.000Z`), pickupTime, returnTime);
    if (!Number.isSafeInteger(days) || days < 1) return null;
  } catch {
    return null;
  }
  return {
    bookingId,
    text: `Could you check whether ${title} can be added to my rental for ${start} to ${end}, with pickup at ${pickupTime} and return at ${returnTime}? Please confirm this still matches my current rental, is available, and let me know the added price before anything changes. I understand this is only a request.`,
  };
}
