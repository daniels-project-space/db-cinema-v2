import { queueRenterNotification, renterPushNotice } from "./renterPush";
import { acknowledgeOwnerNotificationPage, queueOwnerNotification } from "./adminPush";
import { rentalOwnedByAccount } from "./rentalAccount";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { bindPendingCaseArchives, chatCaseArchiveStatus } from "./chatCaseArchive";
import { reopenThreadAttachmentRetention } from "./supportAttachmentRetention";
import { RENTAL_CHANGE_REQUEST_LABELS, RENTAL_REQUEST_ALERT_PREFIX } from "../../shared/adminNotificationPresentation";

export const GAFFER_AUTO_RESUME_MS = 4 * 60 * 60 * 1000;
/** Shared boundaries for customer and owner rental conversations. */
export async function accountForToken(ctx: any, token: string, requireExpiry = false) {
  const s = await ctx.db
    .query("sessions")
    .withIndex("by_token", (q: any) => q.eq("token", token))
    .first();
  if (!s || (requireExpiry && !Number.isFinite(s.expiresAt)) || (s.expiresAt != null && (!Number.isFinite(s.expiresAt) || s.expiresAt <= Date.now()))) return null;
  const account=await ctx.db.get(s.accountId);return !account||account.blockedAt!=null||account.emailVerificationRequired===true?null:account;
}
export async function enforceRenterMessageRate(ctx: any, accountId: any) {
  const recent = await ctx.db.query("messages")
    .withIndex("by_account_sender_at", (q: any) => q.eq("accountId", accountId).eq("sender", "renter").gt("at", Date.now() - 30_000))
    .take(6);
  if (recent.length >= 6)
    throw new Error("You're sending messages a little too fast — give us a moment to catch up.");
}

export async function ownedBooking(ctx: any, account: any, bookingId: any) {
  const b = await ctx.db.get(bookingId);
  if (
    !await rentalOwnedByAccount(ctx,b,account)
  )
    throw new Error("This rental is not available to your account.");
  return b;
}
export async function rentalThread(ctx: any, accountId: any, bookingId?: any) {
  return ctx.db
    .query("chat_threads")
    .withIndex("by_account_booking", (q: any) =>
      q.eq("accountId", accountId).eq("bookingId", bookingId),
    )
    .first();
}
export function activeChatNotificationPrompt(thread?: Pick<Doc<"chat_threads">, "notificationPromptMessageId" | "gafferProviderFailureFirstMessageId"> | null) {
  const anchor = thread?.notificationPromptMessageId;
  return anchor === thread?.gafferProviderFailureFirstMessageId ? undefined : anchor;
}

export function clearedGafferProviderFailure(thread: Pick<Doc<"chat_threads">, "notificationPromptMessageId" | "gafferProviderFailureFirstMessageId">) {
  return {
    gafferProviderFailureFirstMessageId: undefined,
    gafferProviderFailureAlerted: undefined,
    ...(thread.notificationPromptMessageId && !activeChatNotificationPrompt(thread) ? { notificationPromptMessageId: undefined } : {}),
  };
}

export async function scheduleGafferAutoResume(ctx: any, accountId: any, bookingId?: any) {
  let thread = await rentalThread(ctx, accountId, bookingId);
  if (!thread?.escalated) return;
  const anchor = thread.lastHumanActivityAt ?? thread.escalatedAt ?? thread.updatedAt;
  if (!Number.isSafeInteger(anchor)) return;
  // Backfill legacy human handoffs once. Subsequent renter/system messages must not
  // restart the four-hour clock; only an owner reply moves lastHumanActivityAt.
  if (thread.escalatedAt == null && thread.lastHumanActivityAt == null) {
    await ctx.db.patch(thread._id, { escalatedAt: anchor });
    thread = { ...thread, escalatedAt: anchor };
  }
  await ctx.db.patch(thread._id, {
    ...clearedGafferProviderFailure(thread),
    gafferResumeRecoveryAt: Math.max(Date.now(), anchor + GAFFER_AUTO_RESUME_MS) + 60_000,
    gafferResumeRecoveryAttempts: 0,
    gafferResumeSuspendedGeneration: undefined,
  });
  await ctx.scheduler.runAfter(Math.max(0, anchor + GAFFER_AUTO_RESUME_MS - Date.now()), internal.chat.autoResumeGaffer, {
    accountId,
    bookingId,
    expectedUpdatedAt: anchor,
    expectedActivityAt: anchor,
    expectedGeneration: thread.gafferGeneration ?? 0,
  });
}
export async function startRentalRequestHandoff(ctx:any,accountId:any,bookingId:any){
  const thread=await rentalThread(ctx,accountId,bookingId),now=Date.now();
  if(thread)await ctx.db.patch(thread._id,{escalated:true,...(!thread.escalated?{escalatedAt:now,lastHumanActivityAt:undefined,tgMessageId:undefined,gafferGeneration:(thread.gafferGeneration??0)+1}:{})});
  else await ctx.db.insert("chat_threads",{accountId,bookingId,escalated:true,escalatedAt:now,gafferGeneration:1,updatedAt:now,unreadOwner:0,unreadRenter:0});
  await scheduleGafferAutoResume(ctx,accountId,bookingId);
}
export async function postRentalMessage(
  ctx: any,
  a: {
    accountId: any;
    bookingId?: any;
    sender: "renter" | "bot" | "system" | "owner";
    text: string;
    meta?: any;
    clientRequestId?: string;
    deferOwnerAlert?: boolean;
    ownerAlertSource?: "email_inbox";
  },
) {
  if (a.bookingId)
    await ownedBooking(ctx, await ctx.db.get(a.accountId), a.bookingId);
  const thread = await rentalThread(ctx, a.accountId, a.bookingId);
  const clock = Date.now();
  const now = Math.max(clock, (thread?.updatedAt ?? 0) + 1);
  const firstExistingRenterMessage = a.sender === "renter" && !thread?.firstRenterMessageId
    ? await ctx.db.query("messages")
        .withIndex("by_booking_account_sender_at", (q: any) => q.eq("bookingId", a.bookingId).eq("accountId", a.accountId).eq("sender", "renter"))
        .order("asc")
        .first()
    : null;
  const caseStatus = a.bookingId ? await chatCaseArchiveStatus(ctx, a.bookingId, a.accountId) : "none";
  const caseArchived = caseStatus === "archived";
  const { deferOwnerAlert, ownerAlertSource, ...message } = a;
  const id = await ctx.db.insert("messages", {
    ...message,
    at: now,
    readByOwner: a.sender !== "renter",
    threadCounted: true,
  });
  if (a.sender === "renter" || a.sender === "owner") {
    const saved = await ctx.db.get(id);
    await acknowledgeOwnerNotificationPage(ctx, {
      accountId: a.accountId,
      bookingId: a.bookingId,
      through: Date.now(),
      kind: "gaffer_handled",
      marker: { at: now, creationTime: saved._creationTime },
    });
    if (a.sender === "owner" && thread?.gafferProviderFailureFirstMessageId) await acknowledgeOwnerNotificationPage(ctx, {accountId:a.accountId,bookingId:a.bookingId,through:Date.now(),kind:"gaffer_provider_failure"});
  }
  let threadId=thread?._id;
  const patch = {
    ...(a.sender === "renter" && !thread?.firstRenterMessageId ? { firstRenterMessageId: firstExistingRenterMessage?._id ?? id } : {}),
    ...(a.sender === "owner" && thread?.firstRenterMessageId && !activeChatNotificationPrompt(thread) ? { notificationPromptMessageId: id } : {}),
    ...reopenThreadAttachmentRetention(thread, clock),
    caseArchivedAt: caseArchived ? thread?.caseArchivedAt ?? now : undefined,
    updatedAt: now,
    lastMessage: a.text.slice(0, 160),
    lastSender: a.sender,
    unreadOwner: (thread?.unreadOwner ?? 0) + (a.sender === "renter" ? 1 : 0),
    unreadRenter: (thread?.unreadRenter ?? 0) + (a.sender !== "renter" ? 1 : 0),
    ...(a.sender === "owner" && thread?.escalated ? { lastHumanActivityAt: now } : {}),
    ...(a.sender === "owner" ? {gafferProviderFailureFirstMessageId:undefined,gafferProviderFailureAlerted:undefined} : {}),
  };
  if (thread) await ctx.db.patch(thread._id, patch);
  else {
    threadId=await ctx.db.insert("chat_threads", {
      accountId: a.accountId,
      bookingId: a.bookingId,
      escalated: false,
      ...patch,
    });
  }
  if (caseArchived && a.bookingId && threadId) {
    const currentThread = await ctx.db.get(threadId);
    if (currentThread) await bindPendingCaseArchives(ctx, currentThread, true);
  }
  if (thread?.escalated && a.sender === "owner") await scheduleGafferAutoResume(ctx, a.accountId, a.bookingId);
  if (a.bookingId)
    await ctx.db.patch(a.bookingId, {
      chatUpdatedAt: now,
      chatUnreadOwner: patch.unreadOwner,
      chatUnreadRenter: patch.unreadRenter,
    });
  if (a.sender === "renter" && ownerAlertSource !== "email_inbox" && (!deferOwnerAlert || thread?.escalated)) {
    const requestKind = a.meta?.kind === "active_replacement_enquiry" ? "Equipment replacement" : a.meta?.kind === "equipment_addition_enquiry" ? "Equipment enquiry" : a.meta?.kind === "extension_request" ? "Extension" : a.meta?.kind === "active_exchange_interest" ? "Equipment estimate" : a.meta?.type === "rental_change_request" && typeof a.meta.kind === "string" &&
      Object.prototype.hasOwnProperty.call(RENTAL_CHANGE_REQUEST_LABELS, a.meta.kind)
      ? RENTAL_CHANGE_REQUEST_LABELS[a.meta.kind as keyof typeof RENTAL_CHANGE_REQUEST_LABELS]
      : undefined;
    await queueOwnerNotification(ctx, {
      eventKey: `renter-message:${id}`, kind: "renter_message", accountId: a.accountId, bookingId: a.bookingId,
      title: requestKind ? RENTAL_REQUEST_ALERT_PREFIX + requestKind : a.bookingId ? "New rental message" : "New support message",
      body: requestKind ? "Review the renter’s request in the rental chat." : a.bookingId ? "A renter replied in a rental conversation. Tap to open it." : "A renter sent a general enquiry. Tap to open it.",
    });
  }
  if (a.sender === "owner" || a.sender === "bot" || a.sender === "system") await queueRenterNotification(ctx, {
    eventKey: `rental-message:${id}`, kind: a.sender === "system" ? "booking" : "messages",
    notice: renterPushNotice(a.sender, a.bookingId, a.meta),
    accountId: a.accountId, bookingId: a.bookingId, messageAt: now, messageId: id,
    ...(a.sender === "system" && a.meta?.kind === "rental_chat_reminder" && Number.isSafeInteger(a.meta?.reminderDueAt) ? {reminderDueAt:a.meta.reminderDueAt} : {}),
  });
  return id;
}
