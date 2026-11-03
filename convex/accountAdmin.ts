import { query, mutation, internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { assertAdmin, checkAdminToken } from "./adminAuth";
import { internal } from "./_generated/api";
import { membershipActiveNow, membershipTierFor } from "../shared/membership";
import { rentalsForAccount, belongsToRentalAccount } from "./lib/rentalAccount";
import { availableCreditRows } from "./lib/checkoutCredit";
import { listingImages } from "./lib/catalogImages";
import { paginationOptsValidator } from "convex/server";
import { accountVerificationReady } from "./lib/accountVerificationReady";
import { updateRenterBlacklist } from "./lib/renterBlacklist";
import { queueOwnerNotification } from "./lib/adminPush";

const BLOCK_EMAIL_LEASE_MS = 10 * 60_000;
const MAX_BLOCK_EMAIL_ATTEMPTS = 8;

function paidSubscriptionTier(account: any): string | null {
  if (!account.stripeSubscriptionId || !account.membershipActive || account.membershipSource === "collective-comp") return null;
  if (account.membershipStatus !== "active" || (account.membershipPaidThrough ?? 0) <= Date.now()) return null;
  return ["plus", "pro", "studio"].includes(account.membershipTier) ? account.membershipTier : null;
}

async function accountSummary(ctx: any, account: any, verified: boolean, matchedMessage?: { text: string; at: number }) {
  const subscriptionTier = paidSubscriptionTier(account);
  const level = account.loyaltyPolicyVersion === "review-earned-v1" ? account.loyaltyLevel ?? 0 : 0;
  return {
    id: account._id, email: account.email, name: account.name ?? "", createdAt: account.createdAt,
    tier: membershipActiveNow(account) ? membershipTierFor(account) ?? "standard" : "standard",
    override: account.adminMembershipTier ?? "automatic", blocked: account.blockedAt != null,
    blockedReason: account.blockedReason ?? "", hasSubscription: subscriptionTier !== null,
    subscriptionTier, loyaltyLevel: level, verified,
    avatarUrl: account.avatarStorageId ? await ctx.storage.getUrl(account.avatarStorageId) : account.googleAvatarUrl ?? null,
    ...(matchedMessage ? { matchedMessage: matchedMessage.text.slice(0, 150), matchedAt: matchedMessage.at } : {}),
  };
}

export const directoryAccess = query({
  args: { token: v.string() },
  handler: async (_ctx, args) => checkAdminToken(args.token),
});

/** Bounded scans preserve cursor ordering across every account, including name
 * and email substring searches. Never load customer profiles or document bytes. */
export const directory = query({
  args: {
    token: v.string(), search: v.string(), paginationOpts: paginationOptsValidator,
    filter: v.union(v.literal("all"), v.literal("members"), v.literal("verified"), v.literal("pending")),
    subscriptionTier: v.union(v.literal("all"), v.literal("none"), v.literal("plus"), v.literal("pro"), v.literal("studio")),
    verification: v.optional(v.union(v.literal("all"), v.literal("verified"), v.literal("pending"))),
  },
  handler: async (ctx, args) => {
    if (!checkAdminToken(args.token)) return { page: [], isDone: true, continueCursor: "" };
    if (args.search.length > 254) throw Error("Customer search is too long.");
    if (!Number.isInteger(args.paginationOpts.numItems) || args.paginationOpts.numItems < 1 || args.paginationOpts.numItems > 100)
      throw Error("Invalid customer page size.");
    const result = await ctx.db.query("accounts").order("desc").paginate(args.paginationOpts);
    const search = args.search.trim().toLocaleLowerCase("en-GB");
    const checked=await Promise.all(result.page.map(async account=>({account,verified:!!await accountVerificationReady(ctx,account)})));
    const matches = checked.filter(({account,verified}) => {
      const tier = membershipActiveNow(account) ? membershipTierFor(account) ?? "standard" : "standard";
      const subscription = paidSubscriptionTier(account);
      return (!search || `${account.name ?? ""} ${account.email}`.toLocaleLowerCase("en-GB").includes(search)) &&
        (args.subscriptionTier === "all" || args.subscriptionTier === "none" ? args.subscriptionTier === "all" || subscription === null : subscription === args.subscriptionTier) &&
        (!args.verification || args.verification === "all" || (args.verification === "verified" ? verified : !verified)) &&
        (args.filter === "all" || args.filter === "members" && tier !== "standard" || args.filter === "verified" && verified || args.filter === "pending" && !verified);
    });
    return { ...result, page: await Promise.all(matches.map(({account,verified}) => accountSummary(ctx,account,verified))) };
  },
});

export const searchMessages = query({
  args: {
    token: v.string(), search: v.string(),
    filter: v.union(v.literal("all"), v.literal("members"), v.literal("verified"), v.literal("pending")),
    subscriptionTier: v.union(v.literal("all"), v.literal("none"), v.literal("plus"), v.literal("pro"), v.literal("studio")),
    verification: v.optional(v.union(v.literal("all"), v.literal("verified"), v.literal("pending"))),
  },
  handler: async (ctx, args) => {
    if (!checkAdminToken(args.token)) return { items: [] };
    const search = args.search.trim();
    if (search.length < 2) return { items: [] };
    if (search.length > 254) throw Error("Customer search is too long.");
    const messages = await ctx.db.query("messages")
      .withSearchIndex("search_text", q => q.search("text", search))
      .take(100);
    const seen = new Set<string>();
    const items = [];
    for (const message of messages) {
      const accountId = String(message.accountId);
      if (seen.has(accountId)) continue;
      seen.add(accountId);
      const account = await ctx.db.get(message.accountId);
      if (!account) continue;
      const verified = !!await accountVerificationReady(ctx, account);
      const tier = membershipActiveNow(account) ? membershipTierFor(account) ?? "standard" : "standard";
      const subscription = paidSubscriptionTier(account);
      if (args.subscriptionTier !== "all" && (args.subscriptionTier === "none" ? subscription !== null : subscription !== args.subscriptionTier)) continue;
      if (args.verification && args.verification !== "all" && (args.verification === "verified" ? !verified : verified)) continue;
      if (!(args.filter === "all" || args.filter === "members" && tier !== "standard" || args.filter === "verified" && verified || args.filter === "pending" && !verified)) continue;
      items.push(await accountSummary(ctx, account, verified, { text: message.text, at: message.at }));
      if (items.length >= 50) break;
    }
    return { items };
  },
});

/** Load only the visible directory page. Operational counts exclude completed
 * and unpaid rentals; legacy email ownership never overrides an account link. */
export const directoryMetrics = query({
  args: { token: v.string(), accountIds: v.array(v.id("accounts")) },
  handler: async (ctx, args) => {
    if (!checkAdminToken(args.token)) return [];
    if (args.accountIds.length > 10) throw Error("Invalid customer metrics page.");
    return Promise.all([...new Set(args.accountIds)].map(async id => {
      const account = await ctx.db.get(id);
      if (!account) return { id, unreadMessages: 0 };
      const unreadThreads = await ctx.db.query("chat_threads")
        .withIndex("by_account_unread_owner", q => q.eq("accountId", id).gt("unreadOwner", 0)).take(100);
      const unreadMessages = unreadThreads.length >= 100
        ? 100
        : unreadThreads.reduce((n: number, thread: any) => n + (thread.unreadOwner ?? 0), 0);
      return { id, unreadMessages };
    }));
  },
});

const level = v.union(
  v.literal("standard"),
  v.literal("plus"),
  v.literal("pro"),
  v.literal("studio"),
  v.literal("automatic"),
);
export const search = query({
  args: { token: v.string(), email: v.string() },
  handler: async (ctx, a) => {
    if (!checkAdminToken(a.token))
      return { authorized: false, items: [], more: false };
    const prefix = a.email.trim().toLowerCase();
    if (prefix.length > 254) throw Error("Email search is too long.");
    const rows = prefix
      ? await ctx.db
          .query("accounts")
          .withIndex("by_email", (q) =>
            q.gte("email", prefix).lte("email", prefix + "\uffff"),
          )
          .take(51)
      : await ctx.db.query("accounts").order("desc").take(51);
    return {
      authorized: true,
      more: rows.length > 50,
      items: await Promise.all(rows.slice(0, 50).map(async account =>
        accountSummary(ctx, account, !!await accountVerificationReady(ctx, account)))),
    };
  },
});
export const setLevel = mutation({
  args: {
    token: v.string(),
    accountId: v.id("accounts"),
    level,
    reason: v.string(),
  },
  handler: async (ctx, a) => {
    await assertAdmin(ctx, a.token, "accountAdmin.setLevel");
    const account = await ctx.db.get(a.accountId);
    if (!account) throw Error("Account no longer exists.");
    const reason = a.reason.trim();
    if (!reason || reason.length > 500)
      throw Error("Add a reason of up to 500 characters.");
    if (
      account.adminMembershipTier === a.level ||
      (!account.adminMembershipTier && a.level === "automatic")
    )
      return;
    await ctx.db.patch(account._id, {
      adminMembershipTier: a.level === "automatic" ? undefined : a.level,
    });
    await ctx.db.insert("account_admin_changes", {
      accountId: account._id,
      at: Date.now(),
      kind: "level",
      before: account.adminMembershipTier ?? "automatic",
      after: a.level,
      reason,
    });
  },
});
export const setBlocked = mutation({
  args: {
    token: v.string(),
    accountId: v.id("accounts"),
    blocked: v.boolean(),
    reason: v.string(),
  },
  handler: async (ctx, a) => {
    await assertAdmin(ctx, a.token, "accountAdmin.setBlocked");
    const account = await ctx.db.get(a.accountId);
    if (!account) throw Error("Account no longer exists.");
    const reason = a.reason.trim();
    if (!reason || reason.length > 500)
      throw Error("Add a reason of up to 500 characters.");
    if ((account.blockedAt != null) === a.blocked) return;
    if (a.blocked) {
      const blockedAt = Date.now();
      await ctx.db.patch(account._id, { blockedAt, blockedReason: reason });
      await updateRenterBlacklist(ctx, account, true, reason);
      for (const session of await ctx.db
        .query("sessions")
        .withIndex("by_account", (q) => q.eq("accountId", account._id))
        .collect())
        await ctx.db.delete(session._id);
      for (const link of await ctx.db
        .query("account_access_links")
        .withIndex("by_account", (q) => q.eq("accountId", account._id))
        .collect())
        await ctx.db.delete(link._id);
      const deliveryId = await ctx.db.insert("account_admin_email_deliveries", {
        accountId: account._id, recipientEmail: account.email, blockedAt, state: "pending",
        attempts: 0, generation: 0, dueAt: Date.now(), createdAt: Date.now(), updatedAt: Date.now(),
      });
      await ctx.scheduler.runAfter(0, internal.accountAdminEmail.deliver, { deliveryId });
    } else {
      await ctx.db.patch(account._id, { blockedAt: undefined, blockedReason: undefined });
      await updateRenterBlacklist(ctx, account, false, reason);
      const deliveries = await ctx.db.query("account_admin_email_deliveries")
        .withIndex("by_account", q => q.eq("accountId", account._id)).take(20);
      for (const delivery of deliveries) {
        if (["pending", "sending"].includes(delivery.state))
          await ctx.db.patch(delivery._id, { state: "skipped", updatedAt: Date.now(), lastError: "Account was unblocked before the notice was sent" });
      }
    }
    await ctx.db.insert("account_admin_changes", {
      accountId: account._id,
      at: Date.now(),
      kind: a.blocked ? "block" : "unblock",
      before: account.blockedAt != null ? "blocked" : "active",
      after: a.blocked ? "blocked" : "active",
      reason,
    });
  },
});

export const claimBlockEmail = internalMutation({
  args: { deliveryId: v.id("account_admin_email_deliveries") },
  handler: async (ctx, { deliveryId }) => {
    const row = await ctx.db.get(deliveryId);
    const now = Date.now();
    if (!row || !["pending", "sending"].includes(row.state) || row.dueAt > now) return null;
    const account = await ctx.db.get(row.accountId);
    if (!account || account.blockedAt !== row.blockedAt) {
      await ctx.db.patch(deliveryId, { state: "skipped", updatedAt: now, lastError: "Account is no longer restricted" });
      return null;
    }
    if (row.attempts >= MAX_BLOCK_EMAIL_ATTEMPTS) {
      await ctx.db.patch(deliveryId, { state: "failed", updatedAt: now, lastError: "Delivery attempts exhausted; requires support" });
      await queueOwnerNotification(ctx, { eventKey: `account-block-email-failed:${deliveryId}`, kind: "email_failure", accountId: row.accountId,
        title: "Customer restriction email needs attention", body: "A customer access notice could not be delivered after several attempts." });
      return null;
    }
    const generation = row.generation + 1;
    await ctx.db.patch(deliveryId, { state: "sending", attempts: row.attempts + 1, generation, dueAt: now + BLOCK_EMAIL_LEASE_MS, updatedAt: now });
    await ctx.scheduler.runAfter(BLOCK_EMAIL_LEASE_MS, internal.accountAdminEmail.deliver, { deliveryId });
    return { deliveryId, generation, accountId: row.accountId, recipientEmail: row.recipientEmail, blockedAt: row.blockedAt };
  },
});

export const finishBlockEmail = internalMutation({
  args: { deliveryId: v.id("account_admin_email_deliveries"), generation: v.number(), sent: v.boolean(), error: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.deliveryId);
    if (!row || row.state !== "sending" || row.generation !== args.generation) return;
    const now = Date.now();
    if (args.sent) {
      await ctx.db.patch(row._id, { state: "sent", sentAt: now, dueAt: now, updatedAt: now, lastError: undefined });
      return;
    }
    const error = (args.error ?? "Email provider did not accept the notice").slice(0, 400);
    if (row.attempts >= MAX_BLOCK_EMAIL_ATTEMPTS) {
      await ctx.db.patch(row._id, { state: "failed", updatedAt: now, lastError: error });
      await queueOwnerNotification(ctx, { eventKey: `account-block-email-failed:${row._id}`, kind: "email_failure", accountId: row.accountId,
        title: "Customer restriction email needs attention", body: "A customer access notice could not be delivered after several attempts." });
      return;
    }
    const delay = Math.min(60_000 * 2 ** Math.max(0, row.attempts - 1), 15 * 60_000);
    await ctx.db.patch(row._id, { state: "pending", dueAt: now + delay, updatedAt: now, lastError: error });
    await ctx.scheduler.runAfter(delay, internal.accountAdminEmail.deliver, { deliveryId: row._id });
  },
});
export const history = query({
  args: { token: v.string(), accountId: v.id("accounts") },
  handler: async (ctx, a) =>
    checkAdminToken(a.token)
      ? ctx.db
          .query("account_admin_changes")
          .withIndex("by_account", (q) => q.eq("accountId", a.accountId))
          .order("desc")
          .take(10)
      : [],
});

/** Admin-only projection; never return provider IDs, credentials or document URLs. */
export const detail = query({
  args: { token: v.string(), accountId: v.id("accounts") },
  handler: async (ctx, args) => {
    if (!checkAdminToken(args.token)) throw Error("unauthorized");
    const account = await ctx.db.get(args.accountId);
    if (!account) return null;
    const [bookings, credits, threads, notes, blacklistAlerts] = await Promise.all([
      rentalsForAccount(ctx, account, 101),
      availableCreditRows(ctx, account._id),
      ctx.db
        .query("chat_threads")
        .withIndex("by_account_updated", (q) => q.eq("accountId", account._id))
        .order("desc")
        .take(20),
      ctx.db
        .query("account_admin_notes")
        .withIndex("by_account", (q) => q.eq("accountId", account._id))
        .order("desc")
        .take(20),
      ctx.db.query("renter_blacklist_alerts")
        .withIndex("by_attempted_created", (q) => q.eq("attemptedAccountId", account._id))
        .order("desc").take(5),
    ]);
    const rentalRows = await Promise.all(
      bookings.slice(0, 100).map(async (booking) => {
        const first = booking.lineItems?.[0];
        const listing = first?.listingId
          ? await ctx.db.get(first.listingId)
          : null;
        return {
          id: booking._id,
          status: booking.status,
          total: booking.total,
          title: first?.title ?? "Rental request",
          start: first
            ? Math.min(...booking.lineItems.map((l: any) => l.start))
            : null,
          end: first
            ? Math.max(...booking.lineItems.map((l: any) => l.end))
            : null,
          imageSources: listingImages(listing),
          quantity: (booking.lineItems ?? []).reduce(
            (n: number, l: any) => n + l.qty,
            0,
          ),
        };
      }),
    );
    const conversations = (
      await Promise.all(
        threads.map(async (thread) =>
          !thread.bookingId ||
          belongsToRentalAccount(await ctx.db.get(thread.bookingId), account)
            ? thread
            : null,
        ),
      )
    ).filter((t): t is NonNullable<typeof t> => !!t);
    return {
      id: account._id,
      phone: account.phone ?? null,
      address: account.address ?? null,
      createdAt: account.createdAt,
      membershipStatus: account.membershipStatus ?? null,
      membershipActive: membershipActiveNow(account),
      identityMatchable: !!account.renterPersonKey,
      blacklistMatches: await Promise.all(blacklistAlerts.filter(alert => alert.status === "open").map(async alert => {
        const blockedAccount = await ctx.db.get(alert.blockedAccountId);
        return { id: alert._id, bookingId: alert.bookingId, blockedAccountName: blockedAccount?.name ?? "Restricted account",
          blockedAccountEmail: blockedAccount?.email ?? "Unavailable", createdAt: alert.createdAt };
      })),
      paidThrough: account.membershipPaidThrough ?? null,
      cancelAtPeriodEnd: !!account.membershipCancelAtPeriodEnd,
      verificationExpiresAt: account.rentalVerification?.expiresAt ?? null,
      credit:
        credits.reduce((n: number, c: any) => n + c.availablePence, 0) / 100,
      refundCredit:
        credits
          .filter((c: any) => c.kind === "refund")
          .reduce((n: number, c: any) => n + c.availablePence, 0) / 100,
      rentals: rentalRows,
      rentalsMore: bookings.length > 100,
      conversations: conversations
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map((t) => ({
          id: t._id,
          bookingId: t.bookingId ?? null,
          lastMessage: t.lastMessage ?? "No messages yet",
          lastSender: t.lastSender ?? null,
          updatedAt: t.updatedAt,
          unread: t.unreadOwner ?? 0,
        })),
      notes: notes.map((n) => ({ id: n._id, text: n.text, at: n.at })),
    };
  },
});

export const addNote = mutation({
  args: { token: v.string(), accountId: v.id("accounts"), text: v.string() },
  handler: async (ctx, args) => {
    await assertAdmin(ctx, args.token, "accountAdmin.addNote");
    if (!(await ctx.db.get(args.accountId)))
      throw Error("Account no longer exists.");
    const text = args.text.trim();
    if (!text || text.length > 2000)
      throw Error("Add a note of up to 2,000 characters.");
    return ctx.db.insert("account_admin_notes", {
      accountId: args.accountId,
      text,
      at: Date.now(),
    });
  },
});
