import { ConvexError } from "convex/values";
import { hasUniqueVerifiedRentalEmail } from "./rentalAccount";
import { chatSendAttempt } from "./chatSendFence";

export async function assertNoConflictingDirectSend(ctx: any, accountId: any, bookingId: any, confirmedRequestId?: string) {
  const direct = await chatSendAttempt(ctx, accountId, bookingId, "owner");
  if (direct?.state === "pending" && direct.requestId !== confirmedRequestId)
    throw new ConvexError({ code: "OWNER_CROSS_CHANNEL_REVIEW", channel: "chat", requestId: direct.requestId });
}

export async function assertNoConflictingEmailSend(ctx: any, account: any, bookingId: any, confirmedMessageId?: string) {
  if (!await hasUniqueVerifiedRentalEmail(ctx, account)) return;
  const threads = await ctx.db.query("email_threads").withIndex("by_account_booking_updated", (query: any) => query.eq("accountId", account._id)).order("desc").take(21);
  if (threads.length > 20) throw Error("Email history needs review before sending from chat.");
  for (const thread of threads) {
    if (thread.verifiedRenterEmail?.trim().toLowerCase() !== account.email?.trim().toLowerCase() || thread.email?.trim().toLowerCase() !== account.email?.trim().toLowerCase()) continue;
    for (const state of ["processing", "uncertain", "failed"]) {
      const rows = await ctx.db.query("email_messages").withIndex("by_thread_state", (query: any) => query.eq("threadId", thread._id).eq("state", state)).order("desc").take(21);
      if (rows.length > 20) throw Error("Email history needs review before sending from chat.");
      for (const row of rows) {
        if (row.direction !== "out" || (row.chatSender !== "owner" && !/^out:email-(owner|chat):/.test(String(row.providerId ?? ""))) || row.bookingId !== bookingId) continue;
        if (String(row.providerId ?? "").startsWith("out:checkout-cart:")) continue;
        if (state === "failed" && typeof row.error === "string" && (row.error.startsWith("Definite provider rejection: ") || row.error.startsWith("Safe retry before provider handoff: "))) continue;
        if (String(row._id) !== confirmedMessageId) throw new ConvexError({ code: "OWNER_CROSS_CHANNEL_REVIEW", channel: "email", messageId: String(row._id) });
      }
    }
  }
}
