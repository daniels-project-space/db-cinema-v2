import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

export async function revokeAccountSession(ctx: MutationCtx, session: Doc<"sessions">) {
  const devices = await ctx.db
    .query("renter_push_subscriptions")
    .withIndex("by_session", query => query.eq("sessionId", session._id))
    .collect();
  for (const device of devices) {
    await ctx.db.patch(device._id, {
      enabled: false,
      updatedAt: Math.max(Date.now(), device.updatedAt + 1),
    });
  }
  await ctx.db.delete(session._id);
}
