import { internalAction, internalMutation, mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { accountForToken } from "./lib/rentalChat";
import { checkAdminToken } from "./adminAuth";
import { assertRentalInventory } from "./lib/rentalInventory";
import { sendBusinessMail } from "./lib/mailer";

const DAY = 86400000;

export function dedupeKey(email: string, slug: string, start: number, end: number) {
  return [email.trim().toLowerCase(), slug.trim().toLowerCase(), String(start), String(end)].join("|");
}

export function aggregateDemand(entries: { slug: string; itemTitle: string; startDate: number; endDate: number; status?: string }[]) {
  const byItem = new Map<string, { slug: string; itemTitle: string; count: number; dates: Map<string, { startDate: number; endDate: number; count: number }> }>();
  for (const entry of entries) {
    if (entry.status && entry.status !== "waiting") continue;
    const row = byItem.get(entry.slug) ?? { slug: entry.slug, itemTitle: entry.itemTitle, count: 0, dates: new Map() };
    row.count += 1;
    const dateKey = entry.startDate + ":" + entry.endDate;
    const date = row.dates.get(dateKey) ?? { startDate: entry.startDate, endDate: entry.endDate, count: 0 };
    date.count += 1;
    row.dates.set(dateKey, date);
    byItem.set(entry.slug, row);
  }
  return [...byItem.values()]
    .map((row) => ({
      slug: row.slug,
      itemTitle: row.itemTitle,
      count: row.count,
      dates: [...row.dates.values()].sort((a, b) => b.count - a.count || a.startDate - b.startDate),
    }))
    .sort((a, b) => b.count - a.count || a.itemTitle.localeCompare(b.itemTitle));
}

function isoDay(ms: number) {
  return new Date(ms).toISOString().slice(0, 10);
}

export function buildAvailabilityEmail(input: { slug: string; itemTitle: string; startDate: number; endDate: number; appUrl?: string }) {
  const app = input.appUrl ?? "https://dbcinemarentals.com";
  const url = app + "/gear/" + encodeURIComponent(input.slug) + "?start=" + isoDay(input.startDate) + "&end=" + isoDay(input.endDate);
  return {
    subject: input.itemTitle + " is available for your dates",
    html: "<h2>These dates opened up</h2><p><b>" + input.itemTitle + "</b> is available for " + isoDay(input.startDate) + " – " + isoDay(input.endDate) + ". This alert does not reserve the item.</p><p><a href=\"" + url + "\">Review and book</a></p>",
    url,
  };
}

async function listingFor(ctx: any, slug?: string, itemId?: any) {
  if (itemId) return ctx.db.get(itemId);
  if (!slug) return null;
  return ctx.db.query("listings").withIndex("by_slug", (q: any) => q.eq("slug", slug)).first();
}

export const join = mutation({
  args: {
    slug: v.optional(v.string()),
    itemId: v.optional(v.id("listings")),
    startDate: v.number(),
    endDate: v.number(),
    email: v.string(),
    token: v.optional(v.string()),
  },
  handler: async (ctx, a) => {
    const account: any = a.token ? await accountForToken(ctx, a.token) : null;
    const email = String(account?.email ?? a.email).trim().toLowerCase();
    if (email.length > 200 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("Please enter a valid email address.");
    if (!Number.isFinite(a.startDate) || !Number.isFinite(a.endDate) || a.endDate < a.startDate) throw new Error("Choose valid shoot dates.");
    const listing: any = await listingFor(ctx, a.slug, a.itemId);
    if (!listing?.active || listing.suppressed) throw new Error("Item not available.");
    const existing = await ctx.db.query("waitlistEntries").withIndex("by_email", (q) => q.eq("email", email)).collect();
    const dup = existing.find(
      (row) => row.status === "waiting" && row.slug === listing.slug && row.startDate === a.startDate && row.endDate === a.endDate,
    );
    if (dup) return { ok: true, already: true, id: dup._id };
    const id = await ctx.db.insert("waitlistEntries", {
      itemId: listing._id,
      slug: listing.slug,
      itemTitle: listing.title,
      startDate: a.startDate,
      endDate: a.endDate,
      email,
      ...(account ? { userId: account._id } : {}),
      status: "waiting" as const,
      createdAt: Date.now(),
    });
    return { ok: true, already: false, id };
  },
});

export const demandLog = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    if (!checkAdminToken(token)) return { authorized: false as const, entries: [], leaderboard: [] };
    const entries = await ctx.db.query("waitlistEntries").order("desc").take(200);
    return {
      authorized: true as const,
      entries: entries.map((row) => ({
        id: row._id,
        slug: row.slug,
        itemTitle: row.itemTitle,
        startDate: row.startDate,
        endDate: row.endDate,
        email: row.email,
        status: row.status,
        createdAt: row.createdAt,
        notifiedAt: row.notifiedAt ?? null,
      })),
      leaderboard: aggregateDemand(entries),
    };
  },
});

export const claimNotifications = internalMutation({
  args: { now: v.optional(v.number()) },
  handler: async (ctx, { now }) => {
    const at = now ?? Date.now();
    const waiting = await ctx.db.query("waitlistEntries").withIndex("by_status", (q) => q.eq("status", "waiting")).take(100);
    const claimed: any[] = [];
    for (const row of waiting) {
      if (row.startDate < at - DAY) {
        await ctx.db.patch(row._id, { status: "expired" });
        continue;
      }
      if (!row.itemId) continue;
      try {
        await assertRentalInventory(ctx, [{ listingId: row.itemId, qty: 1, start: row.startDate, end: row.endDate }]);
      } catch {
        continue;
      }
      await ctx.db.patch(row._id, { status: "notified", notifiedAt: at });
      claimed.push({ ...row, status: "notified", notifiedAt: at });
    }
    return claimed;
  },
});

export const notifyAvailable = internalAction({
  args: {},
  handler: async (ctx): Promise<{ sent: number }> => {
    const claimed: any[] = await ctx.runMutation(internal.waitlistEntries.claimNotifications, {});
    let sent = 0;
    for (const row of claimed) {
      const mail = buildAvailabilityEmail(row);
      const ok = await sendBusinessMail({ to: row.email, subject: mail.subject, html: mail.html });
      if (ok) sent += 1;
    }
    return { sent };
  },
});
