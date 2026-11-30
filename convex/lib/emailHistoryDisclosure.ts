import { redactAccountBearerLinks } from "../../shared/redactAccountBearerLinks";

export function emailSafeMessage<T extends { text?: unknown; meta?: any }>(message: T): T {
  if (message.meta?.channel !== "email" || typeof message.text !== "string") return message;
  return { ...message, text: redactAccountBearerLinks(message.text) };
}

export async function emailSafeThreadPreview(ctx: any, thread: any): Promise<string | null> {
  if (typeof thread?.lastMessage !== "string") return null;
  const recent = await ctx.db.query("messages")
    .withIndex("by_booking_account_at", (query: any) => query.eq("bookingId", thread.bookingId).eq("accountId", thread.accountId))
    .order("desc").take(20);
  const source = recent.find((message: any) => typeof message.text === "string" && message.text.slice(0, 160) === thread.lastMessage);
  if (source && source.meta?.channel !== "email") return thread.lastMessage;
  return redactAccountBearerLinks(thread.lastMessage);
}
