/**
 * DCW-45 Creators Program — post verification and 24h/72h persistence checks.
 */
import { v } from "convex/values";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { BOT_MODEL_DEFAULT } from "./lib/botModel";
import { ensureCreatorMonth, queueCreatorMail } from "./lib/creatorStore";
import {
  CREATOR_MENTION,
  classifyPostAvailability,
  decidePostVerdict,
  londonMonthKey,
  type PostAiVerdict,
} from "../shared/creatorProgram";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const FETCH_TIMEOUT_MS = 12_000;
const UA =
  "Mozilla/5.0 (compatible; DBCinemaCreatorsBot/1.0; +https://dbcinemarentals.com/creators)";

export type PersistenceResult = {
  status: "live" | "taken_down" | "unknown";
  httpStatus?: number;
  finalUrl?: string;
  detail?: string;
};

/** Fetch a post URL and classify whether it is still live. Never throws. */
export async function checkPostPersistence(url: string): Promise<PersistenceResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      redirect: "follow",
      signal: controller.signal,
      headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml" },
    });
    const body = await response.text().catch(() => "");
    const status = classifyPostAvailability({
      httpStatus: response.status,
      finalUrl: response.url,
      body,
    });
    return {
      status,
      httpStatus: response.status,
      finalUrl: response.url,
      ...(status === "unknown" ? { detail: `HTTP ${response.status}` } : {}),
    };
  } catch (error: any) {
    return { status: "unknown", detail: error?.name === "AbortError" ? "timeout" : "network error" };
  } finally {
    clearTimeout(timer);
  }
}

/** Pull title/description/og tags out of fetched HTML for the verdict prompt. */
export function extractPostMetadata(html: string | null | undefined): string {
  const body = html ?? "";
  const parts: string[] = [];
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(body)?.[1];
  if (title) parts.push(title.trim());
  for (const match of body.matchAll(
    /<meta[^>]+(?:property|name)=["'](?:og:title|og:description|description|twitter:title|twitter:description)["'][^>]*content=["']([^"']*)["']/gi,
  ))
    parts.push(match[1]);
  for (const match of body.matchAll(
    /<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["'](?:og:title|og:description|description)["']/gi,
  ))
    parts.push(match[1]);
  return parts.join("\n").slice(0, 4000);
}

export function parsePostAiReply(raw: string | null | undefined): PostAiVerdict | null {
  const text = (raw ?? "").trim();
  if (!text) return null;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return parsed && typeof parsed === "object" ? (parsed as PostAiVerdict) : null;
  } catch {
    return null;
  }
}

export const studentApplication = internalQuery({
  args: { applicationId: v.id("creator_applications") },
  handler: async (ctx, { applicationId }) => {
    const app = await ctx.db.get(applicationId);
    if (!app) return null;
    const account = await ctx.db.get(app.accountId);
    return {
      accountName: account?.name ?? account?.email ?? null,
      studentIdUrl: app.studentIdStorageId ? await ctx.storage.getUrl(app.studentIdStorageId) : null,
    };
  },
});

export const verifyPost = internalAction({
  args: { postId: v.id("creator_posts") },
  handler: async (ctx, { postId }) => {
    const post: any = await ctx.runQuery(internal.creatorChecks.postForVerification, { postId });
    if (!post) return null;
    let urlFetchable: boolean | null = null;
    let metadataText = "";
    if (post.url) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
      try {
        const response = await fetch(post.url, {
          redirect: "follow",
          signal: controller.signal,
          headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml" },
        });
        urlFetchable = response.ok;
        if (response.ok) metadataText = extractPostMetadata(await response.text().catch(() => ""));
      } catch {
        urlFetchable = false;
      } finally {
        clearTimeout(timer);
      }
    }
    const apiKey = process.env.OPENROUTER_API_KEY;
    let ai: PostAiVerdict | null = null;
    if (apiKey) {
      const content: any[] = [
        {
          type: "text",
          text:
            `Creator handle: @${post.creatorHandle ?? "unknown"}\n` +
            `Post URL: ${post.url ?? "(screenshot only)"}\n` +
            `Caption: ${post.caption ?? "(none)"}\n` +
            `Page metadata:\n${metadataText || "(none)"}\n\n` +
            "Decide whether this post is a genuine public post featuring DB Cinema Rentals and tagging " +
            `${CREATOR_MENTION}. Reply with JSON only: {"relevant":boolean,"tagged":boolean,` +
            '"matchesCreator":boolean,"duplicate":boolean,"credible":boolean,"confidence":number,"reason":string}.',
        },
      ];
      if (post.screenshotUrl) content.push({ type: "image_url", image_url: { url: post.screenshotUrl } });
      try {
        const response = await fetch(OPENROUTER_URL, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            model: process.env.BOT_MODEL || BOT_MODEL_DEFAULT,
            messages: [
              {
                role: "system",
                content:
                  "You verify social posts for the DB Cinema Rentals Creators Program. Be strict but fair; " +
                  "reply with JSON only and never invent evidence.",
              },
              { role: "user", content },
            ],
            temperature: 0,
          }),
        });
        if (response.ok) {
          const data: any = await response.json();
          ai = parsePostAiReply(data?.choices?.[0]?.message?.content);
        }
      } catch {
        ai = null;
      }
    }
    const verdict = decidePostVerdict({
      creatorHandle: post.creatorHandle,
      authorHandle: post.authorHandle,
      caption: post.caption,
      metadataText,
      url: post.url,
      urlFetchable,
      hasScreenshot: !!post.screenshotUrl,
      duplicate: post.duplicate === true,
      aiAvailable: !!ai,
      ai,
    });
    await ctx.runMutation(internal.creators.recordPostVerdict, {
      postId,
      status: verdict.status,
      reason: verdict.reason,
      aiVerdict: ai ?? undefined,
    });
    return verdict;
  },
});

export const postForVerification = internalQuery({
  args: { postId: v.id("creator_posts") },
  handler: async (ctx, { postId }) => {
    const post = await ctx.db.get(postId);
    if (!post) return null;
    const profile = await ctx.db
      .query("creator_profiles")
      .withIndex("by_account", (q) => q.eq("accountId", post.accountId))
      .first();
    const duplicates = post.normalizedUrl
      ? await ctx.db
          .query("creator_posts")
          .withIndex("by_normalized_url", (q) => q.eq("normalizedUrl", post.normalizedUrl))
          .collect()
      : [];
    return {
      url: post.url ?? null,
      caption: post.caption ?? null,
      creatorHandle: profile?.instagramHandle ?? null,
      authorHandle: null as string | null,
      screenshotUrl: post.screenshotStorageId ? await ctx.storage.getUrl(post.screenshotStorageId) : null,
      duplicate: duplicates.some((p) => p._id !== post._id && p.status === "approved"),
    };
  },
});

/** Hourly: 24h/72h persistence checks plus the monthly reset reminder. */
export const checkPersistence = internalAction({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const due: any[] = await ctx.runQuery(internal.creatorChecks.postsDueForCheck, { now });
    let checked = 0;
    let revoked = 0;
    for (const post of due) {
      const stage = post.stage as "24h" | "72h";
      if (!post.url) {
        await ctx.runMutation(internal.creatorChecks.recordPersistence, {
          postId: post._id,
          stage,
          status: "unverifiable_manual",
          detail: "Screenshot-only post — no URL to re-check.",
        });
        checked += 1;
        continue;
      }
      const result = await checkPostPersistence(post.url);
      if (result.status === "taken_down") {
        await ctx.runMutation(internal.creatorChecks.recordPersistence, {
          postId: post._id,
          stage,
          status: "taken_down",
          detail: result.detail ?? `HTTP ${result.httpStatus ?? "?"}`,
        });
        await ctx.runMutation(internal.creators.revokeForPost, {
          postId: post._id,
          source: `persistence_${stage}`,
          detail: `Your post was no longer live at the ${stage} check.`,
        });
        revoked += 1;
      } else {
        await ctx.runMutation(internal.creatorChecks.recordPersistence, {
          postId: post._id,
          stage,
          status: result.status,
          detail: result.detail,
        });
      }
      checked += 1;
    }
    const reminders: any[] = await ctx.runQuery(internal.creatorChecks.monthlyResetCandidates, { now });
    for (const row of reminders)
      await ctx.runMutation(internal.creatorChecks.markResetEmail, { accountId: row.accountId, month: row.month });
    return { checked, revoked, reminders: reminders.length };
  },
});

export const postsDueForCheck = internalQuery({
  args: { now: v.number() },
  handler: async (ctx, { now }) => {
    const approved = await ctx.db.query("creator_posts").withIndex("by_status", (q) => q.eq("status", "approved")).collect();
    const due: any[] = [];
    // "unknown" (network error, 5xx, login wall) stays due so the next hourly
    // run retries it — only a definitive "taken_down" revokes the benefit.
    const stillDue = (status: string | undefined) => status === "scheduled" || status === "unknown";
    for (const post of approved) {
      if (post.check24hAt && post.check24hAt <= now && stillDue(post.check24hStatus))
        due.push({ _id: post._id, url: post.url ?? null, stage: "24h" });
      else if (post.check72hAt && post.check72hAt <= now && stillDue(post.check72hStatus))
        due.push({ _id: post._id, url: post.url ?? null, stage: "72h" });
    }
    return due;
  },
});

export const recordPersistence = internalMutation({
  args: {
    postId: v.id("creator_posts"),
    stage: v.string(),
    status: v.string(),
    detail: v.optional(v.string()),
  },
  handler: async (ctx, { postId, stage, status, detail }) => {
    const post = await ctx.db.get(postId);
    if (!post) return null;
    const now = Date.now();
    const log = [...(post.checkLog ?? []), { at: now, stage, status, ...(detail ? { detail } : {}) }];
    const patch: Record<string, unknown> = { checkLog: log };
    if (stage === "24h") patch.check24hStatus = status;
    if (stage === "72h") patch.check72hStatus = status;
    await ctx.db.patch(postId, patch);
    return { ok: true };
  },
});

export const monthlyResetCandidates = internalQuery({
  args: { now: v.number() },
  handler: async (ctx, { now }) => {
    const month = londonMonthKey(now);
    const profiles = await ctx.db.query("creator_profiles").collect();
    const rows: any[] = [];
    for (const profile of profiles) {
      if (profile.status !== "approved") continue;
      const row = await ctx.db
        .query("creator_months")
        .withIndex("by_account_month", (q) => q.eq("accountId", profile.accountId).eq("month", month))
        .first();
      if (row?.resetEmailAt) continue;
      rows.push({ accountId: profile.accountId, month });
    }
    return rows;
  },
});

export const markResetEmail = internalMutation({
  args: { accountId: v.id("accounts"), month: v.string() },
  handler: async (ctx, { accountId, month }) => {
    const row = await ensureCreatorMonth(ctx, accountId, month);
    if (!row || row.resetEmailAt) return null;
    await ctx.db.patch(row._id, { resetEmailAt: Date.now() });
    const account = await ctx.db.get(accountId);
    if (account)
      await queueCreatorMail(ctx, {
        accountId,
        to: account.email,
        kind: "monthly_reset",
        dedupeKey: `monthly_reset:${accountId}:${month}`,
        payload: { month },
      });
    return { ok: true };
  },
});
