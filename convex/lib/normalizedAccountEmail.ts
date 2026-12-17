import { ConvexError } from "convex/values";
import { accountAuthError } from "../../shared/accountAuth";

const MIGRATION_KEY = "accounts-v1";

export async function normalizedAccountEmailIndexReady(ctx: any): Promise<boolean> {
  const rows = await ctx.db.query("normalized_account_email_migrations")
    .withIndex("by_key", (q: any) => q.eq("key", MIGRATION_KEY))
    .take(2);
  return rows.length === 1 && rows[0].complete === true;
}

/**
 * Resolve only when the case-folded email index is complete and unambiguous.
 * During an unfinished backfill, an exact lowercase legacy row is returned
 * for existing internal callers, but callers must not create a new account.
 */
export async function findAccountByNormalizedEmail(ctx: any, email: string) {
  const normalized = email.trim().toLowerCase();
  const ready = await normalizedAccountEmailIndexReady(ctx);
  if (!ready) {
    const account = await ctx.db.query("accounts")
      .withIndex("by_email", (q: any) => q.eq("email", normalized))
      .first();
    return { ready, account, ambiguous: false };
  }
  const matches = await ctx.db.query("accounts")
    .withIndex("by_normalized_email", (q: any) => q.eq("normalizedEmail", normalized))
    .take(2);
  return {
    ready,
    account: matches.length === 1 ? matches[0] : null,
    ambiguous: matches.length > 1,
  };
}

/** Run in the same mutation as an account insert to serialize email claims. */
export async function assertNormalizedAccountEmailAvailable(ctx: any, email: string): Promise<void> {
  const normalized = email.trim().toLowerCase();
  if (!(await normalizedAccountEmailIndexReady(ctx)))
    throw new ConvexError(accountAuthError("ACCOUNT_EMAIL_CHECK_PENDING"));
  const matches = await ctx.db.query("accounts")
    .withIndex("by_normalized_email", (q: any) => q.eq("normalizedEmail", normalized))
    .take(2);
  if (matches.length > 0) throw new ConvexError(accountAuthError("ACCOUNT_EXISTS"));
}
