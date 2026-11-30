import { internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { checkAdminToken } from "./adminAuth";
import { adminSessionMigrationReady, assertAdminScopeSession, assertCustomerReadSession } from "./adminAccountSessionV2";
import { rentalOwnedByAccount } from "./lib/rentalAccount";
import { rentalRequestStillOpen, RENTAL_EXTENSION_REQUEST_OPEN_STATUSES } from "./lib/rentalRequestStatus";
import { customerDiditFailureNote } from "../shared/diditFailureReason";
import { emailSafeMessage } from "./lib/emailHistoryDisclosure";

const LIMIT = 25;
const CUSTOMER_EMAIL_KINDS = ["payment", "receipt", "cancellation", "cancellation_choice", "time_change", "refund_invoice", "verification_reminder", "pickup_reminder", "return_reminder", "review"] as const;
const CHAT_LIMIT = 8;

function safeMessageExcerpt(text: string) {
  return text.replace(/https?:\/\/\S+/gi, "[link removed]")
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "[email removed]")
    .replace(/(?:\+?\d[\d\s().-]{7,}\d)/g, "[number removed]")
    .slice(0, 600);
}

export const selectedRentalRequests = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings"), includeConversation: v.optional(v.boolean()) },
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
    const [requests, extensions, cases, verificationNotice, pendingNotice, customerNotices, reminders, reminderPlan] = await Promise.all([
      ctx.db.query("rental_change_requests").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).order("desc").take(LIMIT + 1),
      ctx.db.query("booking_change_requests").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).order("desc").take(LIMIT + 1),
      ctx.db.query("rental_damage_cases").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).order("desc").take(LIMIT + 1),
      ctx.db.query("rental_email_deliveries").withIndex("by_booking_kind", q => q.eq("bookingId", args.bookingId).eq("kind", "verification")).order("desc").first(),
      ctx.db.query("rental_email_deliveries").withIndex("by_booking_kind", q => q.eq("bookingId", args.bookingId).eq("kind", "paid_verification")).order("desc").first(),
      Promise.all(CUSTOMER_EMAIL_KINDS.map(kind => ctx.db.query("rental_email_deliveries").withIndex("by_booking_kind", q => q.eq("bookingId", args.bookingId).eq("kind", kind)).order("desc").first())),
      ctx.db.query("rental_chat_reminders").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).order("desc").take(LIMIT + 1),
      ctx.db.query("rental_chat_reminder_plans").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).first(),
    ]);
    const recentMessages = args.includeConversation
      ? await ctx.db.query("messages").withIndex("by_booking_account_at", q => q.eq("bookingId", args.bookingId).eq("accountId", args.accountId)).order("desc").take(CHAT_LIMIT + 1)
      : null;
    return {
      conversation: recentMessages ? {
        source: "selected_rental_saved_chat",
        incomplete: recentMessages.length > CHAT_LIMIT,
        messages: recentMessages.slice(0, CHAT_LIMIT).reverse().map(row => ({
          sender: row.sender, channel: row.meta?.channel === "email" ? "email" : "website", at: row.at, excerpt: safeMessageExcerpt(emailSafeMessage(row).text), truncated: row.text.length > 600,
        })),
      } : null,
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
        records: cases.slice(0, LIMIT).filter(row => !row.accountId || row.accountId === args.accountId).map(row => ({ type: row.caseType ?? "unspecified", status: row.status, openedAt: row.openedAt, closedAt: row.closedAt ?? null })),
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
