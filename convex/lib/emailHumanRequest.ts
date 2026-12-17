import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

/** Match the active handoff and original sender before notifying any channel. */
export async function activeEmailHumanRequest(ctx: QueryCtx, inboundId: Id<"email_messages">) {
  const inbound = await ctx.db.get(inboundId);
  if (!inbound || inbound.direction !== "in" || !inbound.humanRequested) return null;
  const thread = await ctx.db.get(inbound.threadId);
  if (!thread || thread.status !== "human_requested" || thread.humanNotifiedMessageId !== inboundId ||
      thread.email.trim().toLowerCase() !== inbound.sender.trim().toLowerCase()) return null;
  return { inbound, thread };
}
