import { redactAccountBearerLinks } from "../../shared/redactAccountBearerLinks";

export function emailSafeMessage<T extends { text?: unknown; meta?: any }>(message: T): T {
  if (message.meta?.channel !== "email" || typeof message.text !== "string") return message;
  return { ...message, text: redactAccountBearerLinks(message.text) };
}

export async function emailSafeThreadPreviewDetail(ctx: any, thread: any): Promise<{ text: string | null; source: any | null }> {
  if (typeof thread?.lastMessage !== "string") return { text: null, source: null };
  const recent = await ctx.db.query("messages")
    .withIndex("by_booking_account_at", (query: any) => query.eq("bookingId", thread.bookingId).eq("accountId", thread.accountId))
    .order("desc").take(20);
  const source = recent.find((message: any) => message.sender === thread.lastSender && typeof message.text === "string" && message.text.slice(0, 160) === thread.lastMessage) ?? null;
  const text = source && source.meta?.channel !== "email" ? thread.lastMessage : redactAccountBearerLinks(thread.lastMessage);
  return { text, source };
}

export async function emailSafeThreadPreview(ctx: any, thread: any): Promise<string | null> {
  return (await emailSafeThreadPreviewDetail(ctx, thread)).text;
}
