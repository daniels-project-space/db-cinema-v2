/**
 * DCW-45 Creators Program — small persistence helpers shared by the creator
 * mutations, admin panel, verification actions and mail dispatcher.
 */
import {
  CREATOR_DISCOUNT_PERCENT,
  CREATOR_POSTS_REQUIRED,
  STUDENT_CREATOR_DISCOUNT_PERCENT,
  affiliateCodeForHandle,
  creatorBenefitState,
  londonMonthKey,
  nextMonthKey,
} from "../../shared/creatorProgram";

export type CreatorMailKind =
  | "application_received"
  | "approved"
  | "post_verified"
  | "post_rejected"
  | "milestone"
  | "takedown"
  | "monthly_reset";

/** Queue one branded creator email, deduped by key. Returns the row id or null. */
export async function queueCreatorMail(
  ctx: any,
  input: {
    accountId?: any;
    to: string;
    kind: CreatorMailKind;
    dedupeKey: string;
    payload?: Record<string, unknown>;
  },
): Promise<any> {
  const to = (input.to ?? "").trim().toLowerCase();
  if (!to) return null;
  const existing = await ctx.db
    .query("creator_mail")
    .withIndex("by_dedupe", (q: any) => q.eq("dedupeKey", input.dedupeKey))
    .first();
  if (existing) return null;
  return ctx.db.insert("creator_mail", {
    ...(input.accountId ? { accountId: input.accountId } : {}),
    to,
    kind: input.kind,
    dedupeKey: input.dedupeKey,
    payload: input.payload ?? {},
    state: "pending",
    attempts: 0,
    createdAt: Date.now(),
  });
}

/** Get or create the creator_months row for an account + London month. */
export async function ensureCreatorMonth(ctx: any, accountId: any, month: string) {
  const existing = await ctx.db
    .query("creator_months")
    .withIndex("by_account_month", (q: any) => q.eq("accountId", accountId).eq("month", month))
    .first();
  if (existing) return existing;
  const id = await ctx.db.insert("creator_months", { accountId, month });
  return ctx.db.get(id);
}

export async function creatorProfileFor(ctx: any, accountId: any) {
  return ctx.db
    .query("creator_profiles")
    .withIndex("by_account", (q: any) => q.eq("accountId", accountId))
    .first();
}

export async function creatorApplicationFor(ctx: any, accountId: any) {
  const rows = await ctx.db
    .query("creator_applications")
    .withIndex("by_account", (q: any) => q.eq("accountId", accountId))
    .collect();
  return rows.sort((a: any, b: any) => (b.createdAt ?? 0) - (a.createdAt ?? 0))[0] ?? null;
}

/** Approved posts that are still live for an account + month. */
export async function verifiedPostCount(ctx: any, accountId: any, month: string): Promise<number> {
  const posts = await ctx.db
    .query("creator_posts")
    .withIndex("by_account_month", (q: any) => q.eq("accountId", accountId).eq("month", month))
    .collect();
  return posts.filter((p: any) => p.status === "approved" && p.takenDownAt == null).length;
}

/** The creator discount that applies to the current London month, if any. */
export async function creatorBenefitFor(
  ctx: any,
  accountId: any,
  now: number = Date.now(),
): Promise<{ percent: number; label: string }> {
  const profile = await creatorProfileFor(ctx, accountId);
  if (!profile || profile.status !== "approved") return { percent: 0, label: "" };
  const months = await ctx.db
    .query("creator_months")
    .withIndex("by_account_month", (q: any) => q.eq("accountId", accountId))
    .collect();
  const state = creatorBenefitState({ profile, months, now });
  if (!state.activePercent) return { percent: 0, label: "" };
  const percent = state.activePercent;
  return {
    percent,
    label:
      percent === STUDENT_CREATOR_DISCOUNT_PERCENT
        ? `Student Creator (${STUDENT_CREATOR_DISCOUNT_PERCENT}% off)`
        : `Creator Program (${CREATOR_DISCOUNT_PERCENT}% off)`,
  };
}

/** Allocate a unique affiliate promo code for a creator handle. */
export async function allocateAffiliateCode(ctx: any, handle: string, accountId: any): Promise<string> {
  const base = affiliateCodeForHandle(handle);
  for (let suffix = 1; suffix <= 50; suffix += 1) {
    const code = suffix === 1 ? base : `${base}-${suffix}`;
    const existing = await ctx.db
      .query("promo_codes")
      .withIndex("by_code", (q: any) => q.eq("code", code))
      .first();
    if (!existing) return code;
    if (existing.creatorUserId === accountId) return code;
  }
  return `${base}-${Date.now().toString(36)}`;
}

/** Recompute the month qualification after a post verdict changes. */
export async function refreshMonthQualification(ctx: any, accountId: any, month: string) {
  const count = await verifiedPostCount(ctx, accountId, month);
  const row = await ensureCreatorMonth(ctx, accountId, month);
  if (count >= CREATOR_POSTS_REQUIRED && !row?.qualifiedAt) {
    await ctx.db.patch(row._id, { qualifiedAt: Date.now() });
    return { qualified: true, count };
  }
  return { qualified: !!row?.qualifiedAt, count };
}

export function currentCreatorMonth(now: number = Date.now()): string {
  return londonMonthKey(now);
}

/**
 * Mark a post taken down and revoke the benefit month it unlocked. Revocation
 * is keyed to exactly one benefit month, so later months are unaffected.
 */
export async function revokePostForTakedown(
  ctx: any,
  postId: any,
  source: string,
  detail?: string,
): Promise<{ benefitMonth: string; revoked: boolean } | null> {
  const post = await ctx.db.get(postId);
  if (!post) return null;
  const now = Date.now();
  const log = [
    ...(post.checkLog ?? []),
    { at: now, stage: "takedown", status: "taken_down", ...(detail ? { detail } : {}) },
  ];
  await ctx.db.patch(postId, {
    status: "taken_down",
    takenDownAt: now,
    takenDownSource: source,
    reason: detail ?? "This post is no longer live.",
    checkLog: log,
  });
  const benefitMonth = nextMonthKey(post.month);
  const row = await ensureCreatorMonth(ctx, post.accountId, benefitMonth);
  if (row && !row.revokedAt)
    await ctx.db.patch(row._id, { revokedAt: now, revokedReason: detail ?? "A verified post was taken down." });
  const account = await ctx.db.get(post.accountId);
  if (account)
    await queueCreatorMail(ctx, {
      accountId: post.accountId,
      to: account.email,
      kind: "takedown",
      dedupeKey: `takedown:${postId}`,
      payload: { url: post.url ?? null, month: post.month, benefitMonth, detail: detail ?? null },
    });
  return { benefitMonth, revoked: true };
}
