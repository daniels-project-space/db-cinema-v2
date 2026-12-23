import { v } from "convex/values";
import { action, internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { assertAdmin, checkAdminToken } from "./adminAuth";
import { queueOwnerNotification } from "./lib/adminPush";
import { BUSINESS_GMAIL_ADDRESS, isBusinessGmailAccountEmail } from "../shared/businessGmailAddress";

export function valid32ByteKey(value?: string) {
  try { const decoded = atob(value ?? ""); return decoded.length === 32 && btoa(decoded) === value; }
  catch { return false; }
}

function validGmailWorkerUrl() {
  try {
    const url = new URL(process.env.APP_URL ?? "");
    const localHttp = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    return (url.protocol === "https:" || localHttp) && !url.username && !url.password;
  } catch { return false; }
}

export function canUseGmailTransactional(connection: any) {
  return process.env.GMAIL_TRANSACTIONAL_ENABLED === "true" && process.env.GMAIL_OUTBOUND_ENABLED === "true" &&
    !!process.env.GOOGLE_OAUTH_CLIENT_ID?.trim() && !!process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim() &&
    valid32ByteKey(process.env.GMAIL_TOKEN_ENCRYPTION_KEY) && valid32ByteKey(process.env.GMAIL_DELIVERY_FINGERPRINT_KEY) &&
    !!connection && isBusinessGmailAccountEmail(connection.email) && !!connection.encryptedRefreshToken &&
    connection.disconnectGeneration === undefined && connection.senderAliasEmail === BUSINESS_GMAIL_ADDRESS &&
    Number.isSafeInteger(connection.senderAliasVerifiedAt) && connection.senderAliasVerifiedAt > 0;
}

function assertWorkerSecret(secret: string) {
  const expected = process.env.INBOUND_EMAIL_SECRET;
  if (!expected) throw new Error("unauthorized");
  const received = new TextEncoder().encode(secret);
  const configured = new TextEncoder().encode(expected);
  let difference = received.length === configured.length ? 0 : 1;
  for (let index = 0; index < Math.max(received.length, configured.length); index++) difference |= (received[index] ?? 0) ^ (configured[index] ?? 0);
  if (difference) throw new Error("unauthorized");
}

async function setMailboxSyncGeneration(ctx: any, mailbox: string, generation: number) {
  const previous = await ctx.db.query("gmail_sync_generations").withIndex("by_mailbox", (q: any) => q.eq("mailbox", mailbox)).unique();
  if (previous) await ctx.db.patch(previous._id, { generation: Math.max(previous.generation, generation) });
  else await ctx.db.insert("gmail_sync_generations", { mailbox, generation });
}

async function parkMailboxState(ctx: any, row: any) {
  const previous = await ctx.db.query("gmail_sent_replay_debts").withIndex("by_mailbox", (q: any) => q.eq("mailbox", row.email)).unique();
  // Never overwrite an earlier checkpoint. The active row and parked debt
  // should not normally coexist; if they do, keep both intact for recovery.
  if (previous) throw new Error("This Gmail mailbox already has saved sync history that needs recovery before switching accounts");
  await ctx.db.insert("gmail_sent_replay_debts", {
    mailbox: row.email, historyId: row.historyId, start: row.sentDeferredStart,
    active: row.sentReplayActive, dirty: row.sentReplayDirty, loaded: row.sentReplayLoaded,
    pageToken: row.sentReplayPageToken, pendingIds: row.sentReplayPendingIds, gap: row.sentReplayGap,
    inboundHistoryGap: row.inboundHistoryGap, syncStartHistoryId: row.syncStartHistoryId,
    syncPageToken: row.syncPageToken, syncPendingMessageIds: row.syncPendingMessageIds,
    syncTargetHistoryId: row.syncTargetHistoryId, backfillRequired: row.backfillRequired,
    backfillHistoryId: row.backfillHistoryId, backfillPageToken: row.backfillPageToken,
    backfillPendingMessageIds: row.backfillPendingMessageIds,
  });
  await setMailboxSyncGeneration(ctx, row.email, row.syncGeneration ?? 0);
}

export const status = query({
  args: { token: v.string(), readAttempt: v.optional(v.number()) },
  handler: async (ctx, { token }) => {
    if (!checkAdminToken(token)) return { authorized: false as const, connected: false as const, email: undefined, connectedAt: undefined, lastSyncAt: undefined, lastCompletedInboundSyncAt: undefined, lastSyncError: undefined, inboundBackfillRequired: false, inboundHistoryGap: false, historyRecoveryConfigured: false, senderAliasEmail: undefined, senderAliasVerified: false, oauthConfigured: false, inboundSyncConfigured: false, inboundWorkerConfigured: false, outboundConfigured: false, gmailSendReady: false };
    const row = await ctx.db.query("gmail_connections").first();
    const oauthConfigured = Boolean(
      process.env.GOOGLE_OAUTH_CLIENT_ID?.trim() &&
      process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim() &&
      process.env.INBOUND_EMAIL_SECRET?.trim() &&
      valid32ByteKey(process.env.GMAIL_TOKEN_ENCRYPTION_KEY),
    );
    return {
      authorized: true as const,
      connected: Boolean(row && row.disconnectGeneration === undefined),
      email: row?.email,
      connectedAt: row?.connectedAt,
      lastSyncAt: row?.lastSyncAt,
      lastCompletedInboundSyncAt: row?.lastCompletedInboundSyncAt,
      lastSyncError: row?.lastSyncError,
      inboundBackfillRequired: Boolean(row?.backfillRequired),
      inboundHistoryGap: Boolean(row?.inboundHistoryGap),
      historyRecoveryConfigured: process.env.GMAIL_HISTORY_RECOVERY_ENABLED === "true",
      sentReplayGap: row?.sentReplayGap,
      senderAliasEmail: row?.senderAliasEmail,
      senderAliasVerified: row?.senderAliasEmail === BUSINESS_GMAIL_ADDRESS && typeof row.senderAliasVerifiedAt === "number" && Number.isSafeInteger(row.senderAliasVerifiedAt) && row.senderAliasVerifiedAt > 0,
      oauthConfigured,
      inboundSyncConfigured: process.env.GMAIL_INBOUND_ENABLED === "true",
      outboundConfigured: process.env.GMAIL_TRANSACTIONAL_ENABLED === "true" && process.env.GMAIL_OUTBOUND_ENABLED === "true",
      gmailSendReady: canUseGmailTransactional(row),
      inboundWorkerConfigured: oauthConfigured && validGmailWorkerUrl() &&
        Boolean(row && row.disconnectGeneration === undefined && isBusinessGmailAccountEmail(row.email) && row.encryptedRefreshToken),
    };
  },
});

/** OAuth callback only: store the refresh token after the Next server encrypts it. */
export const completeOAuth = mutation({
  args: {
    secret: v.string(),
    email: v.string(),
    encryptedRefreshToken: v.string(),
    historyId: v.string(),
    senderAliasEmail: v.string(),
    senderAliasVerifiedAt: v.number(),
  },
  handler: async (ctx, args) => {
    assertWorkerSecret(args.secret);
    const email = args.email.trim().toLowerCase();
    if (!isBusinessGmailAccountEmail(email)) throw new Error("Only the DB Cinema business Gmail account can be connected");
    if (args.senderAliasEmail.trim().toLowerCase() !== BUSINESS_GMAIL_ADDRESS || !Number.isSafeInteger(args.senderAliasVerifiedAt) || args.senderAliasVerifiedAt <= 0 || args.senderAliasVerifiedAt > Date.now() + 60_000)
      throw new Error("Verify the info@dbcinemarentals.com Gmail send-as alias before connecting.");
    if (!/^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{20,4096}$/.test(args.encryptedRefreshToken)) throw new Error("Invalid encrypted Gmail credential");
    if (!/^\d{1,30}$/.test(args.historyId)) throw new Error("Invalid Gmail history checkpoint");
    const now = Date.now();
    const existing = await ctx.db.query("gmail_connections").first();
    if (existing) {
      if (existing.disconnectGeneration !== undefined) throw new Error("Gmail disconnect is still in progress");
      const credentialGeneration = (existing.credentialGeneration ?? 0) + 1;
      if (existing.email === email) {
        // Same-account reauthorization only rotates credentials and fences
        // old workers. Its valid history checkpoint and in-progress page are
        // still for this mailbox, so keep them for continuity.
        await ctx.db.patch(existing._id, {
          email,
          encryptedRefreshToken: args.encryptedRefreshToken,
          senderAliasEmail: BUSINESS_GMAIL_ADDRESS,
          senderAliasVerifiedAt: args.senderAliasVerifiedAt,
          credentialGeneration,
          syncGeneration: (existing.syncGeneration ?? 0) + 1,
          syncLeaseUntil: undefined,
          syncFailures: undefined,
          syncRetryAt: undefined,
          updatedAt: now,
        });
      } else {
        const targetDebt = await ctx.db.query("gmail_sent_replay_debts").withIndex("by_mailbox", q => q.eq("mailbox", email)).unique();
        await parkMailboxState(ctx, existing);
        const targetGeneration = await ctx.db.query("gmail_sync_generations").withIndex("by_mailbox", q => q.eq("mailbox", email)).unique();
        const syncGeneration = Math.max(existing.syncGeneration ?? 0, targetGeneration?.generation ?? 0) + 1;
        await setMailboxSyncGeneration(ctx, email, syncGeneration);
        await ctx.db.patch(existing._id, {
          email, encryptedRefreshToken: args.encryptedRefreshToken, senderAliasEmail: BUSINESS_GMAIL_ADDRESS,
          senderAliasVerifiedAt: args.senderAliasVerifiedAt, connectedAt: now, updatedAt: now,
          credentialGeneration, syncGeneration,
          // A first connection to this mailbox starts from Google's OAuth
          // checkpoint. If this mailbox was connected before, resume its own
          // parked checkpoint/debt rather than losing partially processed
          // mail. State from the mailbox being left is never copied across.
          historyId: targetDebt?.historyId ?? args.historyId,
          backfillRequired: targetDebt?.backfillRequired ?? true,
          lastSyncAt: undefined, lastCompletedInboundSyncAt: undefined, lastSyncError: undefined, syncLeaseUntil: undefined,
          syncStartHistoryId: targetDebt?.syncStartHistoryId, syncPageToken: targetDebt?.syncPageToken,
          syncPendingMessageIds: targetDebt?.syncPendingMessageIds, syncTargetHistoryId: targetDebt?.syncTargetHistoryId,
          syncFailures: undefined, syncRetryAt: undefined,
          backfillHistoryId: targetDebt?.backfillHistoryId, backfillPageToken: targetDebt?.backfillPageToken,
          backfillPendingMessageIds: targetDebt?.backfillPendingMessageIds,
          sentDeferredStart: targetDebt?.start, sentReplayActive: targetDebt?.active, sentReplayDirty: targetDebt?.dirty,
          sentReplayLoaded: targetDebt?.loaded, sentReplayPageToken: targetDebt?.pageToken,
          sentReplayPendingIds: targetDebt?.pendingIds, sentReplayGap: targetDebt?.gap,
          inboundHistoryGap: targetDebt?.inboundHistoryGap, disconnectLeaseUntil: undefined,
        });
        if (targetDebt) await ctx.db.delete(targetDebt._id);
      }
    } else {
      const previous = await ctx.db.query("gmail_sync_generations").withIndex("by_mailbox", q => q.eq("mailbox", email)).unique();
      const debt = await ctx.db.query("gmail_sent_replay_debts").withIndex("by_mailbox", q => q.eq("mailbox", email)).unique();
      await ctx.db.insert("gmail_connections", { email, encryptedRefreshToken: args.encryptedRefreshToken, historyId: debt?.historyId ?? args.historyId, senderAliasEmail: BUSINESS_GMAIL_ADDRESS, senderAliasVerifiedAt: args.senderAliasVerifiedAt, syncGeneration: previous?.generation ?? 0, backfillRequired: debt ? debt.backfillRequired : true, connectedAt: now, updatedAt: now, ...(debt ? { sentDeferredStart: debt.start, sentReplayActive: debt.active, sentReplayDirty: debt.dirty, sentReplayLoaded: debt.loaded, sentReplayPageToken: debt.pageToken, sentReplayPendingIds: debt.pendingIds, sentReplayGap: debt.gap, inboundHistoryGap: debt.inboundHistoryGap, syncStartHistoryId: debt.syncStartHistoryId, syncPageToken: debt.syncPageToken, syncPendingMessageIds: debt.syncPendingMessageIds, syncTargetHistoryId: debt.syncTargetHistoryId, backfillHistoryId: debt.backfillHistoryId, backfillPageToken: debt.backfillPageToken, backfillPendingMessageIds: debt.backfillPendingMessageIds } : {}) });
      if (debt) await ctx.db.delete(debt._id);
    }
    return { ok: true };
  },
});

export const getForWorker = internalQuery({
  args: {},
  handler: async (ctx) => await ctx.db.query("gmail_connections").first(),
});

export const hasConnectedMailbox = internalQuery({
  args: {},
  handler: async (ctx) => Boolean(await ctx.db.query("gmail_connections").first()),
});

/** A Gmail row alone is not proof that paid-rental notices can be sent from info@. */
export const canSendTransactional = internalQuery({
  args: {},
  handler: async (ctx) => canUseGmailTransactional(await ctx.db.query("gmail_connections").first()),
});

export const assertNoPendingSentReplay = internalQuery({
  args: {},
  handler: async (ctx) => {
    const row = await ctx.db.query("gmail_connections").first();
    if (row?.sentDeferredStart) throw new Error("Gmail SENT replay requires recovery before disconnecting");
    return true;
  },
});

export const removeConnection = internalMutation({
  args: { generation: v.number() },
  handler: async (ctx, args): Promise<{ ok: true }> => {
    const row = await ctx.db.query("gmail_connections").first();
    if (row) {
      if (row.disconnectGeneration !== args.generation) throw new Error("Gmail disconnect fence lost");
      const debt = await ctx.db.query("gmail_sent_replay_debts").withIndex("by_mailbox", q => q.eq("mailbox", row.email)).unique();
      if (debt) throw new Error("Existing Gmail replay debt requires review");
      await ctx.db.insert("gmail_sent_replay_debts", { mailbox: row.email, historyId: row.historyId, start: row.sentDeferredStart, active: row.sentReplayActive, dirty: row.sentReplayDirty, loaded: row.sentReplayLoaded, pageToken: row.sentReplayPageToken, pendingIds: row.sentReplayPendingIds, gap: row.sentReplayGap, inboundHistoryGap: row.inboundHistoryGap, syncStartHistoryId: row.syncStartHistoryId, syncPageToken: row.syncPageToken, syncPendingMessageIds: row.syncPendingMessageIds, syncTargetHistoryId: row.syncTargetHistoryId, backfillRequired: row.backfillRequired, backfillHistoryId: row.backfillHistoryId, backfillPageToken: row.backfillPageToken, backfillPendingMessageIds: row.backfillPendingMessageIds });
      const previous = await ctx.db.query("gmail_sync_generations").withIndex("by_mailbox", q => q.eq("mailbox", row.email)).unique();
      const generation = Math.max(previous?.generation ?? 0, row.syncGeneration ?? 0);
      if (previous) await ctx.db.patch(previous._id, { generation });
      else await ctx.db.insert("gmail_sync_generations", { mailbox: row.email, generation });
      await ctx.db.delete(row._id);
    }
    return { ok: true };
  },
});

export const beginDisconnect = internalMutation({
  args: {},
  handler: async (ctx) => {
    const row = await ctx.db.query("gmail_connections").first();
    if (!row) return null;
    if (row.disconnectGeneration !== undefined && (row.disconnectLeaseUntil ?? Number.MAX_SAFE_INTEGER) > Date.now()) throw new Error("Gmail disconnect is already in progress");
    if ((row.syncLeaseUntil ?? 0) > Date.now()) throw new Error("Gmail sync is already in progress");
    const generation = (row.syncGeneration ?? 0) + 1;
    await ctx.db.patch(row._id, { syncGeneration: generation, credentialGeneration: (row.credentialGeneration ?? 0) + 1, disconnectGeneration: generation, disconnectLeaseUntil: Date.now() + 10 * 60_000 });
    return generation;
  },
});

export const clearDisconnect = internalMutation({
  args: { generation: v.number() },
  handler: async (ctx, { generation }) => {
    const row = await ctx.db.query("gmail_connections").first();
    if (!row || row.disconnectGeneration !== generation) return false;
    await ctx.db.patch(row._id, { disconnectGeneration: undefined, disconnectLeaseUntil: undefined });
    return true;
  },
});
export const claimSync = internalMutation({
  args: {},
  handler: async (ctx) => {
    const row = await ctx.db.query("gmail_connections").first();
    if (!row || row.disconnectGeneration !== undefined || (row.syncLeaseUntil ?? 0) > Date.now() || (row.syncRetryAt ?? 0) > Date.now() || (row.lastSyncError?.startsWith("History checkpoint expired") && process.env.GMAIL_HISTORY_RECOVERY_ENABLED !== "true")) return null;
    const generation = (row.syncGeneration ?? 0) + 1;
    await ctx.db.patch(row._id, { syncLeaseUntil: Date.now() + 10 * 60_000, syncGeneration: generation, ...(row.lastSyncError?.startsWith("History checkpoint expired") ? { backfillRequired: true } : {}) });
    return {
      generation,
      historyId: row.historyId,
      syncStartHistoryId: row.syncStartHistoryId,
      syncPageToken: row.syncPageToken,
      syncPendingMessageIds: row.syncPendingMessageIds,
      syncTargetHistoryId: row.syncTargetHistoryId,
      backfillRequired: row.backfillRequired || row.lastSyncError?.startsWith("History checkpoint expired"),
      backfillHistoryId: row.backfillHistoryId,
      backfillPageToken: row.backfillPageToken,
      backfillPendingMessageIds: row.backfillPendingMessageIds,
      sentDeferredStart: row.sentDeferredStart,
      sentReplayActive: row.sentReplayActive,
      sentReplayLoaded: row.sentReplayLoaded,
      sentReplayPageToken: row.sentReplayPageToken,
      sentReplayPendingIds: row.sentReplayPendingIds,
      sentReplayGap: row.sentReplayGap,
    };
  },
});

export const saveBackfill = internalMutation({
  args: { generation: v.number(), historyId: v.string(), pageToken: v.optional(v.string()), pendingMessageIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.query("gmail_connections").first();
    if (!row || row.syncGeneration !== args.generation || (row.syncLeaseUntil ?? 0) <= Date.now()) return false;
    await ctx.db.patch(row._id, { backfillRequired: true, backfillHistoryId: args.historyId, backfillPageToken: args.pageToken, backfillPendingMessageIds: args.pendingMessageIds });
    return true;
  },
});

export const finishBackfill = internalMutation({
  args: { generation: v.number(), historyId: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.query("gmail_connections").first();
    if (!row || row.syncGeneration !== args.generation || (row.syncLeaseUntil ?? 0) <= Date.now() || row.backfillHistoryId !== args.historyId || (row.backfillPendingMessageIds ?? []).length || row.backfillPageToken) return false;
    const now = Date.now();
    await ctx.db.patch(row._id, { historyId: args.historyId, backfillRequired: undefined, backfillHistoryId: undefined, backfillPageToken: undefined, backfillPendingMessageIds: undefined, syncStartHistoryId: undefined, syncPageToken: undefined, syncPendingMessageIds: undefined, syncTargetHistoryId: undefined, lastSyncError: undefined, syncRetryAt: undefined, syncFailures: undefined, syncLeaseUntil: undefined, lastSyncAt: now, lastCompletedInboundSyncAt: now });
    return true;
  },
});

export const saveSyncBatch = internalMutation({
  args: {
    generation: v.number(),
    startHistoryId: v.string(),
    pageToken: v.optional(v.string()),
    pendingMessageIds: v.array(v.string()),
    targetHistoryId: v.string(),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db.query("gmail_connections").first();
    if (!row || row.syncGeneration !== args.generation || (row.syncLeaseUntil ?? 0) <= Date.now()) return false;
    await ctx.db.patch(row._id, {
      syncStartHistoryId: args.startHistoryId,
      syncPageToken: args.pageToken,
      syncPendingMessageIds: args.pendingMessageIds,
      syncTargetHistoryId: args.targetHistoryId,
    });
    return true;
  },
});

export const acknowledgeSyncMessage = internalMutation({
  args: { messageId: v.string(), generation: v.number() },
  handler: async (ctx, { messageId, generation }) => {
    const row = await ctx.db.query("gmail_connections").first();
    if (!row || row.syncGeneration !== generation || (row.syncLeaseUntil ?? 0) <= Date.now()) return false;
    const pending = row.syncPendingMessageIds ?? [];
    if (pending[0] === messageId) await ctx.db.patch(row._id, { syncPendingMessageIds: pending.slice(1) });
    else if (pending.includes(messageId)) await ctx.db.patch(row._id, { syncPendingMessageIds: pending.filter((id) => id !== messageId) });
    return true;
  },
});

export const stageSentMessage = internalMutation({
  args: { generation: v.number(), messageId: v.string(), historical: v.boolean() },
  handler: async (ctx, { generation, messageId, historical }) => {
    const row = await ctx.db.query("gmail_connections").first();
    if (!row || row.syncGeneration !== generation || (row.syncLeaseUntil ?? 0) <= Date.now()) return false;
    if (!/^[A-Za-z0-9_-]{1,255}$/.test(messageId)) throw new Error("Invalid Gmail message ID");
    const pending = historical ? row.backfillPendingMessageIds : row.syncPendingMessageIds;
    if (pending?.[0] !== messageId) return false;
    const mailbox = row.email;
    const disposition = await ctx.db.query("gmail_sent_dispositions").withIndex("by_mailbox_message", q => q.eq("mailbox", mailbox).eq("messageId", messageId)).unique();
    if (disposition) return true;
    const existing = await ctx.db.query("gmail_sent_staging").withIndex("by_mailbox_message", q => q.eq("mailbox", mailbox).eq("messageId", messageId)).unique();
    if (existing) return true;
    const counter = await ctx.db.query("gmail_sent_staging_counts").withIndex("by_mailbox", q => q.eq("mailbox", mailbox)).unique();
    if ((counter?.count ?? 0) >= 10_000) {
      if (!historical && process.env.GMAIL_SENT_RECONCILIATION_ENABLED !== "true") {
        await ctx.db.patch(row._id, { sentDeferredStart: row.sentDeferredStart ?? row.syncStartHistoryId ?? row.historyId, ...(row.sentReplayActive ? { sentReplayDirty: true } : {}) });
        return true;
      }
      throw new Error("Gmail sent staging is full; reconciliation is required before sync can continue");
    }
    await ctx.db.insert("gmail_sent_staging", { mailbox, messageId, stagedAt: Date.now(), historical, dueAt: Date.now() });
    if (counter) await ctx.db.patch(counter._id, { count: counter.count + 1 });
    else await ctx.db.insert("gmail_sent_staging_counts", { mailbox, count: 1 });
    return true;
  },
});

export const recordMissingGmailMessage = internalMutation({
  args: { generation: v.number(), messageId: v.string(), historical: v.boolean() },
  handler: async (ctx, { generation, messageId, historical }) => {
    const row = await ctx.db.query("gmail_connections").first();
    if (!row || row.syncGeneration !== generation || (row.syncLeaseUntil ?? 0) <= Date.now()) return false;
    const pending = historical ? row.backfillPendingMessageIds : row.syncPendingMessageIds;
    if (pending?.[0] !== messageId) return false;
    await ctx.db.patch(row._id, { inboundHistoryGap: true });
    return true;
  },
});

export const quarantineInboundMessage = internalMutation({
  args: { generation: v.number(), messageId: v.string(), threadId: v.optional(v.string()), historical: v.boolean(), reason: v.union(v.literal("invalid_sender"), v.literal("missing_recipient"), v.literal("invalid_thread_headers"), v.literal("delivery_status_report")) },
  handler: async (ctx, { generation, messageId, threadId, historical, reason }) => {
    const row = await ctx.db.query("gmail_connections").first();
    if (!row || row.syncGeneration !== generation || (row.syncLeaseUntil ?? 0) <= Date.now()) return false;
    const pending = historical ? row.backfillPendingMessageIds : row.syncPendingMessageIds;
    if (pending?.[0] !== messageId || !/^[A-Za-z0-9_-]{1,255}$/.test(messageId)) return false;
    const existing = await ctx.db.query("gmail_inbound_quarantine").withIndex("by_mailbox_message", q => q.eq("mailbox", row.email).eq("messageId", messageId)).unique();
    if (!existing) {
      await ctx.db.insert("gmail_inbound_quarantine", { mailbox: row.email, messageId, ...(threadId && /^[A-Za-z0-9_-]{1,255}$/.test(threadId) ? { threadId } : {}), reason, historical, createdAt: Date.now() });
      const problem = reason === "invalid_sender" ? "an invalid sender" : reason === "missing_recipient" ? "an invalid recipient" : "invalid reply-routing headers";
      await queueOwnerNotification(ctx, {
        eventKey: `gmail-inbound-review:${row.email}:${messageId}`, kind: "email_failure",
        title: reason === "delivery_status_report" ? "Email delivery report needs review" : "Email needs review",
        body: reason === "delivery_status_report"
          ? "Gmail received an automated delivery report. Open it in the inbox to check which message it refers to."
          : `An email has ${problem}. Check the business Gmail inbox. No automatic reply was sent. Reference: ${messageId}`,
      });
    }
    return true;
  },
});

export const inboundTriage = query({
  args: { token: v.string(), cursor: v.optional(v.string()), readAttempt: v.optional(v.number()) },
  handler: async (ctx, { token, cursor }) => {
    if (!checkAdminToken(token)) return { authorized: false as const, items: [], nextCursor: undefined };
    const connection = await ctx.db.query("gmail_connections").first();
    if (!connection) return { authorized: true as const, items: [], nextCursor: undefined };
    const rows = await ctx.db.query("gmail_inbound_quarantine").withIndex("by_mailbox_reviewed", q => q.eq("mailbox", connection.email).eq("reviewedAt", undefined)).paginate({ numItems: 25, cursor: cursor ?? null });
    return { authorized: true as const, mailbox: connection.email, items: rows.page.map(row => ({ messageId: row.messageId, threadId: row.threadId, reason: row.reason, createdAt: row.createdAt })), nextCursor: rows.isDone ? undefined : rows.continueCursor };
  },
});

export const markInboundReviewed = mutation({
  args: { token: v.string(), mailbox: v.string(), messageId: v.string() },
  handler: async (ctx, { token, mailbox, messageId }) => {
    await assertAdmin(ctx, token, "gmailConnection.markInboundReviewed", { entityId: messageId });
    const connection = await ctx.db.query("gmail_connections").first();
    if (!connection || connection.disconnectGeneration !== undefined || connection.email !== mailbox) return false;
    const row = await ctx.db.query("gmail_inbound_quarantine").withIndex("by_mailbox_message", q => q.eq("mailbox", connection.email).eq("messageId", messageId)).unique();
    if (!row) return false;
    if (row.reviewedAt === undefined) await ctx.db.patch(row._id, { reviewedAt: Date.now() });
    const alert = await ctx.db.query("admin_notifications")
      .withIndex("by_event", q => q.eq("eventKey", `gmail-inbound-review:${row.mailbox}:${row.messageId}`)).first();
    if (alert?.kind === "email_failure" && !alert.bookingId && !alert.accountId && !alert.emailThreadId && !alert.read) {
      await ctx.db.patch(alert._id, { read: true });
    }
    return true;
  },
});

export const saveSentReplayPage = internalMutation({
  args: { generation: v.number(), start: v.string(), pageToken: v.optional(v.string()), pendingIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.query("gmail_connections").first();
    if (!row || row.syncGeneration !== args.generation || (row.syncLeaseUntil ?? 0) <= Date.now() || row.sentDeferredStart !== args.start || row.sentReplayLoaded) return false;
    await ctx.db.patch(row._id, { sentReplayActive: true, sentReplayLoaded: true, sentReplayPageToken: args.pageToken, sentReplayPendingIds: args.pendingIds });
    return true;
  },
});

export const parkSentReplay = internalMutation({
  args: { generation: v.number(), start: v.string(), reason: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.query("gmail_connections").first();
    if (!row || row.syncGeneration !== args.generation || (row.syncLeaseUntil ?? 0) <= Date.now() || row.sentDeferredStart !== args.start) return false;
    const reason = args.reason.slice(0, 300);
    await ctx.db.insert("gmail_sent_replay_gaps", { mailbox: row.email, start: args.start, reason, at: Date.now() });
    await ctx.db.patch(row._id, { sentReplayGap: reason });
    return true;
  },
});

export const retrySentReplay = mutation({
  args: { token: v.string(), mailbox: v.string() },
  handler: async (ctx, { token, mailbox }) => {
    await assertAdmin(ctx, token, "gmailConnection.retrySentReplay", {});
    const row = await ctx.db.query("gmail_connections").first();
    if (!row?.sentReplayGap || !row.sentDeferredStart || row.disconnectGeneration !== undefined || row.email !== mailbox) return false;
    await ctx.db.patch(row._id, { sentReplayGap: undefined });
    return true;
  },
});

export const acknowledgeSentReplay = internalMutation({
  args: { generation: v.number(), start: v.string(), messageId: v.string(), classification: v.union(v.literal("other"), v.literal("sent"), v.literal("quarantine")) },
  handler: async (ctx, args) => {
    const row = await ctx.db.query("gmail_connections").first();
    if (!row || row.syncGeneration !== args.generation || (row.syncLeaseUntil ?? 0) <= Date.now() || row.sentDeferredStart !== args.start || !row.sentReplayLoaded || row.sentReplayPendingIds?.[0] !== args.messageId) return false;
    if (args.classification !== "other") {
      const mailbox = row.email;
      const disposition = await ctx.db.query("gmail_sent_dispositions").withIndex("by_mailbox_message", q => q.eq("mailbox", mailbox).eq("messageId", args.messageId)).unique();
      const existing = await ctx.db.query("gmail_sent_staging").withIndex("by_mailbox_message", q => q.eq("mailbox", mailbox).eq("messageId", args.messageId)).unique();
      if (existing && args.classification === "quarantine" && !existing.triageReason) await ctx.db.patch(existing._id, { dueAt: Number.MAX_SAFE_INTEGER, triageReason: "Gmail message is in spam or trash" });
      if (!existing && !disposition) {
        const counter = await ctx.db.query("gmail_sent_staging_counts").withIndex("by_mailbox", q => q.eq("mailbox", mailbox)).unique();
        if ((counter?.count ?? 0) >= 10_000) throw new Error("Gmail sent staging is full; replay cannot advance");
        await ctx.db.insert("gmail_sent_staging", { mailbox, messageId: args.messageId, stagedAt: Date.now(), dueAt: args.classification === "quarantine" ? Number.MAX_SAFE_INTEGER : Date.now(), ...(args.classification === "quarantine" ? { triageReason: "Gmail message is in spam or trash" } : {}) });
        if (counter) await ctx.db.patch(counter._id, { count: counter.count + 1 });
        else await ctx.db.insert("gmail_sent_staging_counts", { mailbox, count: 1 });
      }
    }
    await ctx.db.patch(row._id, { sentReplayPendingIds: row.sentReplayPendingIds.slice(1) });
    return true;
  },
});

export const finishSentReplayPage = internalMutation({
  args: { generation: v.number(), start: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.query("gmail_connections").first();
    if (!row || row.syncGeneration !== args.generation || (row.syncLeaseUntil ?? 0) <= Date.now() || row.sentDeferredStart !== args.start || !row.sentReplayLoaded || row.sentReplayPendingIds?.length) return false;
    const complete = !row.sentReplayPageToken;
    const restart = complete && row.sentReplayDirty;
    await ctx.db.patch(row._id, { sentReplayLoaded: undefined, sentReplayPendingIds: undefined, ...(complete ? { sentReplayPageToken: undefined, sentReplayDirty: undefined, sentReplayActive: undefined, ...(restart ? {} : { sentDeferredStart: undefined }) } : {}) });
    return true;
  },
});

export const nextStagedSent = internalQuery({
  args: { generation: v.number() },
  handler: async (ctx, { generation }) => {
    const connection = await ctx.db.query("gmail_connections").first();
    if (!connection || connection.syncGeneration !== generation || (connection.syncLeaseUntil ?? 0) <= Date.now()) throw new Error("Gmail sync lease lost");
    const legacy = await ctx.db.query("gmail_sent_staging").withIndex("by_mailbox_due", q => q.eq("mailbox", connection.email).eq("dueAt", undefined)).first();
    return legacy ?? await ctx.db.query("gmail_sent_staging").withIndex("by_mailbox_due", q => q.eq("mailbox", connection.email).lte("dueAt", Date.now())).first();
  },
});

export const quarantineStagedSent = internalMutation({
  args: { generation: v.number(), messageId: v.string() },
  handler: async (ctx, { generation, messageId }) => {
    const connection = await ctx.db.query("gmail_connections").first();
    if (!connection || connection.syncGeneration !== generation || (connection.syncLeaseUntil ?? 0) <= Date.now()) throw new Error("Gmail sync lease lost");
    const row = await ctx.db.query("gmail_sent_staging").withIndex("by_mailbox_message", q => q.eq("mailbox", connection.email).eq("messageId", messageId)).unique();
    if (!row || row.triageReason) return false;
    await ctx.db.patch(row._id, { dueAt: Number.MAX_SAFE_INTEGER, triageReason: "Gmail message identity or labels need review", attempts: (row.attempts ?? 0) + 1 });
    return true;
  },
});

export const sentTriage = query({
  args: { token: v.string(), cursor: v.optional(v.string()), readAttempt: v.optional(v.number()) },
  handler: async (ctx, { token, cursor }) => {
    if (!checkAdminToken(token)) return { authorized: false as const, items: [], nextCursor: undefined };
    const connection = await ctx.db.query("gmail_connections").first();
    if (!connection) return { authorized: true as const, items: [], nextCursor: undefined };
    const rows = await ctx.db.query("gmail_sent_staging").withIndex("by_mailbox_due", q => q.eq("mailbox", connection.email).eq("dueAt", Number.MAX_SAFE_INTEGER)).paginate({ numItems: 50, cursor: cursor ?? null });
    return { authorized: true as const, mailbox: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(connection.email) ? connection.email : undefined, replayGap: Boolean(connection.sentReplayGap), inboundHistoryGap: Boolean(connection.inboundHistoryGap), items: rows.page.map(row => ({ messageId: row.messageId, stagedAt: row.stagedAt, reason: row.triageReason, attempts: row.attempts ?? 0 })), nextCursor: rows.isDone ? undefined : rows.continueCursor };
  },
});

export const dismissSentTriage = mutation({
  args: { token: v.string(), mailbox: v.string(), messageId: v.string() },
  handler: async (ctx, { token, mailbox, messageId }) => {
    await assertAdmin(ctx, token, "gmailConnection.dismissSentTriage", { entityId: messageId });
    const connection = await ctx.db.query("gmail_connections").first();
    if (!connection || connection.disconnectGeneration !== undefined || connection.email !== mailbox) return false;
    const row = await ctx.db.query("gmail_sent_staging").withIndex("by_mailbox_message", q => q.eq("mailbox", connection.email).eq("messageId", messageId)).unique();
    if (!row?.triageReason) return false;
    const counter = await ctx.db.query("gmail_sent_staging_counts").withIndex("by_mailbox", q => q.eq("mailbox", connection.email)).unique();
    if (!counter || counter.count < 1) throw new Error("Gmail sent staging count is inconsistent");
    const previous = await ctx.db.query("gmail_sent_dispositions").withIndex("by_mailbox_message", q => q.eq("mailbox", connection.email).eq("messageId", messageId)).unique();
    if (!previous) await ctx.db.insert("gmail_sent_dispositions", { mailbox: connection.email, messageId, stagedAt: row.stagedAt, reason: row.triageReason, disposedAt: Date.now() });
    await ctx.db.delete(row._id);
    await ctx.db.patch(counter._id, { count: counter.count - 1 });
    return true;
  },
});

export const retrySentTriage = mutation({
  args: { token: v.string(), mailbox: v.string(), messageId: v.string() },
  handler: async (ctx, { token, mailbox, messageId }) => {
    await assertAdmin(ctx, token, "gmailConnection.retrySentTriage", { entityId: messageId });
    const connection = await ctx.db.query("gmail_connections").first();
    if (!connection || connection.disconnectGeneration !== undefined || connection.email !== mailbox) return false;
    const row = await ctx.db.query("gmail_sent_staging").withIndex("by_mailbox_message", q => q.eq("mailbox", connection.email).eq("messageId", messageId)).unique();
    if (!row?.triageReason) return false;
    await ctx.db.patch(row._id, { triageReason: undefined, dueAt: Date.now(), attempts: 0, retryStartedAt: Date.now() });
    return true;
  },
});

export const finishSync = internalMutation({
  args: { generation: v.number(), historyId: v.optional(v.string()), error: v.optional(v.string()), keepPage: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.query("gmail_connections").first();
    if (!row || row.syncGeneration !== args.generation || (row.syncLeaseUntil ?? 0) <= Date.now()) return false;
    // A checkpoint is trusted only after the saved page has been drained.
    // Reject a premature or stale completion instead of skipping unread mail.
    if (args.historyId && (args.error || args.keepPage || row.syncTargetHistoryId !== args.historyId ||
        row.syncPageToken || (row.syncPendingMessageIds ?? []).length || row.backfillRequired)) return false;
    const now = Date.now();
    const failures = args.error ? (row.syncFailures ?? 0) + 1 : 0;
    await ctx.db.patch(row._id, {
      ...(!args.error && args.historyId ? { historyId: args.historyId, lastSyncAt: now, lastCompletedInboundSyncAt: now } : {}),
      lastSyncError: args.error?.slice(0, 300),
      ...(args.error?.startsWith("History checkpoint expired") ? { inboundHistoryGap: true } : {}),
      syncLeaseUntil: undefined,
      syncFailures: failures || undefined,
      syncRetryAt: args.error ? now + Math.min(60, 2 ** Math.min(failures, 6)) * 60_000 : undefined,
      ...(!args.keepPage && !args.error ? { syncStartHistoryId: undefined, syncPageToken: undefined, syncPendingMessageIds: undefined, syncTargetHistoryId: undefined } : {}),
    });
    return true;
  },
});

export const disconnect = action({
  args: { token: v.string() },
  handler: async (ctx, { token }): Promise<{ ok: boolean; revoked: boolean }> => {
    await ctx.runMutation(internal.adminAuth.assertAdminInternal, { token, fn: "gmailConnection.disconnect" });
    const generation: number | null = await ctx.runMutation((internal as any).gmailConnection.beginDisconnect, {});
    if (generation === null) return { ok: true, revoked: false };
    try {
      const revocation: { revoked: boolean } = await ctx.runAction((internal as any).gmailTransport.revoke, {});
      if (revocation.revoked) await ctx.runMutation((internal as any).gmailConnection.removeConnection, { generation });
      else await ctx.runMutation((internal as any).gmailConnection.clearDisconnect, { generation });
      return { ok: revocation.revoked, revoked: revocation.revoked };
    } catch (error) {
      throw error;
    }
  },
});
