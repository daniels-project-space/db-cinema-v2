import { v } from "convex/values";
import { returnHandoverAddress } from "../shared/rentalHandover";
import { existingRentalEquipmentTarget, gafferBookedKitQuestion, gafferBookingLineItemHasOrderedDates, gafferBookingLineItemsHaveOrderedDates, selectGafferCancellationBooking } from "../shared/gafferBookingContext";
import { hasBlockingRentalOperation } from "./lib/rentalOperationFence";
import { contentsFor } from "../shared/rentalContents";
import { createPublicListingCopy, publicListingVisible } from "./lib/publicListingCopy";
import type { Doc, Id } from "./_generated/dataModel";
import { paginationOptsValidator } from "convex/server";
import { queueOwnerDeviceDeliveries, queueOwnerNotification } from "./lib/adminPush";
import { cartLine } from "./checkoutCartData";
import { action, internalAction, internalMutation, internalQuery, mutation, query, type ActionCtx, type MutationCtx, type QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { assertAdmin, checkAdminToken } from "./adminAuth";
import { adminSessionMigrationReady, assertCustomerReadSession, assertCustomerWriteSession } from "./adminAccountSessionV2";
import { assertNoConflictingDirectSend } from "./lib/ownerCrossChannel";
import { postRentalMessage, accountForToken, rentalThread, scheduleGafferAutoResume } from "./lib/rentalChat";
import { queueRenterNotification, renterPushNotice } from "./lib/renterPush";
import { accountForRental, belongsToRentalAccount, hasUniqueVerifiedRentalEmail, hasVerifiedRentalEmail, paidVerificationRecipient, rentalOwnedByAccount } from "./lib/rentalAccount";
import { BUSINESS_CONTACT_EMAIL, isBusinessSender } from "../shared/businessEmail";
import { BUSINESS_GMAIL_ADDRESS } from "../shared/businessGmailAddress";
import { mergeEmailRecipientDeliveryStatuses, type EmailRecipientDeliveryStatus, type ResendDeliveryStatus } from "../shared/emailDeliveryStatus";
import { checkoutCartUrl } from "../shared/checkoutCartUrl";
import { archiveCaseConversation } from "./lib/chatCaseArchive";
import { reopenThreadAttachmentRetention } from "./lib/supportAttachmentRetention";
import { renterHandoverDetailsReady, renterRentalActionReadyWithSource, rentalVerificationSourceAllowed } from "./lib/renterRentalActionGate";
import { bookingVerificationProvenance, paidCheckoutStockReviewPending } from "../shared/renterRentalActionGate";
import { gafferCancellationFacts } from "./lib/gafferCancellationFacts";
import { gafferPendingExtension } from "./lib/gafferPendingExtension";
import { bookingVerificationExpired, verificationExpired, verificationPickupIssue, verificationValidUntil } from "../shared/verificationProgress";
import { LEO_SUPPORT_PHONE, redactPickupDisclosureText, redactRenterHandoverText, TRAFALGAR_PICKUP_ADDRESS, TRAFALGAR_PICKUP_INSTRUCTIONS } from "../shared/pickupLocation";
import { redactAccountBearerLinks } from "../shared/redactAccountBearerLinks";

const OWNER_EMAIL = BUSINESS_CONTACT_EMAIL;
const LEASE_MS = 2 * 60_000;
const HUMAN_ALERT_RETRY_DELAYS_MS = [15_000, 60_000] as const;
const UNMATCHED_DELIVERY_EVENT_TTL_MS = 24 * 60 * 60_000;
const EMAIL_ADDRESS_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const DEFINITE_GAFFER_REJECTION = "Definite provider rejection: ";
const DEFINITE_EMAIL_REPLY_REJECTION = "Definite provider rejection: ";
const SAFE_EMAIL_REPLY_PREFLIGHT_FAILURE = "Safe retry before provider handoff: ";
const SUPERSEDED_REPLY_REASON = "A newer customer email arrived before this reply was sent.";
function redactUnboundFollowUp(value: string, privateAddress?: string) {
  const withoutUnboundLinks = value.replace(/(?:https?:\/\/|www\.|geo:|(?<![@\w])(?:[a-z0-9-]+\.)+[a-z]{2,}\/)[^\s<>()[\]"']+/gi, (raw) => {
    try {
      const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
      const decoded = decodeURIComponent(url.toString());
      const firstParty = url.protocol === "https:" && !url.username && !url.password && !url.port && /^(?:www\.)?dbcinemarentals\.com$/i.test(url.hostname);
      if (firstParty && !url.search && !url.hash && !url.pathname.includes("%") && !/(?:map|directions?|location|pickup|collection)/i.test(url.pathname) &&
          redactPickupDisclosureText(decoded, privateAddress) === decoded && !/\b(?:GIR\s?0AA|[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2})\b/i.test(decoded)) return raw;
    } catch { }
    return "[Link hidden until the rental is ready]";
  });
  let result = redactPickupDisclosureText(withoutUnboundLinks, privateAddress);
  const streetFragments = (privateAddress ?? "").match(/\b\d{1,5}[a-z]?\s+(?:[a-z0-9.'’-]+\s+){0,6}(?:street|road|avenue|lane|square|place|way|drive|court|close|terrace)\b/gi) ?? [];
  for (const fragment of [...(privateAddress ?? "").split(/[\n,]+/), ...streetFragments]) {
    const part = fragment.trim();
    if (part.length < 5 || /^(?:london|trafalgar square|united kingdom)$/i.test(part)) continue;
    const pattern = part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
    result = result.replace(new RegExp(pattern, "gi"), "[Exact handover details hidden until the rental is ready]");
  }
  return result.replace(/\b(?:GIR\s?0AA|[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2})\b/gi, "[Postcode hidden until the rental is ready]");
}
const gmailLeaseValidator = v.optional(v.object({ generation: v.number(), historical: v.boolean() }));

async function assertCurrentGmailLease(ctx: any, providerId: string | undefined, lease?: { generation: number; historical: boolean }) {
  if (!providerId?.startsWith("gmail:")) return;
  if (!lease || !Number.isSafeInteger(lease.generation) || lease.generation < 1) throw new Error("Gmail sync lease lost");
  const connection = await ctx.db.query("gmail_connections").first();
  const pending = lease.historical ? connection?.backfillPendingMessageIds : connection?.syncPendingMessageIds;
  if (!connection || connection.email !== BUSINESS_GMAIL_ADDRESS || connection.syncGeneration !== lease.generation ||
      (connection.syncLeaseUntil ?? 0) <= Date.now() || pending?.[0] !== providerId.slice(6)) throw new Error("Gmail sync lease lost");
}

function emailReplyFailureIsRetryable(message: any) {
  return typeof message?.error === "string" && (
    message.error.startsWith(DEFINITE_EMAIL_REPLY_REJECTION) ||
    message.error.startsWith(SAFE_EMAIL_REPLY_PREFLIGHT_FAILURE)
  );
}

function makeReplyKey() {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function bookingReferences(...values: Array<string | undefined>) {
  const references = new Set<string>();
  for (const value of values) {
    if (typeof value !== "string") continue;
    for (const match of value.matchAll(/(?:^|[^A-Z0-9])DBC-([A-Z0-9]{8})(?![A-Z0-9])/gi)) {
      references.add(match[1].toUpperCase());
    }
  }
  return [...references];
}

async function verifiedAccountForEmail(ctx: any, email: string) {
  const result = await ctx.db.query("accounts")
    .withIndex("by_email", (q: any) => q.eq("email", email))
    .order("desc")
    .take(21);
  if (result.length > 20) return null;
  const matches = result.filter((candidate: any) =>
    candidate.email?.trim().toLowerCase() === email &&
    hasVerifiedRentalEmail(candidate) &&
    candidate.blockedAt == null,
  );
  return matches.length === 1 ? matches[0] : null;
}

async function ownedBookingForReference(ctx: any, account: any, reference: string) {
  if (!account) return null;
  const email = account.email.trim().toLowerCase();
  const [linked, legacy] = await Promise.all([
    ctx.db.query("bookings").withIndex("by_account", (q: any) => q.eq("accountId", account._id)).take(1001),
    ctx.db.query("bookings").withIndex("by_guestEmail", (q: any) => q.eq("guestEmail", email)).take(1001),
  ]);
  if (linked.length > 1000 || legacy.length > 1000) return null;
  const matching = new Map<string, any>();
  for (const booking of [...linked, ...legacy]) {
    if (String(booking._id).slice(-8).toUpperCase() !== reference) continue;
    if (await rentalOwnedByAccount(ctx, booking, account)) matching.set(String(booking._id), booking);
  }
  return matching.size === 1 ? [...matching.values()][0] : null;
}

function threadOwnershipMatches(thread: any, account: any, email: string) {
  if (thread.accountId && (!account || thread.accountId !== account._id)) return false;
  if (thread.verifiedRenterEmail && thread.verifiedRenterEmail.trim().toLowerCase() !== email) return false;
  return true;
}

function threadBookingMatches(thread: any, bookingId: any, hasReference: boolean, privateReply: boolean) {
  if (thread.bookingId) return hasReference ? !!bookingId && thread.bookingId === bookingId : privateReply || !!bookingId && thread.bookingId === bookingId;
  if (hasReference) return !!bookingId;
  return privateReply || !bookingId;
}

function chatSenderForEmailMessage(message: any) {
  if (message.direction === "in") return "renter" as const;
  if (message.chatSender === "owner" || message.chatSender === "bot") return message.chatSender;
  if (/^out:email-(owner|chat):/.test(String(message.providerId ?? ""))) return "owner" as const;
  return "bot" as const;
}

async function verifiedThreadAccount(ctx: any, thread: any, account?: any) {
  if (!thread?.accountId) return null;
  const email = thread.email?.trim().toLowerCase();
  if (!email || thread.verifiedRenterEmail?.trim().toLowerCase() !== email) return null;
  const linkedAccount = await ctx.db.get(thread.accountId);
  if (
    !linkedAccount || linkedAccount._id !== thread.accountId || linkedAccount.email !== email || linkedAccount.blockedAt != null ||
    (account && linkedAccount._id !== account._id) || !await hasUniqueVerifiedRentalEmail(ctx, linkedAccount)
  ) return null;
  return linkedAccount;
}

async function verifiedEmailBookingId(ctx: any, thread: any, bookingId: any, account?: any) {
  if (!bookingId) return null;
  const linkedAccount = await verifiedThreadAccount(ctx, thread, account);
  if (!linkedAccount) return null;
  const booking = await ctx.db.get(bookingId);
  return await rentalOwnedByAccount(ctx, booking, linkedAccount) ? booking._id : null;
}

export const reconcileGmailSent = internalMutation({
  args: { generation: v.number(), mailbox: v.string(), gmailId: v.string(), rfcId: v.string(), sender: v.string(), recipients: v.array(v.string()), subject: v.string(), text: v.string(), at: v.number(), references: v.array(v.string()), providerThreadId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    args={...args,subject:redactAccountBearerLinks(args.subject),text:redactAccountBearerLinks(args.text)};
    const connection = await ctx.db.query("gmail_connections").first();
    if (!connection || connection.email !== args.mailbox || connection.syncGeneration !== args.generation || (connection.syncLeaseUntil ?? 0) <= Date.now()) throw new Error("Gmail sync lease lost");
    const staged = await ctx.db.query("gmail_sent_staging").withIndex("by_mailbox_message", q => q.eq("mailbox", args.mailbox).eq("messageId", args.gmailId)).unique();
    if (!staged || staged.triageReason) return { state: "stale" as const };
    const hold = async (reason: string, retry: boolean) => {
      const attempts = (staged.attempts ?? 0) + 1;
      const retryable = retry && Date.now() - (staged.retryStartedAt ?? staged.stagedAt) < 7 * 24 * 60 * 60_000;
      await ctx.db.patch(staged._id, { attempts, dueAt: retryable ? Date.now() + Math.min(6 * 60 * 60_000, 60_000 * 2 ** Math.min(attempts, 8)) : Number.MAX_SAFE_INTEGER, triageReason: retryable ? undefined : reason });
      return { state: retryable ? "retry" as const : "triage" as const, reason };
    };
    const finish = async () => {
      const count = await ctx.db.query("gmail_sent_staging_counts").withIndex("by_mailbox", q => q.eq("mailbox", args.mailbox)).unique();
      if (!count || count.count < 1) throw new Error("Gmail sent staging count is inconsistent");
      await ctx.db.delete(staged._id);
      await ctx.db.patch(count._id, { count: count.count - 1 });
    };
    const recipients = [...new Set(args.recipients.map(value => value.trim().toLowerCase()))];
    if (recipients.length !== 1 || !EMAIL_ADDRESS_RE.test(recipients[0]) || !isBusinessSender(args.sender) || !/^<[^<>\s@]+@[^<>\s@]+>$/.test(args.rfcId) || !args.text.trim() || args.text.length > 100_000 || !Number.isFinite(args.at) || args.at < 0 || args.at > Date.now() + 300_000) return await hold("Message needs manual matching", false);
    const recipient = recipients[0];
    const sameProvider = await ctx.db.query("email_messages").withIndex("by_provider", q => q.eq("providerId", `gmail:${args.gmailId}`)).take(2);
    const sameRfc = await ctx.db.query("email_messages").withIndex("by_message_id", q => q.eq("messageId", args.rfcId)).take(2);
    const existing = [...new Map([...sameProvider, ...sameRfc].map(row => [String(row._id), row])).values()];
    if (existing.length) {
      if (existing.length !== 1 || existing[0].quarantineReason || existing[0].direction !== "out" || existing[0].state !== "sent" || !isBusinessSender(existing[0].sender) || existing[0].recipient.trim().toLowerCase() !== recipient || existing[0].text.trim() !== args.text.trim() || (existing[0].messageId && existing[0].messageId !== args.rfcId) || (existing[0].gmailMessageId && existing[0].gmailMessageId !== args.gmailId) || (existing[0].providerId?.startsWith("gmail:") && existing[0].providerId !== `gmail:${args.gmailId}`)) return await hold("Conflicting outbound message identity", false);
      const existingThread = await ctx.db.get(existing[0].threadId);
      if (!existingThread || existingThread.quarantineReason || existingThread.email.trim().toLowerCase() !== recipient) return await hold("Conversation ownership needs review", false);
      const existingAccount = existingThread.accountId ? await verifiedThreadAccount(ctx, existingThread) : null;
      if (existingThread.accountId && !existingAccount) return await hold("Conversation ownership needs review", false);
      if (existingThread.bookingId && existing[0].bookingId && existingThread.bookingId !== existing[0].bookingId) return await hold("Booking ownership needs review", false);
      const existingBooking = existing[0].bookingId ?? existingThread.bookingId;
      if (existingBooking && !await verifiedEmailBookingId(ctx, existingThread, existingBooking, existingAccount)) return await hold("Booking ownership needs review", false);
      if (existingAccount && existing[0].providerId === `gmail:${args.gmailId}`) await mirrorVerifiedSentMessage(ctx, existingThread, existingAccount, existingBooking, existing[0]);
      await finish();
      return { state: "duplicate" as const };
    }
    const attemptKey = args.rfcId.match(/^<rental-([a-f0-9]{64})@dbcinemarentals\.com>$/i)?.[1]?.toLowerCase();
    const attempt = attemptKey ? await ctx.db.query("gmail_send_attempts").withIndex("by_key", q => q.eq("keyDigest", attemptKey)).first() : null;
    if (attempt?.privacyClass === "account_security") {
      const codes = await ctx.db.query("account_codes").withIndex("by_gmail_attempt", q => q.eq("gmailAttemptKey", attemptKey)).take(2);
      const code = codes.length === 1 ? codes[0] : null;
      if (code?.deliveryTransport === "gmail" && code.email.trim().toLowerCase() === recipient && args.sender.trim().toLowerCase() === args.mailbox.trim().toLowerCase() &&
          ["dispatching", "uncertain"].includes(attempt.state) && args.at >= code._creationTime - 300_000 && args.at <= Date.now() + 300_000 &&
          (!attempt.providerMessageId || attempt.providerMessageId === args.gmailId)) {
        await ctx.db.patch(attempt._id, { state: "accepted", providerMessageId: args.gmailId, ...(args.providerThreadId ? { providerThreadId: args.providerThreadId } : {}), updatedAt: Date.now() });
      }
      const accessLinks = await ctx.db.query("account_access_links").withIndex("by_gmail_attempt", q => q.eq("gmailAttemptKey", attemptKey)).take(2);
      const accessLink = accessLinks.length === 1 ? accessLinks[0] : null;
      if (!code && accessLink?.signInOutbox?.transport === "gmail" && accessLink.signInOutbox.recipientEmail === recipient && args.sender.trim().toLowerCase() === args.mailbox.trim().toLowerCase() &&
          ["dispatching", "uncertain"].includes(attempt.state) && args.at >= accessLink.createdAt - 300_000 && args.at <= accessLink.expiresAt + 300_000 &&
          (!attempt.providerMessageId || attempt.providerMessageId === args.gmailId)) {
        await ctx.db.patch(attempt._id, { state: "accepted", providerMessageId: args.gmailId, ...(args.providerThreadId ? { providerThreadId: args.providerThreadId } : {}), updatedAt: Date.now() });
      }
      await finish(); return { state: "ignored" as const };
    }
    if (attempt) return await hold("A website send needs reconciliation", false);
    const parents: any[] = [];
    for (const reference of [...new Set(args.references)].slice(-20)) {
      if (!/^<[^<>\s@]+@[^<>\s@]+>$/.test(reference)) return await hold("Invalid reply reference", false);
      const matches = await ctx.db.query("email_messages").withIndex("by_message_id", q => q.eq("messageId", reference)).take(2);
      if (matches.length > 1) return await hold("Ambiguous reply reference", false);
      if (matches[0]?.quarantineReason) return await hold("Reply references a quarantined message", false);
      if (matches[0]) parents.push(matches[0]);
    }
    if (!parents.length) return await hold("Reply has no matched parent", true);
    if (parents.some(parent => parent.threadId !== parents[0].threadId)) return await hold("Reply references multiple conversations", false);
    const thread: any = await ctx.db.get(parents[0].threadId);
    if (!thread || thread.quarantineReason || thread.email.trim().toLowerCase() !== recipient) return await hold("Recipient does not match conversation", false);
    const account = thread.accountId ? await verifiedThreadAccount(ctx, thread) : null;
    if (thread.accountId && !account) return await hold("Conversation ownership needs review", false);
    const parentBookingIds = [...new Set(parents.map(parent => parent.bookingId).filter(Boolean))];
    if (parentBookingIds.length > 1 || (thread.bookingId && parentBookingIds.length && parentBookingIds[0] !== thread.bookingId)) return await hold("Reply references multiple bookings", false);
    const requestedBookingId = thread.bookingId ?? parentBookingIds[0];
    const bookingId = requestedBookingId ? await verifiedEmailBookingId(ctx, thread, requestedBookingId, account) : null;
    if (requestedBookingId && !bookingId) return await hold("Booking ownership needs review", false);
    const messageId = await ctx.db.insert("email_messages", { threadId: thread._id, ...(bookingId ? { bookingId } : {}), direction: "out", chatSender: "owner", sender: args.sender, recipient, subject: args.subject.slice(0, 500), text: args.text, at: args.at, providerId: `gmail:${args.gmailId}`, ...(args.providerThreadId ? { providerThreadId: args.providerThreadId } : {}), messageId: args.rfcId, references: args.references.slice(-20), state: "sent", humanRequested: false });
    if (account) await mirrorVerifiedSentMessage(ctx, thread, account, bookingId, await ctx.db.get(messageId), staged.historical === false);
    if (args.at > thread.lastAt) await ctx.db.patch(thread._id, { updatedAt: Date.now(), lastAt: args.at, lastDirection: "out", lastText: args.text.slice(0, 280) });
    await finish();
    return { state: "imported" as const };
  },
});

async function verifiedThreadBooking(ctx: any, thread: any, account: any) {
  const bookingId = await verifiedEmailBookingId(ctx, thread, thread?.bookingId, account);
  return bookingId ? await ctx.db.get(bookingId) : null;
}

async function historyBookingId(ctx: any, account: any, message: any) {
  if (message.bookingId) {
    const booking = await ctx.db.get(message.bookingId);
    return await rentalOwnedByAccount(ctx, booking, account) ? booking._id : null;
  }
  const references = bookingReferences(message.subject, message.text);
  if (references.length !== 1) return null;
  const booking = await ownedBookingForReference(ctx, account, references[0]);
  return booking?._id ?? null;
}

async function upsertBackfilledChatThread(ctx: any, accountId: any, bookingId: any, message: any, emailThread: any) {
  const threadBookingId = bookingId ?? undefined;
  const chatThread = await rentalThread(ctx, accountId, threadBookingId);
  let threadId = chatThread?._id;
  let caseArchivedAt = chatThread?.caseArchivedAt;
  if (!chatThread) {
    threadId = await ctx.db.insert("chat_threads", {
      accountId,
      ...(threadBookingId ? { bookingId: threadBookingId } : {}),
      escalated: !threadBookingId && emailThread.status === "human_requested",
      updatedAt: message.at,
      lastMessage: redactAccountBearerLinks(message.text).slice(0, 160),
      lastSender: chatSenderForEmailMessage(message),
      unreadOwner: 0,
      unreadRenter: 0,
    });
  } else if (message.at > chatThread.updatedAt) {
    await ctx.db.patch(chatThread._id, {
      updatedAt: message.at,
      lastMessage: redactAccountBearerLinks(message.text).slice(0, 160),
      lastSender: chatSenderForEmailMessage(message),
      ...(chatThread.closedAt !== undefined && message.at > chatThread.closedAt ? reopenThreadAttachmentRetention(chatThread, Date.now()) : {}),
    });
  }
  if (threadBookingId && threadId && caseArchivedAt === undefined) {
    const cases = await ctx.db.query("rental_damage_cases")
      .withIndex("by_booking", (q: any) => q.eq("bookingId", threadBookingId))
      .collect();
    for (const caseRecord of cases) {
      const archive = await archiveCaseConversation(ctx, caseRecord);
      caseArchivedAt = caseArchivedAt === undefined ? archive?.archivedAt : Math.min(caseArchivedAt, archive?.archivedAt ?? caseArchivedAt);
    }
  }
}

async function mirrorVerifiedSentMessage(ctx: any, thread: any, account: any, bookingId: any, message: any, live = false) {
  if (!message || typeof message.text !== "string" || message.profileMessageId) return;
  const id = await ctx.db.insert("messages", {
    accountId: account._id,
    ...(bookingId ? { bookingId } : {}),
    sender: "owner",
    text: redactAccountBearerLinks(message.text),
    at: message.at,
    readByOwner: true,
    threadCounted: true,
    meta: { channel: "email", emailThreadId: String(thread._id), emailMessageId: String(message._id) },
  });
  await ctx.db.patch(message._id, { profileMessageId: id });
  await upsertBackfilledChatThread(ctx, account._id, bookingId, message, thread);
  if (live) {
    const chatThread = await rentalThread(ctx, account._id, bookingId ?? undefined);
    if (!chatThread) throw new Error("Email chat thread could not be linked");
    const createdMessage = await ctx.db.get(id);
    const notify = chatThread.renterReadAt == null || message.at > chatThread.renterReadAt ||
      message.at === chatThread.renterReadAt && chatThread.renterReadCreationTime != null && createdMessage._creationTime > chatThread.renterReadCreationTime;
    const unreadRenter = (chatThread.unreadRenter ?? 0) + (notify ? 1 : 0);
    const updateHumanActivity = chatThread.escalated && message.at > (chatThread.lastHumanActivityAt ?? chatThread.escalatedAt ?? 0);
    await ctx.db.patch(chatThread._id, { unreadRenter, ...(updateHumanActivity ? { lastHumanActivityAt: message.at } : {}) });
    if (updateHumanActivity) await scheduleGafferAutoResume(ctx, account._id, bookingId ?? undefined);
    if (bookingId) {
      const booking = await ctx.db.get(bookingId);
      if (!booking) throw new Error("Email rental could not be linked");
      await ctx.db.patch(bookingId, { chatUnreadRenter: unreadRenter, chatUpdatedAt: Math.max(booking.chatUpdatedAt ?? 0, chatThread.updatedAt) });
    }
    if (notify) await queueRenterNotification(ctx, { eventKey: `rental-message:${id}`, kind: "messages", notice: renterPushNotice("owner", bookingId), accountId: account._id, ...(bookingId ? { bookingId } : {}), messageAt: message.at, messageId: id });
  }
}

function isOwnerReplyId(replyId: string) {
  return /^[a-z0-9_-]{16,80}$/i.test(replyId);
}

export function gafferReplyAddress(replyKey: string, configuredAddress = process.env.INBOUND_REPLY_ADDRESS) {
  const address = configuredAddress?.trim().toLowerCase();
  if (!/^[a-f0-9]{24}$/i.test(replyKey) || !address || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) return null;
  const domain = address.slice(address.lastIndexOf("@") + 1);
  return `gaffer+${replyKey.toLowerCase()}@${domain}`;
}

export const prepareRentalEmailThread = internalMutation({
  args: {
    deliveryId: v.id("rental_email_deliveries"),
    generation: v.number(),
    recipientEmail: v.string(),
    subject: v.string(),
    text: v.string(),
  },
  handler: async (ctx, args) => {
    const delivery = await ctx.db.get(args.deliveryId);
    if (!delivery || delivery.state !== "sending" || delivery.generation !== args.generation || delivery.dueAt <= Date.now()) {
      return { ok: false as const };
    }
    const booking = await ctx.db.get(delivery.bookingId);
    const rentalAccount = await accountForRental(ctx, booking);
    const currentRecipient = rentalAccount?.email ?? (["paid_verification","verification_reminder"].includes(delivery.kind)?await paidVerificationRecipient(ctx,booking):null) ?? (booking?.accountId ? null : booking?.guestEmail);
    const recipient = args.recipientEmail.trim().toLowerCase();
    if (!booking || !EMAIL_ADDRESS_RE.test(recipient) || !currentRecipient ||
      currentRecipient.trim().toLowerCase() !== recipient ||
      delivery.recipientEmail?.trim().toLowerCase() !== recipient) {
      return { ok: false as const };
    }

    const providerId = `rental-email:${String(delivery._id)}`;
    const existing = await ctx.db.query("email_messages")
      .withIndex("by_provider", (q: any) => q.eq("providerId", providerId))
      .first();
    const now = Date.now();
    if (existing) {
      const thread = await ctx.db.get(existing.threadId);
      if (!thread || existing.direction !== "out" || thread.email !== recipient ||
        thread.bookingId !== delivery.bookingId || !thread.replyKey) {
        throw new Error("Rental email outbox does not match its delivery thread");
      }
      const replyTo = gafferReplyAddress(thread.replyKey);
      if (!replyTo) throw new Error("Gaffer email reply route is not configured");
      if (existing.state === "sent") {
        return { ok: true as const, tracked: true as const, alreadySent: true as const, replyTo: gafferReplyAddress(thread.replyKey)!, ...(existing.resendEmailId ? { resendEmailId: existing.resendEmailId } : {}), ...(existing.gmailMessageId ? { gmailMessageId: existing.gmailMessageId } : {}), ...(existing.providerThreadId ? { gmailThreadId: existing.providerThreadId } : {}), ...(existing.messageId ? { gmailRfcMessageId: existing.messageId } : {}) };
      }
      if (existing.state === "uncertain") {
        return { ok: true as const, tracked: true as const, uncertain: true as const, replyTo: gafferReplyAddress(thread.replyKey)! };
      }
      if (existing.state === "processing" && (existing.leaseUntil ?? 0) > now) {
        return { ok: true as const, tracked: true as const, busy: true as const, replyTo: gafferReplyAddress(thread.replyKey)! };
      }
      await ctx.db.patch(existing._id, {
        state: "processing",
        leaseUntil: delivery.dueAt,
        error: undefined,
      });
      return { ok: true as const, tracked: true as const, replyTo: gafferReplyAddress(thread.replyKey)! };
    }

    const verifiedAccount = await verifiedAccountForEmail(ctx, recipient);
    const linkedAccount = booking.accountId && verifiedAccount?._id === booking.accountId &&
      belongsToRentalAccount(booking, verifiedAccount) ? verifiedAccount : null;
    const subject = args.subject.trim().slice(0, 500) || "Rental email";
    const text = args.text.trim().slice(0, 12_000) || subject;
    const recent = await ctx.db.query("email_threads").withIndex("by_email_updated", (q: any) => q.eq("email", recipient)).order("desc").take(20);
    const candidates = recent.filter((thread: any) => thread.bookingId === booking._id &&
      (!thread.accountId || thread.accountId === booking.accountId) && !!thread.replyKey);
    const prior = candidates.length === 1 ? candidates[0] : null;
    const replyKey = prior?.replyKey ?? makeReplyKey();
    const replyTo = gafferReplyAddress(replyKey);
    if (!replyTo) throw new Error("Gaffer email reply route is not configured");
    const threadId = prior?._id ?? await ctx.db.insert("email_threads", {
      email: recipient,
      name: linkedAccount?.name,
      subject,
      replyKey,
      ...(linkedAccount ? { accountId: linkedAccount._id, verifiedRenterEmail: recipient } : {}),
      bookingId: booking._id,
      status: "open",
      createdAt: now,
      updatedAt: now,
      lastAt: now,
      lastDirection: "out",
      lastText: text.slice(0, 280),
      unreadOwner: 0,
    });
    await ctx.db.insert("email_messages", {
      threadId,
      bookingId: booking._id,
      direction: "out",
      chatSender: "bot",
      sender: OWNER_EMAIL,
      recipient,
      subject,
      text,
      at: now,
      providerId,
      state: "processing",
      leaseUntil: delivery.dueAt,
      humanRequested: false,
    });
    return { ok: true as const, tracked: true as const, replyTo };
  },
});

export const finishRentalEmailThread = internalMutation({
  args: {
    deliveryId: v.id("rental_email_deliveries"),
    generation: v.number(),
    result: v.union(v.literal("sent"), v.literal("failed"), v.literal("uncertain"), v.literal("suppressed")),
    resendEmailId: v.optional(v.string()),
    gmailMessageId: v.optional(v.string()), gmailThreadId: v.optional(v.string()), gmailRfcMessageId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const delivery = await ctx.db.get(args.deliveryId);
    if (!delivery || delivery.state !== "sending" || delivery.generation !== args.generation) return false;
    const providerId = `rental-email:${String(delivery._id)}`;
    const outbound = await ctx.db.query("email_messages")
      .withIndex("by_provider", (q: any) => q.eq("providerId", providerId))
      .first();
    if (!outbound || outbound.direction !== "out") return false;
    if (outbound.state === "sent") return true;
    const now = Date.now();
    const previousText = outbound.text;
    await ctx.db.patch(outbound._id, {
      state: args.result === "suppressed" ? "failed" : args.result,
      ...(args.result === "suppressed" ? { subject: "Rental email not sent", text: "This email was not sent because the rental is no longer eligible." } : {}),
      ...(args.result === "sent" ? { at: now } : {}),
      resendEmailId: args.resendEmailId,
      ...(args.gmailMessageId ? { gmailMessageId:args.gmailMessageId } : {}),
      ...(args.gmailThreadId ? { providerThreadId:args.gmailThreadId } : {}),
      ...(args.gmailRfcMessageId ? { messageId:args.gmailRfcMessageId } : {}),
      leaseUntil: undefined,
      error: args.result === "suppressed" ? "Rental no longer eligible; email not sent." : args.result === "failed" ? "Transport did not accept email" : args.result === "uncertain" ? "The provider may have accepted this email; check delivery before retrying." : undefined,
    });
    const thread = args.result === "suppressed" ? await ctx.db.get(outbound.threadId) : null;
    await ctx.db.patch(outbound.threadId, {
      updatedAt: now,
      ...(thread?.lastText === previousText.slice(0, 280) && thread.lastDirection === "out" ? { lastText: "This email was not sent because the rental is no longer eligible." } : {}),
      ...(args.result === "sent" ? { lastAt: now } : {}),
    });
    return true;
  },
});

export const prepareReturnStatementEmail = internalMutation({
  args: {
    bookingId: v.id("bookings"),
    generation: v.number(),
    recipientEmail: v.string(),
    subject: v.string(),
    text: v.string(),
  },
  handler: async (ctx, args) => {
    const booking = await ctx.db.get(args.bookingId);
    if (!booking || booking.status !== "returned" || booking.returnStatementEmailStatus !== "sending" || booking.returnStatementEmailGeneration !== args.generation || !booking.returnStatement) {
      return { ok: false as const };
    }
    const account = await accountForRental(ctx, booking);
    const currentRecipient = account?.email ?? (booking.accountId ? null : booking.guestEmail);
    const recipient = args.recipientEmail.trim().toLowerCase();
    const statementRecipient = booking.returnStatement.customerEmail?.trim().toLowerCase();
    if (!currentRecipient || !EMAIL_ADDRESS_RE.test(recipient) ||
      currentRecipient.trim().toLowerCase() !== recipient || statementRecipient !== recipient) {
      return { ok: false as const, recipientChanged: true as const };
    }

    const deliveryKey = `return-statement:${String(booking._id)}`;
    const existing = await ctx.db.query("email_messages")
      .withIndex("by_provider", (q: any) => q.eq("providerId", deliveryKey))
      .first();
    const now = Date.now();
    if (existing) {
      const thread = await ctx.db.get(existing.threadId);
      if (!thread || existing.direction !== "out" || existing.recipient?.trim().toLowerCase() !== recipient ||
        thread.email.trim().toLowerCase() !== recipient || thread.bookingId !== booking._id || !thread.replyKey ||
        existing.subject !== args.subject || existing.text !== args.text) {
        return { ok: false as const, recipientChanged: true as const };
      }
      const replyTo = gafferReplyAddress(thread.replyKey);
      if (!replyTo) throw new Error("Gaffer email reply route is not configured");
      if (existing.state === "sent") return { ok: true as const, state: "sent" as const, deliveryKey, replyTo };
      if (existing.state === "uncertain" && existing.transport === "gmail") return { ok:true as const,state:"uncertain" as const,deliveryKey,replyTo };
      if (existing.state === "processing" && (existing.leaseUntil ?? 0) > now) {
        return { ok: true as const, state: "busy" as const, deliveryKey, replyTo };
      }
      if (existing.state === "processing" && existing.transport === "gmail") {
        await ctx.db.patch(existing._id, { state: "uncertain", leaseUntil: undefined, error: "Gmail delivery outcome needs review" });
        return { ok: true as const, state: "uncertain" as const, deliveryKey, replyTo };
      }
      await ctx.db.patch(existing._id, {
        state: "processing",
        transport:existing.transport??"resend",
        leaseUntil: now + LEASE_MS,
        error: undefined,
      });
      return { ok: true as const, state: "claimed" as const, deliveryKey, replyTo,transport:existing.transport??"resend" };
    }

    const replyKey = makeReplyKey();
    const replyTo = gafferReplyAddress(replyKey);
    if (!replyTo) throw new Error("Gaffer email reply route is not configured");
    const linkedAccount = account && account.email.trim().toLowerCase() === recipient &&
      await rentalOwnedByAccount(ctx, booking, account) && hasVerifiedRentalEmail(account) ? account : null;
    const subject = args.subject.trim().slice(0, 500) || "Rental return statement";
    const text = args.text.trim().slice(0, 12_000) || subject;
    const threadId = await ctx.db.insert("email_threads", {
      email: recipient,
      name: linkedAccount?.name ?? booking.guestName ?? undefined,
      subject,
      replyKey,
      ...(linkedAccount ? { accountId: linkedAccount._id, verifiedRenterEmail: recipient } : {}),
      bookingId: booking._id,
      status: "open",
      createdAt: now,
      updatedAt: now,
      lastAt: now,
      lastDirection: "out",
      lastText: text.slice(0, 280),
      unreadOwner: 0,
    });
    await ctx.db.insert("email_messages", {
      threadId,
      bookingId: booking._id,
      direction: "out",
      chatSender: "bot",
      sender: OWNER_EMAIL,
      recipient,
      subject,
      text,
      at: now,
      providerId: deliveryKey,
      transport:process.env.GMAIL_TRANSACTIONAL_ENABLED==="true"?"gmail":"resend",
      state: "processing",
      leaseUntil: now + LEASE_MS,
      humanRequested: false,
    });
    return { ok: true as const, state: "claimed" as const, deliveryKey, replyTo,transport:process.env.GMAIL_TRANSACTIONAL_ENABLED==="true"?"gmail" as const:"resend" as const };
  },
});

export const finishReturnStatementEmail = internalMutation({
  args: {
    bookingId: v.id("bookings"),
    generation: v.number(),
    result: v.union(v.literal("sent"), v.literal("failed"), v.literal("uncertain")),
    resendEmailId: v.optional(v.string()),
    gmailMessageId:v.optional(v.string()),gmailThreadId:v.optional(v.string()),gmailRfcMessageId:v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const booking = await ctx.db.get(args.bookingId);
    if (!booking || booking.returnStatementEmailStatus !== "sending" || booking.returnStatementEmailGeneration !== args.generation) return false;
    const deliveryKey = `return-statement:${String(args.bookingId)}`;
    const outbound = await ctx.db.query("email_messages")
      .withIndex("by_provider", (q: any) => q.eq("providerId", deliveryKey))
      .first();
    if (!outbound || outbound.direction !== "out" || outbound.bookingId !== args.bookingId) return false;
    if (outbound.state === "sent") return true;
    if (outbound.state !== "processing") return false;
    const thread = await ctx.db.get(outbound.threadId);
    if (!thread || thread.bookingId !== args.bookingId || thread.email.trim().toLowerCase() !== outbound.recipient?.trim().toLowerCase()) return false;
    const now = Date.now();
    const providerFields = args.result === "sent" ? await providerDeliveryFields(ctx, outbound, args.resendEmailId) : {};
    await ctx.db.patch(outbound._id, {
      state: args.result,
      ...(args.result === "sent" ? { at: now } : {}),
      leaseUntil: undefined,
      error: args.result === "failed" ? "Transport did not accept email" : undefined,
      ...providerFields,
      ...(args.gmailMessageId?{gmailMessageId:args.gmailMessageId}:{}),...(args.gmailThreadId?{providerThreadId:args.gmailThreadId}:{}),...(args.gmailRfcMessageId?{messageId:args.gmailRfcMessageId}:{}),
    });
    await ctx.db.patch(thread._id, {
      updatedAt: now,
      ...(args.result === "sent" ? { lastAt: now } : {}),
    });
    return true;
  },
});

const RENTAL_CONTEXT_EMAIL_KEY = /^rental-(?:security|late|return|hold|change|invoice):[A-Za-z0-9:_-]{1,180}$/;

function plainRentalEmailText(value: string) {
  return value
    .replace(/<\/(p|div|li|h[1-6])\s*>/gi, "\n")
    .replace(/<br\s*\/?\s*>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 12_000);
}

/**
 * Durable reply routing for booking-bound notices which are still assembled
 * by a domain action rather than the rental-email queue (for example saved-
 * card assessment notices and return receipts). The booking and its current
 * canonical renter email are checked before an email thread or outbox row is
 * created. The reply address is an unguessable, per-thread capability; sender
 * address alone is never used to infer the rental.
 */
export const prepareRentalContextEmail = internalMutation({
  args: {
    bookingId: v.id("bookings"),
    expectedAccountId: v.optional(v.id("accounts")),
    deliveryKey: v.string(),
    recipientEmail: v.string(),
    subject: v.string(),
    text: v.string(),
  },
  handler: async (ctx, args) => {
    const booking = await ctx.db.get(args.bookingId);
    if (!booking || !RENTAL_CONTEXT_EMAIL_KEY.test(args.deliveryKey)) return { ok: false as const };
    const recipient = args.recipientEmail.trim().toLowerCase();
    const rentalAccount = await accountForRental(ctx, booking);
    const verifiedAccount = await verifiedAccountForEmail(ctx, recipient);
    if (!rentalAccount || !verifiedAccount || verifiedAccount._id !== rentalAccount._id ||
      (args.expectedAccountId !== undefined && rentalAccount._id !== args.expectedAccountId) ||
      !belongsToRentalAccount(booking, rentalAccount) ||
      !EMAIL_ADDRESS_RE.test(recipient) || !rentalAccount.email ||
      typeof rentalAccount.emailVerifiedAt !== "number" || rentalAccount.emailVerificationRequired === true ||
      rentalAccount.blockedAt != null ||
      rentalAccount.email.trim().toLowerCase() !== recipient ||
      verifiedAccount.email.trim().toLowerCase() !== recipient ||
      !belongsToRentalAccount(booking, verifiedAccount)) return { ok: false as const };
    const canonicalRecipient = rentalAccount.email;
    if (!canonicalRecipient ||
      canonicalRecipient.trim().toLowerCase() !== recipient ||
      !belongsToRentalAccount(booking, rentalAccount)) return { ok: false as const };

    const providerId = `rental-context:${args.deliveryKey}`;
    const subject = args.subject.trim().slice(0, 500) || "Rental update";
    const text = args.text.trim().slice(0, 12_000) || subject;
    const existing = await ctx.db.query("email_messages")
      .withIndex("by_provider", (q: any) => q.eq("providerId", providerId))
      .first();
    const now = Date.now();
    if (existing) {
      const thread = await ctx.db.get(existing.threadId);
      if (!thread || existing.direction !== "out" || existing.bookingId !== booking._id ||
        thread.bookingId !== booking._id || existing.recipient?.trim().toLowerCase() !== recipient ||
        thread.email.trim().toLowerCase() !== recipient || existing.subject !== subject || existing.text !== text ||
        !thread.replyKey) throw new Error("Rental transactional email key does not match its original booking message");
      const replyTo = gafferReplyAddress(thread.replyKey);
      if (!replyTo) throw new Error("Gaffer email reply route is not configured");
      if (existing.state === "sent") return { ok: true as const, state: "sent" as const, providerId, replyTo };
      if (existing.state === "uncertain") return { ok: true as const, state: "uncertain" as const, providerId, replyTo };
      if (existing.state === "processing" && (existing.leaseUntil ?? 0) > now)
        return { ok: true as const, state: "busy" as const, providerId, replyTo };
      if (existing.state !== "failed") {
        await ctx.db.patch(existing._id, { state: "uncertain", leaseUntil: undefined, error: "Email delivery was interrupted and its outcome is unknown. Check delivery before retrying." });
        await queueOwnerNotification(ctx, { eventKey: `rental-context-email-review:${existing._id}`, kind: "email_failure", bookingId: booking._id, emailThreadId: thread._id, title: "Rental email needs checking", body: "Delivery could not be confirmed. Check the email conversation before sending again." });
        return { ok: true as const, state: "uncertain" as const, providerId, replyTo };
      }
      await ctx.db.patch(existing._id, { state: "processing", transport:existing.transport??"resend", leaseUntil: now + LEASE_MS, error: undefined });
      return { ok: true as const, state: "claimed" as const, providerId, replyTo,transport:existing.transport??"resend" };
    }

    const linkedAccount = verifiedAccount;
    const replyKey = makeReplyKey();
    const replyTo = gafferReplyAddress(replyKey);
    if (!replyTo) throw new Error("Gaffer email reply route is not configured");
    const threadId = await ctx.db.insert("email_threads", {
      email: recipient,
      name: linkedAccount?.name ?? booking.guestName ?? undefined,
      subject,
      replyKey,
      ...(linkedAccount ? { accountId: linkedAccount._id, verifiedRenterEmail: recipient } : {}),
      bookingId: booking._id,
      status: "open",
      createdAt: now,
      updatedAt: now,
      lastAt: now,
      lastDirection: "out",
      lastText: text.slice(0, 280),
      unreadOwner: 0,
    });
    await ctx.db.insert("email_messages", {
      threadId,
      bookingId: booking._id,
      direction: "out",
      chatSender: "bot",
      sender: OWNER_EMAIL,
      recipient,
      subject,
      text,
      at: now,
      providerId,
      transport:process.env.GMAIL_TRANSACTIONAL_ENABLED==="true"?"gmail":"resend",
      state: "processing",
      leaseUntil: now + LEASE_MS,
      humanRequested: false,
    });
    return { ok: true as const, state: "claimed" as const, providerId, replyTo,transport:process.env.GMAIL_TRANSACTIONAL_ENABLED==="true"?"gmail" as const:"resend" as const };
  },
});

export const finishRentalContextEmail = internalMutation({
  args: {
    bookingId: v.id("bookings"),
    providerId: v.string(),
    result: v.union(v.literal("sent"), v.literal("failed"), v.literal("uncertain")),
    resendEmailId: v.optional(v.string()),
    gmailMessageId:v.optional(v.string()),gmailThreadId:v.optional(v.string()),gmailRfcMessageId:v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (!args.providerId.startsWith("rental-context:rental-")) return false;
    const outbound = await ctx.db.query("email_messages")
      .withIndex("by_provider", (q: any) => q.eq("providerId", args.providerId))
      .first();
    if (!outbound || outbound.direction !== "out" || outbound.bookingId !== args.bookingId) return false;
    const thread = await ctx.db.get(outbound.threadId);
    if (!thread || thread.bookingId !== args.bookingId ||
      thread.email.trim().toLowerCase() !== outbound.recipient?.trim().toLowerCase()) return false;
    if (outbound.state === "sent") return true;
    if (outbound.state !== "processing") return false;
    const now = Date.now();
    const providerFields = args.result === "sent"
      ? await providerDeliveryFields(ctx, outbound, args.resendEmailId)
      : {};
    await ctx.db.patch(outbound._id, {
      state: args.result,
      ...(args.result === "sent" ? { at: now } : {}),
      leaseUntil: undefined,
      ...(args.result === "failed" ? { error: "Transport did not accept email" } : {}),
      ...(args.result === "uncertain" ? { error: "The provider may have accepted this email; check this booking thread before retrying." } : {}),
      ...providerFields,
      ...(args.gmailMessageId?{gmailMessageId:args.gmailMessageId}:{}),...(args.gmailThreadId?{providerThreadId:args.gmailThreadId}:{}),...(args.gmailRfcMessageId?{messageId:args.gmailRfcMessageId}:{}),
    });
    await ctx.db.patch(thread._id, {
      updatedAt: now,
      ...(args.result === "sent" ? { lastAt: now } : {}),
    });
    return true;
  },
});

function assertInboundSecret(secret: string) {
  const expected = process.env.INBOUND_EMAIL_SECRET;
  if (!expected || secret !== expected) throw new Error("unauthorized");
}

function configuredBusinessSender() {
  const from = process.env.RESEND_FROM?.trim();
  if (!from) return null;
  const email = from.match(/<([^>]+)>/)?.[1]?.trim() ?? from;
  return isBusinessSender(email) ? email.toLowerCase() : null;
}

export function businessEmailReadiness(mailbox?: { email?: string; encryptedRefreshToken?: string; disconnectGeneration?: number } | null) {
  if (process.env.GMAIL_CHAT_REPLY_ENABLED === "true") {
    const validKey = (key?: string) => {
      try { return !!key && atob(key).length === 32; } catch { return false; }
    };
    if (process.env.GMAIL_OUTBOUND_ENABLED !== "true" || !process.env.GOOGLE_OAUTH_CLIENT_ID?.trim() ||
        !process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim() || !validKey(process.env.GMAIL_TOKEN_ENCRYPTION_KEY) ||
        !validKey(process.env.GMAIL_DELIVERY_FINGERPRINT_KEY) || mailbox?.email !== BUSINESS_GMAIL_ADDRESS ||
        !mailbox.encryptedRefreshToken || mailbox.disconnectGeneration !== undefined) return "missing_business_sender" as const;
  } else if (!process.env.RESEND_API_KEY?.trim() || !configuredBusinessSender()) {
    return "missing_business_sender" as const;
  }
  if (!gafferReplyAddress("a".repeat(24))) return "missing_reply_route" as const;
  return "ready" as const;
}

async function businessEmailReady(ctx: any) {
  const mailbox = process.env.GMAIL_CHAT_REPLY_ENABLED === "true" ? await ctx.runQuery((internal as any).gmailConnection.getForWorker, {}) : null;
  return businessEmailReadiness(mailbox) === "ready";
}

function configuredForwardingAddress() {
  const address = process.env.INBOUND_REPLY_ADDRESS?.trim().toLowerCase() ?? "";
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address) ? address : null;
}

function subjectKey(subject: string) {
  return String(subject ?? "")
    .toLowerCase()
    .replace(/^(\s*(re|fw|fwd)\s*:\s*)+/i, "")
    .replace(/^(?:payment received — complete your rental checks|reminder: complete your rental checks|your rental verification is still being checked)(?=\s*·\s*dbc-)/, "rental verification")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function redactHandoverDetails(text: string, booking?: any, handoverReady = false) {
  if (handoverReady) return redactRenterHandoverText(text, booking, true, "assistant");
  let safeText = text
    .replace(/https:\/\/www\.google\.com\/maps\/search\/[^\s)]+/gi, "[pickup map hidden until rental is ready]")
    .replace(/\+\s*44[\s().-]*7933[\s().-]*019849/g, "[support phone hidden until rental is ready]")
    .replace(/(?:pickup|return|delivery)\s+(?:address|location)\s*:\s*[^\n\r]+/gi, "[handover address hidden until rental is ready]");
  const sensitiveValues = [
    TRAFALGAR_PICKUP_ADDRESS,
    TRAFALGAR_PICKUP_INSTRUCTIONS,
    booking?.address,
  ].filter((value): value is string => typeof value === "string" && value.trim().length > 0);
  for (const value of sensitiveValues) {
    safeText = safeText.replace(new RegExp(escapeRegex(value).replace(/\s+/g, "\\s+"), "gi"), "[handover details hidden until rental is ready]");
  }
  return redactPickupDisclosureText(safeText, booking?.address);
}

async function emailHistoryHandoverReady(ctx: any, thread: any, bookingId: any) {
  if (
    !thread?.accountId || !bookingId || thread.bookingId !== bookingId ||
    !thread.verifiedRenterEmail || !thread.email
  ) return false;
  const account = await ctx.db.get(thread.accountId);
  const email = account?.email?.trim().toLowerCase();
  if (
    !account || account.blockedAt != null || !hasVerifiedRentalEmail(account) ||
    !email || thread.email.trim().toLowerCase() !== email || thread.verifiedRenterEmail.trim().toLowerCase() !== email
  ) return false;
  const booking = await ctx.db.get(bookingId);
  return await rentalOwnedByAccount(ctx, booking, account) && await renterRentalActionReadyWithSource(ctx,booking);
}

async function historyFor(ctx: any, thread: any, bookingId?: any, allowHandoverDetails = false, throughMessage?: any) {
  const threadId = typeof thread === "string" ? thread : thread?._id;
  const historyIndex = (q: any) => {
    const indexed = q.eq("threadId", threadId);
    return throughMessage && throughMessage.providerReceivedAt === undefined && typeof throughMessage.at === "number"
      ? indexed.lte("at", throughMessage.at)
      : indexed;
  };
  const rows = await ctx.db.query("email_messages")
    .withIndex("by_thread_at", historyIndex)
    .order("desc")
    .take(101);
  const oldestRows = await ctx.db.query("email_messages")
    .withIndex("by_thread_at", historyIndex)
    .order("asc")
    .take(50);
  const isUsableHistoryRow = (row: any) =>
    typeof row.text === "string" && !row.quarantineReason && (row.direction === "in" || row.state === "sent") &&
    (!throughMessage || row._id === throughMessage._id || emailSourceOrder(row, throughMessage) < 0);
  const oldestInbound = oldestRows.filter((row: any) => row.direction === "in" && isUsableHistoryRow(row)).sort(emailSourceOrder)[0];
  const recentRows = rows.filter(isUsableHistoryRow).sort((left: Doc<"email_messages">, right: Doc<"email_messages">) => emailSourceOrder(right, left)).slice(0, 50);
  if (throughMessage && isUsableHistoryRow(throughMessage) && !recentRows.some((row: any) => row._id === throughMessage._id)) recentRows.unshift(throughMessage);
  if (recentRows.length > 50) recentRows.length = 50;
  const selectedRows = oldestInbound && !recentRows.some((row: any) => row._id === oldestInbound._id)
    ? [...recentRows.slice(0, 49), oldestInbound]
    : recentRows;
  const redactionBookingId = bookingId ?? (typeof thread === "object" ? thread?.bookingId : null);
  const booking = redactionBookingId ? await ctx.db.get(redactionBookingId) : null;
  const revealHandover = allowHandoverDetails && await emailHistoryHandoverReady(ctx, thread, bookingId);
  return selectedRows.reverse().map((row: any) => ({
    role: row.direction === "in" ? "user" : "assistant",
    ...(row.direction === "out" && chatSenderForEmailMessage(row) === "owner" ? { author: "owner" } : {}),
    content: redactAccountBearerLinks(redactHandoverDetails(row.text, booking, revealHandover)),
  }));
}

function deliveryEventStatus(eventType: string): ResendDeliveryStatus | null {
  return ["delivered", "delivery_delayed", "bounced", "suppressed", "failed", "complained"].includes(eventType)
    ? eventType as ResendDeliveryStatus
    : null;
}

function isSyntheticDeliveryMessageId(messageId: string) {
  return /^<rental-[a-f0-9]{64}@dbcinemarentals\.com>$/i.test(messageId);
}

function recipientDeliveryUpdates(
  event: { webhookEventId: string; eventType: ResendDeliveryStatus; recipients: string[]; occurredAt: number; reason?: string },
  fallbackRecipient: string,
): EmailRecipientDeliveryStatus[] {
  const recipients = [...new Set((event.recipients.length ? event.recipients : [fallbackRecipient])
    .map(value => value.trim().toLowerCase())
    .filter(value => EMAIL_ADDRESS_RE.test(value)))];
  return recipients.map(recipient => ({
    recipient,
    status: event.eventType,
    at: event.occurredAt,
    eventId: event.webhookEventId,
    ...(event.reason ? { reason: event.reason.slice(0, 500) } : {}),
  }));
}

async function linkPendingDeliveryEvents(ctx: any, message: any, resendEmailId: string) {
  const pending = await ctx.db.query("email_delivery_events")
    .withIndex("by_resend_email_id", (q: any) => q.eq("resendEmailId", resendEmailId))
    .collect();
  let statuses = message.recipientDeliveryStatuses ?? [];
  let messageId = message.messageId;
  for (const event of pending.sort((a: any, b: any) => a.occurredAt - b.occurredAt || a.webhookEventId.localeCompare(b.webhookEventId))) {
    const eventType = deliveryEventStatus(event.eventType);
    if (eventType) {
      statuses = mergeEmailRecipientDeliveryStatuses(statuses, recipientDeliveryUpdates({
        webhookEventId: event.webhookEventId,
        eventType,
        recipients: event.recipients,
        occurredAt: event.occurredAt,
        reason: event.reason,
      }, message.recipient));
    }
    if (event.messageId) {
      if (messageId && messageId !== event.messageId && !isSyntheticDeliveryMessageId(messageId)) {
        throw new Error("Resend Message-ID does not match the existing delivery receipt");
      }
      messageId = event.messageId;
    }
    await ctx.db.delete(event._id);
  }
  return { statuses, ...(messageId && messageId !== message.messageId ? { messageId } : {}) };
}

async function providerDeliveryFields(ctx: any, message: any, resendEmailId?: string) {
  if (!resendEmailId) return {};
  const normalizedId = resendEmailId.trim();
  if (!normalizedId || normalizedId.length > 200) throw new Error("Resend returned an invalid email ID");
  if (message.resendEmailId && message.resendEmailId !== normalizedId) throw new Error("Resend email ID does not match the existing delivery receipt");
  const linked = await linkPendingDeliveryEvents(ctx, message, normalizedId);
  return {
    resendEmailId: normalizedId,
    ...(linked.statuses.length ? { recipientDeliveryStatuses: linked.statuses } : {}),
    ...(linked.messageId ? { messageId: linked.messageId } : {}),
  };
}

export const recordResendDeliveryEvent = mutation({
  args: {
    secret: v.string(),
    webhookEventId: v.string(),
    resendEmailId: v.string(),
    eventType: v.union(
      v.literal("sent"),
      v.literal("delivered"),
      v.literal("delivery_delayed"),
      v.literal("bounced"),
      v.literal("suppressed"),
      v.literal("failed"),
      v.literal("complained"),
    ),
    recipients: v.array(v.string()),
    from: v.string(),
    occurredAt: v.number(),
    messageId: v.optional(v.string()),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    assertInboundSecret(args.secret);
    const webhookEventId = args.webhookEventId.trim();
    const resendEmailId = args.resendEmailId.trim();
    const messageId = args.messageId?.trim();
    if (!webhookEventId || webhookEventId.length > 200 || !resendEmailId || resendEmailId.length > 200 || !Number.isFinite(args.occurredAt) ||
      (messageId !== undefined && (messageId.length > 998 || !/^<[^<>\r\n\s]+@[^<>\r\n\s]+>$/.test(messageId)))) {
      throw new Error("invalid Resend delivery event");
    }
    const eventType = deliveryEventStatus(args.eventType);
    if (!eventType && !(args.eventType === "sent" && messageId)) return { ok: true as const, ignored: "unsupported status" };
    const recipients = [...new Set(args.recipients.map(value => value.trim().toLowerCase()).filter(value => EMAIL_ADDRESS_RE.test(value)))].slice(0, 25);
    const reason = args.reason?.replace(/[\r\n\t]+/g, " ").trim().slice(0, 500) || undefined;
    const existingPending = await ctx.db.query("email_delivery_events")
      .withIndex("by_webhook_event_id", (q) => q.eq("webhookEventId", webhookEventId))
      .first();
    if (existingPending) {
      if (existingPending.resendEmailId !== resendEmailId) throw new Error("Resend event ID was replayed for a different email");
      if (messageId && existingPending.messageId && messageId !== existingPending.messageId) throw new Error("Resend event Message-ID changed on replay");
      if (messageId && !existingPending.messageId) await ctx.db.patch(existingPending._id, { messageId });
      return { ok: true as const, duplicate: true as const, pending: true as const };
    }

    const message = await ctx.db.query("email_messages")
      .withIndex("by_resend_email_id", (q) => q.eq("resendEmailId", resendEmailId))
      .first();
    if (message) {
      if (message.direction !== "out") throw new Error("Resend delivery event matched a non-outbound email");
      const updates = eventType ? recipientDeliveryUpdates({ webhookEventId, eventType, recipients, occurredAt: args.occurredAt, reason }, message.recipient) : [];
      const merged = updates.length
        ? mergeEmailRecipientDeliveryStatuses(message.recipientDeliveryStatuses, updates)
        : message.recipientDeliveryStatuses ?? [];
      if (messageId && message.messageId && message.messageId !== messageId && !isSyntheticDeliveryMessageId(message.messageId)) {
        throw new Error("Resend Message-ID does not match the existing delivery receipt");
      }
      const providerMessageId = messageId && message.messageId !== messageId ? messageId : undefined;
      const statusesUpdated = eventType !== null && JSON.stringify(merged) !== JSON.stringify(message.recipientDeliveryStatuses ?? []);
      const updated = statusesUpdated || !!providerMessageId;
      if (updated) await ctx.db.patch(message._id, {
        ...(statusesUpdated ? { recipientDeliveryStatuses: merged } : {}),
        ...(providerMessageId ? { messageId: providerMessageId } : {}),
      });
      return { ok: true as const, matched: true as const, updated };
    }

    // Buffer only mail from this application's verified domain. The send
    // response can race this webhook before its email ID is saved on the
    // outbox row; unrelated Resend traffic must not become permanent orphans.
    if (!isBusinessSender(args.from)) return { ok: true as const, ignored: "unmatched email" };
    const pendingId = await ctx.db.insert("email_delivery_events", {
      webhookEventId,
      resendEmailId,
      ...(eventType ? { eventType } : {}),
      recipients,
      occurredAt: args.occurredAt,
      ...(messageId ? { messageId } : {}),
      ...(reason ? { reason } : {}),
    });
    await ctx.scheduler.runAfter(UNMATCHED_DELIVERY_EVENT_TTL_MS, internal.emailInbox.expirePendingDeliveryEvent, { pendingId });
    return { ok: true as const, pending: true as const };
  },
});

export const expirePendingDeliveryEvent = internalMutation({
  args: { pendingId: v.id("email_delivery_events") },
  handler: async (ctx, { pendingId }) => {
    const pending = await ctx.db.get(pendingId);
    if (!pending) return { ok: true as const, alreadyLinked: true as const };
    const message = await ctx.db.query("email_messages")
      .withIndex("by_resend_email_id", (q) => q.eq("resendEmailId", pending.resendEmailId))
      .first();
    if (!message || message.direction !== "out") {
      await ctx.db.delete(pendingId);
      return { ok: true as const, expired: true as const };
    }
    const linked = await linkPendingDeliveryEvents(ctx, message, pending.resendEmailId);
    if (linked.statuses.length || linked.messageId) await ctx.db.patch(message._id, {
      ...(linked.statuses.length ? { recipientDeliveryStatuses: linked.statuses } : {}),
      ...(linked.messageId ? { messageId: linked.messageId } : {}),
    });
    return { ok: true as const, reconciled: true as const };
  },
});

async function threadMessages(ctx: any, threadId: any, count = 40) {
  const messages = await ctx.db.query("email_messages")
    .withIndex("by_thread_at", (q: any) => q.eq("threadId", threadId))
    .order("desc")
    .take(count);
  return messages.map((message: any) => ({ ...message, subject: typeof message.subject === "string" ? redactAccountBearerLinks(message.subject) : message.subject, text: typeof message.text === "string" ? redactAccountBearerLinks(message.text) : message.text }));
}

async function latestInboundMessage(ctx: any, thread: any) {
  if (thread.latestInboundMessageId) {
    const latest = await ctx.db.get(thread.latestInboundMessageId);
    if (latest?.threadId === thread._id && latest.direction === "in") return latest;
  }
  return (await threadMessages(ctx, thread._id, 100)).find((message: any) => message.direction === "in") ?? null;
}

function emailSourceOrder(left: Doc<"email_messages">, right: Doc<"email_messages">) {
  return (left.providerReceivedAt ?? left.at) - (right.providerReceivedAt ?? right.at) ||
    left._creationTime - right._creationTime;
}

async function newerAutomaticEmail(ctx: MutationCtx | QueryCtx, thread: Doc<"email_threads">, inbound: Doc<"email_messages">) {
  const canReplace = (candidate: Doc<"email_messages"> | null) => candidate !== null &&
    candidate._id !== inbound._id && candidate.direction === "in" && !candidate.noAutoReply &&
    !candidate.quarantineReason && candidate.state !== "superseded" &&
    candidate.bookingId === inbound.bookingId && candidate.sender === inbound.sender &&
    (!inbound.bookingId || candidate.replyCapabilityVerified === inbound.replyCapabilityVerified) &&
    emailSourceOrder(candidate, inbound) > 0;
  const latest = await latestInboundMessage(ctx, thread);
  if (canReplace(latest)) return true;
  const providerReceivedAt = inbound.providerReceivedAt;
  if (providerReceivedAt !== undefined) {
    const candidates = await ctx.db.query("email_messages")
      .withIndex("by_thread_inbound_source", q => q.eq("threadId", thread._id).eq("direction", "in").gte("providerReceivedAt", providerReceivedAt))
      .order("desc").take(50);
    if (candidates.some(canReplace)) return true;
  }
  if (!latest || latest._id === inbound._id || latest.at < inbound.at) return false;
  const recentTurns = await ctx.db.query("email_messages")
    .withIndex("by_thread_at", q => q.eq("threadId", thread._id).gte("at", inbound.at)).order("desc").take(50);
  return recentTurns.some(canReplace);
}

async function supersedeUnsentReply(ctx: MutationCtx, inbound: Doc<"email_messages">, outbound?: Doc<"email_messages"> | null) {
  if (outbound) await ctx.db.patch(outbound._id, { state: "superseded", leaseUntil: undefined, automaticReplyClaimToken: undefined, error: SUPERSEDED_REPLY_REASON });
  await ctx.db.patch(inbound._id, { state: "superseded", leaseUntil: undefined, error: SUPERSEDED_REPLY_REASON });
}
async function humanReplyBlocksAutomaticReply(ctx: any, thread: any, inbound: any) {
  const messages = await ctx.db.query("email_messages")
    .withIndex("by_thread_at", (q: any) => q.eq("threadId", thread._id))
    .order("desc").take(101);
  const inboundKey = inbound.providerId ?? String(inbound._id);
  if (messages.some((message: any) => message.direction === "out" && message.chatSender === "owner" &&
    ["processing", "sent", "uncertain"].includes(message.state) &&
    (message.replyToProviderId === inboundKey || (!!inbound.messageId && message.inReplyTo === inbound.messageId)))) return true;
  return messages.length > 100 && !messages.some((message: any) => message._id === inbound._id);
}

async function replyAnchor(ctx: any, thread: any) {
  const messages = await threadMessages(ctx, thread._id, 30);
  const latest = messages.find((message: any) => message.direction === "in" || message.state === "sent");
  if (latest?.providerThreadId && latest.messageId) return latest;
  const inbound = await latestInboundMessage(ctx, thread);
  return latest?.direction === "out" && inbound?.providerThreadId && inbound.messageId ? inbound : latest;
}

async function makeReplyDeliveryUncertain(ctx: any, thread: any, outbound: any, error = "The previous email may have reached the renter; check delivery before sending again.") {
  if (outbound.state === "sent") return "sent" as const;
  if (outbound.state !== "uncertain") {
    await ctx.db.patch(outbound._id, { state: "uncertain", leaseUntil: undefined, error: error.slice(0, 500) });
  }
  await ctx.db.patch(thread._id, { updatedAt: Date.now(), lastAt: Date.now() });
  return "uncertain" as const;
}

async function unresolvedReplyDelivery(ctx: any, thread: any, inbound: any, now = Date.now(), persistExpired = false) {
  const [uncertain, processing] = await Promise.all([
    ctx.db.query("email_messages").withIndex("by_thread_state", (q: any) => q.eq("threadId", thread._id).eq("state", "uncertain")).collect(),
    ctx.db.query("email_messages").withIndex("by_thread_state", (q: any) => q.eq("threadId", thread._id).eq("state", "processing")).collect(),
  ]);
  const candidates = [...uncertain, ...processing].filter((message: any) => message.direction === "out");
  for (const message of candidates) {
    const sameInbound = !inbound || inbound.at <= message.at ||
      (message.replyToProviderId != null && message.replyToProviderId === (inbound.providerId ?? String(inbound._id))) ||
      (message.inReplyTo != null && inbound.messageId != null && message.inReplyTo === inbound.messageId);
    if (!sameInbound) continue;
    if (message.state === "uncertain") return "uncertain" as const;
    if ((message.leaseUntil ?? 0) > now) return "sending" as const;
    if (persistExpired) {
      await makeReplyDeliveryUncertain(ctx, thread, message);
    }
    return "uncertain" as const;
  }
  return null;
}

async function existingIdenticalOwnerReply(ctx: any, thread: any, inbound: any, text: string) {
  const recent = await ctx.db.query("email_messages").withIndex("by_thread_at", (q: any) => q.eq("threadId", thread._id)).order("desc").take(101);
  const inboundKey = inbound ? inbound.providerId ?? String(inbound._id) : undefined;
  const match = recent.find((message: any) => message.direction === "out" && message.chatSender === "owner" && message.state === "sent" &&
    message.recipient?.trim().toLowerCase() === thread.email.trim().toLowerCase() && message.text === text &&
    (inbound ? message.replyToProviderId === inboundKey || (!!inbound.messageId && message.inReplyTo === inbound.messageId) : !message.replyToProviderId && !message.inReplyTo));
  if (match) return "sent" as const;
  if (recent.length > 100 && (!inbound || !recent.some((message: any) => message.at < inbound.at))) return "busy" as const;
  return null;
}

async function generalThreadForReplyHeaders(ctx: any, email: string, inReplyTo?: string, references: string[] = []) {
  const candidates = [...new Set([inReplyTo, ...references.slice().reverse()].map((value) => value?.trim()).filter((value): value is string => !!value && value.length <= 500))];
  let matchedThread: any = null;
  for (const messageId of candidates) {
    const matches = await ctx.db.query("email_messages")
      .withIndex("by_message_id", (q: any) => q.eq("messageId", messageId))
      .take(2);
    if (!matches.length) continue;
    if (matches.length !== 1) return { thread: null, conflict: true };
    const outbound = matches[0];
    if (outbound.direction === "in") continue;
    if (outbound.state !== "sent" || outbound.recipient?.trim().toLowerCase() !== email) return { thread: null, conflict: false };
    const thread = await ctx.db.get(outbound.threadId);
    if (!thread || thread.quarantineReason || thread.email.trim().toLowerCase() !== email || thread.accountId || thread.bookingId) return { thread: null, conflict: false };
    if (matchedThread && matchedThread._id !== thread._id) return { thread: null, conflict: true };
    matchedThread = thread;
  }
  return { thread: matchedThread, conflict: false };
}

/** Mirror the accepted verification notice without storing its private sign-in link. */
export const recordVerificationNotice=internalMutation({args:{deliveryId:v.id("rental_email_deliveries"),subject:v.string(),messageId:v.optional(v.string()),transport:v.optional(v.union(v.literal("gmail"),v.literal("resend")))},handler:async(ctx,a)=>{
 const delivery=await ctx.db.get(a.deliveryId);
 if(!delivery||delivery.state!=="sent"||!["paid_verification","verification_reminder"].includes(delivery.kind)||!delivery.recipientEmail)return false;
 const central=await ctx.db.query("email_messages").withIndex("by_provider",q=>q.eq("providerId",`rental-email:${delivery._id}`)).first();
 if(central)return true;
 const providerId=`rental-notice:${delivery._id}`;
 if(await ctx.db.query("email_messages").withIndex("by_provider",q=>q.eq("providerId",providerId)).first())return true;
 const email=delivery.recipientEmail.trim().toLowerCase(),subject=a.subject.trim().slice(0,500);
 if(!email||!subject)return false;
 const booking=await ctx.db.get(delivery.bookingId),account=booking?.accountId?await ctx.db.get(booking.accountId):null;
 const verifiedAccount=account&&belongsToRentalAccount(booking,account)&&account.blockedAt==null&&hasVerifiedRentalEmail(account)&&account.email.trim().toLowerCase()===email?account:null;
 const now=Date.now(),sentAt=delivery.sentAt??now,text="Payment was received. The renter was sent a private link to complete identity verification; approval is required before handover.";
 const recent=await ctx.db.query("email_threads").withIndex("by_email_updated",q=>q.eq("email",email)).order("desc").take(20);
 const matches=recent.filter(t=>subjectKey(t.subject)===subjectKey(subject)&&now-t.updatedAt<30*86_400_000&&
  !t.quarantineReason&&t.bookingId===delivery.bookingId&&
  (!t.accountId||(verifiedAccount&&t.accountId===verifiedAccount._id&&t.verifiedRenterEmail?.trim().toLowerCase()===email)));
 let thread=matches.length===1?matches[0]:null;
 if(!thread){
  const id=await ctx.db.insert("email_threads",{email,bookingId:delivery.bookingId,subject,replyKey:makeReplyKey(),...(verifiedAccount?{accountId:verifiedAccount._id,verifiedRenterEmail:email}:{}),status:"open",createdAt:now,updatedAt:now,lastAt:sentAt,lastDirection:"out",lastText:text,unreadOwner:0});
  thread=(await ctx.db.get(id))!;
 }else if(sentAt>thread.lastAt)await ctx.db.patch(thread._id,{updatedAt:now,lastAt:sentAt,lastDirection:"out",lastText:text});
 const from=OWNER_EMAIL;
 const messageId=delivery.providerRfcMessageId??a.messageId;
 await ctx.db.insert("email_messages",{threadId:thread._id,direction:"out",sender:from,recipient:email,subject,text,at:sentAt,providerId,...(messageId?{messageId}:{}),...(a.transport?{transport:a.transport}:{}),state:"sent",humanRequested:false});
 if(verifiedAccount&&(!thread.accountId||thread.accountId===verifiedAccount._id)){
  if(!thread.accountId)await ctx.db.patch(thread._id,{accountId:verifiedAccount._id,verifiedRenterEmail:email});
  await ctx.scheduler.runAfter(0,internal.emailInbox.copyVerifiedHistory,{accountId:verifiedAccount._id,threadId:thread._id,cursor:null});
 }
 return true;
}});


export const ingest = mutation({
  args: {
    secret: v.string(),
    gmailLease: gmailLeaseValidator,
    providerId: v.string(),
    providerReceivedAt: v.optional(v.number()),
    providerThreadId: v.optional(v.string()),
    noAutoReply: v.optional(v.boolean()),
    messageId: v.optional(v.string()),
    inReplyTo: v.optional(v.string()),
    references: v.array(v.string()),
    replyThreadId: v.optional(v.id("email_threads")),
    replyCapabilityKey: v.optional(v.string()),
    quarantineReason: v.optional(v.string()),
    priorMessage: v.optional(v.object({
      providerId: v.string(),
      subject: v.string(),
      text: v.string(),
      at: v.number(),
    })),
    disableHeaderThreading: v.optional(v.boolean()),
    from: v.string(),
    name: v.optional(v.string()),
    to: v.string(),
    subject: v.string(),
    text: v.string(),
  },
  handler: async (ctx, args) => {
    args={...args,subject:redactAccountBearerLinks(args.subject),text:redactAccountBearerLinks(args.text),...(args.priorMessage?{priorMessage:{...args.priorMessage,subject:redactAccountBearerLinks(args.priorMessage.subject),text:redactAccountBearerLinks(args.priorMessage.text)}}:{})};
    assertInboundSecret(args.secret);
    const email = args.from.trim().toLowerCase();
    const providerId = args.providerId.trim();
    await assertCurrentGmailLease(ctx, providerId, args.gmailLease);
    const body = args.text.trim().slice(0, 12_000);
    if (!providerId || !email.includes("@") || !body) throw new Error("invalid inbound email");

    const duplicate = await ctx.db.query("email_messages")
      .withIndex("by_provider", (q) => q.eq("providerId", providerId))
      .first();
    if (duplicate) {
      const thread = await ctx.db.get(duplicate.threadId);
      if (providerId.startsWith("gmail:") && duplicate.direction === "in" && duplicate.noAutoReply === undefined &&
        (duplicate.state === "received" || duplicate.state === "failed" || duplicate.state === "processing" && (duplicate.leaseUntil ?? 0) <= Date.now())) {
        await ctx.db.patch(duplicate._id, { noAutoReply: true, state: "handoff", leaseUntil: undefined, error: "An older Gmail message needs review before replying." });
        await queueOwnerNotification(ctx, { eventKey: `gmail-legacy-review:${duplicate._id}`, kind: "email_failure", emailThreadId: duplicate.threadId, title: "Email needs review", body: "An older email could be a historical import. Check it before replying; no automatic reply was sent by this retry." });
      }
      const duplicateBookingId = duplicate.bookingId ?? thread?.bookingId;
      return {
        ok: true,
        duplicate: true,
        quarantined: !!duplicate.quarantineReason,
        threadId: duplicate.threadId,
        inboundId: duplicate._id,
        accountId: thread?.verifiedRenterEmail ? thread.accountId ?? null : null,
        blocked: false,
        history: await historyFor(ctx, thread, duplicateBookingId, duplicate.replyCapabilityVerified === true),
      };
    }

    const referencesInMessage = bookingReferences(args.subject, body);
    const hasBookingReference = referencesInMessage.length > 0;
    let account: any = null;
    let messageBookingId: any = null;
    let thread: any = null;
    let privateReplyThread = false;
    let rejectedReplyThreadId: any = null;
    let quarantineReason = args.quarantineReason;
    if (args.replyThreadId && !args.quarantineReason) {
      const replyThread = await ctx.db.get(args.replyThreadId);
      if (!replyThread || replyThread.email.trim().toLowerCase() !== email) {
        throw new Error("email reply address does not match the sender");
      }
      const capabilityKey = args.replyCapabilityKey?.trim().toLowerCase() ?? "";
      if (!/^[a-f0-9]{24}$/.test(capabilityKey) || capabilityKey !== replyThread.replyKey) {
        rejectedReplyThreadId = replyThread._id;
      } else {
        const verifiedAccount = await verifiedAccountForEmail(ctx, email);
        if (threadOwnershipMatches(replyThread, verifiedAccount, email)) account = verifiedAccount;
        const matchedBooking = referencesInMessage.length === 1
          ? await ownedBookingForReference(ctx, account, referencesInMessage[0])
          : null;
        const inferredBooking = hasBookingReference || !replyThread.bookingId
          ? null
          : await verifiedThreadBooking(ctx, replyThread, account);
        messageBookingId = matchedBooking?._id ?? inferredBooking?._id ?? null;
      }
      const capabilityMatchesReference = hasBookingReference && referencesInMessage.length === 1 && replyThread.bookingId &&
        String(replyThread.bookingId).slice(-8).toUpperCase() === referencesInMessage[0];
      if (rejectedReplyThreadId == null && threadOwnershipMatches(replyThread, account, email) &&
        (threadBookingMatches(replyThread, messageBookingId, hasBookingReference, true) || capabilityMatchesReference)) {
        thread = replyThread;
        privateReplyThread = true;
      } else if (rejectedReplyThreadId == null) {
        rejectedReplyThreadId = replyThread._id;
      }
    }
    if (thread && !hasBookingReference && privateReplyThread) {
      const inheritedBooking = await verifiedThreadBooking(ctx, thread, account);
      messageBookingId = inheritedBooking?._id ?? null;
    }
    if (rejectedReplyThreadId != null) quarantineReason = "Reply address did not match this rental";
    if (!thread && !quarantineReason && args.disableHeaderThreading && args.priorMessage) {
      const prior = await ctx.db.query("email_messages").withIndex("by_provider", q => q.eq("providerId", args.priorMessage!.providerId)).take(2);
      if (prior.length) {
        const priorThread = prior.length === 1 ? await ctx.db.get(prior[0].threadId) : null;
        if (prior.length !== 1 || prior[0].direction !== "out" || prior[0].recipient?.trim().toLowerCase() !== email ||
          !priorThread || priorThread.quarantineReason || priorThread.accountId || priorThread.bookingId || priorThread.email.trim().toLowerCase() !== email) {
          quarantineReason = "Previous follow-up could not be safely matched";
        } else thread = priorThread;
      }
    }
    if (!thread && !args.replyThreadId && !quarantineReason && !args.disableHeaderThreading) {
      const headerMatch = await generalThreadForReplyHeaders(ctx, email, args.inReplyTo, args.references);
      thread = headerMatch.thread;
      if (headerMatch.conflict) quarantineReason = "Email references multiple conversations";
    }

    const now = Date.now();
    if (!thread) {
      const threadId = await ctx.db.insert("email_threads", {
        email,
        name: args.name?.trim() || account?.name || undefined,
        subject: args.subject.trim().slice(0, 500) || "Customer email",
        ...(quarantineReason ? { quarantineReason: quarantineReason.slice(0, 200) } : { replyKey: makeReplyKey() }),
        ...(privateReplyThread && account ? { accountId: account._id, verifiedRenterEmail: email } : {}),
        ...(messageBookingId ? { bookingId: messageBookingId } : {}),
        status: quarantineReason ? "human_requested" : "open",
        createdAt: now,
        updatedAt: now,
        lastAt: now,
        lastDirection: "in",
        lastText: body.slice(0, 280),
        unreadOwner: 1,
      });
      thread = await ctx.db.get(threadId);
    } else {
      await ctx.db.patch(thread._id, {
        ...(privateReplyThread && account ? { accountId: account._id, verifiedRenterEmail: email } : {}),
        ...(messageBookingId && !thread.bookingId ? { bookingId: messageBookingId } : {}),
        replyKey: thread.replyKey ?? makeReplyKey(),
        ...(args.name?.trim() && !thread.name ? { name: args.name.trim() } : {}),
        updatedAt: now,
        lastAt: now,
        lastDirection: "in",
        lastText: body.slice(0, 280),
        unreadOwner: (thread.unreadOwner ?? 0) + 1,
        status: thread.status === "closed" ? "open" : thread.status,
      });
      thread = await ctx.db.get(thread._id);
    }

    if (args.priorMessage && !quarantineReason) {
      const prior = await ctx.db.query("email_messages")
        .withIndex("by_provider", (q) => q.eq("providerId", args.priorMessage!.providerId))
        .first();
      if (!prior) {
        await ctx.db.insert("email_messages", {
          threadId: thread._id,
          direction: "out",
          chatSender: "bot",
          sender: OWNER_EMAIL,
          recipient: email,
          subject: args.priorMessage.subject.trim().slice(0, 500) || thread.subject,
          text: args.priorMessage.text.trim().slice(0, 12_000),
          at: Math.min(Math.max(0, args.priorMessage.at), now - 1),
          providerId: args.priorMessage.providerId,
          state: "sent",
          humanRequested: false,
        });
      }
    }

    const inboundId = await ctx.db.insert("email_messages", {
      threadId: thread._id,
      direction: "in",
      sender: email,
      recipient: args.to.trim().toLowerCase(),
      subject: args.subject.trim().slice(0, 500) || thread.subject,
      text: body,
      at: now,
      providerId,
      ...(args.gmailLease && Number.isSafeInteger(args.providerReceivedAt) && args.providerReceivedAt! > 0 && args.providerReceivedAt! <= now
        ? { providerReceivedAt: args.providerReceivedAt } : {}),
      ...(providerId.startsWith("gmail:") || args.noAutoReply ? { noAutoReply: !!(args.noAutoReply || args.gmailLease?.historical) } : {}),
      ...(providerId.startsWith("gmail:") && args.providerThreadId && /^[A-Za-z0-9_-]{1,255}$/.test(args.providerThreadId) ? { providerThreadId: args.providerThreadId } : {}),
      messageId: args.messageId?.trim() || undefined,
      inReplyTo: args.inReplyTo?.trim() || undefined,
      references: args.references.slice(-20),
      ...(privateReplyThread ? { replyCapabilityVerified: true } : {}),
      ...(messageBookingId ? { bookingId: messageBookingId } : {}),
      ...(quarantineReason ? { quarantineReason: quarantineReason.slice(0, 200) } : {}),
      state: quarantineReason ? "handoff" : "received",
      humanRequested: !!quarantineReason,
    });
    await ctx.db.patch(thread._id, { lastInboundMessageId: inboundId, latestInboundMessageId: inboundId });

    if (privateReplyThread && account && account.blockedAt == null) {
      const profileMessageId = await postRentalMessage(ctx, {
        accountId: account._id,
        ...(messageBookingId ? { bookingId: messageBookingId } : {}),
        sender: "renter",
        text: body,
        meta: { channel: "email", emailThreadId: String(thread._id), emailMessageId: String(inboundId) },
        ownerAlertSource: "email_inbox",
      });
      await ctx.db.patch(inboundId, { profileMessageId });
      await queueOwnerNotification(ctx, {
        eventKey: inboundOwnerEventKey(inboundId), emailThreadId: thread._id, accountId: account._id,
        ...(messageBookingId ? { bookingId: messageBookingId } : {}), ...inboundOwnerNotices.received,
      });
    }

    return {
      ok: true,
      duplicate: false,
      quarantined: !!quarantineReason,
      threadId: thread._id,
      inboundId,
      accountId: privateReplyThread ? account?._id ?? null : null,
      bookingId: privateReplyThread ? messageBookingId : null,
      blocked: account?.blockedAt != null,
      history: await historyFor(ctx, thread, messageBookingId, privateReplyThread),
    };
  },
});

export const claimInbound = mutation({
  args: { secret: v.string(), inboundId: v.id("email_messages"), humanRequested: v.boolean(), gmailLease: gmailLeaseValidator },
  handler: async (ctx, { secret, inboundId, humanRequested, gmailLease }) => {
    assertInboundSecret(secret);
    const message = await ctx.db.get(inboundId);
    if (!message || message.direction !== "in") throw new Error("inbound message not found");
    await assertCurrentGmailLease(ctx, message.providerId, gmailLease);
    if (message.noAutoReply || message.quarantineReason || ["replied", "handoff", "uncertain", "superseded"].includes(message.state)) return { state: "done" as const };
    const now = Date.now();
    if (message.state === "processing" && (message.leaseUntil ?? 0) > now) return { state: "busy" as const };
    const thread = await ctx.db.get(message.threadId);
    if (!thread) throw new Error("email thread not found");
    if (thread.quarantineReason) return { state: "done" as const };
    if (thread.status === "human_requested") {
      await ctx.db.patch(inboundId, { state: "handoff", leaseUntil: undefined, error: undefined, humanRequested: true });
      await markEmailHumanRequested(ctx, thread, message, inboundId, now);
      return { state: "human_waiting" as const };
    }
    if (!["received", "processing", "failed"].includes(message.state)) throw new Error("inbound message cannot be claimed");
    if (message.state === "received" && !humanRequested && await newerAutomaticEmail(ctx, thread, message)) {
      await supersedeUnsentReply(ctx, message);
      return { state: "superseded" as const };
    }
    await ctx.db.patch(inboundId, { state: "processing", leaseUntil: now + LEASE_MS, error: undefined, humanRequested });
    const claimed = await ctx.db.get(inboundId);
    if (!claimed || claimed.state !== "processing" || (claimed.leaseUntil ?? 0) <= now) throw new Error("inbound message claim expired");
    const rentalContext = await rentalContextForClaim(ctx, claimed, thread, now);
    await ctx.db.patch(inboundId, { automaticReplyContextEvidence: emailRentalContextEvidence(rentalContext) });
    const history = await historyFor(ctx, thread, claimed.bookingId, !!rentalContext?.booking?.handoverDetails, claimed);
    const equipmentTarget = existingRentalEquipmentTarget(history);
    const equipmentBooking = equipmentTarget && rentalContext?.booking &&
      selectGafferCancellationBooking([rentalContext.booking], equipmentTarget) ? rentalContext.booking : null;
    return {
      state: "claimed" as const,
      threadId: message.threadId,
      inboundId,
      history,
      email: thread.email,
      rentalContext,
      ...(equipmentTarget ? { equipmentAddition: equipmentBooking
        ? { bookingId: equipmentBooking._id, reviewAvailable: equipmentBooking.equipmentAdditionReviewAvailable }
        : { bookingId: null, reviewAvailable: false } } : {}),
    };
  },
});

async function rentalContextForClaim(ctx: any, message: any, thread: any, now: number) {
  if (
    message.state !== "processing" || (message.leaseUntil ?? 0) <= now ||
    message.threadId !== thread._id || message.replyCapabilityVerified !== true || !message.bookingId || thread.bookingId !== message.bookingId
  ) return null;
  const email = typeof message.sender === "string" ? message.sender.trim().toLowerCase() : "";
  if (!EMAIL_ADDRESS_RE.test(email) || thread.email?.trim().toLowerCase() !== email) return null;

  const account = await verifiedAccountForEmail(ctx, email);
  if (
    !account || account.blockedAt != null || thread.accountId !== account._id ||
    thread.verifiedRenterEmail?.trim().toLowerCase() !== email
  ) return null;
  const booking = await ctx.db.get(message.bookingId);
  if (!await rentalOwnedByAccount(ctx, booking, account) || !Array.isArray(booking.lineItems) || !booking.lineItems.length) return null;

  const extension = await gafferPendingExtension(ctx, booking._id, account._id);
  if (extension?.ambiguous) return null;
  const pendingLateOffer = extension?.adminLateTerms ? {
    awaitingRenterAcceptance: extension.status === "pending" && !extension.adminLateAcceptedAt && Number.isSafeInteger(extension.expiresAt) && extension.expiresAt > now,
    accepted: !!extension.adminLateAcceptedAt,
  } : null;

  const savedMoney = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
  const lineItemsComplete = gafferBookingLineItemsHaveOrderedDates(booking.lineItems, 100);
  const validLines = booking.lineItems.slice(0, 100).filter(gafferBookingLineItemHasOrderedDates);
  const listingIds = gafferBookedKitQuestion(message.text)
    ? [...new Set<Id<"listings">>(validLines.map((line: any) => line.listingId).filter(Boolean))].slice(0, 12)
    : [];
  const listingRows = listingIds.length
    ? await createPublicListingCopy(ctx)((await Promise.all(listingIds.map(id => ctx.db.get(id))))
      .filter((listing): listing is Doc<"listings"> => !!listing && publicListingVisible(listing)))
    : [];
  const currentListings = new Map(listingRows.flatMap(listing => {
    if (!/^[a-z0-9][a-z0-9-]{0,199}$/i.test(listing.slug)) return [];
    const contents = contentsFor(listing);
    const included = contents.inventoryFacts?.reviewRequired === true ? [] : contents.includes
      .map(item => item.replace(/\s+/g, " ").trim())
      .filter(item => item.length <= 180 && !/[\[\]<>]|https?:\/\//i.test(item))
      .slice(0, 8);
    return [[listing._id, { slug: listing.slug as string, included }] as const];
  }));
  const lineItems = validLines.flatMap((line: any) => {
    const title = line.title.replace(/[\r\n\u0000-\u001f]+/g, " ").trim().slice(0, 200);
    if (!title) return [];
    const currentListing = currentListings.get(line.listingId);
    return [{
      title,
      ...(currentListing ? { currentListing } : {}),
      qty: Number.isSafeInteger(line.qty) && line.qty > 0 ? line.qty : null,
      start: line.start,
      end: line.end,
      lineTotal: savedMoney(line.lineTotal),
      pickupTime: line.pickupTime === undefined ? (typeof booking.pickupTime === "string" ? booking.pickupTime.slice(0, 16) : null) : typeof line.pickupTime === "string" ? line.pickupTime.slice(0, 16) : null,
      returnTime: line.returnTime === undefined ? (typeof booking.returnTime === "string" ? booking.returnTime.slice(0, 16) : null) : typeof line.returnTime === "string" ? line.returnTime.slice(0, 16) : null,
    }];
  });
  if (!lineItems.length) return null;

  const verificationExpiresAt = verificationValidUntil(booking);
  const sourceAllowed=await rentalVerificationSourceAllowed(ctx,booking);
  const handoverReady = sourceAllowed && renterHandoverDetailsReady(booking);
  const pickupAddress = booking.fulfilment === "delivery"
    ? (typeof booking.address === "string" ? booking.address.replace(/[\r\n\u0000-\u001f]+/g, " ").trim().slice(0, 500) : null)
    : TRAFALGAR_PICKUP_ADDRESS;
  const handoverDetails = handoverReady ? {
    phone: LEO_SUPPORT_PHONE,
    pickupAddress,
    returnAddress: returnHandoverAddress(booking.fulfilment, booking.deliveryLegs, pickupAddress, TRAFALGAR_PICKUP_ADDRESS),
    pickupInstructions: booking.fulfilment === "pickup" || booking.deliveryLegs === "one_way"
      ? TRAFALGAR_PICKUP_INSTRUCTIONS
      : null,
    fulfilment: booking.fulfilment,
  } : undefined;

  return {
    customerName: typeof account.name === "string" ? account.name.trim().slice(0, 120) : undefined,
    booking: {
      _id: booking._id,
      at: typeof booking.at === "number" ? booking.at : booking._creationTime,
      status: booking.status,
      stockReviewPending: paidCheckoutStockReviewPending(booking),
      idVerifyStatus: booking.idVerifyStatus ?? "required",
      idVerifiedAt: booking.idVerifiedAt ?? null,
      diditConfirmedUndatedApproval: booking.diditConfirmedUndatedApproval === true,
      idVerificationSource: booking.idVerificationSource ?? null,
      verificationApprovalProven: sourceAllowed && bookingVerificationProvenance(booking) !== null,
      verificationProvider: booking.verificationProvider ?? null,
      diditProviderPendingRevision: booking.diditProviderPendingRevision ?? (sourceAllowed ? null : 0),
      verificationExpiresAt,
      verificationExpiredForRental: bookingVerificationExpired(booking),
      verificationPickupIssue: ["confirmed", "pending_verification"].includes(booking.status) && booking.idVerifyStatus === "verified"
        ? verificationExpired(booking) ? "expires" : verificationPickupIssue(booking)
        : null,
      verificationLateApprovalBlocked: booking.verificationLateBlockedProviderStatus === "Approved" && !!booking.verificationLateBlockedAt,
      verificationChecks: sourceAllowed && booking.diditProviderPendingRevision == null ? booking.verificationChecks ?? null : null,
      lineItems,
      lineItemsComplete,
      equipmentAdditionReviewAvailable: booking.siteOnly === true && account.emailVerificationRequired !== true &&
        handoverReady && !hasBlockingRentalOperation(booking),
      total: savedMoney(booking.total),
      depositAmount: savedMoney(booking.depositAmount),
      subtotal: savedMoney(booking.subtotal),
      discount: savedMoney(booking.discount),
      creditApplied: savedMoney(booking.creditApplied),
      membershipCreditApplied: savedMoney(booking.membershipCreditApplied),
      fulfilment: booking.fulfilment === "pickup" || booking.fulfilment === "delivery" ? booking.fulfilment : null,
      deliveryLegs: booking.fulfilment === "delivery" && (booking.deliveryLegs === "one_way" || booking.deliveryLegs === "round_trip") ? booking.deliveryLegs : null,
      deliveryFee: typeof booking.deliveryFee === "number" && Number.isFinite(booking.deliveryFee) && booking.deliveryFee >= 0 ? booking.deliveryFee : null,
      pickupTime: typeof booking.pickupTime === "string" ? booking.pickupTime.slice(0, 16) : undefined,
      returnTime: typeof booking.returnTime === "string" ? booking.returnTime.slice(0, 16) : undefined,
      cancellation: gafferCancellationFacts(booking, now),
      pendingLateOffer,
      paidConfirmedAt: Number.isSafeInteger(booking.paidConfirmedAt) && booking.paidConfirmedAt > 0 ? booking.paidConfirmedAt : null,
      ...(handoverDetails ? { handoverDetails } : {}),
    },
  };
}

function emailRentalContextEvidence(context: any) {
  const booking = context?.booking;
  if (!booking) return "null";
  const { assessedAt: _assessedAt, ...cancellation } = booking.cancellation ?? {};
  return JSON.stringify({ customerName:context.customerName ?? null, booking:{ ...booking, cancellation } });
}

const inboundOwnerNotices = {
  received: { kind: "renter_message", title: "New customer email", body: "Open the email conversation in Messages." },
  replied: { kind: "email_sent", title: "Gaffer replied to a customer", body: "Read the email conversation in Messages." },
  resolved: { kind: "email_sent", title: "Gaffer resolved a customer email", body: "Read the question and reply in Messages." },
  handoff: { kind: "human_request", title: "Customer email needs your reply", body: "Read and reply to the customer in Messages." },
  failed: { kind: "email_failure", title: "Gaffer’s email reply failed", body: "Check the conversation in Messages." },
  uncertain: { kind: "email_failure", title: "Check Gaffer’s email reply", body: "Check Sent before replying again." },
} as const;

const inboundOwnerEventKey = (inboundId: Id<"email_messages">) => `email-inbound:${inboundId}`;

async function updateInboundOwnerAlert(ctx: MutationCtx, inbound: Doc<"email_messages">, outcome: Exclude<keyof typeof inboundOwnerNotices, "received">) {
  const eventKey = inboundOwnerEventKey(inbound._id);
  const findEvent = (key: string) => ctx.db.query("admin_notifications").withIndex("by_event", q => q.eq("eventKey", key)).first();
  const [canonical, previousHandoff, previousMirror] = await Promise.all([
    findEvent(eventKey),
    findEvent(`email-human-request:${inbound._id}`),
    inbound.profileMessageId ? findEvent(`renter-message:${inbound.profileMessageId}`) : null,
  ]);
  const existing = canonical ?? previousHandoff ?? previousMirror;
  if (previousMirror && previousMirror._id !== existing?._id && !previousMirror.read) {
    await ctx.db.patch(previousMirror._id, { read: true });
  }
  const copy = inboundOwnerNotices[outcome];
  const actionable = outcome === "handoff" || outcome === "failed" || outcome === "uncertain";
  if (!existing) {
    if (actionable) await queueOwnerNotification(ctx, { eventKey, emailThreadId: inbound.threadId, ...copy });
    return;
  }
  if (existing.kind === "human_request" && outcome !== "handoff") return;
  const becameActionable = actionable && existing.kind !== copy.kind;
  await ctx.db.patch(existing._id, { ...copy, emailThreadId: inbound.threadId, ...(becameActionable ? { read: false } : {}) });
  if (becameActionable) await queueOwnerDeviceDeliveries(ctx, existing._id, copy.kind, true);
}

async function markEmailHumanRequested(ctx: any, thread: any, message: any, inboundId: any, now: number) {
  await ctx.db.patch(inboundId, { humanRequested: true });
  if (thread.humanNotifiedMessageId === inboundId) return;
  if (thread.status === "human_requested" && thread.humanNotifiedMessageId && thread.latestInboundMessageId !== inboundId) return;
  await ctx.db.patch(thread._id, {
    status: "human_requested",
    humanNotifiedAt: now,
    humanNotifiedMessageId: inboundId,
  });
  await updateInboundOwnerAlert(ctx, message, "handoff");
  await ctx.scheduler.runAfter(0, internal.notify.emailHumanRequestAlert, {
    email: thread.email,
    subject: thread.subject,
    body: redactAccountBearerLinks(message.text).slice(0, 3000),
    inboundId,
    attempt: 1,
  });
}

/** Apply Gaffer's semantic handoff signal after its reply has been generated. */
export const markHumanRequested = mutation({
  args: { secret: v.string(), inboundId: v.id("email_messages"), gmailLease: gmailLeaseValidator },
  handler: async (ctx, { secret, inboundId, gmailLease }) => {
    assertInboundSecret(secret);
    const message = await ctx.db.get(inboundId);
    if (!message || message.direction !== "in") throw new Error("inbound message not found");
    await assertCurrentGmailLease(ctx, message.providerId, gmailLease);
    if (message.state === "superseded") return { ok: true, duplicate: true, superseded: true };
    if (message.state !== "processing" && message.state !== "handoff" && message.state !== "replied") {
      throw new Error("inbound message is not claimed for processing");
    }
    const thread = await ctx.db.get(message.threadId);
    if (!thread) throw new Error("email thread not found");
    const now = Date.now();
    const duplicate = thread.humanNotifiedMessageId === inboundId;
    if (!duplicate && message.state === "processing" && !message.humanRequested && await newerAutomaticEmail(ctx, thread, message)) {
      return { ok: true, duplicate: false, superseded: true };
    }
    await markEmailHumanRequested(ctx, thread, message, inboundId, now);
    return { ok: true, duplicate };
  },
});

export const resolveReplyKey = mutation({
  args: { secret: v.string(), replyKey: v.string(), email: v.string() },
  handler: async (ctx, { secret, replyKey, email }) => {
    assertInboundSecret(secret);
    const threads = await ctx.db.query("email_threads")
      .withIndex("by_reply_key", (q) => q.eq("replyKey", replyKey))
      .take(2);
    const thread = threads.length === 1 ? threads[0] : null;
    if (!thread || thread.quarantineReason || thread.email.trim().toLowerCase() !== email.trim().toLowerCase()) {
      return { ok: false as const, conflict: threads.length > 0 };
    }
    const followUps = await ctx.db.query("gaffer_follow_ups").withIndex("by_replyKey", q => q.eq("replyKey", replyKey)).take(21);
    const outbound = followUps.filter(row => row.direction === "out");
    if (followUps.length > 20 || outbound.length > 1 || outbound.some(row => row.email.trim().toLowerCase() !== thread.email.trim().toLowerCase())) return { ok: false as const, conflict: true };
    if (outbound.length) {
      const linked = await ctx.db.query("email_messages").withIndex("by_provider", q => q.eq("providerId", `out:gaffer-follow-up:${replyKey}`)).take(2);
      if (linked.length !== 1 || linked[0].threadId !== thread._id || linked[0].recipient?.trim().toLowerCase() !== thread.email.trim().toLowerCase()) return { ok: false as const, conflict: true };
    }
    return { ok: true as const, threadId: thread._id };
  },
});

export const failInbound = mutation({
  args: { secret: v.string(), inboundId: v.id("email_messages"), error: v.string(), gmailLease: gmailLeaseValidator },
  handler: async (ctx, { secret, inboundId, error, gmailLease }) => {
    assertInboundSecret(secret);
    const message = await ctx.db.get(inboundId);
    if (!message || message.direction !== "in") return { ok: false };
    await assertCurrentGmailLease(ctx, message.providerId, gmailLease);
    if (["replied", "handoff", "uncertain", "superseded"].includes(message.state)) return { ok: true };
    await ctx.db.patch(inboundId, { state: "failed", leaseUntil: undefined, error: error.slice(0, 500) });
    if (!message.noAutoReply && !message.quarantineReason) await updateInboundOwnerAlert(ctx, message, "failed");
    return { ok: true };
  },
});

export const scheduleHumanRequestAlertRetry = internalMutation({
  args: { email: v.string(), subject: v.string(), body: v.string(), inboundId: v.id("email_messages"), failedAttempt: v.number() },
  handler: async (ctx, args) => {
    if (!Number.isInteger(args.failedAttempt) || args.failedAttempt < 1 || args.failedAttempt >= 3) throw new Error("human alert retry limit reached");
    const nextAttempt = args.failedAttempt + 1;
    await ctx.scheduler.runAfter(HUMAN_ALERT_RETRY_DELAYS_MS[args.failedAttempt - 1], internal.notify.emailHumanRequestAlert, {
      email: args.email,
      subject: args.subject,
      body: args.body,
      inboundId: args.inboundId,
      attempt: nextAttempt,
    });
    return { scheduled: true, attempt: nextAttempt };
  },
});

export const claimAutomaticReply = internalMutation({
  args: { threadId: v.id("email_threads"), inboundId: v.id("email_messages"), text: v.string(), humanRequested: v.boolean(), gmailLease: gmailLeaseValidator },
  handler: async (ctx, args) => {
    const thread = await ctx.db.get(args.threadId);
    const inbound = await ctx.db.get(args.inboundId);
    if (!thread || !inbound || inbound.threadId !== args.threadId || inbound.direction !== "in") throw new Error("email reply context not found");
    await assertCurrentGmailLease(ctx, inbound.providerId, args.gmailLease);
    const bookingId = await verifiedEmailBookingId(ctx, thread, inbound.bookingId);
    const deliveryKey = `email-auto:${inbound.providerId ?? inbound._id}`;
    const outboxKey = `out:${deliveryKey}`;
    const existing = await ctx.db.query("email_messages")
      .withIndex("by_provider", (q) => q.eq("providerId", outboxKey))
      .first();
    const now = Date.now();
    if (existing?.state === "sent") return { state: "sent" as const };
    if (inbound.state === "superseded" || existing?.state === "superseded") return { state: "superseded" as const };
    if (existing?.state === "uncertain") {
      await ctx.db.patch(args.inboundId, { state: "uncertain", leaseUntil: undefined, error: "The automatic email reply may have reached the renter; delivery must be checked before retrying." });
      await updateInboundOwnerAlert(ctx, inbound, "uncertain");
      return { state: "uncertain" as const };
    }
    if (existing?.state === "processing" && (existing.leaseUntil ?? 0) > now) return { state: "busy" as const };
    if (existing?.state === "processing" || (existing && existing.state !== "failed") || (existing?.state === "failed" && !emailReplyFailureIsRetryable(existing))) {
      await makeReplyDeliveryUncertain(ctx, thread, existing);
      await ctx.db.patch(args.inboundId, { state: "uncertain", leaseUntil: undefined, error: "The automatic email reply may have reached the renter; delivery must be checked before retrying." });
      await updateInboundOwnerAlert(ctx, inbound, "uncertain");
      return { state: "uncertain" as const };
    }
    if (!inbound.humanRequested && await newerAutomaticEmail(ctx, thread, inbound)) {
      await supersedeUnsentReply(ctx, inbound, existing);
      return { state: "superseded" as const };
    }
    if (thread.status === "human_requested" && (thread.humanNotifiedMessageId !== inbound._id || !args.humanRequested)) {
      throw new Error("The conversation was handed to the team while the automatic reply was being prepared.");
    }
    if (await humanReplyBlocksAutomaticReply(ctx, thread, inbound)) {
      throw new Error("The team has already replied or is replying to this email.");
    }
    const contextEvidence = emailRentalContextEvidence(await rentalContextForClaim(ctx, inbound, thread, now));
    const unbound = !thread.bookingId && !inbound.bookingId && contextEvidence === "null";
    if ((inbound.automaticReplyContextEvidence ?? (unbound ? "null" : undefined)) !== contextEvidence || (existing && (existing.automaticReplyContextEvidence ?? (unbound ? "null" : undefined)) !== contextEvidence)) {
      if (!existing && inbound.state === "processing" && !inbound.humanRequested && !args.humanRequested && thread.status !== "human_requested" && (inbound.automaticReplyRegenerations ?? 0) < 2) {
        await ctx.db.patch(inbound._id, { state: "failed", leaseUntil: undefined, automaticReplyRegenerations: (inbound.automaticReplyRegenerations ?? 0) + 1, error: "Rental information changed; regenerate the reply from current facts." });
        return { state: "regenerate" as const };
      }
      throw new Error("Rental information changed while preparing the automatic reply. Review or retry with current information.");
    }
    const originalReply = existing?.text ?? args.text;
    const handoverReady = await emailHistoryHandoverReady(ctx, thread, bookingId);
    const booking = thread.bookingId ? await ctx.db.get(thread.bookingId) : null;
    const safeReply = redactHandoverDetails(originalReply, booking, handoverReady);
    if (existing && safeReply !== originalReply.trim()) throw new Error("The saved automatic reply contains handover details that are no longer eligible to send. Review the conversation before retrying.");
    const replyKey = thread.replyKey ?? makeReplyKey();
    if (!thread.replyKey) await ctx.db.patch(args.threadId, { replyKey });
    const replyThread = { ...thread, replyKey };
    let outboundId = existing?._id;
    const replyText = existing ? originalReply : safeReply;
    const replyHumanRequested = existing?.humanRequested ?? args.humanRequested;
    const automaticReplyClaimToken = args.gmailLease ? makeReplyKey() : undefined;
    if (outboundId) {
      // A retry can happen after Resend accepted the message but before the
      // outbox was finalized. Keep the original payload bound to its stable
      // provider idempotency key; a newly generated Gaffer answer must not
      // turn an ambiguous retry into a conflicting request.
      await ctx.db.patch(outboundId, { state: "processing", leaseUntil: now + LEASE_MS, automaticReplyClaimToken, chatSender: "bot", humanRequested: replyHumanRequested, ...(bookingId ? { bookingId } : {}), error: undefined });
    } else {
      outboundId = await ctx.db.insert("email_messages", {
        threadId: args.threadId,
        ...(bookingId ? { bookingId } : {}),
        direction: "out",
        chatSender: "bot",
        sender: OWNER_EMAIL,
        recipient: thread.email,
        subject: thread.subject,
        text: replyText,
        at: now,
        providerId: outboxKey,
        state: "processing",
        automaticReplyContextEvidence: contextEvidence,
        leaseUntil: now + LEASE_MS,
        ...(automaticReplyClaimToken ? { automaticReplyClaimToken } : {}),
        replyToProviderId: inbound.providerId ?? String(inbound._id),
        humanRequested: args.humanRequested,
      });
    }
    await ctx.db.patch(args.inboundId, { humanRequested: replyHumanRequested });
    return { state: "claimed" as const, outboundId, deliveryKey, text: replyText, humanRequested: replyHumanRequested, thread: replyThread, inbound, automaticReplyClaimToken };
  },
});

export const cancelGmailReplyBeforeDispatch = internalMutation({
  args: { threadId: v.id("email_threads"), inboundId: v.id("email_messages"), outboundId: v.id("email_messages"), claimToken: v.string() },
  handler: async (ctx, args) => {
    const inbound = await ctx.db.get(args.inboundId);
    const outbound = await ctx.db.get(args.outboundId);
    if (!inbound || !outbound || inbound.threadId !== args.threadId || inbound.direction !== "in" || !inbound.providerId?.startsWith("gmail:") ||
      outbound.threadId !== args.threadId || outbound.direction !== "out" || outbound.state !== "processing" ||
      outbound.providerId !== `out:email-auto:${inbound.providerId}` || outbound.automaticReplyClaimToken !== args.claimToken) return false;
    await ctx.db.patch(outbound._id, { state: "failed", leaseUntil: undefined, automaticReplyClaimToken: undefined, error: `${SAFE_EMAIL_REPLY_PREFLIGHT_FAILURE}Gmail reply was not dispatched.` });
    return true;
  },
});

export const finishAutomaticReply = internalMutation({
  args: { threadId: v.id("email_threads"), inboundId: v.id("email_messages"), outboundId: v.id("email_messages"), text: v.string(), messageId: v.optional(v.string()), resendEmailId: v.optional(v.string()), gmailThreadId: v.optional(v.string()), humanRequested: v.boolean(), claimToken: v.optional(v.string()), resolvedInquiry: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const thread = await ctx.db.get(args.threadId);
    const inbound = await ctx.db.get(args.inboundId);
    const outbound = await ctx.db.get(args.outboundId);
    if (!thread || !inbound || !outbound || inbound.threadId !== thread._id || inbound.direction !== "in" ||
      outbound.threadId !== thread._id || outbound.direction !== "out" || outbound.text !== args.text ||
      outbound.providerId !== `out:email-auto:${inbound.providerId ?? inbound._id}` ||
      outbound.humanRequested !== args.humanRequested ||
      outbound.recipient?.trim().toLowerCase() !== thread.email.trim().toLowerCase()) {
      throw new Error("email reply context does not match");
    }
    if (outbound.state === "sent") return { ok: true, duplicate: true };
    if (inbound.providerId?.startsWith("gmail:") && (!args.claimToken || outbound.automaticReplyClaimToken !== args.claimToken)) throw new Error("Automatic reply claim changed");
    const now = Date.now();
    const latestInbound = await latestInboundMessage(ctx, thread);
    const newerInboundExists = !!latestInbound && latestInbound._id !== inbound._id;
    const sameInboundHandoff = !newerInboundExists && thread.status === "human_requested";
    const references = [...new Set([...(inbound.references ?? []), inbound.messageId].filter((value): value is string => typeof value === "string" && value.length > 0))].slice(-20);
    const providerFields = await providerDeliveryFields(ctx, outbound, args.resendEmailId);
    await ctx.db.patch(args.outboundId, { state: "sent", at: now, ...(args.messageId ? { messageId: args.messageId } : {}), ...(args.gmailThreadId && /^[A-Za-z0-9_-]{1,255}$/.test(args.gmailThreadId) ? { providerThreadId: args.gmailThreadId } : {}), inReplyTo: inbound.messageId, references, leaseUntil: undefined, error: undefined, ...providerFields });
    const humanPending = args.humanRequested || sameInboundHandoff || thread.status === "human_requested";
    const resolved = !newerInboundExists && args.resolvedInquiry === true && !humanPending;
    await ctx.db.patch(args.inboundId, { state: humanPending ? "handoff" : "replied", leaseUntil: undefined, error: undefined, humanRequested: humanPending });
    if (!humanPending) await updateInboundOwnerAlert(ctx, inbound, resolved ? "resolved" : "replied");
    if (!newerInboundExists) {
      await ctx.db.patch(args.threadId, {
        status: humanPending ? "human_requested" : resolved ? "closed" : "open",
        updatedAt: now,
        lastAt: now,
        lastDirection: "out",
        lastText: args.text.slice(0, 280),
        unreadOwner: humanPending ? Math.max(thread.unreadOwner ?? 0, 1) : 0,
        ...(args.humanRequested ? { humanNotifiedAt: now } : {}),
      });
      if (resolved) await ctx.scheduler.runAfter(0, internal.notify.emailResolvedSummary, {
        threadId: args.threadId,
        inboundId: args.inboundId,
        outboundId: args.outboundId,
        attempt: 0,
      });
    }
    const account = await verifiedThreadAccount(ctx, thread);
    const requestedBookingId = outbound.bookingId ?? inbound.bookingId ?? thread.bookingId;
    const bookingId = account && requestedBookingId ? await verifiedEmailBookingId(ctx, thread, requestedBookingId, account) : null;
    const bookingContextMatches = !thread.bookingId || !requestedBookingId || thread.bookingId === requestedBookingId;
    if (account && bookingContextMatches && (!requestedBookingId || bookingId)) {
      const profileMessageId = await postRentalMessage(ctx, { accountId: account._id, ...(bookingId ? { bookingId } : {}), sender: "bot", text: args.text, meta: { channel: "email", emailThreadId: String(thread._id), emailMessageId: String(args.outboundId) } });
      await ctx.db.patch(args.outboundId, { profileMessageId });
    }
    return { ok: true };
  },
});

export const automaticReplyDispatchSafe = internalQuery({
  args: { threadId: v.id("email_threads"), inboundId: v.id("email_messages"), outboundId: v.id("email_messages"), text: v.string(), gmailLease: gmailLeaseValidator, claimToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const [thread, inbound, outbound] = await Promise.all([ctx.db.get(args.threadId), ctx.db.get(args.inboundId), ctx.db.get(args.outboundId)]);
    if (!thread || !inbound || !outbound || inbound.threadId !== thread._id || inbound.direction !== "in" || inbound.state !== "processing" ||
      outbound.threadId !== thread._id || outbound.direction !== "out" || outbound.state !== "processing" ||
      (outbound.leaseUntil ?? 0) <= Date.now() || outbound.text !== args.text ||
      outbound.providerId !== `out:email-auto:${inbound.providerId ?? inbound._id}`) return false;
    if (inbound.providerId?.startsWith("gmail:") && (!args.claimToken || outbound.automaticReplyClaimToken !== args.claimToken)) return false;
    if (thread.status === "human_requested" && (thread.humanNotifiedMessageId !== inbound._id || !outbound.humanRequested)) return false;
    if (await humanReplyBlocksAutomaticReply(ctx, thread, inbound)) return false;
    try { await assertCurrentGmailLease(ctx, inbound.providerId, args.gmailLease); } catch { return false; }
    if (!inbound.humanRequested && await newerAutomaticEmail(ctx, thread, inbound)) return "superseded" as const;
    const contextEvidence = emailRentalContextEvidence(await rentalContextForClaim(ctx, inbound, thread, Date.now()));
    const unbound = !thread.bookingId && !inbound.bookingId && contextEvidence === "null";
    if (outbound.automaticReplyContextEvidence !== contextEvidence || (inbound.automaticReplyContextEvidence ?? (unbound ? "null" : undefined)) !== contextEvidence) return false;
    const bookingId = await verifiedEmailBookingId(ctx, thread, outbound.bookingId ?? inbound.bookingId);
    const handoverReady = await emailHistoryHandoverReady(ctx, thread, bookingId);
    const booking = thread.bookingId ? await ctx.db.get(thread.bookingId) : null;
    return redactHandoverDetails(outbound.text, booking, handoverReady) === outbound.text.trim();
  },
});

export const discardSupersededAutomaticReply = internalMutation({
  args: { threadId: v.id("email_threads"), inboundId: v.id("email_messages"), outboundId: v.id("email_messages"), claimToken: v.optional(v.string()), gmailLease: gmailLeaseValidator },
  handler: async (ctx, args) => {
    const [thread, inbound, outbound] = await Promise.all([ctx.db.get(args.threadId), ctx.db.get(args.inboundId), ctx.db.get(args.outboundId)]);
    if (!thread || !inbound || !outbound || inbound.threadId !== thread._id || outbound.threadId !== thread._id ||
      inbound.direction !== "in" || inbound.state !== "processing" || inbound.humanRequested ||
      outbound.direction !== "out" || outbound.state !== "processing" ||
      outbound.providerId !== `out:email-auto:${inbound.providerId ?? inbound._id}` ||
      (inbound.providerId?.startsWith("gmail:") && (!args.claimToken || outbound.automaticReplyClaimToken !== args.claimToken))) return false;
    try { await assertCurrentGmailLease(ctx, inbound.providerId, args.gmailLease); } catch { return false; }
    if (!await newerAutomaticEmail(ctx, thread, inbound)) return false;
    await supersedeUnsentReply(ctx, inbound, outbound);
    return true;
  },
});

export const markSendFailed = internalMutation({
  args: { outboundId: v.id("email_messages"), inboundId: v.optional(v.id("email_messages")), error: v.string() },
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.outboundId);
    if (message && message.state !== "sent" && message.state !== "superseded") await ctx.db.patch(args.outboundId, { state: "failed", leaseUntil: undefined, error: args.error.slice(0, 500) });
    if (args.inboundId) {
      const inbound = await ctx.db.get(args.inboundId);
      if (inbound && inbound.state !== "replied" && inbound.state !== "handoff" && inbound.state !== "superseded") await ctx.db.patch(args.inboundId, { state: "failed", leaseUntil: undefined, error: args.error.slice(0, 500) });
    }
    return { ok: true };
  },
});

export const markEmailReplyRetryable = internalMutation({
  args: {
    threadId: v.id("email_threads"),
    outboundId: v.id("email_messages"),
    inboundId: v.optional(v.id("email_messages")),
    kind: v.union(v.literal("preflight"), v.literal("provider_rejected")),
    error: v.string(),
    claimToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const thread = await ctx.db.get(args.threadId);
    const outbound = await ctx.db.get(args.outboundId);
    if (!thread || !outbound || outbound.threadId !== thread._id || outbound.direction !== "out") {
      throw new Error("email reply failure could not be recorded");
    }
    if (outbound.state === "sent") return { state: "sent" as const };
    if (outbound.state === "uncertain") return { state: "uncertain" as const };
    if (outbound.state === "superseded") return { state: "superseded" as const };
    if (outbound.providerId?.startsWith("out:email-auto:gmail:") && (!args.claimToken || outbound.automaticReplyClaimToken !== args.claimToken)) return { state: "stale" as const };
    const prefix = args.kind === "provider_rejected" ? DEFINITE_EMAIL_REPLY_REJECTION : SAFE_EMAIL_REPLY_PREFLIGHT_FAILURE;
    await ctx.db.patch(outbound._id, {
      state: "failed",
      leaseUntil: undefined,
      error: `${prefix}${args.error}`.slice(0, 500),
    });
    if (args.inboundId) {
      const inbound = await ctx.db.get(args.inboundId);
      if (!inbound || inbound.threadId !== thread._id || inbound.direction !== "in") throw new Error("email reply request no longer matches its inbound message");
      if (inbound.state !== "replied" && inbound.state !== "handoff" && inbound.state !== "uncertain" && inbound.state !== "superseded") {
        await ctx.db.patch(inbound._id, { state: "failed", leaseUntil: undefined, error: `${prefix}${args.error}`.slice(0, 500) });
        if (outbound.providerId === `out:email-auto:${inbound.providerId ?? inbound._id}`) await updateInboundOwnerAlert(ctx, inbound, "failed");
      }
    }
    await ctx.db.patch(thread._id, { updatedAt: Date.now(), lastAt: Date.now() });
    return { state: "failed" as const };
  },
});

export const markAutomaticReplyUncertain = internalMutation({
  args: { threadId: v.id("email_threads"), inboundId: v.id("email_messages"), outboundId: v.id("email_messages"), error: v.string(), claimToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const thread = await ctx.db.get(args.threadId);
    const inbound = await ctx.db.get(args.inboundId);
    const outbound = await ctx.db.get(args.outboundId);
    if (!thread || !inbound || !outbound || inbound.threadId !== thread._id || outbound.threadId !== thread._id || inbound.direction !== "in" || outbound.direction !== "out" || outbound.chatSender !== "bot" || outbound.providerId !== `out:email-auto:${inbound.providerId ?? inbound._id}`) {
      throw new Error("automatic email reply could not be reconciled");
    }
    if (inbound.providerId?.startsWith("gmail:") && (!args.claimToken || outbound.automaticReplyClaimToken !== args.claimToken)) return { state: "stale" as const };
    if (outbound.state === "superseded") return { state: "superseded" as const };
    const state = await makeReplyDeliveryUncertain(ctx, thread, outbound, args.error);
    if (state !== "sent" && inbound.state !== "replied" && inbound.state !== "handoff") {
      await ctx.db.patch(inbound._id, { state: "uncertain", leaseUntil: undefined, error: args.error.slice(0, 500) });
      await updateInboundOwnerAlert(ctx, inbound, "uncertain");
    }
    return { state };
  },
});

export const replyContext = internalQuery({
  args: { threadId: v.id("email_threads"), inboundId: v.optional(v.id("email_messages")) },
  handler: async (ctx, args) => {
    const thread = await ctx.db.get(args.threadId);
    if (!thread) return null;
    const inbound = args.inboundId ? await ctx.db.get(args.inboundId) : null;
    const recent = await threadMessages(ctx, args.threadId, 30);
    return { thread: { ...thread, subject: typeof thread.subject === "string" ? redactAccountBearerLinks(thread.subject) : thread.subject, lastText: typeof thread.lastText === "string" ? redactAccountBearerLinks(thread.lastText) : thread.lastText }, inbound: inbound ? { ...inbound, subject: typeof inbound.subject === "string" ? redactAccountBearerLinks(inbound.subject) : inbound.subject, text: typeof inbound.text === "string" ? redactAccountBearerLinks(inbound.text) : inbound.text } : null, recent };
  },
});

export const resolvedSummaryContext = internalQuery({
  args: { threadId: v.id("email_threads"), inboundId: v.id("email_messages"), outboundId: v.id("email_messages") },
  handler: async (ctx, args) => {
    const [thread, inbound, outbound] = await Promise.all([
      ctx.db.get(args.threadId),
      ctx.db.get(args.inboundId),
      ctx.db.get(args.outboundId),
    ]);
    if (!thread || !inbound || !outbound || inbound.threadId !== thread._id || outbound.threadId !== thread._id || inbound.direction !== "in" || outbound.direction !== "out" || inbound.state !== "replied" || outbound.state !== "sent") return null;
    return { thread, inbound, outbound };
  },
});

function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));
}

function safeHtml(text: string) {
  const contactButtons = text.replace(/(?<![\w(@/])https?:\/\/(?:www\.)?dbcinemarentals\.com\/contact\/?(?:\?[^\s<>()]*)?(?![\w/-]|\.[\w])/gi, (url) => {
    const clean = url.replace(/[.,!?;:]+$/, "");
    return `[Open contact form](${clean})${url.slice(clean.length)}`;
  });
  const escaped = escapeHtml(contactButtons);
  const inline = escaped
    .replace(/\[([^\]]+)\]\(((?:https?:\/\/(?:www\.)?dbcinemarentals\.com)?\/contact\/?(?:\?[^\s)]*)?)\)/gi, (_match, label: string, url: string) => {
      const href = /^https?:\/\//i.test(url) ? url : `https://dbcinemarentals.com${url}`;
      return `<a href="${href}" style="display:inline-block;background:#c18c62;color:#17120f;text-decoration:none;font-weight:600;padding:11px 16px;border-radius:8px;border:1px solid #d5a878;margin:4px 0">${label}</a>`;
    })
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)\)/g, '<a href="$2">$1</a>')
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  const blocks = inline.split(/\n\s*\n/).map((block) => {
    const lines = block.split("\n");
    if (lines.length > 1 && lines.every((line) => /^\s*[-*]\s+/.test(line))) {
      return `<ul>${lines.map((line) => `<li>${line.replace(/^\s*[-*]\s+/, "")}</li>`).join("")}</ul>`;
    }
    return `<p>${lines.join("<br/>")}</p>`;
  });
  return `<div style="font:15px/1.55 Arial,sans-serif">${blocks.join("")}</div>`;
}

function replySubject(subject: string) {
  const clean = String(subject ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, 500) || "your rental enquiry";
  return /^re:/i.test(clean) ? clean : `Re: ${clean}`;
}

export const sendAssistantReply = action({
  args: { secret: v.string(), threadId: v.id("email_threads"), inboundId: v.id("email_messages"), text: v.string(), humanRequested: v.boolean(), resolvedInquiry: v.optional(v.boolean()), gmailLease: gmailLeaseValidator },
  handler: async (ctx, args): Promise<{ ok: boolean; duplicate?: boolean; superseded?: boolean; busy?: boolean; uncertain?: boolean; regenerate?: boolean; rejected?: boolean }> => {
    assertInboundSecret(args.secret);
    if (!await businessEmailReady(ctx)) throw new Error("business email sender is not configured");
    const text = args.text.trim().slice(0, 12_000);
    if (!text) throw new Error("assistant returned an empty reply");
    const claim = await ctx.runMutation(internal.emailInbox.claimAutomaticReply, {
      threadId: args.threadId,
      inboundId: args.inboundId,
      text,
      humanRequested: args.humanRequested,
      ...(args.gmailLease ? { gmailLease: args.gmailLease } : {}),
    });
    if (claim.state === "sent") return { ok: true, duplicate: true };
    if (claim.state === "superseded") return { ok: true, superseded: true };
    if (claim.state === "busy") return { ok: false, busy: true };
    if (claim.state === "uncertain") return { ok: false, uncertain: true };
    if (claim.state === "regenerate") return { ok: false, regenerate: true };
    const { thread, inbound, outboundId, deliveryKey } = claim;
    const replyText = claim.text;
    const humanRequested = claim.humanRequested;
    const replyTo = gafferReplyAddress(thread.replyKey);
    if (!replyTo) {
      if (args.gmailLease && claim.automaticReplyClaimToken) await ctx.runMutation(internal.emailInbox.cancelGmailReplyBeforeDispatch, { threadId: args.threadId, inboundId: args.inboundId, outboundId, claimToken: claim.automaticReplyClaimToken });
      else if (!args.gmailLease) await ctx.runMutation(internal.emailInbox.markEmailReplyRetryable, { threadId: args.threadId, outboundId, inboundId: args.inboundId, kind: "preflight", error: "Gaffer email reply route is not configured" });
      throw new Error("Gaffer email reply route is not configured");
    }
    const dispatchSafe = await ctx.runQuery(internal.emailInbox.automaticReplyDispatchSafe, { threadId: args.threadId, inboundId: args.inboundId, outboundId, text: replyText, ...(args.gmailLease ? { gmailLease: args.gmailLease, claimToken: claim.automaticReplyClaimToken } : {}) });
    if (dispatchSafe === "superseded") {
      const discarded: boolean = await ctx.runMutation(internal.emailInbox.discardSupersededAutomaticReply, {
        threadId: args.threadId, inboundId: args.inboundId, outboundId,
        ...(args.gmailLease ? { gmailLease: args.gmailLease, claimToken: claim.automaticReplyClaimToken } : {}),
      });
      return discarded ? { ok: true, superseded: true } : { ok: false, busy: true };
    }
    if (!dispatchSafe) {
      if (args.gmailLease && claim.automaticReplyClaimToken) await ctx.runMutation(internal.emailInbox.cancelGmailReplyBeforeDispatch, { threadId: args.threadId, inboundId: args.inboundId, outboundId, claimToken: claim.automaticReplyClaimToken });
      else if (!args.gmailLease) await ctx.runMutation(internal.emailInbox.markEmailReplyRetryable, { threadId: args.threadId, outboundId, kind: "preflight", error: "Rental information or handover access changed before automatic reply dispatch" });
      throw new Error("Automatic email requires review because handover access changed.");
    }
    const references = [...new Set([...(inbound.references ?? []), inbound.messageId].filter((value): value is string => typeof value === "string" && value.length > 0))].slice(-20);
    let delivery: { sent: boolean; ambiguous?: boolean; messageId?: string; resendEmailId?: string; gmailThreadId?: string };
    try {
      delivery = await ctx.runAction(internal.emailMailer.sendBusinessReply, {
        to: thread.email,
        subject: replySubject(inbound.providerThreadId ? inbound.subject : thread.subject),
        html: safeHtml(replyText),
        replyTo,
        ...(humanRequested && thread.email !== OWNER_EMAIL ? { cc: [OWNER_EMAIL] } : {}),
        deliveryKey,
        inReplyTo: inbound.messageId,
        ...(inbound.providerThreadId && inbound.messageId ? { providerThreadId: inbound.providerThreadId } : {}),
        references,
      });
    } catch (error) {
      await ctx.runMutation(internal.emailInbox.markAutomaticReplyUncertain, {
        threadId: args.threadId,
        inboundId: args.inboundId,
        outboundId,
        error: `The automatic reply may have reached the renter: ${String((error as any)?.message ?? error)}`,
        ...(claim.automaticReplyClaimToken ? { claimToken: claim.automaticReplyClaimToken } : {}),
      });
      return { ok: false, uncertain: true };
    }
    if (!delivery.sent) {
      if (delivery.ambiguous) {
        await ctx.runMutation(internal.emailInbox.markAutomaticReplyUncertain, {
          threadId: args.threadId,
          inboundId: args.inboundId,
          outboundId,
          error: "The email provider may have accepted the automatic reply; check delivery before retrying.",
          ...(claim.automaticReplyClaimToken ? { claimToken: claim.automaticReplyClaimToken } : {}),
        });
        return { ok: false, uncertain: true };
      }
      await ctx.runMutation(internal.emailInbox.markEmailReplyRetryable, {
        threadId: args.threadId,
        inboundId: args.inboundId,
        outboundId,
        kind: "provider_rejected",
        error: "The email provider did not accept the automatic reply.",
        ...(claim.automaticReplyClaimToken ? { claimToken: claim.automaticReplyClaimToken } : {}),
      });
      return { ok: false, rejected: true };
    }
    try {
      await ctx.runMutation(internal.emailInbox.finishAutomaticReply, {
        threadId: args.threadId,
        inboundId: args.inboundId,
        outboundId,
        text: replyText,
        ...(delivery.messageId ? { messageId: delivery.messageId } : {}),
        ...(delivery.resendEmailId ? { resendEmailId: delivery.resendEmailId } : {}),
        ...(delivery.gmailThreadId ? { gmailThreadId: delivery.gmailThreadId } : {}),
        humanRequested,
        ...(claim.automaticReplyClaimToken ? { claimToken: claim.automaticReplyClaimToken } : {}),
        resolvedInquiry: args.resolvedInquiry === true,
      });
    } catch (error) {
      await ctx.runMutation(internal.emailInbox.markAutomaticReplyUncertain, {
        threadId: args.threadId,
        inboundId: args.inboundId,
        outboundId,
        error: `The email provider accepted the automatic reply but inbox finalization failed: ${String((error as any)?.message ?? error)}`,
        ...(claim.automaticReplyClaimToken ? { claimToken: claim.automaticReplyClaimToken } : {}),
      });
      return { ok: false, uncertain: true };
    }
    return { ok: true };
  },
});

/** Create a Gaffer call follow-up in the same durable inbox before sending it. */
const followUpAuthValidator = v.optional(v.object({ token: v.string(), accountId: v.id("accounts") }));

async function browserFollowUpAuthorized(ctx: any, auth: { token: string; accountId: any }, email: string) {
  const account = await accountForToken(ctx, auth.token, true);
  return !!account && account._id === auth.accountId && hasVerifiedRentalEmail(account) && account.email.trim().toLowerCase() === email.trim().toLowerCase();
}

export const prepareGafferFollowUp = internalMutation({
  args: { email: v.string(), name: v.string(), subject: v.string(), text: v.string(), replyKey: v.string(), auth: followUpAuthValidator },
  handler: async (ctx, args) => {
    const email = args.email.trim().toLowerCase();
    const settings = await ctx.db.query("settings").first();
    const requestedName = redactUnboundFollowUp(args.name, settings?.businessAddress).slice(0, 120);
    const subject = redactUnboundFollowUp(args.subject, settings?.businessAddress).slice(0, 500) || "Following up on your call with DB Cinema Rentals";
    const text = redactUnboundFollowUp(args.text, settings?.businessAddress).slice(0, 12_000);
    const replyKey = args.replyKey.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !/^[a-f0-9]{24}$/.test(replyKey)) {
      throw new Error("Invalid Gaffer follow-up recipient or thread key");
    }
    if (args.auth && !await browserFollowUpAuthorized(ctx, args.auth, email)) throw new Error("Follow-up recipient authorization expired");
    const deliveryKey = `gaffer-follow-up:${replyKey}`;
    const providerId = `out:${deliveryKey}`;
    const existing = await ctx.db.query("email_messages")
      .withIndex("by_provider", (q) => q.eq("providerId", providerId))
      .first();
    const now = Date.now();
    if (existing) {
      const thread = await ctx.db.get(existing.threadId);
      if (!thread || existing.direction !== "out" || existing.recipient !== email || thread.email !== email || thread.replyKey !== replyKey) {
        throw new Error("Gaffer follow-up outbox does not match its thread");
      }
      if (args.auth && thread.accountId !== args.auth.accountId) throw new Error("Follow-up account does not match its original recipient");
      const proof = thread.accountOwnershipProof;
      const provedLink = !!proof && proof.accountId === thread.accountId && proof.email === email &&
        thread.verifiedRenterEmail === email && Number.isSafeInteger(proof.verifiedAt) && proof.verifiedAt > 0 && proof.verifiedAt <= Date.now();
      if (!args.auth && !provedLink && (thread.accountId || thread.verifiedRenterEmail)) {
        await ctx.db.patch(thread._id, { accountId: undefined, verifiedRenterEmail: undefined, accountOwnershipProof: undefined });
        thread.accountId = undefined;
        thread.verifiedRenterEmail = undefined;
      }
      if (thread.subject !== subject || existing.subject !== thread.subject || existing.text !== text || (requestedName && requestedName !== thread.name)) {
        throw new Error("Gaffer follow-up key cannot be reused with different content");
      }
      if (existing.state === "sent") return { state: "sent" as const };
      if (existing.state === "uncertain") return { state: "uncertain" as const };
      if (existing.state === "processing" && (existing.leaseUntil ?? 0) > now) return { state: "busy" as const };
      if (existing.state === "processing" || (existing.state === "failed" && !existing.error?.startsWith(DEFINITE_GAFFER_REJECTION))) {
        await ctx.db.patch(existing._id, {
          state: "uncertain",
          leaseUntil: undefined,
          error: "The previous email may have reached the renter; check delivery before sending again.",
        });
        await ctx.db.patch(thread._id, { updatedAt: now, lastAt: now });
        return { state: "uncertain" as const };
      }
      if (existing.state !== "failed") return { state: "uncertain" as const };
      const claimToken = makeReplyKey();
      await ctx.db.patch(existing._id, { state: "processing", leaseUntil: now + LEASE_MS, automaticReplyClaimToken: claimToken, followUpDispatchStartedAt: undefined, chatSender: existing.chatSender ?? "bot", error: undefined });
      return {
        state: "claimed" as const,
        threadId: thread._id,
        outboundId: existing._id,
        deliveryKey,
        claimToken,
        to: thread.email,
        name: thread.name ?? "",
        subject: thread.subject,
        text: existing.text,
      };
    }

    const account = args.auth ? await accountForToken(ctx, args.auth.token, true) : null;
    const name = requestedName || (account?.name ? redactUnboundFollowUp(account.name, settings?.businessAddress).slice(0, 120) : undefined);
    const threadId = await ctx.db.insert("email_threads", {
      email,
      name,
      subject,
      replyKey,
      accountId: args.auth?.accountId,
      verifiedRenterEmail: args.auth ? email : undefined,
      accountOwnershipProof: args.auth ? { accountId: args.auth.accountId, email, verifiedAt: now } : undefined,
      status: "open",
      createdAt: now,
      updatedAt: now,
      lastAt: now,
      lastDirection: "out",
      lastText: text.slice(0, 280),
      unreadOwner: 0,
    });
    const claimToken = makeReplyKey();
    const outboundId = await ctx.db.insert("email_messages", {
      threadId,
      direction: "out",
      chatSender: "bot",
      sender: OWNER_EMAIL,
      recipient: email,
      subject,
      text,
      at: now,
      providerId,
      state: "processing",
      leaseUntil: now + LEASE_MS,
      automaticReplyClaimToken: claimToken,
      humanRequested: false,
    });
    return { state: "claimed" as const, threadId, outboundId, deliveryKey, claimToken, to: email, name: name ?? "", subject, text };
  },
});

export const beginFollowUpDispatch = internalMutation({
  args: { auth: followUpAuthValidator, email: v.string(), threadId: v.id("email_threads"), outboundId: v.id("email_messages"), claimToken: v.string() },
  handler: async (ctx, args) => {
    const [thread, outbound] = await Promise.all([ctx.db.get(args.threadId), ctx.db.get(args.outboundId)]);
    if (!thread || !outbound || thread.email !== args.email.trim().toLowerCase() || outbound.threadId !== thread._id ||
        outbound.recipient !== thread.email || outbound.direction !== "out" || outbound.state !== "processing" ||
        outbound.automaticReplyClaimToken !== args.claimToken || outbound.followUpDispatchStartedAt != null) return "stale" as const;
    if ((outbound.leaseUntil ?? 0) <= Date.now()) {
      await ctx.db.patch(outbound._id, { state: "uncertain", leaseUntil: undefined, error: "The follow-up claim expired before dispatch; check delivery before retrying." });
      return "stale" as const;
    }
    if (args.auth && (thread.accountId !== args.auth.accountId || !await browserFollowUpAuthorized(ctx, args.auth, args.email))) {
      await ctx.db.patch(outbound._id, { state: "failed", leaseUntil: undefined, error: `${DEFINITE_GAFFER_REJECTION}Recipient authorization expired before sending.` });
      return "authorization_expired" as const;
    }
    if (thread.status === "human_requested") {
      await ctx.db.patch(outbound._id, { state: "failed", leaseUntil: undefined, error: `${DEFINITE_GAFFER_REJECTION}A team member is handling this conversation.` });
      return "human_requested" as const;
    }
    await ctx.db.patch(outbound._id, { followUpDispatchStartedAt: Date.now() });
    return "ready" as const;
  },
});

export const finishGafferFollowUp = internalMutation({
  args: { threadId: v.id("email_threads"), outboundId: v.id("email_messages"), text: v.string(), claimToken: v.string(), messageId: v.optional(v.string()), resendEmailId: v.optional(v.string()), gmailThreadId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const thread = await ctx.db.get(args.threadId);
    const outbound = await ctx.db.get(args.outboundId);
    if (!thread || !outbound || outbound.threadId !== thread._id || outbound.direction !== "out") {
      throw new Error("Gaffer follow-up thread could not be finalized");
    }
    if (outbound.state === "sent") return { ok: true, duplicate: true };
    if (outbound.state !== "processing" || outbound.automaticReplyClaimToken !== args.claimToken) return { ok: false, stale: true };
    const now = Date.now();
    const providerFields = await providerDeliveryFields(ctx, outbound, args.resendEmailId);
    await ctx.db.patch(args.outboundId, { state: "sent", at: now, ...(args.messageId ? { messageId: args.messageId } : {}), ...(args.gmailThreadId && /^[A-Za-z0-9_-]{1,255}$/.test(args.gmailThreadId) ? { providerThreadId: args.gmailThreadId } : {}), leaseUntil: undefined, error: undefined, ...providerFields });
    await ctx.db.patch(args.threadId, { updatedAt: now, lastAt: now, lastDirection: "out", lastText: args.text.slice(0, 280) });
    if (thread.accountId) await ctx.scheduler.runAfter(0, internal.emailInbox.copyVerifiedHistory, { accountId: thread.accountId, threadId: thread._id, cursor: null });
    return { ok: true };
  },
});

export const failGafferFollowUp = internalMutation({
  args: { outboundId: v.id("email_messages"), error: v.string(), claimToken: v.string() },
  handler: async (ctx, args) => {
    const outbound = await ctx.db.get(args.outboundId);
    if (!outbound || outbound.direction !== "out" || outbound.state !== "processing" || outbound.automaticReplyClaimToken !== args.claimToken) return { ok: false };
    await ctx.db.patch(args.outboundId, { state: "failed", leaseUntil: undefined, error: `${DEFINITE_GAFFER_REJECTION}${args.error}`.slice(0, 500) });
    const thread = await ctx.db.get(outbound.threadId);
    if (thread) await ctx.db.patch(thread._id, { updatedAt: Date.now(), lastAt: Date.now() });
    return { ok: true };
  },
});

export const markGafferFollowUpUncertain = internalMutation({
  args: { outboundId: v.id("email_messages"), error: v.string(), claimToken: v.string(), resendEmailId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const outbound = await ctx.db.get(args.outboundId);
    if (!outbound || outbound.direction !== "out" || !outbound.providerId?.startsWith("out:gaffer-follow-up:")) {
      throw new Error("Gaffer follow-up delivery could not be reconciled");
    }
    if (outbound.state === "sent") return { state: "sent" as const };
    if (outbound.state === "failed" && outbound.error?.startsWith(DEFINITE_GAFFER_REJECTION)) return { state: "failed" as const };
    if (outbound.state === "uncertain") return { state: "uncertain" as const };
    if (outbound.state !== "processing" || outbound.automaticReplyClaimToken !== args.claimToken) return { state: "stale" as const };
    const now = Date.now();
    const providerFields = await providerDeliveryFields(ctx, outbound, args.resendEmailId);
    await ctx.db.patch(outbound._id, {
      state: "uncertain",
      leaseUntil: undefined,
      error: args.error.slice(0, 500),
      ...providerFields,
    });
    const thread = await ctx.db.get(outbound.threadId);
    if (thread) await ctx.db.patch(thread._id, { updatedAt: now, lastAt: now });
    return { state: "uncertain" as const };
  },
});

export const sendGafferFollowUp = internalAction({
  args: { email: v.string(), name: v.string(), subject: v.string(), text: v.string(), replyKey: v.string(), auth: followUpAuthValidator },
  handler: async (ctx, args): Promise<{ ok: boolean; duplicate?: boolean; busy?: boolean; uncertain?: boolean; authorizationExpired?: boolean; humanRequested?: boolean; rejected?: boolean }> => {
    const replyTo = gafferReplyAddress(args.replyKey);
    if (!replyTo) throw new Error("Gaffer email reply route is not configured");
    const prepared: { state: "sent" } | { state: "busy" } | { state: "uncertain" } | { state: "claimed"; threadId: Id<"email_threads">; outboundId: Id<"email_messages">; deliveryKey: string; claimToken: string; to: string; name: string; subject: string; text: string } = await ctx.runMutation(internal.emailInbox.prepareGafferFollowUp, args);
    if (prepared.state === "sent") return { ok: true, duplicate: true };
    if (prepared.state === "busy") return { ok: false, busy: true };
    if (prepared.state === "uncertain") return { ok: false, uncertain: true };
    const dispatch: "ready" | "stale" | "authorization_expired" | "human_requested" = await ctx.runMutation(internal.emailInbox.beginFollowUpDispatch, {
      ...(args.auth ? { auth: args.auth } : {}), email: prepared.to, threadId: prepared.threadId, outboundId: prepared.outboundId, claimToken: prepared.claimToken,
    });
    if (dispatch === "stale") return { ok: false, uncertain: true };
    if (dispatch === "authorization_expired") return { ok: false, authorizationExpired: true };
    if (dispatch === "human_requested") return { ok: false, humanRequested: true };
    try {
      const delivery = await ctx.runAction(internal.emailMailer.sendBusinessReply, {
        to: prepared.to,
        subject: prepared.subject,
        html: `<div style="font-family:system-ui,sans-serif;line-height:1.55;color:#111"><p>${prepared.name ? `Hi ${escapeHtml(prepared.name)},` : "Hi,"}</p><p>Following up on your call with DB Cinema Rentals:</p><div style="border-left:3px solid #e0992f;padding:2px 0 2px 14px;margin:16px 0">${safeHtml(prepared.text)}</div><p>Reply to this email if you need anything else — it comes straight back to us.</p></div>`,
        replyTo,
        deliveryKey: prepared.deliveryKey,
        references: [],
      });
      if (!delivery.sent) {
        if (delivery.ambiguous) {
          await ctx.runMutation(internal.emailInbox.markGafferFollowUpUncertain, {
            outboundId: prepared.outboundId,
            claimToken: prepared.claimToken,
            error: "The email provider may have accepted the follow-up; check delivery before sending again.",
            ...(delivery.resendEmailId ? { resendEmailId: delivery.resendEmailId } : {}),
          });
          return { ok: false, uncertain: true };
        }
        const failed: { ok: boolean } = await ctx.runMutation(internal.emailInbox.failGafferFollowUp, {
          outboundId: prepared.outboundId,
          claimToken: prepared.claimToken,
          error: "The email provider did not accept the follow-up.",
        });
        return failed.ok ? { ok: false, rejected: true } : { ok: false, uncertain: true };
      }
      const finished: { ok: boolean } = await ctx.runMutation(internal.emailInbox.finishGafferFollowUp, {
        threadId: prepared.threadId,
        outboundId: prepared.outboundId,
        claimToken: prepared.claimToken,
        text: prepared.text,
        ...(delivery.messageId ? { messageId: delivery.messageId } : {}),
        ...(delivery.resendEmailId ? { resendEmailId: delivery.resendEmailId } : {}),
        ...(delivery.gmailThreadId ? { gmailThreadId: delivery.gmailThreadId } : {}),
      });
      if (!finished.ok) throw new Error("The follow-up claim changed before finalization.");
      return { ok: true };
    } catch (error) {
      await ctx.runMutation(internal.emailInbox.markGafferFollowUpUncertain, {
        outboundId: prepared.outboundId,
        claimToken: prepared.claimToken,
        error: `The follow-up send may have reached the renter: ${String((error as any)?.message ?? error)}`,
      });
      return { ok: false, uncertain: true };
    }
  },
});

async function rentalConversationForEmailThread(ctx: any, thread: any) {
  if (!thread.accountId || !thread.bookingId || !thread.latestInboundMessageId) return null;
  const [account, booking, latestInbound] = await Promise.all([
    ctx.db.get(thread.accountId),
    ctx.db.get(thread.bookingId),
    ctx.db.get(thread.latestInboundMessageId),
  ]);
  if (!account || !booking || !await rentalOwnedByAccount(ctx, booking, account) || thread.accountId !== account._id || thread.bookingId !== booking._id) return null;
  const verifiedEmail = account.email?.trim().toLowerCase();
  if (
    account.blockedAt != null ||
    !hasVerifiedRentalEmail(account) ||
    !verifiedEmail ||
    thread.email?.trim().toLowerCase() !== verifiedEmail ||
    thread.verifiedRenterEmail?.trim().toLowerCase() !== verifiedEmail
  ) return null;
  if (!latestInbound || latestInbound.threadId !== thread._id || latestInbound.direction !== "in" || latestInbound.bookingId !== booking._id || !latestInbound.profileMessageId) return null;
  const mirrored = await ctx.db.get(latestInbound.profileMessageId);
  if (
    !mirrored ||
    mirrored.accountId !== account._id ||
    mirrored.bookingId !== booking._id ||
    mirrored.sender !== "renter" ||
    mirrored.meta?.channel !== "email" ||
    mirrored.meta?.emailThreadId !== String(thread._id) ||
    mirrored.meta?.emailMessageId !== String(latestInbound._id)
  ) return null;
  return { accountId: account._id, bookingId: booking._id };
}

async function projectEmailThreads(ctx: any, threads: any[]) {
  return Promise.all(threads.map(async thread => ({
    ...thread,
    subject: typeof thread.subject === "string" ? redactAccountBearerLinks(thread.subject) : thread.subject,
    lastText: typeof thread.lastText === "string" ? redactAccountBearerLinks(thread.lastText) : thread.lastText,
    rentalConversation: await rentalConversationForEmailThread(ctx, thread),
  })));
}

export const adminInbox = query({
  args: { token: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, { token, limit }) => {
    if (!checkAdminToken(token)) return { authorized: false as const, items: [] };
    const count = Math.min(100, Math.max(1, Math.floor(limit ?? 100)));
    const rows = await ctx.db.query("email_threads").withIndex("by_updated").order("desc").take(count);
    const mailbox = process.env.GMAIL_CHAT_REPLY_ENABLED === "true" ? await ctx.db.query("gmail_connections").first() : null;
    const replySetupStatus = businessEmailReadiness(mailbox);
    const inboundForwardingAddress = configuredForwardingAddress();
    return { authorized: true as const, items: await projectEmailThreads(ctx, rows), replyConfigured: replySetupStatus === "ready", replySetupStatus, outboundSenderAddress: process.env.GMAIL_CHAT_REPLY_ENABLED === "true" ? (replySetupStatus === "ready" ? BUSINESS_GMAIL_ADDRESS : null) : configuredBusinessSender(), replyToAddress: inboundForwardingAddress ?? OWNER_EMAIL, inboundForwardingAddress };
  },
});

export const adminInboxPage = query({
  args: { token: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { token, paginationOpts }) => {
    if (!checkAdminToken(token)) {
      return { authorized: false as const, page: [], isDone: true, continueCursor: "" };
    }
    const numItems = Math.min(100, Math.max(1, Math.floor(paginationOpts.numItems)));
    const page = await ctx.db.query("email_threads")
      .withIndex("by_updated")
      .order("desc")
      .paginate({ cursor: paginationOpts.cursor, numItems });
    return { authorized: true as const, ...page, page: await projectEmailThreads(ctx, page.page) };
  },
});

export const adminThread = query({
  args: { token: v.string(), threadId: v.id("email_threads") },
  handler: async (ctx, { token, threadId }) => {
    if (!checkAdminToken(token)) return { authorized: false as const, thread: null, messages: [] };
    const thread = await ctx.db.get(threadId);
    const mailbox = process.env.GMAIL_CHAT_REPLY_ENABLED === "true" ? await ctx.db.query("gmail_connections").first() : null;
    const replySetupStatus = businessEmailReadiness(mailbox);
    const replyConfigured = replySetupStatus === "ready";
    const outboundSenderAddress = process.env.GMAIL_CHAT_REPLY_ENABLED === "true" ? (replyConfigured ? BUSINESS_GMAIL_ADDRESS : null) : configuredBusinessSender();
    const inboundForwardingAddress = configuredForwardingAddress();
    const replyToAddress = inboundForwardingAddress ?? OWNER_EMAIL;
    if (!thread) return { authorized: true as const, thread: null, messages: [], rentalConversation: null, replyConfigured, replySetupStatus, outboundSenderAddress, replyToAddress, inboundForwardingAddress };
    const messages = (await threadMessages(ctx, threadId, 40))
      .filter((message: Doc<"email_messages">) => message.direction !== "out" || message.state !== "superseded")
      .reverse();
    const latestInbound = await latestInboundMessage(ctx, thread);
    const replyDeliveryStatus = await unresolvedReplyDelivery(ctx, thread, latestInbound);
    const rentalConversation = await rentalConversationForEmailThread(ctx, thread);
    return { authorized: true as const, thread: { ...thread, subject: typeof thread.subject === "string" ? redactAccountBearerLinks(thread.subject) : thread.subject, lastText: typeof thread.lastText === "string" ? redactAccountBearerLinks(thread.lastText) : thread.lastText }, messages, rentalConversation, replyConfigured, replySetupStatus, outboundSenderAddress, replyToAddress, inboundForwardingAddress, replyDeliveryStatus };
  },
});

export const markRead = mutation({
  args: { token: v.string(), threadId: v.id("email_threads") },
  handler: async (ctx, { token, threadId }) => {
    await assertAdmin(ctx, token, "emailInbox.markRead");
    const thread = await ctx.db.get(threadId);
    if (thread && (thread.unreadOwner ?? 0) !== 0) {
      await ctx.db.patch(threadId, { unreadOwner: 0 });
    }
    return { ok: true };
  },
});

function scopedRentalEmailAdminSession() {
  const scoped = process.env.ADMIN_SESSION_CUSTOMER_READ_V2 === "enabled" || process.env.ADMIN_SESSION_CUSTOMER_WRITE_V2 === "enabled";
  if (scoped && !adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
  return scoped;
}

async function rentalEmailRecipient(ctx: QueryCtx, bookingId: Id<"bookings">, accountId: Id<"accounts">) {
  const booking = await ctx.db.get(bookingId);
  const account = await accountForRental(ctx, booking);
  if (!booking || !account || account._id !== accountId || account.blockedAt != null ||
    !EMAIL_ADDRESS_RE.test(account.email) || !await hasUniqueVerifiedRentalEmail(ctx, account)) return null;
  return { booking, account };
}

export const rentalOwnerEmailTarget = query({
  args: { token: v.string(), bookingId: v.id("bookings"), accountId: v.id("accounts") },
  handler: async (ctx, { token, bookingId, accountId }) => {
    if (scopedRentalEmailAdminSession()) await assertCustomerReadSession(ctx, token);
    else if (!checkAdminToken(token)) return null;
    const recipient = await rentalEmailRecipient(ctx, bookingId, accountId);
    if (!recipient) return null;
    const mailbox = process.env.GMAIL_CHAT_REPLY_ENABLED === "true" ? await ctx.db.query("gmail_connections").first() : null;
    return businessEmailReadiness(mailbox) === "ready" ? { email: recipient.account.email } : null;
  },
});

export const rentalOwnerEmailRecipientCurrent = internalQuery({
  args: { bookingId: v.id("bookings"), accountId: v.id("accounts"), expectedEmail: v.string() },
  handler: async (ctx, { bookingId, accountId, expectedEmail }) =>
    (await rentalEmailRecipient(ctx, bookingId, accountId))?.account.email === expectedEmail,
});

export const reserveOwnerReply = internalMutation({
  args: {
    threadId: v.optional(v.id("email_threads")), replyId: v.string(), text: v.string(), forceRepeat: v.optional(v.boolean()), separateFromChatRequestId: v.optional(v.string()),
    rental: v.optional(v.object({ token: v.string(), bookingId: v.id("bookings"), accountId: v.id("accounts"), expectedEmail: v.string() })),
  },
  handler: async (ctx, args) => {
    if (!isOwnerReplyId(args.replyId)) throw new Error("Invalid email reply request.");
    if (!args.text.trim() || args.text.trim().length > 12_000) throw new Error("Email replies must be between 1 and 12,000 characters.");
    if (!!args.threadId === !!args.rental) throw Error("Choose one email conversation.");
    const rental = args.rental;
    const deliveryKey = rental ? `email-owner:rental:${rental.bookingId}:${args.replyId}` : `email-owner:${args.threadId}:${args.replyId}`;
    const outboxKey = `out:${deliveryKey}`;
    const now = Date.now();
    let thread: Doc<"email_threads"> | null = null;
    if (rental) {
      if (scopedRentalEmailAdminSession()) {
        await assertCustomerWriteSession(ctx, rental.token);
        await ctx.db.insert("admin_audit_log", { at: now, success: true, limited: false, fn: "emailInbox.sendRentalOwnerEmail", entityId: String(rental.bookingId) });
      } else {
        await assertAdmin(ctx, rental.token, "emailInbox.sendRentalOwnerEmail", { entityId: String(rental.bookingId) });
      }
      const recipient = await rentalEmailRecipient(ctx, rental.bookingId, rental.accountId);
      if (!recipient || recipient.account.email !== rental.expectedEmail) throw Error("The verified rental email changed. Refresh the conversation before sending.");
      const email = recipient.account.email;
      const threads = await ctx.db.query("email_threads")
        .withIndex("by_account_booking_updated", q => q.eq("accountId", rental.accountId).eq("bookingId", rental.bookingId))
        .order("desc").take(21);
      if (threads.length > 20) throw Error("Open the booking email thread to continue.");
      const matching = threads.filter(row => row.email === email && row.verifiedRenterEmail === email && !row.quarantineReason);
      const prior = await ctx.db.query("email_messages").withIndex("by_provider", q => q.eq("providerId", outboxKey)).first();
      if (prior) {
        thread = matching.find(row => row._id === prior.threadId) ?? null;
        if (!thread) throw Error("This email attempt belongs to an earlier recipient. Check delivery before sending again.");
      } else {
        thread = matching[0] ?? null;
        for (const candidate of matching) {
          const deliveryStatus = await unresolvedReplyDelivery(ctx, candidate, null, now, true);
          if (deliveryStatus) return { state: deliveryStatus === "sending" ? "busy" as const : deliveryStatus };
        }
      }
      if (!thread) {
        const id = await ctx.db.insert("email_threads", {
          accountId: rental.accountId, bookingId: rental.bookingId, email, verifiedRenterEmail: email,
          name: recipient.account.name, subject: `DB Cinema Rentals · DBC-${String(rental.bookingId).slice(-8).toUpperCase()}`, replyKey: makeReplyKey(),
          status: "open", createdAt: now, updatedAt: now, lastAt: now, lastDirection: "out", lastText: "", unreadOwner: 0,
        });
        thread = await ctx.db.get(id);
      }
    } else if (args.threadId) {
      thread = await ctx.db.get(args.threadId);
    }
    if (!thread) throw new Error("email thread not found");
    const replyKey = thread.replyKey ?? makeReplyKey();
    const replyThread = { ...thread, replyKey };
    if (!thread.replyKey) await ctx.db.patch(thread._id, { replyKey });
    const latestInbound = await latestInboundMessage(ctx, thread);
    const anchor = await replyAnchor(ctx, thread);
    const inReplyTo = anchor?.messageId;
    const references = [...new Set([...(anchor?.references ?? []), inReplyTo].filter((value): value is string => typeof value === "string" && value.length > 0))].slice(-20);
    const subject = rental && !anchor?.messageId ? thread.subject : replySubject(anchor?.providerThreadId ? anchor.subject : thread.subject);
    const providerThreadId = anchor?.providerThreadId && inReplyTo ? anchor.providerThreadId : undefined;
    const bookingId = await verifiedEmailBookingId(ctx, thread, thread.bookingId);
    const linkedAccount = await verifiedThreadAccount(ctx, thread);
    if (rental && (bookingId !== rental.bookingId || linkedAccount?._id !== rental.accountId)) throw Error("The verified rental email changed. Refresh the conversation before sending.");
    if (linkedAccount && thread.bookingId && !bookingId) throw new Error("The email rental link needs review before replying.");
    const existing = await ctx.db.query("email_messages").withIndex("by_provider", (q) => q.eq("providerId", outboxKey)).first();
    if (existing && (existing.threadId !== thread._id || existing.direction !== "out" || existing.recipient !== thread.email)) {
      throw new Error("Email reply request does not match its thread.");
    }
    if (existing && existing.text !== args.text) throw new Error("Retry the same email reply text or start a new reply.");
    if (existing?.state === "sent") return { state: "sent" as const };
    if (existing?.state === "uncertain") return { state: "uncertain" as const };
    if (linkedAccount) await assertNoConflictingDirectSend(ctx, linkedAccount._id, bookingId ?? undefined, args.separateFromChatRequestId);
    if (existing?.state === "failed" && !emailReplyFailureIsRetryable(existing)) {
      await makeReplyDeliveryUncertain(ctx, thread, existing);
      return { state: "uncertain" as const };
    }
    const deliveryStatus = await unresolvedReplyDelivery(ctx, thread, latestInbound, now, true);
    if (deliveryStatus) return { state: deliveryStatus === "sending" ? "busy" as const : deliveryStatus };
    const priorReply = await existingIdenticalOwnerReply(ctx, thread, latestInbound, args.text);
    if (priorReply === "busy") return { state: "busy" as const };
    if (priorReply === "sent" && !args.forceRepeat) return { state: "already_sent" as const };
    if (args.forceRepeat && priorReply !== "sent") throw new Error("The original reply changed. Review the thread before sending again.");
    if (existing?.state === "processing") {
      if ((existing.leaseUntil ?? 0) > now) return { state: "busy" as const };
      await ctx.db.patch(existing._id, { state: "uncertain", leaseUntil: undefined, error: "The previous email send did not finish cleanly; check delivery before sending again." });
      return { state: "uncertain" as const };
    }
    const outboundId = existing?._id ?? await ctx.db.insert("email_messages", {
      threadId: thread._id,
      ...(bookingId ? { bookingId } : {}),
      direction: "out",
      chatSender: "owner",
      sender: OWNER_EMAIL,
      recipient: thread.email,
      subject,
      text: args.text,
      at: now,
      providerId: outboxKey,
      state: "processing",
      leaseUntil: now + LEASE_MS,
      ...(latestInbound ? { replyToProviderId: latestInbound.providerId ?? String(latestInbound._id) } : {}),
      inReplyTo,
      references,
      ...(providerThreadId ? { providerThreadId } : {}),
      humanRequested: true,
    });
    if (existing) await ctx.db.patch(existing._id, { state: "processing", leaseUntil: now + LEASE_MS, chatSender: existing.chatSender ?? "owner", error: undefined });
    return { state: "claimed" as const, thread: replyThread, outboundId, deliveryKey,
      subject: existing?.subject ?? subject, inReplyTo: existing ? existing.inReplyTo : inReplyTo,
      references: existing ? (existing.references ?? []) : references, providerThreadId: existing ? existing.providerThreadId : providerThreadId };
  },
});

export const reserveChatOwnerReply = internalMutation({
  args: {
    threadId: v.id("email_threads"),
    emailMessageId: v.id("email_messages"),
    chatMessageId: v.id("messages"),
    replyId: v.string(),
    text: v.string(),
    forceRepeat: v.optional(v.boolean()),
    separateFromChatRequestId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (!/^[a-f0-9-]{36}$/i.test(args.replyId)) throw new Error("Invalid email reply request.");
    const thread = await ctx.db.get(args.threadId);
    const inbound = await ctx.db.get(args.emailMessageId);
    const chatMessage = await ctx.db.get(args.chatMessageId);
    if (!thread || !inbound || inbound.direction !== "in" || inbound.threadId !== thread._id) {
      throw new Error("This email message is no longer available to reply to.");
    }
    const account = chatMessage && await ctx.db.get(chatMessage.accountId);
    const email = typeof account?.email === "string" ? account.email.trim().toLowerCase() : "";
    const chatEmailMessageId = chatMessage?.meta?.emailMessageId;
    if (
      !account || !chatMessage || chatMessage.sender !== "renter" ||
      chatMessage.meta?.channel !== "email" || chatMessage.meta?.emailThreadId !== String(thread._id) ||
      chatEmailMessageId !== String(inbound._id) ||
      thread.accountId !== account._id || thread.email.trim().toLowerCase() !== email ||
      thread.verifiedRenterEmail?.trim().toLowerCase() !== email ||
      !await hasUniqueVerifiedRentalEmail(ctx, account)
    ) {
      throw new Error("This email is not linked to the renter's verified conversation.");
    }
    if (chatMessage.bookingId && inbound.bookingId && chatMessage.bookingId !== inbound.bookingId) {
      throw new Error("This email message is linked to a different rental conversation.");
    }
    const bookingId = await verifiedEmailBookingId(ctx, thread, chatMessage.bookingId ?? inbound.bookingId, account);
    if ((chatMessage.bookingId || inbound.bookingId) && !bookingId) throw new Error("The email rental link needs review before replying.");
    const deliveryKey = `email-chat:${thread._id}:${inbound._id}:${args.replyId}`;
    const outboxKey = `out:${deliveryKey}`;
    const existing = await ctx.db.query("email_messages")
      .withIndex("by_provider", (q: any) => q.eq("providerId", outboxKey))
      .first();
    if (existing && (existing.threadId !== thread._id || existing.direction !== "out" || existing.recipient !== email ||
      existing.replyToProviderId !== (inbound.providerId ?? String(inbound._id)))) {
      throw new Error("Email reply request does not match its thread.");
    }
    if (existing && existing.text !== args.text) throw new Error("Retry the same email reply text or start a new reply.");
    if (existing?.state === "sent") return { state: "sent" as const };
    if (existing?.state === "uncertain") return { state: "uncertain" as const };
    await assertNoConflictingDirectSend(ctx, account._id, bookingId ?? undefined, args.separateFromChatRequestId);
    let latestInboundId = thread.latestInboundMessageId;
    if (!latestInboundId) {
      latestInboundId = (await ctx.db.query("email_messages")
        .withIndex("by_thread_at", (q: any) => q.eq("threadId", thread._id))
        .order("desc")
        .take(100))
        .find((message: any) => message.direction === "in")?._id;
    }
    if (latestInboundId !== inbound._id) throw new Error("A newer email arrived. Refresh the conversation before replying.");

    const latestRenterChatMessage = chatMessage.bookingId
      ? (await ctx.db.query("messages")
        .withIndex("by_booking_account_sender_at", (q: any) => q.eq("bookingId", chatMessage.bookingId).eq("accountId", account._id).eq("sender", "renter"))
        .order("desc")
        .take(1))[0]
      : (await ctx.db.query("messages")
        .withIndex("by_account", (q: any) => q.eq("accountId", account._id))
        .order("desc")
        .take(100))
        .find((message: any) => !message.bookingId && message.sender === "renter");
    if (latestRenterChatMessage?._id !== chatMessage._id) {
      throw new Error("The renter has sent a newer message. Refresh the conversation before replying.");
    }

    const now = Date.now();
    if (existing?.state === "failed" && !emailReplyFailureIsRetryable(existing)) {
      await makeReplyDeliveryUncertain(ctx, thread, existing);
      return { state: "uncertain" as const };
    }
    const deliveryStatus = await unresolvedReplyDelivery(ctx, thread, inbound, now, true);
    if (deliveryStatus) return { state: deliveryStatus === "sending" ? "busy" as const : deliveryStatus };
    const priorReply = await existingIdenticalOwnerReply(ctx, thread, inbound, args.text);
    if (priorReply === "busy") return { state: "busy" as const };
    if (priorReply === "sent" && !args.forceRepeat) return { state: "already_sent" as const };
    if (args.forceRepeat && priorReply !== "sent") throw new Error("The original reply changed. Review the thread before sending again.");
    if (existing?.state === "processing" && (existing.leaseUntil ?? 0) > now) return { state: "busy" as const };
    if (existing?.state === "processing") {
      await ctx.db.patch(existing._id, { state: "uncertain", leaseUntil: undefined, error: "The previous email send did not finish cleanly; check delivery before sending again." });
      return { state: "uncertain" as const };
    }
    const outboundId = existing?._id ?? await ctx.db.insert("email_messages", {
      threadId: thread._id,
      ...(bookingId ? { bookingId } : {}),
      direction: "out",
      chatSender: "owner",
      sender: OWNER_EMAIL,
      recipient: email,
      subject: thread.subject,
      text: args.text,
      at: now,
      providerId: outboxKey,
      state: "processing",
      leaseUntil: now + LEASE_MS,
      replyToProviderId: inbound.providerId ?? String(inbound._id),
      inReplyTo: inbound.messageId,
      references: [...new Set([...(inbound.references ?? []), inbound.messageId].filter((value: any): value is string => typeof value === "string" && value.length > 0))].slice(-20),
      humanRequested: true,
    });
    if (existing) await ctx.db.patch(existing._id, { state: "processing", leaseUntil: now + LEASE_MS, chatSender: existing.chatSender ?? "owner", replyToProviderId: inbound.providerId ?? String(inbound._id), ...(bookingId ? { bookingId } : {}), error: undefined });
    const replyKey = thread.replyKey ?? makeReplyKey();
    const replyThread = { ...thread, replyKey };
    if (!thread.replyKey) await ctx.db.patch(thread._id, { replyKey });
    return {
      state: "claimed" as const,
      thread: replyThread,
      inbound,
      outboundId,
      deliveryKey,
      inReplyTo: inbound.messageId,
      references: [...new Set([...(inbound.references ?? []), inbound.messageId].filter((value: any): value is string => typeof value === "string" && value.length > 0))].slice(-20),
    };
  },
});

export const finishOwnerReply = internalMutation({
  args: { threadId: v.id("email_threads"), outboundId: v.id("email_messages"), text: v.string(), messageId: v.optional(v.string()), resendEmailId: v.optional(v.string()), gmailThreadId: v.optional(v.string()), inReplyTo: v.optional(v.string()), references: v.array(v.string()) },
  handler: async (ctx, args) => {
    const thread = await ctx.db.get(args.threadId);
    const out = await ctx.db.get(args.outboundId);
    if (!thread || !out || out.threadId !== thread._id || out.direction !== "out" || out.text !== args.text ||
      !(typeof out.providerId === "string" && (out.providerId.startsWith("out:checkout-cart:") ||
        (out.chatSender === "owner" && (out.providerId.startsWith(`out:email-owner:${thread._id}:`) || out.providerId.startsWith(`out:email-chat:${thread._id}:`) ||
          (out.bookingId && thread.bookingId === out.bookingId && out.providerId.startsWith(`out:email-owner:rental:${out.bookingId}:`)))))) ||
      out.recipient?.trim().toLowerCase() !== thread.email.trim().toLowerCase()) {
      throw new Error("owner reply context does not match");
    }
    if (out.state === "sent") return { ok: true, duplicate: true };
    const now = Date.now();
    const latestInbound = await latestInboundMessage(ctx, thread);
    const newerInboundExists = !!latestInbound && (latestInbound.providerId ?? String(latestInbound._id)) !== out.replyToProviderId;
    const providerFields = await providerDeliveryFields(ctx, out, args.resendEmailId);
    await ctx.db.patch(args.outboundId, { state: "sent", at: now, ...(args.messageId ? { messageId: args.messageId } : {}), ...(args.gmailThreadId && /^[A-Za-z0-9_-]{1,255}$/.test(args.gmailThreadId) ? { providerThreadId: args.gmailThreadId } : {}), inReplyTo: args.inReplyTo, references: args.references, leaseUntil: undefined, ...providerFields });
    await ctx.db.patch(args.threadId, { updatedAt: now, lastAt: now, lastDirection: "out", lastText: args.text.slice(0, 280), ...(newerInboundExists ? {} : { unreadOwner: 0, status: "open" }) });
    const account = await verifiedThreadAccount(ctx, thread);
    if (account && !out.profileMessageId) {
      const bookingContextMatches = !thread.bookingId || !out.bookingId || thread.bookingId === out.bookingId;
      const requestedBookingId = out.bookingId ?? thread.bookingId;
      const bookingId = bookingContextMatches
        ? await verifiedEmailBookingId(ctx, thread, requestedBookingId, account)
        : null;
      if (bookingContextMatches && (!requestedBookingId || bookingId)) {
        const profileMessageId = await postRentalMessage(ctx, { accountId: account._id, ...(bookingId ? { bookingId } : {}), sender: out.chatSender ?? "owner", text: args.text, meta: { channel: "email", emailThreadId: String(thread._id), emailMessageId: String(args.outboundId) } });
        await ctx.db.patch(args.outboundId, { profileMessageId });
      }
    }
    return { ok: true };
  },
});

export const markChatOwnerReplyUncertain = internalMutation({
  args: { threadId: v.id("email_threads"), outboundId: v.id("email_messages") },
  handler: async (ctx, args) => {
    const outbound = await ctx.db.get(args.outboundId);
    if (!outbound || outbound.threadId !== args.threadId || outbound.direction !== "out" || outbound.chatSender !== "owner") {
      throw new Error("owner email reply could not be reconciled");
    }
    const thread = await ctx.db.get(args.threadId);
    if (!thread) throw new Error("owner email reply could not be reconciled");
    return { state: await makeReplyDeliveryUncertain(ctx, thread, outbound) };
  },
});

export const sendChatOwnerReply = action({
  args: {
    token: v.string(),
    threadId: v.id("email_threads"),
    emailMessageId: v.id("email_messages"),
    chatMessageId: v.id("messages"),
    replyId: v.string(),
    text: v.string(),
    forceRepeat: v.optional(v.boolean()),
    separateFromChatRequestId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (!checkAdminToken(args.token)) throw new Error("unauthorized");
    if (!await businessEmailReady(ctx)) throw new Error("Business email sending is not configured.");
    const text = args.text.trim().slice(0, 2_000);
    if (!text) throw new Error("Write a reply first.");
    const claim = await ctx.runMutation(internal.emailInbox.reserveChatOwnerReply, { threadId: args.threadId, emailMessageId: args.emailMessageId, chatMessageId: args.chatMessageId, replyId: args.replyId, text, ...(args.forceRepeat ? { forceRepeat: true } : {}), ...(args.separateFromChatRequestId ? { separateFromChatRequestId: args.separateFromChatRequestId } : {}) });
    if (claim.state === "sent") return { ok: true, duplicate: true };
    if (claim.state === "already_sent") return { ok: false, alreadySent: true };
    if (claim.state === "busy") return { ok: false, busy: true };
    if (claim.state === "uncertain") return { ok: false, uncertain: true };
    if (claim.state !== "claimed") return { ok: false, uncertain: true };
    const replyTo = gafferReplyAddress(claim.thread.replyKey);
    if (!replyTo) {
      await ctx.runMutation(internal.emailInbox.markEmailReplyRetryable, { threadId: args.threadId, outboundId: claim.outboundId, kind: "preflight", error: "Gaffer email reply route is not configured" });
      throw new Error("Gaffer email reply route is not configured");
    }
    let delivery: { sent: boolean; ambiguous?: boolean; messageId?: string; resendEmailId?: string; gmailThreadId?: string };
    try {
      delivery = await ctx.runAction(internal.emailMailer.sendBusinessReply, {
        to: claim.thread.email,
        subject: replySubject(claim.inbound.providerThreadId ? claim.inbound.subject : claim.thread.subject),
        html: safeHtml(text),
        replyTo,
        deliveryKey: claim.deliveryKey,
        inReplyTo: claim.inReplyTo,
        ...(claim.inbound.providerThreadId && claim.inReplyTo ? { providerThreadId: claim.inbound.providerThreadId } : {}),
        references: claim.references,
      });
    } catch {
      await ctx.runMutation(internal.emailInbox.markChatOwnerReplyUncertain, { threadId: args.threadId, outboundId: claim.outboundId });
      return { ok: false, uncertain: true };
    }
    if (!delivery.sent) {
      if (delivery.ambiguous) {
        await ctx.runMutation(internal.emailInbox.markChatOwnerReplyUncertain, { threadId: args.threadId, outboundId: claim.outboundId });
        return { ok: false, uncertain: true };
      }
      await ctx.runMutation(internal.emailInbox.markEmailReplyRetryable, { threadId: args.threadId, outboundId: claim.outboundId, kind: "provider_rejected", error: "The email provider did not accept the reply." });
      throw new Error("The email reply could not be sent.");
    }
    try {
      await ctx.runMutation(internal.emailInbox.finishOwnerReply, {
        threadId: args.threadId,
        outboundId: claim.outboundId,
        text,
        ...(delivery.messageId ? { messageId: delivery.messageId } : {}),
        ...(delivery.resendEmailId ? { resendEmailId: delivery.resendEmailId } : {}),
        ...(delivery.gmailThreadId ? { gmailThreadId: delivery.gmailThreadId } : {}),
        inReplyTo: claim.inReplyTo,
        references: claim.references,
      });
    } catch {
      await ctx.runMutation(internal.emailInbox.markChatOwnerReplyUncertain, { threadId: args.threadId, outboundId: claim.outboundId });
      return { ok: false, uncertain: true };
    }
    return { ok: true };
  },
});

export const reserveCheckoutCartEmail = internalMutation({
  args: {
    email: v.string(),
    accountId: v.optional(v.id("accounts")),
    shareKey: v.string(),
    text: v.string(),
    profileMessageId: v.optional(v.id("messages")),
    chatSender: v.optional(v.union(v.literal("bot"), v.literal("owner"))),
  },
  handler: async (ctx, args) => {
    const email = args.email.trim().toLowerCase();
    const text = args.text.trim().slice(0, 12_000);
    if (!EMAIL_ADDRESS_RE.test(email) || !/^[A-Za-z0-9_-]{43}$/.test(args.shareKey) || !text) throw new Error("Check the rental kit email and try again.");
    const now = Date.now();
    const cart = await ctx.db.query("checkout_carts").withIndex("by_share", (q: any) => q.eq("shareKey", args.shareKey)).unique();
    if (!cart || cart.expiresAt <= now || cart.email !== email || args.accountId && cart.accountId !== args.accountId) {
      throw new Error("This rental kit link is no longer available. Build a new kit and try again.");
    }
    if (args.profileMessageId) {
      const profileMessage = await ctx.db.get(args.profileMessageId);
      if (!profileMessage || !args.accountId || profileMessage.accountId !== args.accountId) throw new Error("The rental chat card could not be linked to this email.");
    }

    const deliveryKey = `checkout-cart:${args.shareKey}`;
    const providerId = `out:${deliveryKey}`;
    const existing = await ctx.db.query("email_messages").withIndex("by_provider", (q: any) => q.eq("providerId", providerId)).first();
    if (existing) {
      if (existing.recipient !== email || existing.text !== text) throw new Error("This rental kit email key is already in use.");
      if (existing.state === "sent") return { state: "sent" as const };
      if (existing.state === "uncertain") return { state: "uncertain" as const };
      if (existing.state === "processing" && (existing.leaseUntil ?? 0) > now) return { state: "busy" as const };
      const thread = await ctx.db.get(existing.threadId);
      if (!thread) throw new Error("The rental kit email thread could not be found.");
      if (existing.state === "processing" || existing.state !== "failed" || !emailReplyFailureIsRetryable(existing)) {
        await makeReplyDeliveryUncertain(ctx, thread, existing);
        return { state: "uncertain" as const };
      }
      if (await unresolvedReplyDelivery(ctx, thread, null, now, true)) return { state: "uncertain" as const };
      const replyKey = thread.replyKey ?? makeReplyKey();
      if (!thread.replyKey) await ctx.db.patch(thread._id, { replyKey });
      const inReplyTo = existing.inReplyTo;
      const references = existing.references ?? [];
      await ctx.db.patch(existing._id, {
        state: "processing",
        leaseUntil: now + LEASE_MS,
        error: undefined,
        chatSender: existing.chatSender ?? args.chatSender ?? "owner",
        ...(args.profileMessageId ? { profileMessageId: args.profileMessageId } : {}),
      });
      return { state: "claimed" as const, threadId: thread._id, replyKey, outboundId: existing._id, deliveryKey, subject: existing.subject, inReplyTo, references, providerThreadId: existing.providerThreadId };
    }

    const candidateAccount = args.accountId ? await ctx.db.get(args.accountId) : null;
    if (args.accountId && (!candidateAccount || candidateAccount.email?.trim().toLowerCase() !== email)) {
      throw new Error("The selected customer email changed. Refresh the account and try again.");
    }
    const account = candidateAccount && hasVerifiedRentalEmail(candidateAccount)
      ? candidateAccount
      : null;
    const kitSubject = "Your DB Cinema Rentals rental kit";
    const recentThreads = await ctx.db.query("email_threads")
      .withIndex("by_email_updated", (q: any) => q.eq("email", email))
      .order("desc")
      .take(20);
    let thread = recentThreads.find((row: any) => subjectKey(row.subject) === subjectKey(kitSubject) && now - row.updatedAt < 30 * 86_400_000 &&
      (account ? row.accountId === account._id : row.accountId === undefined)) ?? null;
    if (!thread) {
      const threadId = await ctx.db.insert("email_threads", {
        email,
        name: candidateAccount?.name,
        subject: kitSubject,
        replyKey: makeReplyKey(),
        accountId: account?._id,
        verifiedRenterEmail: account ? email : undefined,
        status: "open",
        createdAt: now,
        updatedAt: now,
        lastAt: now,
        lastDirection: "out",
        lastText: text.slice(0, 280),
        unreadOwner: 0,
      });
      thread = await ctx.db.get(threadId);
    } else {
      await ctx.db.patch(thread._id, {
        ...(account ? { accountId: account._id, verifiedRenterEmail: email } : {}),
        replyKey: thread.replyKey ?? makeReplyKey(),
        ...(candidateAccount?.name && !thread.name ? { name: candidateAccount.name } : {}),
        status: thread.status === "closed" ? "open" : thread.status,
      });
      thread = await ctx.db.get(thread._id);
    }
    if (!thread) throw new Error("The rental kit email thread could not be created.");
    if (await unresolvedReplyDelivery(ctx, thread, null, now, true)) return { state: "uncertain" as const };
    const replyKey = thread.replyKey ?? makeReplyKey();
    if (!thread.replyKey) await ctx.db.patch(thread._id, { replyKey });

    const latest = await replyAnchor(ctx, thread);
    const inReplyTo = latest?.messageId;
    const references = [...new Set([...(latest?.references ?? []), inReplyTo].filter((value): value is string => typeof value === "string" && value.length > 0))].slice(-20);
    const subject = latest?.messageId ? replySubject(latest.providerThreadId ? latest.subject : thread.subject) : thread.subject;
    const providerThreadId = latest?.providerThreadId && inReplyTo ? latest.providerThreadId : undefined;
    const outboundId = await ctx.db.insert("email_messages", {
      threadId: thread._id,
      direction: "out",
      chatSender: args.chatSender ?? "owner",
      sender: OWNER_EMAIL,
      recipient: email,
      subject,
      text,
      at: now,
      providerId,
      state: "processing",
      leaseUntil: now + LEASE_MS,
      inReplyTo,
      references,
      ...(providerThreadId ? { providerThreadId } : {}),
      humanRequested: false,
      ...(args.profileMessageId ? { profileMessageId: args.profileMessageId } : {}),
    });
    return { state: "claimed" as const, threadId: thread._id, replyKey, outboundId, deliveryKey, subject, inReplyTo, references, providerThreadId };
  },
});

export const markCheckoutCartEmailUncertain = internalMutation({
  args: { threadId: v.id("email_threads"), outboundId: v.id("email_messages") },
  handler: async (ctx, { threadId, outboundId }) => {
    const thread = await ctx.db.get(threadId), outbound = await ctx.db.get(outboundId);
    if (!thread || !outbound || outbound.threadId !== threadId || outbound.direction !== "out" || !outbound.providerId?.startsWith("out:checkout-cart:")) throw new Error("The rental kit email could not be reconciled.");
    return { state: await makeReplyDeliveryUncertain(ctx, thread, outbound) };
  },
});

export const sendCheckoutCartEmail = internalAction({
  args: {
    email: v.string(),
    accountId: v.optional(v.id("accounts")),
    shareKey: v.string(),
    chatSender: v.optional(v.union(v.literal("bot"), v.literal("owner"))),
    profileMessageId: v.optional(v.id("messages")),
  },
  handler: async (ctx, args): Promise<{ sent: boolean; duplicate?: boolean; busy?: boolean; uncertain?: boolean }> => {
    if (!await businessEmailReady(ctx)) throw new Error("Business email sending is not configured.");
    if (!/^[A-Za-z0-9_-]{43}$/.test(args.shareKey)) throw new Error("This rental kit link is invalid.");
    const url = checkoutCartUrl(args.shareKey);
    const text = `Your rental kit is ready.\n\nContinue as a guest at checkout; you do not need an account first. Review your kit: ${url}\n\nUse your own contact details and the same email address at checkout. Once your rental is paid and confirmed, we will automatically create or connect your DB Cinema account and send a separate, one-time sign-in link. That link is valid for one hour; after signing in, you can set a password in Account → Security.\n\nThis private kit link expires in seven days. Availability and final pricing are checked at checkout; opening the link does not reserve items or take payment.`;
    const claim = await ctx.runMutation(internal.emailInbox.reserveCheckoutCartEmail, { ...args, text });
    if (claim.state === "sent") return { sent: true, duplicate: true };
    if (claim.state === "busy") return { sent: false, busy: true };
    if (claim.state === "uncertain") return { sent: false, uncertain: true };
    const replyTo = gafferReplyAddress(claim.replyKey);
    if (!replyTo) {
      await ctx.runMutation(internal.emailInbox.markEmailReplyRetryable, { threadId: claim.threadId, outboundId: claim.outboundId, kind: "preflight", error: "Gaffer email reply route is not configured" });
      return { sent: false };
    }
    const html = `<div style="margin:0;background:#101111;padding:32px 16px;color:#f6f0e8;font-family:Arial,sans-serif"><div style="max-width:520px;margin:auto;border:1px solid #ffffff22;border-radius:20px;background:linear-gradient(145deg,#25211d,#141515);padding:28px"><p style="margin:0 0 10px;color:#dfb98f;font-size:11px;letter-spacing:.16em;text-transform:uppercase">DB Cinema Rentals</p><h1 style="margin:0 0 12px;font-family:Georgia,serif;font-size:26px">Your rental kit is ready</h1><p style="color:#c9c4be;line-height:1.6">Continue as a guest at checkout; you do not need an account first. Use your own contact details and the same email address.</p><p style="margin:24px 0"><a href="${url}" style="display:inline-block;border-radius:999px;background:#d9ad80;padding:13px 22px;color:#17130f;text-decoration:none;font-weight:700">Continue to guest checkout</a></p><p style="color:#c9c4be;line-height:1.6">Once your rental is paid and confirmed, we will automatically create or connect your DB Cinema account and send a separate, one-time sign-in link. It is valid for one hour. After signing in, you can set a password in Account → Security.</p><p style="color:#aaa39c;font-size:12px;line-height:1.6">This private kit link expires in seven days. Availability and final pricing are checked again at checkout. Items are not reserved by opening this link.</p></div></div>`;
    let delivery: { sent: boolean; ambiguous?: boolean; messageId?: string; resendEmailId?: string; gmailThreadId?: string };
    try {
      delivery = await ctx.runAction(internal.emailMailer.sendBusinessReply, {
        to: args.email.trim().toLowerCase(),
        subject: claim.subject,
        html,
        replyTo,
        deliveryKey: claim.deliveryKey,
        ...(claim.inReplyTo ? { inReplyTo: claim.inReplyTo } : {}),
        ...(claim.providerThreadId ? { providerThreadId: claim.providerThreadId } : {}),
        references: claim.references,
      });
    } catch {
      await ctx.runMutation(internal.emailInbox.markCheckoutCartEmailUncertain, { threadId: claim.threadId, outboundId: claim.outboundId });
      return { sent: false, uncertain: true };
    }
    if (!delivery.sent) {
      if (delivery.ambiguous) {
        await ctx.runMutation(internal.emailInbox.markCheckoutCartEmailUncertain, { threadId: claim.threadId, outboundId: claim.outboundId });
        return { sent: false, uncertain: true };
      }
      await ctx.runMutation(internal.emailInbox.markEmailReplyRetryable, { threadId: claim.threadId, outboundId: claim.outboundId, kind: "provider_rejected", error: "The rental kit email was rejected." });
      return { sent: false };
    }
    try { await ctx.runMutation(internal.emailInbox.finishOwnerReply, {
      threadId: claim.threadId,
      outboundId: claim.outboundId,
      text,
      ...(delivery.messageId ? { messageId: delivery.messageId } : {}),
      ...(delivery.resendEmailId ? { resendEmailId: delivery.resendEmailId } : {}),
      ...(delivery.gmailThreadId ? { gmailThreadId: delivery.gmailThreadId } : {}),
      ...(claim.inReplyTo ? { inReplyTo: claim.inReplyTo } : {}),
      references: claim.references,
    }); } catch {
      await ctx.runMutation(internal.emailInbox.markCheckoutCartEmailUncertain, { threadId: claim.threadId, outboundId: claim.outboundId });
      return { sent: false, uncertain: true };
    }
    return { sent: true, duplicate: false };
  },
});

type OwnerReplyOutcome = { ok: boolean; duplicate?: boolean; alreadySent?: boolean; busy?: boolean; uncertain?: boolean };
type RentalEmailTarget = { bookingId: Id<"bookings">; accountId: Id<"accounts">; expectedEmail: string };

async function dispatchReservedOwnerReply(
  ctx: ActionCtx,
  claim: { state: "sent" | "already_sent" | "busy" | "uncertain" } | {
    state: "claimed";
    thread: { _id: Id<"email_threads">; email: string; replyKey: string };
    outboundId: Id<"email_messages">;
    subject: string;
    inReplyTo?: string;
    references: string[];
    providerThreadId?: string;
  },
  text: string,
  deliveryKey: string,
  rental?: RentalEmailTarget,
): Promise<OwnerReplyOutcome> {
  if (claim.state === "sent") return { ok: true, duplicate: true };
  if (claim.state === "already_sent") return { ok: false, alreadySent: true };
  if (claim.state === "busy") return { ok: false, busy: true };
  if (claim.state === "uncertain") return { ok: false, uncertain: true };
  if (claim.state !== "claimed") return { ok: false, uncertain: true };
  const threadId = claim.thread._id;
  const replyTo = gafferReplyAddress(claim.thread.replyKey);
  if (!replyTo) {
    await ctx.runMutation(internal.emailInbox.markEmailReplyRetryable, { threadId, outboundId: claim.outboundId, kind: "preflight", error: "Gaffer email reply route is not configured" });
    throw new Error("Gaffer email reply route is not configured");
  }
  let html = safeHtml(text);
  if (rental) {
    if (!await ctx.runQuery(internal.emailInbox.rentalOwnerEmailRecipientCurrent, rental)) {
      await ctx.runMutation(internal.emailInbox.markEmailReplyRetryable, { threadId, outboundId: claim.outboundId, kind: "preflight", error: "Verified rental email changed" });
      throw Error("The verified rental email changed. Refresh the conversation before sending.");
    }
    const conversation = new URL("/account", "https://dbcinemarentals.com");
    conversation.searchParams.set("rental", String(rental.bookingId));
    conversation.hash = "chat";
    html += `<p><a href="${escapeHtml(conversation.toString())}" style="display:inline-block;background:#c18c62;color:#17120f;text-decoration:none;font-weight:600;padding:11px 16px;border-radius:8px">Open rental conversation</a></p>`;
  }
  let delivery: { sent: boolean; ambiguous?: boolean; messageId?: string; resendEmailId?: string; gmailThreadId?: string };
  try {
    delivery = await ctx.runAction(internal.emailMailer.sendBusinessReply, {
      to: claim.thread.email,
      subject: claim.subject,
      html,
      replyTo,
      deliveryKey,
      inReplyTo: claim.inReplyTo,
      ...(claim.providerThreadId ? { providerThreadId: claim.providerThreadId } : {}),
      references: claim.references,
    });
  } catch {
    await ctx.runMutation(internal.emailInbox.markChatOwnerReplyUncertain, { threadId, outboundId: claim.outboundId });
    return { ok: false, uncertain: true };
  }
  if (!delivery.sent) {
    if (delivery.ambiguous) {
      await ctx.runMutation(internal.emailInbox.markChatOwnerReplyUncertain, { threadId, outboundId: claim.outboundId });
      return { ok: false, uncertain: true };
    }
    await ctx.runMutation(internal.emailInbox.markEmailReplyRetryable, { threadId, outboundId: claim.outboundId, kind: "provider_rejected", error: "The email provider did not accept the reply." });
    throw new Error("The email reply could not be sent.");
  }
  try {
    await ctx.runMutation(internal.emailInbox.finishOwnerReply, { threadId, outboundId: claim.outboundId, text, ...(delivery.messageId ? { messageId: delivery.messageId } : {}), ...(delivery.resendEmailId ? { resendEmailId: delivery.resendEmailId } : {}), ...(delivery.gmailThreadId ? { gmailThreadId: delivery.gmailThreadId } : {}), inReplyTo: claim.inReplyTo, references: claim.references });
  } catch {
    await ctx.runMutation(internal.emailInbox.markChatOwnerReplyUncertain, { threadId, outboundId: claim.outboundId });
    return { ok: false, uncertain: true };
  }
  return { ok: true };
}

export const sendOwnerReply = action({
  args: { token: v.string(), threadId: v.id("email_threads"), replyId: v.string(), text: v.string(), forceRepeat: v.optional(v.boolean()), separateFromChatRequestId: v.optional(v.string()) },
  handler: async (ctx, args): Promise<OwnerReplyOutcome> => {
    if (!checkAdminToken(args.token)) throw new Error("unauthorized");
    if (!isOwnerReplyId(args.replyId)) throw new Error("Invalid email reply request.");
    const text = args.text.trim();
    if (!text) throw new Error("Write a reply first.");
    if (text.length > 12_000) throw new Error("Email replies must be 12,000 characters or fewer.");
    const deliveryKey = `email-owner:${args.threadId}:${args.replyId}`;
    const claim = await ctx.runMutation(internal.emailInbox.reserveOwnerReply, { threadId: args.threadId, replyId: args.replyId, text, ...(args.forceRepeat ? { forceRepeat: true } : {}), ...(args.separateFromChatRequestId ? { separateFromChatRequestId: args.separateFromChatRequestId } : {}) });
    return dispatchReservedOwnerReply(ctx, claim, text, deliveryKey);
  },
});

export const sendRentalOwnerEmail = action({
  args: { token: v.string(), bookingId: v.id("bookings"), accountId: v.id("accounts"), expectedEmail: v.string(), replyId: v.string(), text: v.string() },
  handler: async (ctx, { replyId, text: draft, token, ...rental }): Promise<OwnerReplyOutcome> => {
    const text = draft.trim();
    if (!isOwnerReplyId(replyId) || !text || text.length > 2_000) throw Error("Write a message up to 2,000 characters.");
    if (!scopedRentalEmailAdminSession() && !checkAdminToken(token)) throw Error("unauthorized");
    if (!await businessEmailReady(ctx)) throw Error("Business email sending is not configured.");
    const claim = await ctx.runMutation(internal.emailInbox.reserveOwnerReply, { rental: { ...rental, token }, replyId, text });
    return dispatchReservedOwnerReply(ctx, claim, text, `email-owner:rental:${rental.bookingId}:${replyId}`, rental);
  },
});

/** Only authenticated, verified ownership can attach pre-signup email history. */
export const claimForAccount = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const account = await accountForToken(ctx, token);
    if (!account || !account.emailVerifiedAt || account.emailVerificationRequired || account.blockedAt != null) return { ok: false };
    const verifiedAccount = await verifiedAccountForEmail(ctx, account.email.trim().toLowerCase());
    if (verifiedAccount?._id !== account._id) return { ok: false };
    await ctx.scheduler.runAfter(0, internal.emailInbox.linkVerifiedHistory, { accountId: account._id, cursor: null });
    return { ok: true };
  },
});

export const linkVerifiedHistory = internalMutation({
  args: { accountId: v.id("accounts"), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { accountId, cursor }) => {
    const account = await ctx.db.get(accountId);
    if (!account || !account.emailVerifiedAt || account.emailVerificationRequired || account.blockedAt != null) return;
    const email = account.email.trim().toLowerCase();
    const verifiedAccount = await verifiedAccountForEmail(ctx, email);
    if (verifiedAccount?._id !== accountId) return;
    const page = await ctx.db.query("email_threads").withIndex("by_email_updated", q => q.eq("email", email)).paginate({ cursor, numItems: 10 });
    for (const thread of page.page) {
      if (thread.quarantineReason) continue;
      if (thread.accountId && thread.accountId !== accountId) continue;
      if (thread.verifiedRenterEmail && thread.verifiedRenterEmail.trim().toLowerCase() !== email) continue;
      if (!thread.accountId || !thread.verifiedRenterEmail || thread.accountOwnershipProof?.accountId !== accountId || thread.accountOwnershipProof.email !== email) {
        await ctx.db.patch(thread._id, { accountId, verifiedRenterEmail: email, accountOwnershipProof: { accountId, email, verifiedAt: Date.now() } });
      }
      await ctx.scheduler.runAfter(0, internal.emailInbox.copyVerifiedHistory, { accountId, threadId: thread._id, cursor: null });
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.emailInbox.linkVerifiedHistory, { accountId, cursor: page.continueCursor });
  },
});

export const copyVerifiedHistory = internalMutation({
  args: { accountId: v.id("accounts"), threadId: v.id("email_threads"), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { accountId, threadId, cursor }) => {
    const account = await ctx.db.get(accountId), thread = await ctx.db.get(threadId);
    const email = account?.email?.trim().toLowerCase();
    if (!account || !thread || thread.quarantineReason || !email || thread.accountId !== accountId || thread.email.trim().toLowerCase() !== email || thread.verifiedRenterEmail?.trim().toLowerCase() !== email || !account.emailVerifiedAt || account.emailVerificationRequired || account.blockedAt != null) return;
    const verifiedAccount = await verifiedAccountForEmail(ctx, email);
    if (verifiedAccount?._id !== accountId) return;
    const threadBookingId = await verifiedEmailBookingId(ctx, thread, thread.bookingId, account);
    if (thread.bookingId && !threadBookingId) return;
    const page = await ctx.db.query("email_messages").withIndex("by_thread_at", q => q.eq("threadId", threadId)).order("asc").paginate({ cursor, numItems: 40 });
    for (const message of page.page) {
      if (typeof message.text !== "string") continue;
      if (message.quarantineReason) continue;
      if (message.direction === "out" && message.state !== "sent") continue;
      const latestInbound = thread.latestInboundMessageId ? await ctx.db.get(thread.latestInboundMessageId) : null;
      if (message.direction === "in" && (!latestInbound || latestInbound.at < message.at)) {
        await ctx.db.patch(thread._id, { latestInboundMessageId: message._id });
        thread.latestInboundMessageId = message._id;
      }
      const messageBookingId = await historyBookingId(ctx, account, message);
      if (message.bookingId && (!messageBookingId || (threadBookingId && messageBookingId !== threadBookingId))) continue;
      const bookingId = message.bookingId ? messageBookingId : threadBookingId ?? messageBookingId;
      if (bookingId && !message.bookingId) await ctx.db.patch(message._id, { bookingId });
      if (message.profileMessageId) {
        const existing = await ctx.db.get(message.profileMessageId);
        if (
          existing?.accountId === accountId &&
          existing.meta?.channel === "email" &&
          existing.meta?.emailThreadId === String(threadId) &&
          existing.meta?.emailMessageId === String(message._id) &&
          bookingId &&
          !existing.bookingId
        ) {
          await ctx.db.patch(existing._id, { bookingId });
          await upsertBackfilledChatThread(ctx, accountId, bookingId, message, thread);
        }
        continue;
      }
      // Preserve original timestamps; backfill must not emit a new renter message or alert.
      const id = await ctx.db.insert("messages", {
        accountId,
        ...(bookingId ? { bookingId } : {}),
        sender: chatSenderForEmailMessage(message),
        text: redactAccountBearerLinks(message.text),
        at: message.at,
        readByOwner: true,
        threadCounted: true,
        meta: { channel: "email", emailThreadId: String(threadId), emailMessageId: String(message._id) },
      });
      await ctx.db.patch(message._id, { profileMessageId: id, ...(bookingId ? { bookingId } : {}) });
      await upsertBackfilledChatThread(ctx, accountId, bookingId, message, thread);
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.emailInbox.copyVerifiedHistory, { accountId, threadId, cursor: page.continueCursor });
  },
});

/** Prepare a private, expiring rental basket without sending another email. */
export const prepareQuotedCart = mutation({
  args: { secret: v.string(), inboundId: v.id("email_messages"), shareKey: v.string(), lines: v.array(cartLine), gmailLease: gmailLeaseValidator },
  handler: async (ctx, a) => {
    assertInboundSecret(a.secret);
    if (!/^[A-Za-z0-9_-]{43}$/.test(a.shareKey) || !a.lines.length || a.lines.length > 100 || a.lines.some(line => !Number.isSafeInteger(line.qty ?? 1) || (line.qty ?? 1) < 1 || (line.qty ?? 1) > 10) || a.lines.reduce((sum, line) => sum + (line.qty ?? 1), 0) > 100) throw new Error("Invalid proposed basket");
    const inbound = await ctx.db.get(a.inboundId);
    const thread = inbound && await ctx.db.get(inbound.threadId);
    if (!inbound || inbound.direction !== "in" || !thread || inbound.state !== "processing") throw new Error("Email is not claimed");
    await assertCurrentGmailLease(ctx, inbound.providerId, a.gmailLease);
    if (!inbound.humanRequested && await newerAutomaticEmail(ctx, thread, inbound)) {
      return { ok: false, superseded: true };
    }
    if (existingRentalEquipmentTarget(await historyFor(ctx, thread, inbound.bookingId, false, inbound))) {
      return { ok: false, existingRentalAddition: true };
    }
    const existing = await ctx.db.query("checkout_carts").withIndex("by_share", q => q.eq("shareKey", a.shareKey)).unique();
    if (existing) return { ok: true };
    for (const line of a.lines) if (line.start === undefined || line.end === undefined || !Number.isSafeInteger(line.start) || !Number.isSafeInteger(line.end) || line.end < line.start || line.end - line.start > 365 * 86400000 || !!line.pickupTime !== !!line.returnTime || (line.pickupTime && (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(line.pickupTime) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(line.returnTime!) || (line.start === line.end && line.returnTime! <= line.pickupTime))) || !await ctx.db.get(line.listingId)) throw new Error("Invalid proposed item");
    await ctx.db.insert("checkout_carts", { email: thread.email, accountId: thread.accountId, shareKey: a.shareKey, lines: a.lines, createdAt: Date.now(), expiresAt: Date.now() + 7 * 86400000 });
    return { ok: true };
  },
});
