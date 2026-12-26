import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { abandonedBasketNudgeDecision, abandonedBasketNudgeEmail, abandonedBasketRestoreLink } from "../shared/abandonedBasketNudge";

/**
 * Claims the single nudge for one abandoned basket. Idempotent: a second call
 * returns claimed:false. This does NOT send email and is not wired to any cron;
 * delivery stays disabled until Daniel approves live sending.
 */
export const claimNudge = internalMutation({
  args: { recoveryId: v.id("checkout_recoveries"), siteUrl: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.recoveryId);
    if (!row) return { claimed: false as const, reason: "missing" };
    const account = row.accountId ? await ctx.db.get(row.accountId) : null;
    const email = row.guestEmail ?? (account as any)?.email ?? null;
    const now = Date.now();
    const decision = abandonedBasketNudgeDecision({
      nudgeSentAt: row.nudgeSentAt,
      deliveredAt: row.deliveredAt,
      followupStage: row.followupStage,
      completed: !!row.bookingId,
      updatedAt: row.updatedAt,
      expiresAt: row.expiresAt,
      state: row.state,
      emailFollowupConsentAt: row.emailFollowupConsentAt,
      email,
      lineCount: row.lines.length,
    }, now);
    if (!decision.send) return { claimed: false as const, reason: decision.reason };
    await ctx.db.patch(row._id, { nudgeSentAt: now });
    const restoreUrl = abandonedBasketRestoreLink(args.siteUrl, String(row._id));
    return { claimed: true as const, to: email as string, restoreUrl, ...abandonedBasketNudgeEmail(restoreUrl) };
  },
});
