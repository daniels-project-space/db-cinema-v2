import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

export async function contactFormEmail(ctx: QueryCtx, id: Id<"contact_messages">) {
  const contact = await ctx.db.get(id);
  if (!contact || contact.routedTo !== "contact-form") return null;
  const sourceKey = `contact-form:${id}`;
  const messages = await ctx.db.query("email_messages").withIndex("by_provider", q => q.eq("providerId", sourceKey)).take(2);
  const inbound = messages.length === 1 ? messages[0] : null;
  if (!inbound || inbound.direction !== "in" || inbound.sender !== contact.email || inbound.quarantineReason) return null;
  const thread = await ctx.db.get(inbound.threadId);
  if (!thread || thread.email !== contact.email || thread.quarantineReason) return null;
  return { contact, inbound, thread, sourceKey };
}

export async function staffRepliedToContact(ctx: QueryCtx, thread: Doc<"email_threads">, sourceKey: string) {
  const related = await ctx.db.query("email_messages").withIndex("by_reply_to_provider", q => q.eq("replyToProviderId", sourceKey)).collect();
  return related.some(reply => reply.threadId === thread._id && reply.direction === "out" && reply.chatSender === "owner" &&
    reply.state === "sent" && reply.recipient === thread.email);
}
