/**
 * DCW-45 Creators Program — applications, monthly proof submissions, admin
 * review and the internal verdict/benefit hooks used by the actions.
 */
import { v } from "convex/values";
import { mutation, query, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { accountForToken } from "./lib/rentalChat";
import { assertAdmin, checkAdminToken } from "./adminAuth";
import {
  CREATOR_AFFILIATE_MAX_USES,
  CREATOR_AFFILIATE_PERCENT,
  CREATOR_POSTS_REQUIRED,
  CREATOR_TERMS_VERSION,
  affiliateCodeForHandle,
  creatorBenefitState,
  londonMonthKey,
  nextMonthKey,
  normalizeInstagramHandle,
  normalizePostUrl,
} from "../shared/creatorProgram";
import {
  allocateAffiliateCode,
  creatorApplicationFor,
  creatorBenefitFor,
  creatorProfileFor,
  ensureCreatorMonth,
  queueCreatorMail,
  refreshMonthQualification,
  revokePostForTakedown,
  verifiedPostCount,
} from "./lib/creatorStore";

const SITE = "https://dbcinemarentals.com";

export const generateUploadUrl = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    if (!(await accountForToken(ctx, token))) throw new Error("Please sign in.");
    return ctx.storage.generateUploadUrl();
  },
});

export const apply = mutation({
  args: {
    token: v.string(),
    instagram: v.string(),
    pitch: v.string(),
    tiktokUrl: v.optional(v.string()),
    youtubeUrl: v.optional(v.string()),
    portfolioLinks: v.optional(v.array(v.string())),
    studentTrack: v.boolean(),
    studentIdStorageId: v.optional(v.id("_storage")),
    termsAccepted: v.boolean(),
    termsVersion: v.string(),
  },
  handler: async (ctx, a) => {
    const account = await accountForToken(ctx, a.token);
    if (!account) throw new Error("Please sign in to apply.");
    if (a.termsAccepted !== true) throw new Error("You must accept the Creator Program Terms to apply.");
    if (a.termsVersion !== CREATOR_TERMS_VERSION)
      throw new Error("The Creator Program Terms have been updated. Refresh the page and accept the current terms.");
    const handle = normalizeInstagramHandle(a.instagram);
    if (!handle) throw new Error("Enter a valid Instagram handle or profile link.");
    const pitch = a.pitch.trim();
    if (pitch.length < 20) throw new Error("Tell us a little more about the content you make (20+ characters).");
    const existing = await creatorApplicationFor(ctx, account._id);
    if (existing && existing.status !== "rejected")
      throw new Error("You already have a Creators Program application on file.");
    const now = Date.now();
    const applicationId = await ctx.db.insert("creator_applications", {
      accountId: account._id,
      instagramHandle: handle,
      instagramUrl: `https://www.instagram.com/${handle}/`,
      pitch,
      ...(a.tiktokUrl?.trim() ? { tiktokUrl: a.tiktokUrl.trim() } : {}),
      ...(a.youtubeUrl?.trim() ? { youtubeUrl: a.youtubeUrl.trim() } : {}),
      ...(a.portfolioLinks?.length ? { portfolioLinks: a.portfolioLinks.filter((l) => l.trim()) } : {}),
      studentTrack: a.studentTrack === true,
      ...(a.studentIdStorageId ? { studentIdStorageId: a.studentIdStorageId } : {}),
      status: "pending",
      creatorTermsAcceptedAt: now,
      creatorTermsVersion: a.termsVersion,
      createdAt: now,
    });
    await queueCreatorMail(ctx, {
      accountId: account._id,
      to: account.email,
      kind: "application_received",
      dedupeKey: `application_received:${applicationId}`,
      payload: { handle },
    });
    if (a.studentIdStorageId)
      await ctx.scheduler.runAfter(0, internal.creatorVision.checkStudentId, { applicationId });
    return { applicationId, status: "pending" as const };
  },
});

export const myCreator = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const account = await accountForToken(ctx, token);
    if (!account) return null;
    const application = await creatorApplicationFor(ctx, account._id);
    const profile = await creatorProfileFor(ctx, account._id);
    const now = Date.now();
    const currentMonth = londonMonthKey(now);
    const months = await ctx.db
      .query("creator_months")
      .withIndex("by_account_month", (q) => q.eq("accountId", account._id))
      .collect();
    const monthPosts = await ctx.db
      .query("creator_posts")
      .withIndex("by_account_month", (q) => q.eq("accountId", account._id).eq("month", currentMonth))
      .collect();
    const verifiedCountThisMonth = monthPosts.filter((p) => p.status === "approved" && p.takenDownAt == null).length;
    const benefit = creatorBenefitState({ profile, months, now, verifiedCountThisMonth });
    const posts = await Promise.all(
      monthPosts
        .sort((a, b) => a.submittedAt - b.submittedAt)
        .map(async (p) => ({
          _id: p._id,
          method: p.method,
          url: p.url ?? null,
          caption: p.caption ?? null,
          platform: p.platform ?? null,
          status: p.status,
          reason: p.reason ?? null,
          submittedAt: p.submittedAt,
          approvedAt: p.approvedAt ?? null,
          check24hAt: p.check24hAt ?? null,
          check24hStatus: p.check24hStatus ?? null,
          check72hAt: p.check72hAt ?? null,
          check72hStatus: p.check72hStatus ?? null,
          takenDownAt: p.takenDownAt ?? null,
          screenshotUrl: p.screenshotStorageId ? await ctx.storage.getUrl(p.screenshotStorageId) : null,
        })),
    );
    const promo = profile
      ? await ctx.db.query("promo_codes").withIndex("by_code", (q) => q.eq("code", profile.affiliateCode)).first()
      : null;
    const usedCount = promo?.usedCount ?? 0;
    const maxUses = promo?.maxUses ?? CREATOR_AFFILIATE_MAX_USES;
    return {
      application: application
        ? {
            _id: application._id,
            status: application.status,
            instagramHandle: application.instagramHandle,
            studentTrack: application.studentTrack,
            studentVerdict: application.studentVerdict ?? null,
            adminNotes: application.adminNotes ?? null,
            createdAt: application.createdAt,
            reviewedAt: application.reviewedAt ?? null,
          }
        : null,
      profile: profile
        ? {
            status: profile.status,
            instagramHandle: profile.instagramHandle,
            studentVerified: profile.studentVerified,
            affiliateCode: profile.affiliateCode,
            approvedAt: profile.approvedAt,
          }
        : null,
      badge: profile ? (profile.studentVerified ? "Student Creator 30%" : "Creator") : null,
      currentMonth,
      postsRequired: CREATOR_POSTS_REQUIRED,
      verifiedCountThisMonth,
      benefit,
      statusPill: benefit.statusPill,
      posts,
      affiliate: profile
        ? {
            code: profile.affiliateCode,
            link: `${SITE}/?ref=${profile.affiliateCode.toUpperCase()}`,
            usedCount,
            maxUses,
            remaining: Math.max(0, maxUses - usedCount),
            active: promo?.active ?? false,
            status: promo?.status ?? "active",
          }
        : null,
    };
  },
});

export const submitProof = mutation({
  args: {
    token: v.string(),
    method: v.union(v.literal("url"), v.literal("screenshot"), v.literal("combined")),
    url: v.optional(v.string()),
    screenshotStorageId: v.optional(v.id("_storage")),
    caption: v.optional(v.string()),
    platform: v.optional(v.string()),
  },
  handler: async (ctx, a) => {
    const account = await accountForToken(ctx, a.token);
    if (!account) throw new Error("Please sign in.");
    const profile = await creatorProfileFor(ctx, account._id);
    if (!profile || profile.status !== "approved")
      throw new Error("Only approved creators can submit monthly posts.");
    const needsUrl = a.method === "url" || a.method === "combined";
    const needsShot = a.method === "screenshot" || a.method === "combined";
    if (needsUrl && !a.url?.trim()) throw new Error("Add the link to your post.");
    if (needsShot && !a.screenshotStorageId) throw new Error("Upload a screenshot of your post.");
    const normalizedUrl = a.url?.trim() ? normalizePostUrl(a.url) : null;
    if (a.url?.trim() && !normalizedUrl)
      throw new Error("Use an Instagram, TikTok or YouTube post link.");
    if (normalizedUrl) {
      const duplicates = await ctx.db
        .query("creator_posts")
        .withIndex("by_normalized_url", (q) => q.eq("normalizedUrl", normalizedUrl))
        .collect();
      if (duplicates.some((p) => ["approved", "pending", "pending_admin"].includes(p.status)))
        throw new Error("This post link has already been submitted.");
    }
    const now = Date.now();
    const month = londonMonthKey(now);
    const postId = await ctx.db.insert("creator_posts", {
      accountId: account._id,
      month,
      method: a.method,
      ...(a.url?.trim() ? { url: a.url.trim() } : {}),
      ...(normalizedUrl ? { normalizedUrl } : {}),
      ...(a.screenshotStorageId ? { screenshotStorageId: a.screenshotStorageId } : {}),
      ...(a.caption?.trim() ? { caption: a.caption.trim() } : {}),
      ...(a.platform?.trim() ? { platform: a.platform.trim() } : {}),
      status: "pending",
      submittedAt: now,
    });
    await ctx.scheduler.runAfter(0, internal.creatorChecks.verifyPost, { postId });
    return { postId, month, status: "pending" as const };
  },
});

// ── Internal hooks used by the verification actions ──────────────────

export const recordStudentVerdict = internalMutation({
  args: { applicationId: v.id("creator_applications"), verdict: v.any() },
  handler: async (ctx, { applicationId, verdict }) => {
    const app = await ctx.db.get(applicationId);
    if (!app) return null;
    await ctx.db.patch(applicationId, { studentVerdict: verdict });
    return { ok: true };
  },
});

export const recordPostVerdict = internalMutation({
  args: {
    postId: v.id("creator_posts"),
    status: v.union(v.literal("approved"), v.literal("rejected"), v.literal("pending_admin")),
    reason: v.string(),
    aiVerdict: v.optional(v.any()),
  },
  handler: async (ctx, { postId, status, reason, aiVerdict }) => {
    const post = await ctx.db.get(postId);
    if (!post || post.status === "taken_down") return null;
    const now = Date.now();
    const account = await ctx.db.get(post.accountId);
    if (status === "approved") {
      await ctx.db.patch(postId, {
        status: "approved",
        reason,
        ...(aiVerdict !== undefined ? { aiVerdict } : {}),
        approvedAt: now,
        check24hAt: now + 24 * 60 * 60 * 1000,
        check72hAt: now + 72 * 60 * 60 * 1000,
        check24hStatus: "scheduled",
        check72hStatus: "scheduled",
      });
      const { count } = await refreshMonthQualification(ctx, post.accountId, post.month);
      if (account)
        await queueCreatorMail(ctx, {
          accountId: post.accountId,
          to: account.email,
          kind: "post_verified",
          dedupeKey: `post_verified:${postId}`,
          payload: { count, required: CREATOR_POSTS_REQUIRED, month: post.month },
        });
      const monthRow = await ensureCreatorMonth(ctx, post.accountId, post.month);
      if (count >= CREATOR_POSTS_REQUIRED && monthRow && !monthRow.milestoneEmailAt) {
        await ctx.db.patch(monthRow._id, { milestoneEmailAt: now });
        if (account)
          await queueCreatorMail(ctx, {
            accountId: post.accountId,
            to: account.email,
            kind: "milestone",
            dedupeKey: `milestone:${post.accountId}:${post.month}`,
            payload: { month: post.month, activatesOn: nextMonthKey(post.month) },
          });
      }
      return { status, count };
    }
    await ctx.db.patch(postId, {
      status,
      reason,
      ...(aiVerdict !== undefined ? { aiVerdict } : {}),
    });
    if (status === "rejected" && account)
      await queueCreatorMail(ctx, {
        accountId: post.accountId,
        to: account.email,
        kind: "post_rejected",
        dedupeKey: `post_rejected:${postId}`,
        payload: { reason, month: post.month },
      });
    return { status };
  },
});

export const creatorBenefit = internalQuery({
  args: { accountId: v.id("accounts") },
  handler: async (ctx, { accountId }) => creatorBenefitFor(ctx, accountId),
});

/** Mark a post taken down and revoke the benefit month it unlocked. */
export const revokeForPost = internalMutation({
  args: { postId: v.id("creator_posts"), source: v.string(), detail: v.optional(v.string()) },
  handler: async (ctx, { postId, source, detail }) => revokePostForTakedown(ctx, postId, source, detail),
});

// ── Admin ────────────────────────────────────────────────────────────

export const adminList = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    if (!checkAdminToken(token)) throw new Error("unauthorized");
    const applications = await ctx.db.query("creator_applications").collect();
    const rows = await Promise.all(
      applications
        .sort((a, b) => b.createdAt - a.createdAt)
        .map(async (app) => {
          const account = await ctx.db.get(app.accountId);
          const profile = await creatorProfileFor(ctx, app.accountId);
          return {
            _id: app._id,
            accountId: app.accountId,
            email: account?.email ?? null,
            name: account?.name ?? null,
            instagramHandle: app.instagramHandle,
            instagramUrl: app.instagramUrl,
            pitch: app.pitch,
            tiktokUrl: app.tiktokUrl ?? null,
            youtubeUrl: app.youtubeUrl ?? null,
            portfolioLinks: app.portfolioLinks ?? [],
            studentTrack: app.studentTrack,
            studentIdUrl: app.studentIdStorageId ? await ctx.storage.getUrl(app.studentIdStorageId) : null,
            studentVerdict: app.studentVerdict ?? null,
            status: app.status,
            adminNotes: app.adminNotes ?? null,
            createdAt: app.createdAt,
            reviewedAt: app.reviewedAt ?? null,
            profile: profile
              ? {
                  status: profile.status,
                  studentVerified: profile.studentVerified,
                  affiliateCode: profile.affiliateCode,
                }
              : null,
          };
        }),
    );
    return { authorized: true as const, items: rows };
  },
});

export const adminReview = mutation({
  args: {
    token: v.string(),
    id: v.id("creator_applications"),
    action: v.union(v.literal("approve"), v.literal("reject"), v.literal("suspend")),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, { token, id, action, notes }) => {
    await assertAdmin(ctx, token, "creators.adminReview");
    const app = await ctx.db.get(id);
    if (!app) throw new Error("Application not found.");
    const account = await ctx.db.get(app.accountId);
    const now = Date.now();
    const profile = await creatorProfileFor(ctx, app.accountId);
    if (action === "reject") {
      await ctx.db.patch(id, { status: "rejected", reviewedAt: now, reviewedBy: "admin", ...(notes ? { adminNotes: notes } : {}) });
      return { ok: true, status: "rejected" as const };
    }
    if (action === "suspend") {
      await ctx.db.patch(id, { status: "suspended", reviewedAt: now, reviewedBy: "admin", ...(notes ? { adminNotes: notes } : {}) });
      if (profile) await ctx.db.patch(profile._id, { status: "suspended", suspendedAt: now });
      return { ok: true, status: "suspended" as const };
    }
    const studentVerified = app.studentVerdict?.status === "verified";
    await ctx.db.patch(id, { status: "approved", reviewedAt: now, reviewedBy: "admin", ...(notes ? { adminNotes: notes } : {}) });
    let affiliateCode = profile?.affiliateCode ?? "";
    if (profile) {
      await ctx.db.patch(profile._id, {
        status: "approved",
        studentVerified,
        suspendedAt: undefined,
        applicationId: id,
        instagramHandle: app.instagramHandle,
      });
    } else {
      affiliateCode = await allocateAffiliateCode(ctx, app.instagramHandle, app.accountId);
      await ctx.db.insert("creator_profiles", {
        accountId: app.accountId,
        applicationId: id,
        instagramHandle: app.instagramHandle,
        status: "approved",
        studentVerified,
        affiliateCode,
        approvedAt: now,
      });
    }
    const existingCode = await ctx.db
      .query("promo_codes")
      .withIndex("by_code", (q) => q.eq("code", affiliateCode))
      .first();
    if (!existingCode) {
      await ctx.db.insert("promo_codes", {
        code: affiliateCode,
        type: "percent",
        value: CREATOR_AFFILIATE_PERCENT,
        maxUses: CREATOR_AFFILIATE_MAX_USES,
        usedCount: 0,
        active: true,
        creatorUserId: app.accountId,
        source: "creator_affiliate",
        status: "active",
      });
    } else if (existingCode.creatorUserId === app.accountId && !existingCode.active && existingCode.status !== "exhausted") {
      await ctx.db.patch(existingCode._id, { active: true, status: "active", endedAt: undefined });
    }
    if (account)
      await queueCreatorMail(ctx, {
        accountId: app.accountId,
        to: account.email,
        kind: "approved",
        dedupeKey: `approved:${id}`,
        payload: {
          badge: studentVerified ? "Student Creator 30%" : "Creator",
          affiliateCode,
          affiliateLink: `${SITE}/?ref=${affiliateCode.toUpperCase()}`,
          maxUses: CREATOR_AFFILIATE_MAX_USES,
          percent: CREATOR_AFFILIATE_PERCENT,
        },
      });
    return { ok: true, status: "approved" as const, affiliateCode };
  },
});

export const adminSetStudent = mutation({
  args: {
    token: v.string(),
    applicationId: v.optional(v.id("creator_applications")),
    accountId: v.optional(v.id("accounts")),
    verified: v.boolean(),
  },
  handler: async (ctx, { token, applicationId, accountId, verified }) => {
    await assertAdmin(ctx, token, "creators.adminSetStudent");
    const app = applicationId
      ? await ctx.db.get(applicationId)
      : accountId
        ? await creatorApplicationFor(ctx, accountId)
        : null;
    if (!app) throw new Error("Application not found.");
    const now = Date.now();
    await ctx.db.patch(app._id, {
      studentVerdict: {
        status: verified ? "verified" : "rejected",
        reason: verified ? "Verified by an admin." : "Rejected by an admin.",
        confidence: 1,
        checkedAt: now,
      },
    });
    const profile = await creatorProfileFor(ctx, app.accountId);
    if (profile) await ctx.db.patch(profile._id, { studentVerified: verified });
    return { ok: true, studentVerified: verified };
  },
});

export const adminListPosts = query({
  args: { token: v.string(), accountId: v.optional(v.id("accounts")) },
  handler: async (ctx, { token, accountId }) => {
    if (!checkAdminToken(token)) throw new Error("unauthorized");
    const posts = accountId
      ? await ctx.db.query("creator_posts").withIndex("by_account_month", (q) => q.eq("accountId", accountId)).collect()
      : await ctx.db.query("creator_posts").collect();
    const rows = await Promise.all(
      posts
        .sort((a, b) => b.submittedAt - a.submittedAt)
        .map(async (p) => {
          const account = await ctx.db.get(p.accountId);
          return {
            _id: p._id,
            accountId: p.accountId,
            email: account?.email ?? null,
            month: p.month,
            method: p.method,
            url: p.url ?? null,
            caption: p.caption ?? null,
            platform: p.platform ?? null,
            status: p.status,
            reason: p.reason ?? null,
            aiVerdict: p.aiVerdict ?? null,
            submittedAt: p.submittedAt,
            approvedAt: p.approvedAt ?? null,
            check24hAt: p.check24hAt ?? null,
            check24hStatus: p.check24hStatus ?? null,
            check72hAt: p.check72hAt ?? null,
            check72hStatus: p.check72hStatus ?? null,
            takenDownAt: p.takenDownAt ?? null,
            takenDownSource: p.takenDownSource ?? null,
            checkLog: p.checkLog ?? [],
            screenshotUrl: p.screenshotStorageId ? await ctx.storage.getUrl(p.screenshotStorageId) : null,
          };
        }),
    );
    return { authorized: true as const, items: rows };
  },
});

export const adminFlagTakenDown = mutation({
  args: { token: v.string(), postId: v.id("creator_posts"), detail: v.optional(v.string()) },
  handler: async (ctx, { token, postId, detail }) => {
    await assertAdmin(ctx, token, "creators.adminFlagTakenDown");
    return revokePostForTakedown(ctx, postId, "admin", detail ?? "Flagged as taken down by an admin.");
  },
});

/** Admin helper: current verified count for a month (used by the panel). */
export const adminMonthSummary = query({
  args: { token: v.string(), accountId: v.id("accounts") },
  handler: async (ctx, { token, accountId }) => {
    if (!checkAdminToken(token)) throw new Error("unauthorized");
    const month = londonMonthKey(Date.now());
    const months = await ctx.db
      .query("creator_months")
      .withIndex("by_account_month", (q) => q.eq("accountId", accountId))
      .collect();
    return { month, verifiedCount: await verifiedPostCount(ctx, accountId, month), months };
  },
});

export { affiliateCodeForHandle };
