import { queueChatReplyNudge } from "./lib/unifiedContact";
import { conversationReplyState } from "./lib/conversationReplyState";
import { laterPickupBlocked } from "../shared/rentalHandover";
import { laterPickupProjection, renterHandoverDetails } from "./lib/laterPickupProjection";
import { verificationDocumentProjection } from "./lib/verificationDocumentProjection";
import { verificationExpiryForDocumentReadiness } from "../shared/documentReadiness";
import { diditRenterRetryPending } from "../shared/diditRenterRetryPending";
import { latestTimedReminderReceipt, reminderHistoryNeedsChecking } from "./lib/reminderHistory";
import { paymentLinkSafeMessage } from "./lib/deliveryPaymentMessage";
import { renterMessageTime } from "./lib/renterMessageTime";
import { firstDialablePhone } from "../shared/checkoutPhone";
import {
  query,
  mutation,
  internalMutation,
  internalQuery,
  type QueryCtx,
} from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { ConvexError, v } from "convex/values";
import { renterHandoverDetailsReady, renterRentalActionReadyWithSource, rentalVerificationSourceAllowed } from "./lib/renterRentalActionGate";
import { paidCheckoutStockReviewPending } from "../shared/renterRentalActionGate";
import { HISTORICAL_VERIFICATION_SUMMARY, renterSafeMessage } from "./lib/renterMessageDisclosure";
import { emailSafeMessage, emailSafeThreadPreview, emailSafeThreadPreviewDetail } from "./lib/emailHistoryDisclosure";
import { paginationOptsValidator } from "convex/server";
import { stream, mergedStream } from "convex-helpers/server/stream";
import schema from "./schema";
import { assertAdmin, checkAdminToken } from "./adminAuth";
import { assertChatSendNotAbandoned, chatSendAttempt, validateChatSendAttempt, markChatSendAttemptSent, checkChatIdempotencyRollout } from "./lib/chatSendFence";
import { assertNoConflictingEmailSend } from "./lib/ownerCrossChannel";
import { adminSessionMigrationReady, assertCustomerReadSession, assertCustomerWriteSession } from "./adminAccountSessionV2";
import { listingRentalImages } from "./lib/catalogImages";
import { currentSecurityRefundMessage, isCurrentReturnStatementMessage, issuedRentalReturnStatement } from "./lib/returnStatementDelivery";
import { currentRentalDateMessage, renterDateMessageMeta } from "./lib/rentalDateMessage";
import { confirmedRentalAdditionMessage } from "./lib/rentalAdditionMessage";
import { confirmedRentalExtensionMessage } from "./lib/rentalExtensionMessage";
import { confirmedRentalSwapMessage } from "./lib/rentalSwapMessage";
import {
  createAvailabilityReadCache,
  getAvailabilityListing,
  listingAvailability,
  type AvailabilityReadCache,
} from "./availability";
import { rentalReplyTemplates } from "./lib/rentalReplyTemplates";
import { acknowledgeOwnerNotifications } from "./lib/adminPush";
import { accountForRental, belongsToRentalAccount, rentalOwnedByAccount, hasUniqueVerifiedRentalEmail, rentalsForAccount } from "./lib/rentalAccount";
import { bookingStockLines } from "../shared/rentalWindow";
import { verificationBookingOpen, verificationNoticeBlocked, verificationPickupIssue, verificationWindowClosed } from "../shared/verificationProgress";
import { normalizeRenterChatAction, renterChatActionMessage, renterRequestActionAvailable, sameRenterChatAction, type RenterChatAction } from "../shared/renterChatAction";
import { availableRentalRequestCards } from "./lib/rentalRequestCapabilities";
import {
  requiresDroneLicence,
  droneLicenceStatusForRental,
} from "./lib/droneVerification";
import { assertVerificationArchive } from "./verificationArchive";
import { redactPickupDisclosureText } from "../shared/pickupLocation";
import {
  accountForToken,
  activeChatNotificationPrompt,
  clearedGafferProviderFailure,
  ownedBooking,
  postRentalMessage,
  rentalThread,
  scheduleGafferAutoResume,
} from "./lib/rentalChat";

async function ownerAccount(ctx: any, bookingId?: any, accountId?: any) {
  if (bookingId) {
    const b = await ctx.db.get(bookingId);
    if (!b) return null;
    return accountForRental(ctx, b);
  }
  return accountId ? ctx.db.get(accountId) : null;
}
type VerifiedEmailCache = Map<string, Promise<string | null>>;
async function verifiedRenterEmail(ctx: QueryCtx, account: Doc<"accounts"> | null | undefined, cache?: VerifiedEmailCache): Promise<string | null> {
  if (!account) return null;
  const key = String(account._id);
  const existing = cache?.get(key);
  if (existing) return existing;
  const result = hasUniqueVerifiedRentalEmail(ctx, account).then(ok => ok ? account.email.trim().toLowerCase() : null);
  cache?.set(key, result);
  return result;
}
async function ownerCustomerReadAuthorized(ctx: QueryCtx, token: string): Promise<boolean> {
  if (process.env.ADMIN_SESSION_CUSTOMER_READ_V2 === "enabled" || process.env.ADMIN_SESSION_CUSTOMER_WRITE_V2 === "enabled") {
    if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
    await assertCustomerReadSession(ctx, token);
    return true;
  }
  return checkAdminToken(token);
}
async function assertOwnerCustomerWrite(ctx: any, token: string, fn: string): Promise<void> {
  if (process.env.ADMIN_SESSION_CUSTOMER_READ_V2 === "enabled" || process.env.ADMIN_SESSION_CUSTOMER_WRITE_V2 === "enabled") {
    if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
    await assertCustomerWriteSession(ctx, token);
    await ctx.db.insert("admin_audit_log", { at: Date.now(), success: true, limited: false, fn });
    return;
  }
  await assertAdmin(ctx, token, fn);
}
function messageAfterReadMarker(message: {at:number;_creationTime:number}, at?:number, creationTime?:number) {
  return message.at > (at ?? 0) || at != null && message.at === at && creationTime != null && message._creationTime > creationTime;
}
async function markLinkedEmailThreadsRead(ctx: any, accountId: any, bookingId: any, marker: { at: number; creationTime?: number }) {
  const threads = await ctx.db
    .query("email_threads")
    .withIndex("by_account_booking_updated", (q: any) =>
      q.eq("accountId", accountId).eq("bookingId", bookingId),
    )
    .take(101);
  if (threads.length > 100) return;

  for (const emailThread of threads) {
    const inboundId = emailThread.lastInboundMessageId ?? emailThread.latestInboundMessageId;
    if ((emailThread.unreadOwner ?? 0) <= 0 || !inboundId) continue;
    const latestInbound = await ctx.db.get(inboundId);
    if (
      !latestInbound ||
      latestInbound.threadId !== emailThread._id ||
      latestInbound.direction !== "in" ||
      latestInbound.bookingId !== bookingId ||
      !latestInbound.profileMessageId
    ) continue;
    const chatMessage = await ctx.db.get(latestInbound.profileMessageId);
    if (
      !chatMessage ||
      chatMessage.accountId !== accountId ||
      chatMessage.bookingId !== bookingId ||
      chatMessage.sender !== "renter" ||
      chatMessage.meta?.channel !== "email" ||
      chatMessage.meta?.emailThreadId !== String(emailThread._id) ||
      chatMessage.meta?.emailMessageId !== String(latestInbound._id)
    ) continue;
    const coveredByReadMarker = chatMessage.at < marker.at ||
      chatMessage.at === marker.at && marker.creationTime != null && chatMessage._creationTime <= marker.creationTime;
    if (coveredByReadMarker) await ctx.db.patch(emailThread._id, { unreadOwner: 0 });
  }
}
async function bookingView(
  ctx: any,
  b: any,
  account: any,
  options: { admin?: boolean; includeAvailability?: boolean; thread?: any; availabilityCache?: AvailabilityReadCache; verifiedEmailCache?: VerifiedEmailCache } = {},
) {
  // Use this booking's verification decision. The account-level 90-day
  // reuse badge only controls later bookings, not this rental.
  const {sourceAllowed,reuseSourceVerified,checksCurrent:documentChecksCurrent,pendingRevision} = await verificationDocumentProjection(ctx,b);
  const handoverReady = sourceAllowed && renterHandoverDetailsReady(b);
  const laterPickupStatus = options.admin ? null : await laterPickupProjection(ctx,b);
  let verificationArchiveReady = false;
  if (b.idVerifyStatus === "verified") {
    try {
      await assertVerificationArchive(ctx, b);
      verificationArchiveReady = true;
    } catch {}
  }
  const thread =
    options.thread ??
    (account ? await rentalThread(ctx, account._id, b._id) : null);
  const preview = thread ? await emailSafeThreadPreviewDetail(ctx, thread) : { text: null, source: null };
  const safePreview = preview.text;
  const pickupPreviewSuperseded = laterPickupBlocked(laterPickupStatus);
  const previewInput = safePreview == null ? null : { sender: thread?.lastSender, text: safePreview, ...(preview.source?.meta ? { meta: preview.source.meta } : {}) };
  const previewMessage = previewInput == null ? null : renterSafeMessage(previewInput, b, handoverReady, pickupPreviewSuperseded);
  const renterLastMessage = safePreview == null ? null : options.admin ? safePreview
    : renterSafeHandoverPreview(previewMessage?.text, b, handoverReady && !pickupPreviewSuperseded);
  const items = await Promise.all(
    bookingStockLines(b).map(async (li: any) => {
      const l = await getAvailabilityListing(ctx, li.listingId, options.availabilityCache);
      // These are the renter's selected times, not confirmation of the
      // booking. Owned renter views must retain them while payment or
      // verification is pending; exact handover location and contact details
      // remain gated separately below.
      const { physicalAllocation: _physicalAllocation, ...displayLine } = li;
      const stock =
        options.includeAvailability && l
          ? await listingAvailability(ctx, {
              listingId: li.listingId,
              start: li.start,
              end: li.end,
              pickupTime: li.pickupTime,
              returnTime: li.returnTime,
              excludeBookingId: String(b._id),
            }, options.availabilityCache).catch(() => null)
          : null;
      return {
        ...(options.admin ? li : displayLine),
        heroImage: listingRentalImages(l)[0] ?? null,
        imageSources: listingRentalImages(l),
        slug: l?.slug ?? null,
        stockAvailability: stock
          ? {
              availableUnits: stock.available,
              ownedUnits: stock.owned,
              requestedQty: li.qty,
              available: stock.available >= li.qty,
              blocked: !!stock.blocked,
            }
          : null,
      };
    }),
  );
  // Admin-only display context: bounded, indexed and account-scoped. These
  // mentions never alter the booking basket or availability receipts.
  const searchMessages =
    options.includeAvailability && account
      ? (
          await ctx.db
            .query("messages")
            .withIndex("by_booking_account_at", (q: any) => q.eq("bookingId", b._id).eq("accountId", account._id))
            .order("desc")
            .take(40)
        )
      : [];
  const requestedGearTexts = searchMessages
    .filter((message: any) => message.sender === "renter")
    .map((message: any) => emailSafeMessage(message).text);
  const searchText = searchMessages
    .filter(
      (message: any) =>
        message.sender === "renter" || message.sender === "owner",
    )
    .map((message: any) => String(emailSafeMessage(message).text ?? "").slice(0, 2000))
    .join(" ");
  return {
    requestedGearTexts,
    ...(options.includeAvailability ? { searchText, lastRenterAt: await renterMessageTime(ctx, b, account) } : {}),
    _id: b._id,
    status: b.status,
    hasReturnStatement: !!issuedRentalReturnStatement(b),
    idVerifyStatus: b.idVerifyStatus ?? "required",
    paidConfirmedAt: b.paidConfirmedAt ?? null,
    checkoutPaidAt: b.checkoutPaidAt ?? null,
    stockReviewPending: paidCheckoutStockReviewPending(b),
    verificationConfirmationIssue: b.verificationConfirmationIssue ?? null,
    verificationProvider: b.verificationProvider ?? null,
    diditProviderPendingRevision: pendingRevision,
    verificationRetryPending: diditRenterRetryPending(b),
    idVerifiedAt: b.idVerifiedAt ?? null,
    verificationReadinessExpiresAt: verificationExpiryForDocumentReadiness(b, Date.now(), reuseSourceVerified),
    pickupVerificationIssue: ["pending_verification", "confirmed"].includes(b.status) && b.idVerifyStatus === "verified" ? verificationPickupIssue(b) : null,
    verificationWindowClosed: !verificationBookingOpen(b.status) || verificationNoticeBlocked(b) || verificationWindowClosed(b),
    idVerificationSource: b.idVerificationSource ?? null,
    verificationChecks: options.admin || documentChecksCurrent ? b.verificationChecks ?? null : null,
    verificationArchiveReady,
    laterPickupStatus,
    handoverDetails: renterHandoverDetails(b, handoverReady, laterPickupStatus),
    documentExpiresAt: b.documentExpiresAt ?? null,
    verificationUpdatedAt: b.verificationUpdatedAt ?? null,
    requiresDroneLicence: await requiresDroneLicence(ctx, b),
    droneLicenceStatus: await droneLicenceStatusForRental(ctx, b),
    depositHoldAmount: b.depositHoldAmount ?? 0,
    depositHoldStatus: b.depositHoldStatus ?? null,
    depositHoldExpiresAt: b.depositHoldExpiresAt ?? null,
    returnChecking: !!b.returnDecision && b.status !== "returned",
    guestEmail: b.guestEmail,
    name: account?.name ?? null,
    verifiedRenterEmail: await verifiedRenterEmail(ctx, account, options.verifiedEmailCache),
    renterPhoto: account
      ? ((account.avatarStorageId && account.avatarStorageId === account.avatarOwnedStorageId
          ? await ctx.storage.getUrl(account.avatarStorageId)
          : null) ??
        account.googleAvatarUrl ??
        null)
      : null,
    start: Math.min(...items.map((li: any) => li.start)),
    end: Math.max(...items.map((li: any) => li.end)),
    total: b.total,
    items,
    accountId: account?._id ?? null,
    escalated: !!thread?.escalated,
    unreadOwner: thread?.unreadOwner ?? 0,
    unreadRenter: thread?.unreadRenter ?? 0,
    lastMessage: renterLastMessage,
    lastSender: thread?.lastSender ?? null,
    createdAt: b._creationTime,
    updatedAt: thread?.updatedAt ?? b._creationTime,
  };
}

function renterSafeHandoverPreview(value: unknown, booking: any, handoverReady: boolean): string | null {
  if (typeof value !== "string") return null;
  if (handoverReady) return value;
  return redactPickupDisclosureText(value, booking?.address).slice(0, 160) || "Booking details are being updated.";
}

export const mine = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const a = await accountForToken(ctx, token);
    if (!a) return null;
    const bookings = await rentalsForAccount(ctx, a, 200);
    const verifiedEmailCache: VerifiedEmailCache = new Map();
    return Promise.all(bookings.map((b) => bookingView(ctx, b, a, { verifiedEmailCache })));
  },
});
export const adminInbox = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    if (!await ownerCustomerReadAuthorized(ctx, token)) return { authorized: false, items: [] };
    const threads = await ctx.db.query("chat_threads").withIndex("by_updated", q=>q).order("desc").take(200);
    const availabilityCache = createAvailabilityReadCache();
    const verifiedEmailCache: VerifiedEmailCache = new Map();
    const items = (await Promise.all(threads.filter(t=>!!t.lastMessage?.trim()).slice(0,100).map(async thread => {
      if(!thread.bookingId) return {...await generalConversationView(ctx,thread),_id:`support:${thread.accountId}`};
      const booking = await ctx.db.get(thread.bookingId);
      if(!booking) return null;
      const account = await accountForRental(ctx,booking);
      if(!account || account._id !== thread.accountId) return null;
      return bookingView(ctx,booking,account,{admin:true,includeAvailability:true,thread,availabilityCache,verifiedEmailCache});
    }))).filter(Boolean);
    return { authorized: true, items };
  },
});

/** Private identity bridge for owner-only trust lookup in Rental Manager.
 *  Only verified DB Cinema emails are eligible for an exact cross-platform match. */
export const adminRenterIdentity = query({
  args: { token: v.string(), bookingId: v.id("bookings") },
  handler: async (ctx, { token, bookingId }) => {
    if (!await ownerCustomerReadAuthorized(ctx, token)) return { authorized: false, email: null };
    const booking = await ctx.db.get(bookingId);
    if (!booking) return { authorized: true, email: null };
    const account = await accountForRental(ctx, booking);
    return {
      authorized: true,
      email: await verifiedRenterEmail(ctx, account),
    };
  },
});
export const messages = query({
  args: {
    token: v.string(),
    bookingId: v.optional(v.id("bookings")),
    admin: v.optional(v.boolean()),
    accountId: v.optional(v.id("accounts")),
    paginationOpts: paginationOptsValidator,
    // A retry gets a fresh subscription for the same authorized page.
    historyReadAttempt: v.optional(v.number()),
  },
  handler: async (
    ctx,
    { token, bookingId, admin, accountId, paginationOpts },
  ) => {
    let a: any;
    let renterBooking: any = null;
    if (admin) {
      if (!await ownerCustomerReadAuthorized(ctx, token)) return null;
      a = await ownerAccount(ctx, bookingId, accountId);
    } else {
      a = await accountForToken(ctx, token);
      if (!a) return null;
      if (bookingId) renterBooking = await ownedBooking(ctx, a, bookingId);
    }
    if (!a)
      return { page: [], isDone: true, continueCursor: "", notificationPromptMessageId: null, escalated: false };
    // Account filter also protects old rows created before booking ownership was enforced.
    const page = await ctx.db
      .query("messages")
      .withIndex("by_booking_account_at", (q) => q.eq("bookingId", bookingId).eq("accountId", a._id))
      .order("desc")
      .paginate({
        ...paginationOpts,
        numItems: Math.min(50, paginationOpts.numItems),
      });
    const thread = await rentalThread(ctx, a._id, bookingId);
    const renterSourceAllowed = !admin && (!renterBooking || await rentalVerificationSourceAllowed(ctx,renterBooking));
    const effectiveRenterBooking = renterBooking && !renterSourceAllowed ? {...renterBooking,diditProviderPendingRevision:0} : renterBooking;
    const renterHandoverReady = !admin && renterSourceAllowed && await renterRentalActionReadyWithSource(ctx,renterBooking);
    const pickupBlocked = !admin && renterHandoverReady && laterPickupBlocked(await laterPickupProjection(ctx,renterBooking));
    const projectedPage = admin
      ? page.page.map((message: any) => emailSafeMessage(message))
      : page.page.map((message: any) => renterSafeMessage(message, effectiveRenterBooking, renterHandoverReady, pickupBlocked));
    const checksCurrent = !admin && renterBooking?.verificationProvider === "didit" &&
      typeof renterBooking.diditSessionId === "string" && !!renterBooking.diditSessionId &&
      !renterBooking.verificationReusedFrom && renterBooking.idVerificationSource !== "reused_didit" &&
      renterBooking.diditProviderPendingRevision == null && await rentalVerificationSourceAllowed(ctx, renterBooking);
    const permittedChecks = new Set(["waiting", "processing", "approved", "requires_input", "review", "rejected"]);
    const currentChecks = checksCurrent && renterBooking.verificationChecks ? Object.fromEntries(
      ["identity", "selfie", "address"].flatMap(key => permittedChecks.has(renterBooking.verificationChecks[key]) ? [[key, renterBooking.verificationChecks[key]]] : []),
    ) : null;
    const paymentBooking = bookingId ? (renterBooking ?? await ctx.db.get(bookingId)) : null;
    const latestReceipt = await latestTimedReminderReceipt(ctx, bookingId, page.page);
    const safePage = await Promise.all(projectedPage.map(async (message: any, index: number) => {
      if (!admin && message.verificationSuperseded) {
        return { ...message, text: HISTORICAL_VERIFICATION_SUMMARY, meta: { kind: "verification_update", status: message.meta.status } };
      }
      const safe = await paymentLinkSafeMessage(ctx, message, paymentBooking, admin ? "admin" : "renter");
      const rentalDateUpdate = !admin ? await currentRentalDateMessage(ctx, paymentBooking, safe, true) : null;
      const rentalAdditionConfirmation = !admin ? await confirmedRentalAdditionMessage(ctx, paymentBooking, safe) : null;
      const rentalExtensionConfirmation = !admin ? await confirmedRentalExtensionMessage(ctx, paymentBooking, safe, true) : null;
      const rentalSwapConfirmation = !admin ? await confirmedRentalSwapMessage(ctx, paymentBooking, safe) : null;
      const projected = rentalAdditionConfirmation ? { ...safe, rentalAdditionConfirmation } : rentalExtensionConfirmation ? { ...safe, rentalExtensionConfirmation } : rentalSwapConfirmation ? { ...safe, rentalSwapConfirmation } : rentalDateUpdate ? { ...safe, rentalDateUpdate } : currentChecks && !safe.verificationSuperseded && safe.sender === "system" && safe.meta?.kind === "verification_update"
        ? { ...safe, currentVerificationChecks: currentChecks } : safe;
      const returnStatementReady = !admin && isCurrentReturnStatementMessage(paymentBooking, safe, Date.now());
      const securityRefund = !admin ? currentSecurityRefundMessage(paymentBooking, safe, Date.now()) : null;
      const presentation = securityRefund ? { ...projected, securityRefund } : returnStatementReady ? { ...projected, returnStatementReady } : projected;
      const renterPresentation = !admin && presentation.meta ? { ...presentation, meta: renterDateMessageMeta(presentation.meta) } : presentation;
      return renterPresentation.reminderNeedsChecking || await reminderHistoryNeedsChecking(page.page[index], paymentBooking, latestReceipt) ? { ...renterPresentation, reminderNeedsChecking: true } : renterPresentation;
    }));
    const replyBooking=admin&&bookingId?await ctx.db.get(bookingId):null;
    const replySourceAllowed=replyBooking?await rentalVerificationSourceAllowed(ctx,replyBooking):false;
    return {
      ...page,
      page: safePage,
      serverNow: Date.now(),
      notificationScope: admin ? null : String(a._id),
      notificationPromptMessageId: admin ? null : activeChatNotificationPrompt(thread) ?? null,
      escalated: !!thread?.escalated,
      caseArchivedAt: admin ? thread?.caseArchivedAt ?? null : null,
      replyState: admin ? await conversationReplyState(ctx, a._id, bookingId, !!thread?.escalated) : null,
      quickReplies: admin
        ? rentalReplyTemplates(
            replyBooking&&!replySourceAllowed?{...replyBooking,diditProviderPendingRevision:0}:replyBooking,
            await ctx.db.query("settings").first(),
          )
        : [],
      renter: {
        name: a.name?.split(/\s+/)[0] ?? "Renter",
        phone: admin ? firstDialablePhone(replyBooking?.guestPhone, a.phone) : null,
        photo:
          (a.avatarStorageId && a.avatarStorageId === a.avatarOwnedStorageId
            ? await ctx.storage.getUrl(a.avatarStorageId)
            : null) ??
          a.googleAvatarUrl ??
          null,
      },
    };
  },
});
export const ownerDraftContext = internalQuery({
  args: {
    token: v.string(),
    bookingId: v.optional(v.id("bookings")),
    accountId: v.optional(v.id("accounts")),
  },
  handler: async (ctx, { token, bookingId, accountId }) => {
    if (!await ownerCustomerReadAuthorized(ctx, token)) throw Error("unauthorized");
    const account = await ownerAccount(ctx, bookingId, accountId);
    if (!account) throw Error("No renter account yet.");
    return { accountId: account._id, bookingId };
  },
});
const sendScopeArgs = { token: v.string(), bookingId: v.optional(v.id("bookings")), accountId: v.optional(v.id("accounts")), admin: v.boolean() };
const renterChatActionValidator = v.object({
  kind: v.union(v.literal("items"), v.literal("replacement"), v.literal("dates"), v.literal("handover"), v.literal("delivery"), v.literal("cancel"), v.literal("refund"), v.literal("extension")),
  handoverKind: v.optional(v.union(v.literal("pickup"), v.literal("return"))),
});
async function authorizeSendScope(ctx: any, args: { token: string; bookingId?: any; accountId?: any; admin: boolean }) {
  let account: any;
  if (args.admin) {
    await assertOwnerCustomerWrite(ctx, args.token, "rentalChat.sendAttempt");
    account = await ownerAccount(ctx, args.bookingId, args.accountId);
  } else {
    account = await accountForToken(ctx, args.token, true);
    if (account && args.bookingId) await ownedBooking(ctx, account, args.bookingId);
  }
  if (!account || args.accountId && String(args.accountId) !== String(account._id)) throw Error("Conversation unavailable.");
  return { account, sender: args.admin ? "owner" as const : "renter" as const };
}
const publicAttempt = (attempt: any) => attempt ? { requestId: attempt.requestId, textDigest: attempt.textDigest, state: attempt.state, ...(attempt.renterAction ? { renterAction: attempt.renterAction } : {}) } : null;

export const getSendAttempt = query({
  args: { ...sendScopeArgs, readAttempt: v.optional(v.number()) },
  handler: async (ctx, args) => {
    let account: any;
    if (args.admin) {
      if (!await ownerCustomerReadAuthorized(ctx, args.token)) throw Error("unauthorized");
      account = await ownerAccount(ctx, args.bookingId, args.accountId);
    } else {
      account = await accountForToken(ctx, args.token, true);
      if (account && args.bookingId) await ownedBooking(ctx, account, args.bookingId);
    }
    if (!account || args.accountId && String(args.accountId) !== String(account._id)) throw Error("Conversation unavailable.");
    const sender = args.admin ? "owner" : "renter";
    return publicAttempt(await chatSendAttempt(ctx, account._id, args.bookingId, sender));
  },
});

async function availableOwnerRenterActions(ctx: QueryCtx, bookingId: Id<"bookings">, account: any) {
  if (account.blockedAt != null || account.emailVerificationRequired === true) return [];
  const booking = await ctx.db.get(bookingId);
  if (!booking) return [];
  return await availableRentalRequestCards(ctx, booking);
}

async function assertOwnerRenterActionAvailable(ctx: QueryCtx, bookingId: Id<"bookings">, account: any, action: RenterChatAction) {
  if (!renterRequestActionAvailable(await availableOwnerRenterActions(ctx, bookingId, account), action))
    throw new ConvexError({ code: "RENTER_ACTION_UNAVAILABLE", message: "This request is no longer available for the rental. Choose another card or send a message." });
}

export const ownerRenterActions = query({
  args: { token: v.string(), bookingId: v.id("bookings"), accountId: v.id("accounts"), refreshKey: v.optional(v.number()) },
  handler: async (ctx, { token, bookingId, accountId }) => {
    if (!await ownerCustomerReadAuthorized(ctx, token)) throw Error("unauthorized");
    const account = await ownerAccount(ctx, bookingId, accountId);
    if (!account || accountId !== account._id) throw Error("Conversation unavailable.");
    return await availableOwnerRenterActions(ctx, bookingId, account);
  },
});

export const beginSendAttempt = mutation({
  args: { ...sendScopeArgs, textDigest: v.string(), proposedRequestId: v.string(), separateFromEmailMessageId: v.optional(v.id("email_messages")), renterAction: v.optional(renterChatActionValidator) },
  handler: async (ctx, args) => {
    const { account, sender } = await authorizeSendScope(ctx, args);
    if (!/^[a-f0-9]{64}$/.test(args.textDigest) || !/^[a-zA-Z0-9_-]{16,80}$/.test(args.proposedRequestId)) throw Error("Invalid message attempt.");
    const renterAction = args.renterAction === undefined ? undefined : normalizeRenterChatAction(args.renterAction);
    if (args.renterAction !== undefined && (!renterAction || sender !== "owner" || !args.bookingId)) throw Error("This renter action cannot be sent from this conversation.");
    const attempt = await chatSendAttempt(ctx, account._id, args.bookingId, sender);
    if (sender === "owner" && !(attempt?.state === "sent" && attempt.textDigest === args.textDigest && sameRenterChatAction(attempt.renterAction, renterAction))) await assertNoConflictingEmailSend(ctx, account, args.bookingId, args.separateFromEmailMessageId ?? (attempt?.state === "pending" ? attempt.separateFromEmailMessageId : undefined));
    if (renterAction && args.bookingId && !(attempt?.state === "sent" && attempt.textDigest === args.textDigest && sameRenterChatAction(attempt.renterAction, renterAction)))
      await assertOwnerRenterActionAvailable(ctx, args.bookingId, account, renterAction);
    if (attempt && attempt.textDigest === args.textDigest && sameRenterChatAction(attempt.renterAction, renterAction)) {
      if (sender === "owner" && attempt.state === "pending" && args.separateFromEmailMessageId && args.separateFromEmailMessageId !== attempt.separateFromEmailMessageId) await ctx.db.patch(attempt._id, { separateFromEmailMessageId: args.separateFromEmailMessageId });
      return publicAttempt(attempt);
    }
    if (attempt?.state === "pending") throw Error("A different message is still sending. Check its status first.");
    const [used, abandoned, reserved] = await Promise.all([
      ctx.db.query("messages").withIndex("by_account_client_request", q => q.eq("accountId", account._id).eq("clientRequestId", args.proposedRequestId)).first(),
      ctx.db.query("chat_send_abandonments").withIndex("by_account_request", q => q.eq("accountId", account._id).eq("requestId", args.proposedRequestId)).first(),
      ctx.db.query("chat_send_attempts").withIndex("by_account_request", q => q.eq("accountId", account._id).eq("requestId", args.proposedRequestId)).first(),
    ]);
    if (used || abandoned || reserved) throw Error("This message attempt is already in use.");
    if (attempt) await ctx.db.delete(attempt._id);
    const next = { accountId: account._id, bookingId: args.bookingId, sender, requestId: args.proposedRequestId, textDigest: args.textDigest, state: "pending" as const, createdAt: Date.now(), ...(renterAction ? { renterAction } : {}), ...(sender === "owner" && args.separateFromEmailMessageId ? { separateFromEmailMessageId: args.separateFromEmailMessageId } : {}) };
    await ctx.db.insert("chat_send_attempts", next);
    return publicAttempt(next);
  },
});

export const reconcileScopeSendAttempt = mutation({
  args: { ...sendScopeArgs, requestId: v.string() },
  handler: async (ctx, args) => {
    const { account, sender } = await authorizeSendScope(ctx, args);
    const attempt = await chatSendAttempt(ctx, account._id, args.bookingId, sender);
    if (!attempt) return { state: "none" as const };
    if (attempt.requestId !== args.requestId) throw Error("Message attempt changed. Check its status first.");
    if (attempt.state === "sent") return publicAttempt(attempt);
    const existing = await ctx.db.query("chat_send_abandonments").withIndex("by_account_request", q => q.eq("accountId", account._id).eq("requestId", attempt.requestId)).unique();
    if (existing && (existing.sender !== sender || existing.bookingId !== args.bookingId)) throw Error("Message attempt needs reconciliation.");
    if (!existing) await ctx.db.insert("chat_send_abandonments", { accountId: account._id, bookingId: args.bookingId, sender, requestId: attempt.requestId, createdAt: Date.now() });
    await ctx.db.delete(attempt._id);
    return { state: "abandoned" as const, requestId: attempt.requestId };
  },
});

export const ackSendAttempt = mutation({
  args: { ...sendScopeArgs, requestId: v.string() },
  handler: async (ctx, args) => {
    const { account, sender } = await authorizeSendScope(ctx, args);
    const attempt = await chatSendAttempt(ctx, account._id, args.bookingId, sender);
    if (!attempt) return { cleared: false };
    if (attempt.requestId !== args.requestId || attempt.state !== "sent") throw Error("Message attempt changed. Check its status first.");
    await ctx.db.delete(attempt._id);
    return { cleared: true };
  },
});

export const reconcileSendAttempt = mutation({
  args: { token: v.string(), bookingId: v.optional(v.id("bookings")), accountId: v.optional(v.id("accounts")), admin: v.boolean(), requestId: v.string() },
  handler: async (ctx, args) => {
    if (!/^[a-zA-Z0-9_-]{16,80}$/.test(args.requestId)) throw Error("Invalid message attempt.");
    let account: any;
    if (args.admin) {
      await assertOwnerCustomerWrite(ctx, args.token, "rentalChat.reconcileSendAttempt");
      account = await ownerAccount(ctx, args.bookingId, args.accountId);
    } else {
      account = await accountForToken(ctx, args.token, true);
      if (account && args.bookingId) await ownedBooking(ctx, account, args.bookingId);
    }
    if (!account || args.accountId && String(args.accountId) !== String(account._id)) throw Error("Conversation unavailable.");
    const sender = args.admin ? "owner" : "renter";
    const active = await ctx.db.query("chat_send_attempts").withIndex("by_account_request", query => query.eq("accountId", account._id).eq("requestId", args.requestId)).take(2);
    if (active.length > 1 || active[0] && (active[0].sender !== sender || active[0].bookingId !== args.bookingId)) throw Error("This message attempt belongs to a different conversation.");
    const prior = await ctx.db.query("messages").withIndex("by_account_client_request", query => query.eq("accountId", account._id).eq("clientRequestId", args.requestId)).first();
    if (prior) {
      if (prior.sender !== sender || prior.bookingId !== args.bookingId) throw Error("This message attempt belongs to a different conversation.");
      if (active[0]) {
        const attempt = await validateChatSendAttempt(ctx, account._id, args.bookingId, sender, args.requestId, prior.text, prior.meta?.renterAction);
        await markChatSendAttemptSent(ctx, attempt, prior._id);
      }
      return { state: "sent" as const };
    }
    if (active[0]?.state === "sent") throw Error("Message attempt needs reconciliation.");
    const fence = await ctx.db.query("chat_send_abandonments").withIndex("by_account_request", query => query.eq("accountId", account._id).eq("requestId", args.requestId)).unique();
    if (fence) {
      if (fence.sender !== sender || fence.bookingId !== args.bookingId) throw Error("This message attempt belongs to a different conversation.");
    } else {
      await ctx.db.insert("chat_send_abandonments", { accountId: account._id, requestId: args.requestId, bookingId: args.bookingId, sender, createdAt: Date.now() });
    }
    if (active[0]) await ctx.db.delete(active[0]._id);
    return { state: "abandoned" as const };
  },
});

export const sendOwner = mutation({
  args: {
    token: v.string(),
    bookingId: v.optional(v.id("bookings")),
    accountId: v.optional(v.id("accounts")),
    text: v.string(),
    requestId: v.optional(v.string()),
    renterAction: v.optional(renterChatActionValidator),
  },
  handler: async (ctx, { token, bookingId, accountId, text, requestId, renterAction: rawRenterAction }) => {
    await assertOwnerCustomerWrite(ctx, token, "rentalChat.sendOwner");
    const a = await ownerAccount(ctx, bookingId, accountId);
    if (!a)
      throw Error(
        "The renter must create an account with their booking email to use chat.",
      );
    if (!text.trim() || text.trim().length > 2000)
      throw Error("Write a message of up to 2,000 characters.");
    const renterAction = rawRenterAction === undefined ? undefined : normalizeRenterChatAction(rawRenterAction);
    if (renterAction && accountId && accountId !== a._id) throw Error("Conversation unavailable.");
    if (rawRenterAction !== undefined && (!renterAction || !bookingId || !requestId)) throw Error("A renter action needs a selected rental and a recoverable send attempt.");
    if (renterAction && text.trim() !== renterChatActionMessage(renterAction)) throw Error("The renter action message changed. Choose the action again before sending.");
    checkChatIdempotencyRollout("owner", requestId);
    let prior: any = null;
    if (requestId != null) {
      if (!/^[a-zA-Z0-9_-]{16,80}$/.test(requestId)) throw Error("Refresh the conversation and try again.");
      prior = await ctx.db.query("messages")
        .withIndex("by_account_client_request", q => q.eq("accountId", a._id).eq("clientRequestId", requestId))
        .first();
      if (prior) {
        if (prior.sender !== "owner" || prior.bookingId !== bookingId || prior.text !== text.trim() || !sameRenterChatAction(prior.meta?.renterAction, renterAction))
          throw Error("That message retry no longer matches the original. Refresh the conversation and try again.");
        const activeAttempt = await chatSendAttempt(ctx, a._id, bookingId, "owner");
        if (activeAttempt?.requestId === requestId) {
          const matchingAttempt = await validateChatSendAttempt(ctx, a._id, bookingId, "owner", requestId, text.trim(), renterAction);
          await markChatSendAttemptSent(ctx, matchingAttempt, prior._id);
        }
        return { ok: true };
      }
      await assertChatSendNotAbandoned(ctx, a._id, requestId);
    }
    const attempt = await validateChatSendAttempt(ctx, a._id, bookingId, "owner", requestId, text.trim(), renterAction);
    if (renterAction && !attempt) throw Error("Start a recoverable send attempt before sending this renter action.");
    if (attempt?.state === "sent") throw Error("Message attempt needs reconciliation.");
    if (renterAction && bookingId) await assertOwnerRenterActionAvailable(ctx, bookingId, a, renterAction);
    await assertNoConflictingEmailSend(ctx, a, bookingId, attempt?.separateFromEmailMessageId);
    const messageId = await postRentalMessage(ctx, {
      accountId: a._id,
      bookingId,
      sender: "owner",
      text: text.trim(),
      ...(renterAction ? { meta: { renterAction } } : {}),
      clientRequestId: requestId,
    });
    await markChatSendAttemptSent(ctx, attempt, messageId);
    await queueChatReplyNudge(ctx, { accountId: a._id, bookingId, messageId });
    const t = await rentalThread(ctx, a._id, bookingId);
    if (t && !t.escalated) {
      const message = await ctx.db.get(messageId as Id<"messages">);
      const handoffAt = message?.at ?? Date.now();
      await ctx.db.patch(t._id, { escalated: true, escalatedAt:handoffAt,lastHumanActivityAt:handoffAt,tgMessageId:undefined, gafferGeneration: (t.gafferGeneration ?? 0) + 1 });
      await scheduleGafferAutoResume(ctx, a._id, bookingId);
    }
    const message = await ctx.db.get(messageId as Id<"messages">);
    if (message) await acknowledgeOwnerNotifications(ctx, a._id, bookingId, message.at, { at: message.at, creationTime: message._creationTime });
    return { ok: true };
  },
});
export const markRead = mutation({
  args: {
    token: v.string(),
    bookingId: v.optional(v.id("bookings")),
    admin: v.optional(v.boolean()),
    accountId: v.optional(v.id("accounts")),
    through: v.id("messages"),
  },
  handler: async (ctx, { token, bookingId, admin, accountId, through }) => {
    let a: any;
    if (admin) {
      await assertOwnerCustomerWrite(ctx, token, "rentalChat.markRead");
      a = await ownerAccount(ctx, bookingId, accountId);
    } else {
      a = await accountForToken(ctx, token);
      if (bookingId) await ownedBooking(ctx, a, bookingId);
    }
    if (!a) return;
    const t = await rentalThread(ctx, a._id, bookingId);
    if (!t) return;
    const seen = await ctx.db.get(through);
    if (!seen || seen.accountId !== a._id || seen.bookingId !== bookingId)
      throw Error("Invalid read marker");
    const previous = admin ? t.ownerReadAt : t.renterReadAt;
    const previousCreationTime = admin ? t.ownerReadCreationTime : t.renterReadCreationTime;
    if (previous != null && (previous > seen.at || previous === seen.at && previousCreationTime != null && previousCreationTime > seen._creationTime)) {
      if (admin && bookingId) await markLinkedEmailThreadsRead(ctx, a._id, bookingId, { at: previous, creationTime: previousCreationTime });
      return;
    }
    if (admin)
      await acknowledgeOwnerNotifications(ctx, a._id, bookingId, seen.at, { at: seen.at, creationTime: seen._creationTime });
    // at is monotonic for new messages; creation time disambiguates historical ties.
    const newer = await ctx.db
      .query("messages")
      .withIndex("by_booking_account_at", (q) =>
        q.eq("bookingId", bookingId).eq("accountId", a._id).gte("at", seen.at),
      )
      .collect();
    const unread = newer.filter(
      (m) =>
        messageAfterReadMarker(m, seen.at, seen._creationTime) &&
        (admin ? m.sender === "renter" : m.sender !== "renter"),
    ).length;
    await ctx.db.patch(
      t._id,
      admin
        ? { unreadOwner: unread, ownerReadAt: seen.at, ownerReadCreationTime: seen._creationTime }
        : { unreadRenter: unread, renterReadAt: seen.at, renterReadCreationTime: seen._creationTime },
    );
    if (bookingId)
      await ctx.db.patch(
        bookingId,
        admin ? { chatUnreadOwner: unread } : { chatUnreadRenter: unread },
      );
    if (admin && bookingId) await markLinkedEmailThreadsRead(ctx, a._id, bookingId, { at: seen.at, creationTime: seen._creationTime });
  },
});
export const setHandler = mutation({
  args: {
    token: v.string(),
    bookingId: v.optional(v.id("bookings")),
    accountId: v.optional(v.id("accounts")),
    gaffer: v.boolean(),
  },
  handler: async (ctx, { token, bookingId, accountId, gaffer }) => {
    await assertOwnerCustomerWrite(ctx, token, "rentalChat.setHandler");
    const a = await ownerAccount(ctx, bookingId, accountId);
    if (!a) throw Error("No renter account yet");
    const t = await rentalThread(ctx, a._id, bookingId);
    if (t && !!t.escalated === !gaffer) return;
    const now=Date.now();
    if (t)
      await ctx.db.patch(t._id, { ...clearedGafferProviderFailure(t), escalated: !gaffer, escalatedAt:!gaffer?now:undefined,lastHumanActivityAt:undefined,tgMessageId:undefined, gafferGeneration: (t.gafferGeneration ?? 0) + 1, updatedAt: Math.max(now, (t.updatedAt ?? 0) + 1) });
    else
      await ctx.db.insert("chat_threads", {
        accountId: a._id,
        bookingId,
        escalated: !gaffer,
        ...(!gaffer?{escalatedAt:now}:{}),
        gafferGeneration: 1,
        updatedAt: Date.now(),
      });
    const messageId = await postRentalMessage(ctx, {
      accountId: a._id,
      bookingId,
      sender: "system",
      text: gaffer
        ? "Gaffer is here to help with this rental."
        : "The team is handling this conversation.",
    });
    if(!gaffer)await scheduleGafferAutoResume(ctx,a._id,bookingId);
    const message = await ctx.db.get(messageId as Id<"messages">);
    if (message) await acknowledgeOwnerNotifications(ctx, a._id, bookingId, message.at, { at: message.at, creationTime: message._creationTime });
  },
});

export const minePage = query({
  args: { token: v.string(), paginationOpts: paginationOptsValidator, readAttempt: v.optional(v.number()) },
  handler: async (ctx, { token, paginationOpts }) => {
    const a = await accountForToken(ctx, token);
    if (!a) return { page: [], isDone: true, continueCursor: "" };
    if (!Number.isInteger(paginationOpts.numItems) || paginationOpts.numItems < 1) throw Error("Invalid conversation page size");
    const uniqueLegacyOwner = await hasUniqueVerifiedRentalEmail(ctx, a);
    const prefix = `rental-chat-v2:${encodeURIComponent(String(a._id))}:${uniqueLegacyOwner ? encodeURIComponent(a.email) : "-"}:`;
    if ((paginationOpts.cursor && !paginationOpts.cursor.startsWith(prefix)) ||
        (paginationOpts.endCursor && !paginationOpts.endCursor.startsWith(prefix))) {
      return { page: [], isDone: true, continueCursor: "" };
    }
    const linked = stream(ctx.db, schema).query("bookings").withIndex("by_account_chat_updated", q => q.eq("accountId", a._id)).order("desc");
    const legacy = stream(ctx.db, schema).query("bookings").withIndex("by_account_guest_chat_updated", q => q.eq("accountId", undefined).eq("guestEmail", a.email)).order("desc");
    const page = await mergedStream(uniqueLegacyOwner ? [linked, legacy] : [linked], ["chatUpdatedAt", "_creationTime"]).paginate({
      ...paginationOpts,
      cursor: paginationOpts.cursor ? paginationOpts.cursor.slice(prefix.length) : null,
      endCursor: paginationOpts.endCursor ? paginationOpts.endCursor.slice(prefix.length) : undefined,
      numItems: Math.min(50, paginationOpts.numItems),
      maximumRowsRead: 100,
    });
    const verifiedEmailCache: VerifiedEmailCache = new Map();
    return {
      ...page,
      continueCursor: prefix + page.continueCursor,
      splitCursor: page.splitCursor ? prefix + page.splitCursor : undefined,
      page: await Promise.all(page.page.filter((booking) => belongsToRentalAccount(booking, a)).map((booking) => bookingView(ctx, booking, a, { verifiedEmailCache }))),
    };
  },
});
export const adminPage = query({
  args: {
    token: v.string(),
    stage: v.optional(v.string()),
    readAttempt: v.optional(v.number()),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { token, stage, paginationOpts }) => {
    if (!await ownerCustomerReadAuthorized(ctx, token))
      return { page: [], isDone: true, continueCursor: "" };
    const statuses = [
      "pending_payment",
      "pending_verification",
      "confirmed",
      "active",
      "returned",
      "cancelled",
    ] as const;
    if (stage && stage !== "unread" && !statuses.includes(stage as any))
      throw Error("Invalid rental stage");
    const query =
      stage === "unread"
        ? ctx.db
            .query("bookings")
            .withIndex("by_owner_unread_updated", (q) =>
              q.gt("chatUnreadOwner", 0),
            )
        : stage
          ? ctx.db
              .query("bookings")
              .withIndex("by_status_chat_updated", (q) =>
                q.eq("status", stage as (typeof statuses)[number]),
              )
          : ctx.db.query("bookings").withIndex("by_chat_updated");
    const page = await query.order("desc").paginate({
      ...paginationOpts,
      numItems: Math.min(50, paginationOpts.numItems),
    });
    const verifiedEmailCache: VerifiedEmailCache = new Map();
    return {
      ...page,
      page: await Promise.all(
        page.page.map(async (booking) =>
          bookingView(ctx, booking, await accountForRental(ctx, booking), { admin: true, verifiedEmailCache }),
        ),
      ),
    };
  },
});
export const unreadTotals = query({
  args: { token: v.string(), admin: v.optional(v.boolean()) },
  handler: async (ctx, { token, admin }) => {
    if (admin && !await ownerCustomerReadAuthorized(ctx, token)) return 0;
    const account = admin ? null : await accountForToken(ctx, token);
    if (!admin && !account) return 0;
    const threads = admin
      ? await ctx.db.query("chat_threads").collect()
      : await ctx.db
          .query("chat_threads")
          .withIndex("by_account", (q) => q.eq("accountId", account!._id))
          .collect();
    return threads.reduce(
      (sum, t) => sum + (admin ? (t.unreadOwner ?? 0) : (t.unreadRenter ?? 0)),
      0,
    );
  },
});

async function generalConversationView(ctx: any, t: any) {
  const a = await ctx.db.get(t.accountId);
  return {
    _id: t.accountId,
    accountId: t.accountId,
    status: "support" as const,
    name: a?.name ?? null,
    guestEmail: a?.email ?? "",
    start: 0,
    end: 0,
    total: 0,
    items: [],
    escalated: t.escalated,
    unreadOwner: t.unreadOwner ?? 0,
    unreadRenter: t.unreadRenter ?? 0,
    lastMessage: await emailSafeThreadPreview(ctx, t),
    lastSender: t.lastSender ?? null,
    updatedAt: t.updatedAt,
  };
}
export const getGeneralConversation = query({
  args: { token: v.string(), accountId: v.id("accounts") },
  handler: async (ctx, { token, accountId }) => {
    if (!await ownerCustomerReadAuthorized(ctx, token)) return null;
    const account = await ctx.db.get(accountId);
    if (!account) return null;
    const thread = await rentalThread(ctx, accountId);
    return thread ? generalConversationView(ctx, thread) : null;
  },
});
function historySnippet(text: string, search: string) {
  const lower = text.toLocaleLowerCase();
  const terms = search.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const positions = terms.map(term => lower.indexOf(term)).filter(position => position >= 0);
  const position = positions.length ? Math.min(...positions) : 0;
  const start = Math.max(0, position - 45);
  const end = Math.min(text.length, start + 180);
  return `${start ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`;
}
export const searchOwnerMessageHistory = query({
  args: { token: v.string(), search: v.string(), paginationOpts: paginationOptsValidator, readAttempt: v.optional(v.number()) },
  handler: async (ctx, { token, search, paginationOpts }) => {
    if (!await ownerCustomerReadAuthorized(ctx, token)) return { page: [], isDone: true, continueCursor: "" };
    const term = search.trim();
    if (term.length > 254) throw Error("Search is too long.");
    if (!Number.isInteger(paginationOpts.numItems) || paginationOpts.numItems < 1 || paginationOpts.numItems > 50) throw Error("Invalid search page size.");
    if (term.length < 2) return { page: [], isDone: true, continueCursor: "" };
    const result = await ctx.db.query("messages")
      .withSearchIndex("search_text", q => q.search("text", term))
      .paginate(paginationOpts);
    const page = [];
    for (const message of result.page) {
      if (message.meta?.channel === "email") continue;
      const account = await ctx.db.get(message.accountId);
      if (!account) continue;
      if (message.bookingId) {
        const booking = await ctx.db.get(message.bookingId);
        if (!await rentalOwnedByAccount(ctx, booking, account)) continue;
      } else if (!await rentalThread(ctx, account._id)) continue;
      page.push({ id: message._id, accountId: account._id, bookingId: message.bookingId ?? null,
        name: account.name || account.email, snippet: historySnippet(message.text, term), at: message.at });
    }
    return { ...result, page };
  },
});
export const generalOwnerPage = query({
  args: { token: v.string(), paginationOpts: paginationOptsValidator, readAttempt: v.optional(v.number()) },
  handler: async (ctx, { token, paginationOpts }) => {
    if (!await ownerCustomerReadAuthorized(ctx, token))
      return { page: [], isDone: true, continueCursor: "" };
    const page = await ctx.db
      .query("chat_threads")
      .withIndex("by_updated")
      .filter((q) => q.eq(q.field("bookingId"), undefined))
      .order("desc")
      .paginate({
        ...paginationOpts,
        numItems: Math.min(50, paginationOpts.numItems),
      });
    const entries = await Promise.all(
      page.page.map((t) => generalConversationView(ctx, t)),
    );
    return { ...page, page: entries };
  },
});
export const getConversation = query({
  args: {
    token: v.string(),
    bookingId: v.string(),
    admin: v.optional(v.boolean()),
    conversationReadAttempt: v.optional(v.number()),
  },
  handler: async (ctx, { token, bookingId, admin }) => {
    const normalizedBookingId = ctx.db.normalizeId("bookings", bookingId);
    if (!normalizedBookingId) return null;
    let account: any, b: any;
    if (admin) {
      if (!await ownerCustomerReadAuthorized(ctx, token)) return null;
      b = await ctx.db.get(normalizedBookingId);
      if (!b) return null;
      account = await ownerAccount(ctx, normalizedBookingId);
    } else {
      account = await accountForToken(ctx, token);
      if (!account) return null;
      b = await ctx.db.get(normalizedBookingId);
      if (!await rentalOwnedByAccount(ctx, b, account)) return null;
    }
    return bookingView(ctx, b, account, { admin: !!admin });
  },
});

/** One-time bounded migration. Per-message receipts make retries safe alongside new messages. */
export const migrateLegacyUnread = internalMutation({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db
      .query("messages")
      .order("asc")
      .paginate({ numItems: 100, cursor });
    let migrated = 0;
    for (const m of page.page) {
      if (m.threadCounted) continue;
      const account = await ctx.db.get(m.accountId);
      if (!account) continue;
      const b = m.bookingId ? await ctx.db.get(m.bookingId) : null;
      if (
        m.bookingId &&
        !await rentalOwnedByAccount(ctx,b,account)
      )
        continue;
      const t = await rentalThread(ctx, m.accountId, m.bookingId);
      const ownerUnread =
        m.sender === "renter" && !m.readByOwner && messageAfterReadMarker(m, t?.ownerReadAt, t?.ownerReadCreationTime);
      const renterUnread =
        m.sender !== "renter" && messageAfterReadMarker(m, t?.renterReadAt, t?.renterReadCreationTime);
      const patch = {
        unreadOwner: (t?.unreadOwner ?? 0) + (ownerUnread ? 1 : 0),
        unreadRenter: (t?.unreadRenter ?? 0) + (renterUnread ? 1 : 0),
        ...(m.at >= (t?.updatedAt ?? 0)
          ? {
              updatedAt: m.at,
              lastMessage: emailSafeMessage(m).text.slice(0, 160),
              lastSender: m.sender,
            }
          : {}),
      };
      if (t) await ctx.db.patch(t._id, patch);
      else
        await ctx.db.insert("chat_threads", {
          accountId: m.accountId,
          bookingId: m.bookingId,
          escalated: false,
          updatedAt: m.at,
          ...patch,
        });
      if (b)
        await ctx.db.patch(b._id, {
          chatUpdatedAt: Math.max(t?.updatedAt ?? 0, m.at),
          chatUnreadOwner: patch.unreadOwner,
          chatUnreadRenter: patch.unreadRenter,
        });
      await ctx.db.patch(m._id, { threadCounted: true });
      migrated++;
    }
    return { cursor: page.continueCursor, isDone: page.isDone, migrated };
  },
});

export const unreadBreakdown = query({
  args: { token: v.string(), admin: v.optional(v.boolean()), readAttempt: v.optional(v.number()) },
  handler: async (ctx, { token, admin }) => {
    if (admin && !await ownerCustomerReadAuthorized(ctx, token)) return { rentals: 0, general: 0 };
    const account = admin ? null : await accountForToken(ctx, token);
    if (!admin && !account) return { rentals: 0, general: 0 };
    const threads = admin
      ? await ctx.db.query("chat_threads").collect()
      : await ctx.db
          .query("chat_threads")
          .withIndex("by_account", (q) => q.eq("accountId", account!._id))
          .collect();
    return threads.reduce(
      (sum, t) => {
        const count = admin ? (t.unreadOwner ?? 0) : (t.unreadRenter ?? 0);
        if (t.bookingId) sum.rentals += count;
        else sum.general += count;
        return sum;
      },
      { rentals: 0, general: 0 },
    );
  },
});
