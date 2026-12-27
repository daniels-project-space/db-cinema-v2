import { v, ConvexError } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { checkAdminToken } from "./adminAuth";
import { bump } from "./rateLimit";
import { sendMail } from "./lib/mailer";
import { accountForToken, ownedBooking, postRentalMessage, rentalThread } from "./lib/rentalChat";
import {
  CONVERSATION_LABELS, chatReplyNudgeDecision, chatReplyNudgeEmail, detailsCardMessage, emailReplyRouting,
  groupConversationsByCustomer, renterActiveInChat, renterLastActiveAt, validateDetailsCard, type CustomerConversationRow,
} from "../shared/unifiedConversation";

const ACTIVE_WRITE_THROTTLE_MS = 30_000;

/** Heartbeat from an open, visible website chat. Drives email auto-pause and nudge suppression. */
export const markChatActive = mutation({
  args: { token: v.string(), bookingId: v.optional(v.id("bookings")) },
  handler: async (ctx, { token, bookingId }) => {
    const account: any = await accountForToken(ctx, token);
    if (!account) return { ok: false as const };
    if (bookingId) await ownedBooking(ctx, account, bookingId);
    const thread = await rentalThread(ctx, account._id, bookingId);
    if (!thread) return { ok: false as const };
    const now = Date.now();
    if (typeof thread.renterActiveAt === "number" && now - thread.renterActiveAt < ACTIVE_WRITE_THROTTLE_MS) return { ok: true as const, throttled: true };
    await ctx.db.patch(thread._id, { renterActiveAt: now });
    return { ok: true as const, throttled: false };
  },
});

/** Admin: is the renter reading this conversation right now? */
export const adminChatPresence = query({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.optional(v.id("bookings")) },
  handler: async (ctx, { token, accountId, bookingId }) => {
    if (!checkAdminToken(token)) return { authorized: false as const, active: false, lastActiveAt: null };
    const thread = await rentalThread(ctx, accountId, bookingId);
    const now = Date.now();
    return { authorized: true as const, active: renterActiveInChat(thread, now), lastActiveAt: renterLastActiveAt(thread) };
  },
});

/** Chat reply mirrored by email: pause while the renter is active in the chat. */
export const chatReplyEmailRouting = internalQuery({
  args: { chatMessageId: v.id("messages") },
  handler: async (ctx, { chatMessageId }) => {
    const message = await ctx.db.get(chatMessageId);
    if (!message) return { paused: false, includeChatLink: false };
    const thread = await rentalThread(ctx, message.accountId, message.bookingId);
    const routing = emailReplyRouting({ linkedAccount: true, thread, now: Date.now() });
    return { paused: !routing.sendEmail, includeChatLink: routing.includeChatLink };
  },
});

export const chatReplyNudgeDue = internalMutation({
  args: { accountId: v.id("accounts"), bookingId: v.optional(v.id("bookings")), messageId: v.id("messages") },
  handler: async (ctx, { accountId, bookingId, messageId }) => {
    const [message, account, thread] = await Promise.all([ctx.db.get(messageId), ctx.db.get(accountId), rentalThread(ctx, accountId, bookingId)]);
    if (!message || message.accountId !== accountId || message.bookingId !== bookingId) return { sent: false, reason: "not_reply" };
    const already = await ctx.db.query("chat_reply_nudges").withIndex("by_message", q => q.eq("messageId", messageId)).first();
    const [latestOwner, latestBot] = await Promise.all((["owner", "bot"] as const).map(sender =>
      ctx.db.query("messages").withIndex("by_booking_account_sender_at", q => q.eq("bookingId", bookingId).eq("accountId", accountId).eq("sender", sender)).order("desc").take(1).then(rows => rows[0] ?? null)));
    const latestStaffMessageAt = Math.max(latestOwner?.at ?? 0, latestBot?.at ?? 0) || null;
    const blocked = !account || account.blockedAt != null;
    const decision = chatReplyNudgeDecision({
      message, thread, latestStaffMessageAt, alreadyNudgedForMessage: !!already,
      email: blocked ? null : account.email, now: Date.now(),
    });
    if (!decision.send) return { sent: false, reason: decision.reason };
    const now = Date.now();
    const nudgeId = await ctx.db.insert("chat_reply_nudges", { accountId, ...(bookingId ? { bookingId } : {}), messageId, state: "queued", createdAt: now });
    if (thread) await ctx.db.patch(thread._id, { renterChatNudgedAt: now });
    await ctx.scheduler.runAfter(0, internal.unifiedContact.sendChatReplyNudge, { nudgeId });
    return { sent: true, nudgeId };
  },
});

export const chatReplyNudgePayload = internalQuery({
  args: { nudgeId: v.id("chat_reply_nudges") },
  handler: async (ctx, { nudgeId }) => {
    const nudge = await ctx.db.get(nudgeId);
    if (!nudge || nudge.state !== "queued") return null;
    const [message, account, thread] = await Promise.all([ctx.db.get(nudge.messageId), ctx.db.get(nudge.accountId), rentalThread(ctx, nudge.accountId, nudge.bookingId)]);
    if (!message || !account || account.blockedAt != null) return null;
    // Re-check: the renter may have opened the chat since the nudge was queued.
    const stillUnread = !(typeof thread?.renterReadCreationTime === "number" && thread.renterReadCreationTime >= message._creationTime) && !renterActiveInChat(thread, Date.now());
    if (!stillUnread) return null;
    return { email: account.email as string, name: (account.name as string | undefined) ?? null, bookingId: nudge.bookingId ? String(nudge.bookingId) : null, sender: message.sender === "owner" ? "owner" as const : "bot" as const, preview: message.text };
  },
});

export const finishChatReplyNudge = internalMutation({
  args: { nudgeId: v.id("chat_reply_nudges"), state: v.union(v.literal("sent"), v.literal("skipped"), v.literal("failed")) },
  handler: async (ctx, { nudgeId, state }) => {
    const nudge = await ctx.db.get(nudgeId);
    if (!nudge || nudge.state !== "queued") return false;
    await ctx.db.patch(nudgeId, { state, finishedAt: Date.now() });
    return true;
  },
});

export const sendChatReplyNudge = internalAction({
  args: { nudgeId: v.id("chat_reply_nudges") },
  handler: async (ctx, { nudgeId }): Promise<{ sent: boolean }> => {
    const payload = await ctx.runQuery(internal.unifiedContact.chatReplyNudgePayload, { nudgeId });
    if (!payload) { await ctx.runMutation(internal.unifiedContact.finishChatReplyNudge, { nudgeId, state: "skipped" }); return { sent: false }; }
    const mail = chatReplyNudgeEmail({ ...payload, origin: process.env.APP_URL ?? undefined });
    let sent = false;
    try { sent = await sendMail(ctx, { deliveryKey: `chat-reply-nudge:${nudgeId}`, to: payload.email, subject: mail.subject, html: mail.html, text: mail.text }); }
    catch { sent = false; }
    await ctx.runMutation(internal.unifiedContact.finishChatReplyNudge, { nudgeId, state: sent ? "sent" : "failed" });
    return { sent };
  },
});

/** Upload URL for the in-chat details card (signed-in renters only, rate limited). */
export const detailsCardUploadUrl = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const account: any = await accountForToken(ctx, token);
    if (!account) throw new ConvexError({ code: "SIGN_IN_REQUIRED", message: "Sign in to attach a photo." });
    const limit = await bump(ctx, `details-card-upload:${account._id}`, 6, 10 * 60 * 1000);
    if (!limit.allowed) throw new ConvexError({ code: "RATE_LIMITED", message: "You've uploaded a few files already — try again in a few minutes." });
    return { url: await ctx.storage.generateUploadUrl() };
  },
});

export const submitDetailsCard = mutation({
  args: {
    token: v.string(), requestId: v.string(), bookingId: v.optional(v.id("bookings")),
    name: v.string(), email: v.string(), phone: v.optional(v.string()), shootDates: v.optional(v.string()), notes: v.optional(v.string()),
    storageId: v.optional(v.id("_storage")), fileName: v.optional(v.string()),
  },
  handler: async (ctx, a) => {
    const account: any = await accountForToken(ctx, a.token);
    if (!account) throw new ConvexError({ code: "SIGN_IN_REQUIRED", message: "Sign in to share your details." });
    if (!/^[a-zA-Z0-9_-]{16,80}$/.test(a.requestId)) throw new ConvexError({ code: "INVALID", message: "Refresh the chat and try again." });
    if (a.bookingId) await ownedBooking(ctx, account, a.bookingId);
    const prior = await ctx.db.query("chat_detail_cards").withIndex("by_account_request", q => q.eq("accountId", account._id).eq("requestId", a.requestId)).first();
    if (prior) return { ok: true as const, duplicate: true, cardId: prior._id, messageId: prior.messageId };
    const file = a.storageId ? await ctx.db.system.get(a.storageId) : null;
    if (a.storageId && !file) throw new ConvexError({ code: "INVALID", message: "That upload didn't finish. Attach the file again." });
    const checked = validateDetailsCard({
      name: a.name, email: a.email, phone: a.phone, shootDates: a.shootDates, notes: a.notes,
      file: file ? { contentType: String(file.contentType ?? ""), size: Number(file.size ?? 0), name: a.fileName ?? "upload" } : null,
    });
    if (!checked.ok) {
      if (a.storageId) await ctx.storage.delete(a.storageId);
      throw new ConvexError({ code: "INVALID_DETAILS", message: Object.values(checked.errors)[0] ?? "Check your details.", fields: checked.errors });
    }
    const limit = await bump(ctx, `details-card:${account._id}`, 5, 10 * 60 * 1000);
    if (!limit.allowed) throw new ConvexError({ code: "RATE_LIMITED", message: "You've shared details a few times already — try again shortly." });
    const value = checked.value;
    const now = Date.now();
    const cardId = await ctx.db.insert("chat_detail_cards", {
      accountId: account._id, ...(a.bookingId ? { bookingId: a.bookingId } : {}), requestId: a.requestId,
      name: value.name, email: value.email, phone: value.phone || undefined, shootDates: value.shootDates || undefined, notes: value.notes || undefined,
      ...(a.storageId && value.file ? { storageId: a.storageId, fileName: value.file.name, contentType: value.file.contentType, size: value.file.size } : {}),
      createdAt: now,
    });
    const messageId = await postRentalMessage(ctx, {
      accountId: account._id, bookingId: a.bookingId, sender: "renter", text: detailsCardMessage(value),
      meta: { kind: "details_card", cardId, hasFile: !!value.file },
    });
    await ctx.db.patch(cardId, { messageId });
    if (!account.name && value.name) await ctx.db.patch(account._id, { name: value.name });
    return { ok: true as const, duplicate: false, cardId, messageId };
  },
});

/** Admin: details cards (with private file links) a customer shared in chat. */
export const adminDetailsCards = query({
  args: { token: v.string(), accountId: v.id("accounts") },
  handler: async (ctx, { token, accountId }) => {
    if (!checkAdminToken(token)) return { authorized: false as const, cards: [] };
    const rows = await ctx.db.query("chat_detail_cards").withIndex("by_account", q => q.eq("accountId", accountId)).order("desc").take(20);
    const cards = await Promise.all(rows.map(async row => ({
      _id: row._id, bookingId: row.bookingId ?? null, name: row.name, email: row.email, phone: row.phone ?? null, shootDates: row.shootDates ?? null,
      notes: row.notes ?? null, fileName: row.fileName ?? null, contentType: row.contentType ?? null, createdAt: row.createdAt,
      fileUrl: row.storageId ? await ctx.storage.getUrl(row.storageId) : null,
    })));
    return { authorized: true as const, cards };
  },
});

/** Admin Messages grouped by customer: every chat and email thread for one person together. */
export const adminCustomerConversations = query({
  args: { token: v.string(), search: v.optional(v.string()) },
  handler: async (ctx, { token, search }) => {
    if (!checkAdminToken(token)) return { authorized: false as const, groups: [] };
    const [chats, emails] = await Promise.all([
      ctx.db.query("chat_threads").withIndex("by_updated").order("desc").take(150),
      ctx.db.query("email_threads").withIndex("by_updated").order("desc").take(150),
    ]);
    const accountIds = [...new Set([...chats.map(row => String(row.accountId)), ...emails.flatMap(row => row.accountId ? [String(row.accountId)] : [])])];
    const accounts = await Promise.all(accountIds.map(id => ctx.db.get(id as any)));
    const accountEmails: Record<string, string> = {}, accountNames: Record<string, string> = {};
    for (const account of accounts as any[]) if (account?.email) { accountEmails[String(account._id)] = account.email; if (account.name) accountNames[String(account._id)] = account.name; }
    const rows: CustomerConversationRow[] = [
      ...chats.map(row => ({ kind: "chat" as const, accountId: String(row.accountId), email: accountEmails[String(row.accountId)] ?? null, name: accountNames[String(row.accountId)] ?? null,
        bookingId: row.bookingId ? String(row.bookingId) : null, updatedAt: row.updatedAt ?? row._creationTime, unread: row.unreadOwner ?? 0, lastMessage: row.lastMessage ?? null })),
      ...emails.filter(row => !row.quarantineReason).map(row => ({ kind: "email" as const, threadId: String(row._id), accountId: row.accountId ? String(row.accountId) : null, email: row.email,
        name: row.name ?? null, bookingId: row.bookingId ? String(row.bookingId) : null, updatedAt: row.updatedAt, unread: row.unreadOwner ?? 0, lastMessage: row.lastText ?? null })),
    ];
    const needle = search?.trim().toLowerCase();
    const groups = groupConversationsByCustomer(rows, accountEmails)
      .filter(group => !needle || group.name.toLowerCase().includes(needle) || (group.email ?? "").includes(needle))
      .slice(0, 60);
    return { authorized: true as const, labels: CONVERSATION_LABELS, groups };
  },
});
