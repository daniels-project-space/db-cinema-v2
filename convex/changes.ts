import {stockWindow} from "./lib/stockWindows";
import { assertDateStockTransferResolved, hasBlockingRentalOperation } from "./lib/rentalOperationFence";
import { assertSwapStockReconciled } from "./lib/swapStockFence";
import {bookingStockLines,rentalWindow} from "../shared/rentalWindow";
import {assertRentalInventory, RentalInventoryUnavailableError} from "./lib/rentalInventory";
import {assertRentalAllocation,assertScheduleInventoryResolved} from "./lib/rentalAllocation";
import { schedulePickupHold } from "./pickupSecurity";
import { assertRenterExposure } from "./lib/rentalExposure";
import { postRentalMessage } from "./lib/rentalChat";
import { belongsToRentalAccount, rentalOwnedByAccount } from "./lib/rentalAccount";
import { mutation, internalMutation, internalQuery, internalAction } from "./_generated/server";
import { internalMutation as fencedInternalMutation } from "./fencedMutations";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { queueRmv2Sync } from "./lib/rmv2SyncQueue";
import { assertFreshSharedStock } from "./lib/shared_stock_sync";
import { peak, type Iv } from "./availability";
import { bookingVerificationProvenance } from "../shared/renterRentalActionGate";
import { verificationCoversPickups } from "../shared/verificationProgress";
import { storedBookingComponents } from "./lib/bookingComponentAllocation";
import { assertFutureReschedulePickups } from "./lib/rescheduleValidation";
import { extensionDecisionSnapshot } from "../shared/extensionDecisionSnapshot";
import { renterExtensionReviewIsCurrent } from "./rentalExtensions";
import { queueOwnerNotification } from "./lib/adminPush";
import { rentalVerificationSourceAllowed } from "./lib/renterRentalActionGate";
import { dateStockTransferRolloutConfigured, stageDateStockTransfer } from "./rentalOperations";
import { rentalControlsSnapshot } from "./lib/rentalControlsSnapshot";
import { recordRentalScheduleAudit } from "./lib/rentalScheduleAudit";
import { rentalRefundBlocksNewOperation } from "./lib/rentalRefundFence";
import { rentalItemDateFingerprint } from "./lib/rentalEmailQueue";

const DAY = 86400000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Is `listing` available over [start,end] EXCLUDING this booking's own reservations? */
async function listingFree(ctx: any, listingId: any, start: number, end: number, excludeBookingId: any): Promise<boolean> {
  try{await assertRentalInventory(ctx,[{listingId,start,end,qty:1}],excludeBookingId);return true;}catch{return false;}
}

/** Customer requests a reschedule (whole booking) or item-level extend. Gated. */
export const requestBookingChange = mutation({
  args: {
    token: v.string(),
    bookingId: v.id("bookings"),
    type: v.union(v.literal("reschedule"), v.literal("extend")),
    lineItemIndexes: v.optional(v.array(v.number())),
    requestedStart: v.optional(v.number()),
    requestedEnd: v.optional(v.number()),
    extraDays: v.optional(v.number()),
    note: v.optional(v.string()),
  },
  handler: async () => {
    throw new Error("This older change-request route is retired. Send your request from the rental conversation so availability, accepted terms, and any payment are checked together.");
  },
});

export const _getRequest = internalQuery({
  args: { requestId: v.id("booking_change_requests") },
  handler: async (ctx, { requestId }) => {
    const r = await ctx.db.get(requestId);
    if (!r) return null;
    const b = await ctx.db.get(r.bookingId);
    const idxs = r.lineItemIndexes?.length ? r.lineItemIndexes : (b?.lineItems ?? []).map((_, i) => i);
    const summary = idxs.map((i) => b?.lineItems[i]?.title).filter(Boolean).join(", ");
    return { ...r, guestEmail: b?.guestEmail ?? "", summary };
  },
});

/** Telegram alert to the admin with Approve/Decline inline buttons. */
export const _changeAlert = internalAction({
  args: { requestId: v.id("booking_change_requests") },
  handler: async (ctx, { requestId }) => {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const chat = process.env.TELEGRAM_ADMIN_CHAT_ID;
    if (!token || !chat) return;
    const r: any = await ctx.runQuery(internal.changes._getRequest, { requestId });
    if (!r) return;
    if (r.type === "extend") {
      if (r.status !== "pending" || r.adminLateTerms || !Array.isArray(r.quoteItems) || !r.quoteItems.length || !Number.isFinite(r.priceDelta) || !r.requestedReturnTime) return;
      const botId = /^(\d+):/.exec(token)?.[1];
      if (!botId || !/^-?\d+$/.test(chat)) return;
      const reviewToken = crypto.randomUUID().replaceAll("-", "");
      const snapshot = extensionDecisionSnapshot(r);
      const lines = r.quoteItems.map((item: any) => `${item.qty} × ${item.title} · return ${iso(item.end)} at ${r.requestedReturnTime} · £${item.lineTotal.toFixed(2)}`);
      const text = [`Extension request`, r.guestEmail, ...lines, `Extra days: ${r.extraDays}`, `Total: £${r.priceDelta.toFixed(2)}`, `Account credit: £${((r.creditAppliedPence ?? 0) / 100).toFixed(2)}`, `Card due: £${((r.cardDuePence ?? Math.round(r.priceDelta * 100)) / 100).toFixed(2)}`, "Original return dates remain until payment and confirmation."].join("\n");
      if (text.length > 3500) return;
      const claimed = await ctx.runMutation(internal.changes.createExtensionReview, { token: reviewToken, requestId, snapshot, botId, chatId: chat, text });
      if (!claimed) return;
      if (!await ctx.runQuery(internal.changes.extensionReviewBeforeSend, { token: reviewToken })) {
        await ctx.runMutation(internal.changes.cancelUnsentExtensionReview, { token: reviewToken });
        return;
      }
      const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: chat, text, reply_markup: { inline_keyboard: [[
          { text: "✅ Approve", callback_data: `ext:a:${reviewToken}` },
          { text: "❌ Decline", callback_data: `ext:d:${reviewToken}` },
        ]] } }),
      });
      const sent: any = await response.json();
      if (!response.ok || !sent?.ok || !Number.isSafeInteger(sent.result?.message_id) || String(sent.result?.chat?.id) !== chat || sent.result?.text !== text) return;
      let bound = false;
      for (let attempt = 0; attempt < 3 && !bound; attempt++) {
        try {
          await ctx.runMutation(internal.changes.bindExtensionReview, { token: reviewToken, messageId: sent.result.message_id });
          bound = true;
        } catch (error) {
          if (attempt === 2) throw error;
        }
      }
      return;
    }
    const detail = r.type === "extend"
      ? `+${r.extraDays} day(s)`
      : `New dates: ${iso(r.requestedStart)} → ${iso(r.requestedEnd)}`;
    const text = `🔁 <b>${r.type === "extend" ? "Extend" : "Reschedule"} request</b>\n${r.guestEmail}\n${r.summary}\n${detail}`;
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: chat, text, parse_mode: "HTML",
        reply_markup: { inline_keyboard: [[
          { text: "✅ Approve", callback_data: `chg:approve:${requestId}` },
          { text: "❌ Decline", callback_data: `chg:decline:${requestId}` },
        ]] },
      }),
    });
  },
});

export const createExtensionReview = internalMutation({
  args: { token: v.string(), requestId: v.id("booking_change_requests"), snapshot: v.string(), botId: v.string(), chatId: v.string(), text: v.string() },
  handler: async (ctx, args) => {
    if (!/^[a-f0-9]{32}$/.test(args.token)) throw Error("Invalid review token.");
    const request = await ctx.db.get(args.requestId);
    if (!request || request.type !== "extend" || request.status !== "pending" || extensionDecisionSnapshot(request) !== args.snapshot) throw Error("Extension changed before the alert was sent.");
    if (!await renterExtensionReviewIsCurrent(ctx, await ctx.db.get(request.bookingId), request)) return false;
    const existing = await ctx.db.query("telegram_extension_reviews").withIndex("by_request", q => q.eq("requestId", args.requestId)).take(100);
    if (existing.length >= 100 || existing.some(review => review.snapshot === args.snapshot)) return false;
    await ctx.db.insert("telegram_extension_reviews", { ...args, createdAt: Date.now() });
    await ctx.scheduler.runAfter(90000, internal.changes.checkExtensionAlert, { token: args.token });
    return true;
  },
});

export const extensionReviewBeforeSend = internalQuery({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const review = await ctx.db.query("telegram_extension_reviews").withIndex("by_token", q => q.eq("token", token)).unique();
    if (!review || review.messageId !== undefined) return false;
    const request = await ctx.db.get(review.requestId);
    return !!request && extensionDecisionSnapshot(request) === review.snapshot &&
      await renterExtensionReviewIsCurrent(ctx, await ctx.db.get(request.bookingId), request);
  },
});

export const cancelUnsentExtensionReview = internalMutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const review = await ctx.db.query("telegram_extension_reviews").withIndex("by_token", q => q.eq("token", token)).unique();
    if (review && review.messageId === undefined) await ctx.db.delete(review._id);
  },
});

export const checkExtensionAlert = internalMutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const review = await ctx.db.query("telegram_extension_reviews").withIndex("by_token", q => q.eq("token", token)).unique();
    if (!review || review.messageId !== undefined) return;
    const request = await ctx.db.get(review.requestId);
    if (!request || request.type !== "extend" || request.status !== "pending" || extensionDecisionSnapshot(request) !== review.snapshot) return;
    if (!await renterExtensionReviewIsCurrent(ctx, await ctx.db.get(request.bookingId), request)) return;
    await queueOwnerNotification(ctx, { eventKey: `extension-telegram-unconfirmed:${review.requestId}`, kind: "extension_alert_failure", accountId: request.accountId, bookingId: request.bookingId, title: "Extension request needs review", body: "Telegram delivery could not be confirmed. Review the request in the rental conversation; the original return time still applies." });
  },
});

export const checkExtensionRequestAlert = internalMutation({
  args: { requestId: v.id("booking_change_requests") },
  handler: async (ctx, { requestId }) => {
    const request = await ctx.db.get(requestId);
    if (!request || request.type !== "extend" || request.status !== "pending") return;
    if (!await renterExtensionReviewIsCurrent(ctx, await ctx.db.get(request.bookingId), request)) return;
    const reviews = await ctx.db.query("telegram_extension_reviews").withIndex("by_request", q => q.eq("requestId", requestId)).take(100);
    if (reviews.some(review => review.snapshot === extensionDecisionSnapshot(request) && review.messageId !== undefined)) return;
    await queueOwnerNotification(ctx, { eventKey: `extension-telegram-unconfirmed:${requestId}`, kind: "extension_alert_failure", accountId: request.accountId, bookingId: request.bookingId, title: "Extension request needs review", body: "Telegram delivery could not be confirmed. Review the request in the rental conversation; the original return time still applies." });
  },
});

export const bindExtensionReview = internalMutation({
  args: { token: v.string(), messageId: v.number() },
  handler: async (ctx, { token, messageId }) => {
    const review = await ctx.db.query("telegram_extension_reviews").withIndex("by_token", q => q.eq("token", token)).unique();
    if (!review || !Number.isSafeInteger(messageId) || messageId <= 0 || (review.messageId !== undefined && review.messageId !== messageId)) throw Error("Invalid extension alert binding.");
    if (review.messageId === messageId) return;
    await ctx.db.patch(review._id, { messageId });
  },
});

export const extensionReview = internalQuery({
  args: { token: v.string(), botId: v.string(), chatId: v.string(), messageId: v.number(), text: v.string() },
  handler: async (ctx, args) => {
    const review = await ctx.db.query("telegram_extension_reviews").withIndex("by_token", q => q.eq("token", args.token)).unique();
    if (!review || review.botId !== args.botId || review.chatId !== args.chatId || review.messageId !== args.messageId || review.text !== args.text || Date.now() - review.createdAt > 7 * DAY) return null;
    const request = await ctx.db.get(review.requestId);
    if (!request || extensionDecisionSnapshot(request) !== review.snapshot ||
        !await renterExtensionReviewIsCurrent(ctx, await ctx.db.get(request.bookingId), request)) return null;
    return { requestId: review.requestId, snapshot: review.snapshot };
  },
});

export const resolveExtensionReview = internalAction({
  args: { token: v.string(), action: v.union(v.literal("approve"), v.literal("decline")), botId: v.string(), chatId: v.string(), messageId: v.number(), text: v.string(), callbackQueryId: v.string() },
  handler: async (ctx, args) => {
    const review: any = await ctx.runQuery(internal.changes.extensionReview, { token: args.token, botId: args.botId, chatId: args.chatId, messageId: args.messageId, text: args.text });
    let result = "Review this request in the admin panel";
    if (review) {
      try {
        if (args.action === "approve") await ctx.runAction(internal.rentalExtensionPayments.approveFromOwnerWebhook, { requestId: review.requestId, expectedDecisionSnapshot: review.snapshot });
        else await ctx.runMutation(internal.rentalExtensions.declineFromOwnerWebhook, { requestId: review.requestId, expectedDecisionSnapshot: review.snapshot });
        result = args.action === "approve" ? "Approved" : "Declined";
      } catch { result = "Request changed or needs review in the admin panel"; }
    }
    const botToken = process.env.TELEGRAM_BOT_TOKEN;
    if (botToken) await fetch(`https://api.telegram.org/bot${botToken}/answerCallbackQuery`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ callback_query_id: args.callbackQueryId, text: result }) }).catch(() => {});
  },
});

export const _decline = internalMutation({
  args: { requestId: v.id("booking_change_requests") },
  handler: async (ctx, { requestId }) => {
    const r = await ctx.db.get(requestId);
    if (!r || r.status !== "pending" || r.type !== "reschedule") return { ok: false };
    const [booking, account] = await Promise.all([ctx.db.get(r.bookingId), ctx.db.get(r.accountId)]);
    if (!booking || !account || account.blockedAt != null || !await rentalOwnedByAccount(ctx, booking, account)) throw Error("The rental ownership changed. Review this request before proceeding.");
    assertDateStockTransferResolved(booking);
    await ctx.db.patch(requestId, { status: "declined", resolvedAt: Date.now() });
    await postRentalMessage(ctx, { accountId: r.accountId, bookingId: r.bookingId, sender: "system", text: "We couldn't make that change this time — your rental is unchanged. Reply here and we'll help find an option.", });
    return { ok: true };
  },
});

/** Reschedule = move the WHOLE booking to new dates (after availability re-check excluding self). */
export const _applyReschedule = fencedInternalMutation({
  args: { requestId: v.id("booking_change_requests") },
  handler: async (ctx, { requestId }) => {
    const r = await ctx.db.get(requestId);
    if (!r || r.status !== "pending" || r.type !== "reschedule") return { ok: false, reason: "gone" };
    const b = await ctx.db.get(r.bookingId);
    if (!b || r.requestedStart == null || r.requestedEnd == null) return { ok: false, reason: "gone" };
    const account = await ctx.db.get(r.accountId);
    if (!account || account.blockedAt != null || !await rentalOwnedByAccount(ctx, b, account)) throw Error("The rental ownership changed. Review this request before proceeding.");
    if (b.activeDateStockTransferId) {
      const operationId = b.activeDateStockTransferId;
      const transfer = await ctx.db.query("rental_date_stock_transfers").withIndex("by_operation_id", q => q.eq("operationId", operationId)).unique();
      if (transfer?.bookingId === b._id && transfer?.legacyRequestId === requestId) {
        return { ok: false, status: transfer.status === "review" ? "review" : "pending" };
      }
      assertDateStockTransferResolved(b);
    }
    if(hasBlockingRentalOperation(b)||b.status!=="confirmed")throw Error("This rental can no longer be rescheduled");
    if (!await rentalVerificationSourceAllowed(ctx, b)) throw Error("Verification needs checking before changing pickup dates or times.");
    await assertSwapStockReconciled(ctx, r.bookingId);
    const newStart = r.requestedStart, newEnd = r.requestedEnd;
    const existingLines=bookingStockLines(b);
    const originalStart=existingLines[0]?.start,originalEnd=existingLines[0]?.end;
    if (!existingLines.length || !Number.isSafeInteger(newStart) || !Number.isSafeInteger(newEnd) || newEnd < newStart ||
        existingLines.some(line => line.start !== originalStart || line.end !== originalEnd || !Number.isSafeInteger(line.start) || !Number.isSafeInteger(line.end) || line.end < line.start) ||
        newEnd - newStart !== originalEnd - originalStart)
      throw Error("This change alters item periods or rental duration. Review it in the rental controls before proceeding.");
    const lines=existingLines.map(li=>({...li,start:newStart,end:newEnd}));
    assertFutureReschedulePickups(lines);
    if (bookingVerificationProvenance(b) === "didit" && !verificationCoversPickups({ ...b, lineItems: lines }))
      throw Error("The new pickup is after verification expires, or its time is missing. Complete a new verification before rescheduling.");
    const reservations=await ctx.db.query("reservations").withIndex("by_booking",q=>q.eq("bookingId",r.bookingId)).collect();
    assertScheduleInventoryResolved(reservations);
    await assertFreshSharedStock(ctx);
    if (dateStockTransferRolloutConfigured()) {
      const refunds = await ctx.db.query("rental_refunds").withIndex("by_booking", q => q.eq("bookingId", r.bookingId)).take(101);
      if (refunds.length > 100 || refunds.some(rentalRefundBlocksNewOperation)) {
        throw Error("Review the rental refunds before changing its dates.");
      }
      if (reservations.some(reservation => reservation.source !== "site")) {
        throw Error("Manage this rental through its original booking platform.");
      }
      await assertRenterExposure(ctx, b, lines);
      const mode = await assertRentalAllocation(ctx, b, reservations);
      return {
        ok: false,
        ...await stageDateStockTransfer(ctx, {
          booking: b,
          lines,
          reservations,
          allocationMode: mode,
          start: newStart,
          end: newEnd,
          reason: "Approved date change from rental request",
          expectedSnapshot: rentalControlsSnapshot(b, refunds),
          legacyRequestId: requestId,
          scheduleAuditActor: { actor: "legacy_approval" },
        }),
      };
    }
    try{await assertRentalInventory(ctx,lines,r.bookingId);}catch(error){
      if (!(error instanceof RentalInventoryUnavailableError)) throw error;
      await ctx.db.patch(requestId,{status:"declined",resolvedAt:Date.now(),note:"unavailable"});
      await postRentalMessage(ctx,{accountId:r.accountId,bookingId:r.bookingId,sender:"system",text:`Sorry — this complete kit is unavailable for ${iso(newStart)} → ${iso(newEnd)}. Your rental is unchanged; reply here and we'll find an option.`});
      return {ok:false,reason:"unavailable"};
    }
    await assertRenterExposure(ctx,b,lines);
    const mode=await assertRentalAllocation(ctx,b,reservations);
    await recordRentalScheduleAudit(ctx, { bookingId: r.bookingId, requestId,
      actor: { actor: "legacy_approval" }, kind: "dates", previous: existingLines, next: lines });
    await ctx.db.patch(r.bookingId,{lineItems:lines,cancellationPolicyStart:newStart});
    await schedulePickupHold(ctx,{...b,lineItems:lines});
    for(const res of reservations)if(["confirmed","active","hold"].includes(res.status))await ctx.db.patch(res._id,{status:"cancelled"});
    for(const li of lines){const listing=await ctx.db.get(li.listingId);const window=mode==="legacy"?{start:li.start,end:li.end}:stockWindow(li,mode==="precise");const components=await storedBookingComponents(ctx,li,r.bookingId)??listing!.components;for(const comp of components)await ctx.db.insert("reservations",{inventoryUnitId:comp.inventoryUnitId,listingId:li.listingId,...(li.lineInstanceId?{lineInstanceId:li.lineInstanceId}:{}),bookingId:r.bookingId,...window,qty:comp.qty*li.qty,source:"site",status:"confirmed"});}
    await ctx.db.patch(requestId, { status: "applied", resolvedAt: Date.now() });
    const rescheduleDates = rentalItemDateFingerprint({ lineItems: lines });
    const rescheduleMessageId = await postRentalMessage(ctx, { accountId: r.accountId, bookingId: r.bookingId, sender: "system",
      text: `Done — your rental is rescheduled to ${iso(newStart)} → ${iso(newEnd)}. ✓`,
      meta: { kind: "rental_dates_updated", dateFingerprint: rescheduleDates } });
    await ctx.scheduler.runAfter(0, internal.notify.changeEmail, {
      bookingId: r.bookingId, kind: "rescheduled", detail: `${iso(newStart)} → ${iso(newEnd)}`,
      expectedAccountId: account._id, rescheduleDates, rescheduleMessageId,
    });
    await queueRmv2Sync(ctx, r.bookingId);
    return { ok: true };
  },
});

/** Called by the Telegram webhook on an Approve/Decline button press. */
export const resolveChange = internalAction({
  args: {
    requestId: v.id("booking_change_requests"),
    action: v.union(v.literal("approve"), v.literal("decline")),
    callbackQueryId: v.optional(v.string()),
    chatId: v.optional(v.number()),
    messageId: v.optional(v.number()),
  },
  handler: async (ctx, { requestId, action, callbackQueryId, chatId, messageId }) => {
    if (action !== "approve" && action !== "decline") throw Error("Invalid change action.");
    const r: any = await ctx.runQuery(internal.changes._getRequest, { requestId });
    let result = "Already handled";
    if (r && r.status === "pending") {
      if (r.type === "extend") {
        result = "Review this extension in the admin panel";
      } else if (action === "decline") {
        try {
          const declined: any = await ctx.runMutation(internal.changes._decline, { requestId });
          result = declined?.ok ? "Declined ❌" : "Already handled";
        } catch {
          result = "Review this date change in the admin panel";
        }
      } else if (r.type === "reschedule") {
        try {
          const res: any = await ctx.runMutation(internal.changes._applyReschedule, { requestId });
          if (res?.status === "pending") result = "Stock check in progress";
          else if (res?.status === "review" || res?.status === "needs_review") result = "Review this date change in the admin panel";
          else if (res?.ok || res?.status === "applied") result = "Rescheduled ✓";
          else if (res?.reason === "unavailable") result = "Unavailable — declined";
        } catch {
          result = "Review this date change in the admin panel";
        }
      } else {
        throw Error("Invalid change request type.");
      }
    }
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (token && callbackQueryId) {
      await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ callback_query_id: callbackQueryId, text: result }),
      }).catch(() => {});
    }
    if (token && chatId != null && messageId != null) {
      await fetch(`https://api.telegram.org/bot${token}/editMessageReplyMarkup`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [[{ text: result, callback_data: "noop" }]] } }),
      }).catch(() => {});
    }
  },
});
