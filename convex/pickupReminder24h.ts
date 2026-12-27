import { internalAction, internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { sendBusinessMail } from "./lib/mailer";
import { TRAFALGAR_PICKUP_ADDRESS, TRAFALGAR_PICKUP_INSTRUCTIONS } from "./lib/pickupLocation";
import { verificationPickupInstants, londonRentalInstant } from "../shared/rentalWindow";

const HOUR = 3600000;

export function inPickupReminderWindow(pickupAt: number, now: number) {
  const hours = (pickupAt - now) / HOUR;
  return hours >= 22 && hours <= 26;
}

export function pickupInstant(booking: any) {
  const instants = verificationPickupInstants(booking);
  if (instants && instants.length) return Math.min(...instants);
  const starts = (booking.lineItems ?? []).map((line: any) => line.start).filter((n: any) => Number.isFinite(n));
  if (!starts.length) return null;
  try {
    return londonRentalInstant(Math.min(...starts), "10:00");
  } catch {
    return null;
  }
}

export function buildPickupReminderEmail(input: {
  bookingId: string;
  pickupLabel: string;
  verification: string;
  items: string[];
  essentials?: { title: string; priceLabel: string }[];
  appUrl?: string;
}) {
  const app = input.appUrl ?? "https://dbcinemarentals.com";
  const adjust = app + "/account?rental=" + encodeURIComponent(input.bookingId) + "&adjustSlot=1&tab=messages#chat";
  const addons = app + "/account?rental=" + encodeURIComponent(input.bookingId) + "&addons=1&tab=bookings";
  const items = input.items.map((item) => "<li>" + item + "</li>").join("");
  const essentials = (input.essentials ?? [])
    .map((item) => "<li>" + item.title + " · " + item.priceLabel + "</li>")
    .join("");
  const strip = essentials
    ? "<h3>Forgot Essentials?</h3><ul>" + essentials + "</ul><p><a href=\"" + addons + "\">Add essentials to this booking</a></p>"
    : "<p><a href=\"" + addons + "\">Forgot Essentials? See accessories for these dates</a></p>";
  return {
    subject: "Your kit is ready for tomorrow",
    adjustUrl: adjust,
    addonsUrl: addons,
    html:
      "<h2>Your kit is ready for tomorrow</h2>" +
      "<p>Pickup: " + input.pickupLabel + "</p>" +
      "<p>Collection: " + TRAFALGAR_PICKUP_ADDRESS + ". " + TRAFALGAR_PICKUP_INSTRUCTIONS + "</p>" +
      "<p>ID / verification: " + input.verification + "</p>" +
      "<ul>" + items + "</ul>" +
      "<p><a href=\"" + adjust + "\">Running late / adjust slot</a></p>" +
      strip,
  };
}

export function reminderChatText(input: { pickupLabel: string; verification: string; items: string[] }) {
  return [
    "Your kit is ready for tomorrow.",
    "Pickup: " + input.pickupLabel,
    "Collection: " + TRAFALGAR_PICKUP_ADDRESS + ". " + TRAFALGAR_PICKUP_INSTRUCTIONS,
    "ID / verification: " + input.verification,
    "Kit: " + input.items.join(", "),
    "Running late / adjust slot: reply here if you need a different pickup time.",
  ].join("\n");
}

function pickupLabel(booking: any, pickupAt: number) {
  const day = new Date(pickupAt).toLocaleDateString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric" });
  return booking.pickupTime ? day + " at " + booking.pickupTime + " (London time)" : day;
}

function verificationLabel(booking: any) {
  const status = booking.idVerifyStatus ?? booking.verificationStatus;
  if (status === "verified" || booking.verificationCompletedAt) return "Verified";
  return "Check your ID verification before collection";
}

export const claimDue = internalMutation({
  args: { now: v.optional(v.number()) },
  handler: async (ctx, { now }) => {
    const at = now ?? Date.now();
    const claimed: any[] = [];
    for (const status of ["confirmed", "active"] as const) {
      let cursor: string | null = null;
      do {
        const page = await ctx.db
          .query("bookings")
          .withIndex("by_status", (q) => q.eq("status", status))
          .paginate({ numItems: 200, cursor });
        for (const booking of page.page) {
          if (booking.status !== status) continue;
          if (booking.fulfilment === "delivery") continue;
          if (booking.pickedUpAt) continue;
          if (booking.returnedAt) continue;
          if (booking.pickupReminder24hSentAt) continue;
          if (booking.cancellationDecision) continue;
          const pickupAt = pickupInstant(booking);
          if (pickupAt == null || !inPickupReminderWindow(pickupAt, at)) continue;
          await ctx.db.patch(booking._id, { pickupReminder24hSentAt: at });
          const items = (booking.lineItems ?? []).map((line: any) => (line.qty > 1 ? line.qty + "× " : "") + (line.title ?? "Item"));
          const accountEmail = booking.accountId ? (await ctx.db.get(booking.accountId))?.email ?? null : null;
          claimed.push({
            bookingId: booking._id,
            accountId: booking.accountId ?? null,
            email: booking.guestEmail ?? booking.checkoutRecipientEmail ?? null,
            accountEmail,
            pickupLabel: pickupLabel(booking, pickupAt),
            verification: verificationLabel(booking),
            items,
          });
        }
        cursor = page.isDone ? null : page.continueCursor;
      } while (cursor);
    }
    return claimed;
  },
});

export const sendDue = internalAction({
  args: {},
  handler: async (ctx): Promise<{ sent: number }> => {
    const claimed: any[] = await ctx.runMutation(internal.pickupReminder24h.claimDue, {});
    let sent = 0;
    for (const row of claimed) {
      if (row.accountId) {
        await ctx.runMutation(internal.pickupReminder24h.postChatCard, {
          bookingId: row.bookingId,
          accountId: row.accountId,
          text: reminderChatText(row),
        });
      }
      const to = row.email ?? row.accountEmail;
      if (to) {
        let offers: any[] = [];
        try {
          offers = await ctx.runQuery(internal.forgotEssentials.offersForBookingInternal, { bookingId: row.bookingId });
        } catch {
          offers = [];
        }
        const mail = buildPickupReminderEmail({
          ...row,
          bookingId: String(row.bookingId),
          essentials: (offers ?? []).map((o: any) => ({ title: o.title, priceLabel: "£" + Number(o.price).toFixed(2) })),
        });
        if (await sendBusinessMail({ to, subject: mail.subject, html: mail.html })) sent += 1;
      }
    }
    return { sent };
  },
});

export const postChatCard = internalMutation({
  args: { bookingId: v.id("bookings"), accountId: v.id("accounts"), text: v.string() },
  handler: async (ctx, a) => {
    const existing = await ctx.db
      .query("messages")
      .withIndex("by_booking_at", (q) => q.eq("bookingId", a.bookingId))
      .order("desc")
      .take(30);
    if (existing.some((message) => message.meta?.kind === "pickup_reminder_24h")) return null;
    return ctx.db.insert("messages", {
      accountId: a.accountId,
      bookingId: a.bookingId,
      sender: "system",
      text: a.text,
      meta: { kind: "pickup_reminder_24h", bookingId: a.bookingId, adjustSlot: true },
      at: Date.now(),
      readByOwner: true,
    });
  },
});
