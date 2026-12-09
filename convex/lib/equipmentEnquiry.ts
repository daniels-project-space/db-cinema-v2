import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { MAX_CHECKOUT_LINES } from "../../shared/checkoutLineLimit";
import { dateLabel, STOCK_DAY } from "../../shared/rentalWindow";
import { verificationCoversPickups } from "../../shared/verificationPickupValidity";
import { londonStartOfDay } from "../../src/lib/cancellationPolicy";
import { renterRentalActionReadyWithSource } from "./renterRentalActionGate";

type EquipmentSelection = {
  listingId: Id<"listings">;
  qty: number;
  start: number;
  end: number;
};

export async function equipmentEnquiryForBooking(ctx: QueryCtx, booking: Doc<"bookings">, messageId: Id<"messages">) {
  const message = await ctx.db.get(messageId);
  const items = message?.meta?.items;
  if (!booking.accountId || !message || message.accountId !== booking.accountId || message.bookingId !== booking._id ||
      message.sender !== "renter" || message.meta?.kind !== "equipment_addition_enquiry" ||
      !Array.isArray(items) || !items.length || items.length > MAX_CHECKOUT_LINES)
    throw Error("This equipment enquiry does not belong to this rental.");
  const selections = new Map<string, EquipmentSelection>();
  for (const item of items) {
    if (!Array.isArray(item) || item.length !== 3) throw Error("The equipment enquiry needs checking.");
    const [identifier, start, end] = item;
    const listingId = typeof identifier === "string" ? ctx.db.normalizeId("listings", identifier) : null;
    if (!listingId || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start % STOCK_DAY !== 0 ||
        end % STOCK_DAY !== 0 || end < start || start < -8.64e15 || end > 8.64e15)
      throw Error("The equipment enquiry needs checking.");
    const key = JSON.stringify([listingId, start, end]);
    const prior = selections.get(key);
    selections.set(key, { listingId, start, end, qty: (prior?.qty ?? 0) + 1 });
  }
  return [...selections.values()];
}

export function equipmentEnquiryPickupCovered(booking: Doc<"bookings">, start: number) {
  return verificationCoversPickups({ ...booking, lineItems: [{ start }] });
}

export async function equipmentEnquiryCanQuote(ctx: QueryCtx, booking: Doc<"bookings">, requestedStart?: number) {
  if (!booking.accountId || booking.cancellationDecision || booking.returnDecision ||
      (requestedStart !== undefined && !equipmentEnquiryPickupCovered(booking, requestedStart)) ||
      !await renterRentalActionReadyWithSource(ctx, booking))
    return false;
  const account = await ctx.db.get(booking.accountId);
  return !!account && account.blockedAt == null && account.emailVerificationRequired !== true;
}

export function equipmentEnquiryDatesCurrent(booking: Doc<"bookings">, { start, end }: EquipmentSelection) {
  const today = londonStartOfDay(Date.now());
  return start >= today && booking.lineItems.some(line => {
    const currentEnd = booking.status === "active" ? Math.max(dateLabel(line.end), today) : dateLabel(line.end);
    return start <= currentEnd && end >= dateLabel(line.start);
  });
}

export async function equipmentEnquiryRequestId(messageId: Id<"messages">, selection: {
  listingId: Id<"listings">;
  qty: number;
  start?: number;
  end?: number;
}) {
  const fingerprint = JSON.stringify([messageId, selection.listingId, selection.qty, selection.start, selection.end]);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(fingerprint)));
  return `enquiry-${Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("")}`;
}
