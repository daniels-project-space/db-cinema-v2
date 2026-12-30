import { internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";

export const backfill = internalMutation({
  args: {},
  handler: async ctx => {
    if (!backgroundJobsEnabled()) return;
    const existing = await ctx.db.query("normalized_account_email_migrations").withIndex("by_key", query => query.eq("key", "accounts-v1")).take(2);
    if (existing.length > 1) throw Error("Normalized account email migration state is ambiguous.");
    const state = existing[0];
    if (state?.complete) return { complete: true, processed: 0 };
    const page = await ctx.db.query("accounts").order("asc").paginate({ cursor: state?.cursor ?? null, numItems: 100 });
    for (const account of page.page) {
      const normalizedEmail = account.email.trim().toLowerCase();
      if (account.normalizedEmail !== normalizedEmail) await ctx.db.patch(account._id, { normalizedEmail });
    }
    const next = { cursor: page.isDone ? null : page.continueCursor, complete: page.isDone, updatedAt: Date.now() };
    if (state) await ctx.db.patch(state._id, next);
    else await ctx.db.insert("normalized_account_email_migrations", { key: "accounts-v1", ...next });
    // Keep progressing in bounded transactions after the cron starts the
    // migration. Account creation stays fail-closed until the final page is
    // committed, without requiring an operator to manually replay pages.
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.normalizedAccountEmailMigration.backfill, {});
    return { complete: page.isDone, processed: page.page.length };
  },
});
