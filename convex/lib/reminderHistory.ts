import { rentalChatReminderKey, rentalChatReminderPlan } from "../../shared/rentalChatReminders";

export async function reminderHistoryNeedsChecking(message: any, booking: any, latestReceipt: any): Promise<boolean> {
  const meta = message?.meta;
  if (message?.sender !== "system" || meta?.kind !== "rental_chat_reminder" || !["pickup", "return"].includes(meta.reminderKind)) return false;
  if (!booking || booking.cancellationDecision || booking.returnDecision || booking.returnedAt || ["cancelled", "returned"].includes(booking.status)) return true;
  if (meta.reminderKind === "pickup" && Number.isFinite(booking.pickedUpAt) && booking.pickedUpAt >= message.at) return true;
  if (latestReceipt && (!Number.isFinite(latestReceipt.createdAt) || latestReceipt.createdAt >= message.at)) return true;
  if (typeof meta.reminderKey !== "string" || !Number.isSafeInteger(meta.reminderDueAt)) return true;
  try {
    const candidates = rentalChatReminderPlan(booking).filter(event => event.kind === meta.reminderKind && event.dueAt === meta.reminderDueAt);
    for (const event of candidates) if (await rentalChatReminderKey(event.key) === meta.reminderKey) return false;
  } catch {
    return true;
  }
  return true;
}
