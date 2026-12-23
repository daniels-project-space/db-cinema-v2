import { internalQuery, type QueryCtx } from "./_generated/server";
import { renterRequestReviewSnapshot } from "./lib/rentalRequestReviewSnapshot";
import type { Doc, Id } from "./_generated/dataModel";
import { v } from "convex/values";
import { checkAdminToken } from "./adminAuth";
import { adminSessionMigrationReady, assertAdminScopeSession, assertCustomerReadSession } from "./adminAccountSessionV2";
import { rentalOwnedByAccount } from "./lib/rentalAccount";
import { rentalRequestStillOpen, RENTAL_EXTENSION_REQUEST_OPEN_STATUSES } from "./lib/rentalRequestStatus";
import { customerDiditFailureNote } from "../shared/diditFailureReason";
import { emailSafeMessage } from "./lib/emailHistoryDisclosure";
import { redactAdminGafferModelText } from "./lib/adminGafferModelText";
import { hasVerifiedRentalEmail } from "./lib/rentalAccount";
import { isBusinessSender } from "../shared/businessEmail";
import { assertAdminGafferRentalScope } from "./adminGafferScope";

const LIMIT = 25;
const CUSTOMER_EMAIL_KINDS = ["payment", "receipt", "cancellation", "cancellation_choice", "time_change", "refund_invoice", "price_adjustment_invoice", "verification_reminder", "pickup_reminder", "return_reminder", "review"] as const;
const CHAT_LIMIT = 8;
const EMAIL_THREAD_LIMIT = 3;
const EMAIL_MESSAGE_LIMIT = 6;

export const selectedChatReminder = internalQuery({
  args: {
    token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings"),
    kind: v.union(v.literal("pickup"), v.literal("halfway"), v.literal("return")),
  },
  handler: async (ctx, args) => {
    await assertAdminGafferRentalScope(ctx, { ...args, includeArchive: false });
    const records = await ctx.db.query("rental_chat_reminders")
      .withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).order("desc").take(LIMIT + 1);
    const selected = records.slice(0, LIMIT).filter(record => record.kind === args.kind);
    const sent = selected.filter(record => record.state === "sent");
    const posted = await Promise.all(sent.map(async record => {
      const message = record.messageId ? await ctx.db.get(record.messageId) : null;
      if (message?.sender !== "system" || message.accountId !== args.accountId || message.bookingId !== args.bookingId ||
          message.meta?.kind !== "rental_chat_reminder" || message.meta.reminderKind !== args.kind ||
          message.meta.reminderKey !== record.key || message.meta.reminderDueAt !== record.dueAt ||
          !Number.isSafeInteger(message.at) || message.at <= 0 || message.at > Date.now()) return null;
      return message.at;
    }));
    return {
      postedAt: posted.filter(value => value !== null).sort((a, b) => b - a),
      incomplete: records.length > LIMIT || posted.includes(null),
      scheduled: selected.some(record => record.state === "scheduled"),
      failed: selected.some(record => record.state === "failed"),
    };
  },
});

async function equipmentAdjustmentEmailStatus(ctx: QueryCtx, bookingId: Id<"bookings">, account: Doc<"accounts">, document: "invoice" | "credit_note" | "any", recipientMatches: (recipient: string | undefined) => boolean | null) {
  const email = account.email.trim().toLowerCase();
  const threads = await ctx.db.query("email_threads").withIndex("by_account_booking_updated", q =>
    q.eq("accountId", account._id).eq("bookingId", bookingId)).order("desc").take(EMAIL_THREAD_LIMIT);
  const rows = (await Promise.all(threads.filter(thread => !thread.quarantineReason &&
    thread.email.trim().toLowerCase() === email && thread.verifiedRenterEmail?.trim().toLowerCase() === email)
    .map(thread => ctx.db.query("email_messages").withIndex("by_thread_at", q =>
      q.eq("threadId", thread._id)).order("desc").take(LIMIT)))).flat().sort((left, right) => right.at - left.at);
  for (const row of rows) {
    if (row.bookingId !== bookingId || row.direction !== "out" || !isBusinessSender(row.sender) || recipientMatches(row.recipient) !== true) continue;
    const activeId = /^rental-context:rental-invoice:active-exchange-([^:]+)$/.exec(row.providerId ?? "")?.[1];
    const swapId = /^rental-context:rental-return:swap-([^:]+)$/.exec(row.providerId ?? "")?.[1];
    const activeReceipt = activeId ? ctx.db.normalizeId("active_exchange_adjustment_receipts", activeId) : null;
    const swapReceipt = swapId ? ctx.db.normalizeId("rental_swap_adjustment_receipts", swapId) : null;
    const receipt = activeReceipt ? await ctx.db.get(activeReceipt) : swapReceipt ? await ctx.db.get(swapReceipt) : null;
    if (!receipt || receipt.accountId !== account._id || receipt.bookingId !== bookingId) continue;
    const documentType = activeReceipt ? "supplementary_invoice" : "documentType" in receipt ? receipt.documentType : null;
    if (document !== "any" && documentType !== (document === "invoice" ? "supplementary_invoice" : "credit_note")) continue;
    return {
      kind: "equipment_adjustment" as const,
      state: row.state === "processing" ? "sending" : row.state,
      sentAt: row.state === "sent" ? row.at : null,
      recipientMatchesCurrentAccount: true,
      providerDeliveryStatus: row.recipientDeliveryStatuses?.find(result => result.recipient === email)?.status ?? null,
    };
  }
  return null;
}

export const selectedRentalRequests = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings"), includeConversation: v.optional(v.boolean()), includeEmailHistory: v.optional(v.boolean()), includeCancellation: v.optional(v.boolean()), equipmentEmailDocument: v.optional(v.union(v.literal("invoice"), v.literal("credit_note"), v.literal("any"))) },
  handler: async (ctx, args) => {
    if (process.env.ADMIN_SESSION_CUSTOMER_READ_V2 === "enabled" || process.env.ADMIN_SESSION_RENTAL_CASES_V2 === "enabled") {
      if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
      await assertCustomerReadSession(ctx, args.token);
      await assertAdminScopeSession(ctx, args.token, "rentals:read");
    } else if (!checkAdminToken(args.token)) throw Error("unauthorized");
    const [account, booking] = await Promise.all([ctx.db.get(args.accountId), ctx.db.get(args.bookingId)]);
    if (!await rentalOwnedByAccount(ctx,booking, account)) throw Error("Conversation unavailable.");
    const recipientMatchesCurrentAccount = (recipient: string | undefined) => {
      const savedAddress = recipient?.trim().toLowerCase();
      const currentAddress = account?.email?.trim().toLowerCase();
      return savedAddress && currentAddress ? savedAddress === currentAddress : null;
    };
    const equipmentEmailStatus = args.equipmentEmailDocument && account && hasVerifiedRentalEmail(account) && account.blockedAt == null
      ? await equipmentAdjustmentEmailStatus(ctx, args.bookingId, account, args.equipmentEmailDocument, recipientMatchesCurrentAccount)
      : null;
    const [requests, extensions, cases, verificationNotice, pendingNotice, customerNotices, reminders, reminderPlan, cancellationJobs, adminCancellation, operatorCancellation] = await Promise.all([
      ctx.db.query("rental_change_requests").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).order("desc").take(LIMIT + 1),
      ctx.db.query("booking_change_requests").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).order("desc").take(LIMIT + 1),
      ctx.db.query("rental_damage_cases").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).order("desc").take(LIMIT + 1),
      ctx.db.query("rental_email_deliveries").withIndex("by_booking_kind", q => q.eq("bookingId", args.bookingId).eq("kind", "verification")).order("desc").first(),
      ctx.db.query("rental_email_deliveries").withIndex("by_booking_kind", q => q.eq("bookingId", args.bookingId).eq("kind", "paid_verification")).order("desc").first(),
      Promise.all(CUSTOMER_EMAIL_KINDS.map(kind => ctx.db.query("rental_email_deliveries").withIndex("by_booking_kind", q => q.eq("bookingId", args.bookingId).eq("kind", kind)).order("desc").first())),
      ctx.db.query("rental_chat_reminders").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).order("desc").take(LIMIT + 1),
      ctx.db.query("rental_chat_reminder_plans").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).first(),
      args.includeCancellation ? ctx.db.query("rental_cancellations").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).take(2) : [],
      args.includeCancellation && booking?.cancellationDecision?.adminSettlementId ? ctx.db.get(booking.cancellationDecision.adminSettlementId) : null,
      args.includeCancellation && booking?.cancellationDecision?.operatorOfferId ? ctx.db.get(booking.cancellationDecision.operatorOfferId) : null,
    ]);
    const recentMessages = args.includeConversation
      ? await ctx.db.query("messages").withIndex("by_booking_account_at", q => q.eq("bookingId", args.bookingId).eq("accountId", args.accountId)).order("desc").take(CHAT_LIMIT + 1)
      : null;
    let emailHistory: null | { source: string; incomplete: boolean; threads: Array<{ subject: string; updatedAt: number; incomplete: boolean; messages: Array<{ direction: "in" | "out"; at: number; subject: string; excerpt: string; truncated: boolean }> }> } = null;
    if (args.includeEmailHistory && account && hasVerifiedRentalEmail(account) && account.blockedAt == null) {
      const email = account.email.trim().toLowerCase();
      const threadRows = await ctx.db.query("email_threads")
        .withIndex("by_account_booking_updated", (q: any) => q.eq("accountId", account._id).eq("bookingId", booking!._id))
        .order("desc")
        .take(EMAIL_THREAD_LIMIT + 1);
      const linkedThreads = threadRows.filter((thread: any) =>
        thread.accountId === account._id &&
        thread.bookingId === booking!._id &&
        thread.email?.trim().toLowerCase() === email &&
        thread.verifiedRenterEmail?.trim().toLowerCase() === email &&
        !thread.quarantineReason,
      );
      const selectedThreads = linkedThreads.slice(0, EMAIL_THREAD_LIMIT);
      const threads = await Promise.all(selectedThreads.map(async (thread: any) => {
        const messages = await ctx.db.query("email_messages")
          .withIndex("by_thread_at", (q: any) => q.eq("threadId", thread._id))
          .order("desc")
          .take(EMAIL_MESSAGE_LIMIT + 1);
        return {
          subject: redactAdminGafferModelText(String(thread.subject ?? "Email conversation")).slice(0, 160),
          updatedAt: thread.updatedAt,
          incomplete: messages.length > EMAIL_MESSAGE_LIMIT,
          messages: messages.slice(0, EMAIL_MESSAGE_LIMIT).reverse().map((message: any) => ({
            direction: message.direction,
            at: message.at,
            subject: redactAdminGafferModelText(String(message.subject ?? thread.subject ?? "Email")).slice(0, 160),
            excerpt: redactAdminGafferModelText(String(emailSafeMessage(message).text ?? "")).slice(0, 900),
            truncated: typeof message.text === "string" && message.text.length > 900,
          })),
        };
      }));
      emailHistory = {
        source: "verified_selected_rental_saved_email_threads",
        incomplete: threadRows.length > EMAIL_THREAD_LIMIT || linkedThreads.length > EMAIL_THREAD_LIMIT || threads.some(thread => thread.incomplete),
        threads,
      };
    }
    const scopedAdminCancellation = adminCancellation?.bookingId === args.bookingId &&
      (!adminCancellation.accountId || adminCancellation.accountId === args.accountId) ? adminCancellation : null;
    const latestCancellationRequest = args.includeCancellation
      ? requests.slice(0, LIMIT).find(row => row.accountId === args.accountId && row.kind === "cancel")
      : undefined;
    const cancellationReservations = args.includeCancellation && booking?.status === "cancelled"
      ? await ctx.db.query("reservations").withIndex("by_booking", q => q.eq("bookingId", booking._id)).take(101) : [];
    const localReservationOpen = cancellationReservations.some(row => row.status === "confirmed" || row.status === "active" || row.status === "hold");
    return {
      cancellation: args.includeCancellation ? {
        bookingStatus: booking!.status,
        decisionRecorded: !!booking!.cancellationDecision,
        jobStatus: cancellationJobs.length === 1 && (!cancellationJobs[0].accountId || cancellationJobs[0].accountId === args.accountId) ? cancellationJobs[0].status : null,
        adminState: scopedAdminCancellation?.state ?? null,
        providerStatus: scopedAdminCancellation?.providerStatus ?? null,
        operatorState: operatorCancellation?.bookingId === args.bookingId && operatorCancellation.accountId === args.accountId ? operatorCancellation.state : null,
        requestState: latestCancellationRequest ? latestCancellationRequest.execution?.status ?? latestCancellationRequest.status ?? "pending" : null,
        requestHistoryIncomplete: requests.length > LIMIT,
        localReservationOpen,
        reservationHistoryIncomplete: cancellationReservations.length > 100,
      } : null,
      conversation: recentMessages ? {
        source: "selected_rental_saved_chat",
        incomplete: recentMessages.length > CHAT_LIMIT,
        messages: recentMessages.slice(0, CHAT_LIMIT).reverse().map(row => ({
          sender: row.sender, channel: row.meta?.channel === "email" ? "email" : "website", at: row.at, excerpt: redactAdminGafferModelText(emailSafeMessage(row).text).slice(0, 600), truncated: row.text.length > 600,
        })),
      } : null,
      emailHistory,
      equipmentEmailStatus,
      chatReminders: {
        source: "saved_reminder_records",
        incomplete: reminders.length > LIMIT,
        planState: reminderPlan?.state ?? null,
        records: reminders.slice(0, LIMIT).map(row => ({
          kind: row.kind, state: row.state, dueAt: row.dueAt, finishedAt: row.finishedAt ?? null,
        })),
      },
      incomplete: requests.length > LIMIT || extensions.length > LIMIT || requests.some(row => row.accountId !== args.accountId) || extensions.some(row => row.accountId !== args.accountId),
      renterRequests: requests.slice(0, LIMIT).filter(row => row.accountId === args.accountId && rentalRequestStillOpen(row)).map(row => ({
        kind: row.kind, status: row.status ?? "pending", execution: row.execution?.status ?? null,
        requestedStart: row.requestedStart ?? null, requestedEnd: row.requestedEnd ?? null,
        requestedDeliveryLegs: row.requestedDeliveryLegs ?? null,
        cancellationChoice: row.cancellationChoice ?? null,
        requestedHandover: row.requestedHandover ? { kind: row.requestedHandover.kind, time: row.requestedHandover.time } : null,
      })),
      bookingChanges: extensions.slice(0, LIMIT).filter(row => row.accountId === args.accountId && RENTAL_EXTENSION_REQUEST_OPEN_STATUSES.some(status => status === row.status)).map(row => ({
        type: row.type, status: row.status, requestedStart: row.requestedStart ?? null,
        requestedEnd: row.requestedEnd ?? null, extraDays: row.extraDays ?? null,
        requestedReturnTime: row.requestedReturnTime ?? null,
      })),
      cases: {
        incomplete: cases.length > LIMIT || cases.some(row => row.accountId && row.accountId !== args.accountId),
        records: cases.slice(0, LIMIT).filter(row => !row.accountId || row.accountId === args.accountId).map(row => ({ type: row.caseType ?? ("unspecified" as const), status: row.status, openedAt: row.openedAt, closedAt: row.closedAt ?? null })),
      },
      verificationEmails: [verificationNotice, pendingNotice].filter(row => row !== null).map(row => ({
        kind: row.kind, state: row.state, verificationStatus: row.verificationStatus ?? null,
        sentAt: row.sentAt ?? null, providerDeliveryStatus: row.providerDeliveryStatus ?? null, recipientMatchesCurrentAccount: recipientMatchesCurrentAccount(row.recipientEmail),
      })),
      customerEmails: {
        source: "saved_delivery_records",
        recipientAttributionNote: "For all rental and verification emails, address matches do not prove mailbox ownership, delivery or reading. A false or unknown match does not establish that the current account received the email.",
        checkedKinds: CUSTOMER_EMAIL_KINDS,
        records: customerNotices.filter(row => row !== null).map(row => ({
          kind: row.kind, state: row.state, sentAt: row.sentAt ?? null,
          providerDeliveryStatus: row.providerDeliveryStatus ?? null, recipientMatchesCurrentAccount: recipientMatchesCurrentAccount(row.recipientEmail),
        })),
      },
      verificationEvidence: {
        source: "saved_booking_record",
        currentProviderStatusChecked: false,
        provider: booking!.verificationProvider ?? null,
        status: booking!.idVerifyStatus ?? null,
        failureExplanation: booking!.verificationProvider === "didit" && ["requires_input", "rejected"].includes(booking!.idVerifyStatus ?? "")
          ? customerDiditFailureNote(booking!.verificationNote)
          : null,
        updatedAt: booking!.verificationUpdatedAt ?? null,
        providerApprovalRecorded: booking!.diditSessionApprovalSeen ?? null,
        providerApprovalRecordedAt: booking!.diditSessionApprovedAt ?? null,
        providerDecisionAt: booking!.diditDecisionAt ?? null,
        lastReconciledAt: booking!.diditReconciledAt ?? null,
        pendingDecision: booking!.diditReviewClaim ? {
          decision: booking!.diditReviewClaim.decision,
          startedAt: booking!.diditReviewClaim.startedAt,
          outcomeUnknown: booking!.diditReviewClaim.outcomeUnknown === true,
        } : null,
        lateApprovalBlockedAt: booking!.verificationLateBlockedAt ?? null,
        lateBlockedProviderStatus: booking!.verificationLateBlockedProviderStatus ?? null,
        lateOverrideAt: booking!.verificationLateOverrideAt ?? null,
        confirmationIssue: booking!.verificationConfirmationIssue ?? null,
      },
      rentalManagerSync: {
        state: booking!.rmv2SyncStatus ?? "not_recorded",
        currentRevision: booking!.rmv2Revision ?? null,
        deliveredRevision: booking!.rmv2DeliveredRevision ?? null,
        deliveredAt: booking!.rmv2SyncDeliveredAt ?? null,
        attempts: booking!.rmv2SyncAttempts ?? 0,
      },
    };
  },
});

export const selectedRenterDecision = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings"), kind: v.string(), handoverKind: v.optional(v.union(v.literal("pickup"), v.literal("return"))) },
  handler: async (ctx, args) => {
    await assertAdminGafferRentalScope(ctx, { ...args, includeArchive: false });
    if (!["dates", "cancel", "refund", "items", "delivery", "handover"].includes(args.kind)) return { state: "unavailable" as const };
    const rows = await ctx.db.query("rental_change_requests").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).take(LIMIT + 1);
    if (rows.length > LIMIT) return { state: "ambiguous" as const };
    const matches = rows.filter(row => row.accountId === args.accountId && row.kind === args.kind && (row.status ?? "pending") === "pending" && !row.execution &&
      (!args.handoverKind || row.requestedHandover?.kind === args.handoverKind));
    if (matches.length !== 1) return { state: "ambiguous" as const };
    const request = matches[0], snapshot = renterRequestReviewSnapshot(request);
    if (snapshot.length > 20000) return { state: "unavailable" as const };
    return { state: "ready" as const, id: request._id, snapshot, kind: request.kind, detail: (request.detail ?? "").slice(0, 1000) };
  },
});

/** Resolve one open internal case for the selected rental without exposing case evidence. */
export const selectedOpenCase = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings"), caseType: v.string() },
  handler: async (ctx, args) => {
    await assertAdminGafferRentalScope(ctx, { ...args, includeArchive: false });
    if (!["damage", "loss", "theft", "insurance_follow_up"].includes(args.caseType)) return null;
    const cases = await ctx.db.query("rental_damage_cases").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).take(LIMIT + 1);
    if (cases.length > LIMIT) return null;
    const matches = cases.filter(row => (!row.accountId || row.accountId === args.accountId) &&
      row.status === "open" && (row.caseType ?? "damage") === args.caseType);
    if (matches.length !== 1) return null;
    const record = matches[0];
    const updates = await ctx.db.query("rental_case_updates").withIndex("by_case", q => q.eq("caseId", record._id)).take(101);
    return { caseId: record._id, title: record.title, version: record.lifecycleVersion ?? 0,
      updateCount: updates.length <= 100 ? updates.length : null };
  },
});
