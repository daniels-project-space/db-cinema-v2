import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { CHAT_REPLY_NUDGE_DELAY_MS, pickReusableGeneralEmailThread } from "../../shared/unifiedConversation";

/** Schedule the single "you have an unread reply" email check for a staff/Gaffer chat reply. */
export async function queueChatReplyNudge(ctx: any, a: { accountId: any; bookingId?: any; messageId: any }) {
  if (!a.messageId) return;
  await ctx.scheduler.runAfter(CHAT_REPLY_NUDGE_DELAY_MS, internal.unifiedContact.chatReplyNudgeDue, {
    accountId: a.accountId,
    ...(a.bookingId ? { bookingId: a.bookingId } : {}),
    messageId: a.messageId,
  });
}

/** The customer's existing general (non-rental, unlinked) email thread, so a new enquiry joins it. */
export async function reusableGeneralEmailThread(ctx: any, email: string): Promise<Doc<"email_threads"> | null> {
  const wanted = email.trim().toLowerCase();
  const recent: Doc<"email_threads">[] = await ctx.db.query("email_threads")
    .withIndex("by_email_updated", (q: any) => q.eq("email", wanted))
    .order("desc")
    .take(20);
  return pickReusableGeneralEmailThread(recent, wanted, Date.now());
}
