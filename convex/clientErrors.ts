import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { bump } from "./rateLimit";
import { checkAdminToken } from "./adminAuth";
import { CLIENT_ERROR_LIMITS, clientErrorFingerprint, clientErrorRoute, isClientErrorSource, scrubClientErrorText } from "../shared/clientErrorReport";

const REPORTS_PER_HOUR = 600;
const RETENTION_MS = 14 * 86_400_000;

/** Public, anonymous and bounded: one row per crash fingerprint, a global hourly
 *  cap, and each insert prunes rows unseen for 14 days. Never throws to the client. */
export const report = mutation({
  args: {
    route: v.string(), message: v.string(), source: v.string(),
    stack: v.optional(v.string()), userAgent: v.optional(v.string()), digest: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const source = isClientErrorSource(args.source) ? args.source : "window";
    const route = clientErrorRoute(args.route);
    const message = scrubClientErrorText(args.message, CLIENT_ERROR_LIMITS.message) || "Unknown error";
    const stack = scrubClientErrorText(args.stack, CLIENT_ERROR_LIMITS.stack) || undefined;
    const userAgent = scrubClientErrorText(args.userAgent, CLIENT_ERROR_LIMITS.userAgent) || undefined;
    const digest = scrubClientErrorText(args.digest, CLIENT_ERROR_LIMITS.digest) || undefined;
    if (!(await bump(ctx, "client-errors:global", REPORTS_PER_HOUR, 3_600_000)).allowed) return { stored: false };
    const now = Date.now();
    const fingerprint = clientErrorFingerprint(source, route, message);
    const existing = await ctx.db.query("client_errors").withIndex("by_fingerprint", q => q.eq("fingerprint", fingerprint)).first();
    if (existing) {
      await ctx.db.patch(existing._id, { count: existing.count + 1, lastSeenAt: now, ...(stack ? { stack } : {}), ...(userAgent ? { userAgent } : {}) });
      return { stored: true };
    }
    for (const stale of await ctx.db.query("client_errors").withIndex("by_last_seen", q => q.lt("lastSeenAt", now - RETENTION_MS)).take(2))
      await ctx.db.delete(stale._id);
    await ctx.db.insert("client_errors", { fingerprint, source, route, message, stack, userAgent, digest, count: 1, firstSeenAt: now, lastSeenAt: now });
    return { stored: true };
  },
});

export const recent = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    if (!checkAdminToken(token)) return { authorized: false as const, rows: [] };
    const rows = await ctx.db.query("client_errors").withIndex("by_last_seen").order("desc").take(50);
    return {
      authorized: true as const,
      rows: rows.map(({ _id, source, route, message, stack, userAgent, digest, count, firstSeenAt, lastSeenAt }) =>
        ({ id: String(_id), source, route, message, stack, userAgent, digest, count, firstSeenAt, lastSeenAt })),
    };
  },
});
