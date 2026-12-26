import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { accountForToken } from "./lib/rentalChat";
import { checkAdminToken } from "./adminAuth";

export const RENTER_ROLES = ["student", "professional", "creator"] as const;
export const WORK_TYPES = [
  "Commercial",
  "Music Video",
  "Documentary",
  "Narrative / Film",
  "Corporate / Events",
  "Social / Content",
  "Student Project",
  "Photography",
] as const;
export const HEARD_ABOUT = [
  "Google Search",
  "Instagram",
  "TikTok",
  "YouTube",
  "Hygglo",
  "Crew / Friend Referral",
  "Film School",
  "Other",
] as const;

export function normalizeOnboarding(input: { renterRole?: string; workType?: string; heardAboutUs?: string; skip?: boolean }) {
  if (input.skip) return { skipped: true as const };
  const renterRole = String(input.renterRole ?? "").trim();
  const workType = String(input.workType ?? "").trim().slice(0, 80);
  const heardAboutUs = String(input.heardAboutUs ?? "").trim().slice(0, 80);
  if (renterRole && !RENTER_ROLES.includes(renterRole as any)) throw new Error("Choose student, professional, or creator.");
  if (!renterRole && !workType && !heardAboutUs) throw new Error("Choose at least one answer, or skip for now.");
  return {
    skipped: false as const,
    ...(renterRole ? { renterRole: renterRole as "student" | "professional" | "creator" } : {}),
    ...(workType ? { workType } : {}),
    ...(heardAboutUs ? { heardAboutUs } : {}),
  };
}

export function referralBreakdown(accounts: { heardAboutUs?: string }[]) {
  const counts = new Map<string, number>();
  for (const account of accounts) {
    const key = (account.heardAboutUs ?? "").trim();
    if (!key) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].map(([source, count]) => ({ source, count })).sort((a, b) => b.count - a.count || a.source.localeCompare(b.source));
}

export const save = mutation({
  args: {
    token: v.string(),
    renterRole: v.optional(v.union(v.literal("student"), v.literal("professional"), v.literal("creator"))),
    workType: v.optional(v.string()),
    heardAboutUs: v.optional(v.string()),
    skip: v.optional(v.boolean()),
  },
  handler: async (ctx, a) => {
    const account: any = await accountForToken(ctx, a.token);
    if (!account) throw new Error("Please sign in again.");
    const normalized = normalizeOnboarding(a);
    const now = Date.now();
    if (normalized.skipped) {
      await ctx.db.patch(account._id, { onboardingCompletedAt: now });
      return { ok: true, skipped: true };
    }
    await ctx.db.patch(account._id, {
      ...(normalized.renterRole ? { renterRole: normalized.renterRole } : {}),
      ...(normalized.workType ? { workType: normalized.workType } : {}),
      ...(normalized.heardAboutUs ? { heardAboutUs: normalized.heardAboutUs } : {}),
      onboardingCompletedAt: now,
    });
    return { ok: true, skipped: false };
  },
});

export const mine = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const account: any = await accountForToken(ctx, token);
    if (!account) return null;
    return {
      renterRole: account.renterRole ?? null,
      workType: account.workType ?? null,
      heardAboutUs: account.heardAboutUs ?? null,
      onboardingCompletedAt: account.onboardingCompletedAt ?? null,
    };
  },
});

export const adminSummary = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    if (!checkAdminToken(token)) return { authorized: false as const, sources: [], roles: [] };
    const accounts = await ctx.db.query("accounts").take(500);
    const roles = new Map<string, number>();
    for (const account of accounts) {
      if (!account.renterRole) continue;
      roles.set(account.renterRole, (roles.get(account.renterRole) ?? 0) + 1);
    }
    return {
      authorized: true as const,
      sources: referralBreakdown(accounts),
      roles: [...roles.entries()].map(([role, count]) => ({ role, count })).sort((a, b) => b.count - a.count),
    };
  },
});
