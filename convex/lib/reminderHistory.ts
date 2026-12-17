import { rentalChatReminderKey, rentalChatReminderPlan, timedReminderMatchesHandover } from "../../shared/rentalChatReminders";
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

export async function latestTimedReminderReceipt(ctx: QueryCtx, bookingId: Id<"bookings"> | undefined, messages: readonly { sender: string; meta?: any }[]) {
  if (!bookingId || !messages.some(message => message.sender === "system" && message.meta?.kind === "rental_chat_reminder" &&
    (message.meta.reminderKind === "pickup" || message.meta.reminderKind === "return"))) return null;
  return ctx.db.query("rental_handover_receipts").withIndex("by_booking", q => q.eq("bookingId", bookingId)).order("desc").first();
}

export async function reminderHistoryNeedsChecking(message: any, booking: any, latestReceipt: any): Promise<boolean> {
  const meta = message?.meta;
  if (message?.sender !== "system" || meta?.kind !== "rental_chat_reminder" || !["pickup", "return", "halfway"].includes(meta.reminderKind)) return false;
  if (!booking || booking.cancellationDecision || booking.returnDecision || booking.returnedAt || ["cancelled", "returned"].includes(booking.status)) return true;
  if (meta.reminderKind === "pickup" && Number.isFinite(booking.pickedUpAt) && booking.pickedUpAt >= message.at) return true;
  if (meta.reminderKind !== "halfway" && latestReceipt && (!Number.isFinite(latestReceipt.createdAt) || latestReceipt.createdAt >= message.at)) return true;
  if ((meta.reminderKind === "pickup" || meta.reminderKind === "return") && !timedReminderMatchesHandover(meta.reminderKind, message, booking)) return true;
  if (typeof meta.reminderKey !== "string" || !Number.isSafeInteger(meta.reminderDueAt)) return true;
  try {
    const candidates = rentalChatReminderPlan(booking).filter(event => event.kind === meta.reminderKind && event.dueAt === meta.reminderDueAt);
    for (const event of candidates) if (await rentalChatReminderKey(event.key) === meta.reminderKey) return false;
  } catch {
    return true;
  }
  return true;
}
