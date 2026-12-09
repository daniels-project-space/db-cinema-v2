import { sameRenterChatAction } from "../../shared/renterChatAction";

export function checkChatIdempotencyRollout(sender: "owner" | "renter", requestId: string | undefined) {
  if (requestId !== undefined) return;
  const enforced = process.env.CHAT_REQUIRE_IDEMPOTENCY_KEY === "true";
  console.warn(JSON.stringify({ event: "chat_legacy_unkeyed_send", sender, enforced }));
  if (enforced) throw Error("Please refresh this page before sending your message.");
}

export async function assertChatSendNotAbandoned(ctx: any, accountId: any, requestId: string) {
  const fence = await ctx.db.query("chat_send_abandonments").withIndex("by_account_request", (query: any) => query.eq("accountId", accountId).eq("requestId", requestId)).unique();
  if (fence) throw Error("This message attempt was closed. Review the conversation before sending a new message.");
}

export async function chatSendAttempt(ctx: any, accountId: any, bookingId: any, sender: "owner" | "renter") {
  const rows = await ctx.db.query("chat_send_attempts").withIndex("by_scope", (query: any) => query.eq("accountId", accountId).eq("bookingId", bookingId).eq("sender", sender)).take(2);
  if (rows.length > 1) throw Error("Message attempts need reconciliation.");
  return rows[0] ?? null;
}

export async function validateChatSendAttempt(ctx: any, accountId: any, bookingId: any, sender: "owner" | "renter", requestId: string | undefined, text: string, renterAction?: unknown) {
  const attempt = await chatSendAttempt(ctx, accountId, bookingId, sender);
  if (requestId) {
    const byRequest = await ctx.db.query("chat_send_attempts").withIndex("by_account_request", (query: any) => query.eq("accountId", accountId).eq("requestId", requestId)).take(2);
    if (byRequest.length > 1 || byRequest[0] && (!attempt || byRequest[0]._id !== attempt._id)) throw Error("This message attempt belongs to a different conversation.");
  }
  if (!attempt) return null;
  if (!requestId || attempt.requestId !== requestId) throw Error("A message is already being sent in this conversation. Check its status first.");
  if (!sameRenterChatAction(attempt.renterAction, renterAction)) throw Error("This message action no longer matches the original attempt.");
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  const digest = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
  if (attempt.textDigest !== digest) throw Error("This message no longer matches the original attempt.");
  return attempt;
}

export async function markChatSendAttemptSent(ctx: any, attempt: any, messageId: any) {
  if (attempt && attempt.state === "pending") await ctx.db.patch(attempt._id, { state: "sent", messageId });
  else if (attempt && (attempt.state !== "sent" || attempt.messageId !== messageId)) throw Error("Message attempt needs reconciliation.");
}
