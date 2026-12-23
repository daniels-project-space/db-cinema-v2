import { internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { queueOwnerNotification } from "./lib/adminPush";

function disputeStatusRank(status?: string) {
  if (["needs_response", "warning_needs_response"].includes(status ?? "")) return 0;
  if (["under_review", "warning_under_review"].includes(status ?? "")) return 1;
  if (["won", "lost", "charge_refunded", "prevented", "warning_closed"].includes(status ?? "")) return 2;
  return -1;
}

function shouldApplyState(existingAt: number, existingStatus: string | undefined, incomingAt: number, incomingStatus: string | undefined) {
  const existingRank = disputeStatusRank(existingStatus);
  const incomingRank = disputeStatusRank(incomingStatus);
  return incomingRank > existingRank || incomingRank === existingRank && incomingAt > existingAt;
}

async function refreshRentalPaymentDisputeProjection(ctx: any, bookingId: any, attributionUncertain = false) {
  const booking = await ctx.db.get(bookingId);
  if (!booking) return;
  const cases = await ctx.db.query("stripe_dispute_cases").withIndex("by_booking", (query: any) => query.eq("bookingId", bookingId)).take(101);
  const paymentIntentId = typeof booking.stripePaymentIntentId === "string" && /^pi_[A-Za-z0-9_]+$/.test(booking.stripePaymentIntentId) ? booking.stripePaymentIntentId : undefined;
  const originalCases = cases.filter((row: any) => !row.securityChargeId && row.paymentIntentId === paymentIntentId && paymentIntentId);
  const knownStatuses = new Set(["needs_response", "warning_needs_response", "under_review", "warning_under_review", "won", "lost", "charge_refunded", "prevented", "warning_closed"]);
  const uncertain = attributionUncertain || booking.rentalPaymentDisputeProjection?.observedState === "unknown" || !paymentIntentId || cases.length > 100 || originalCases.some((row: any) => row.linkStatus !== "linked" || !knownStatuses.has(row.status));
  const review = originalCases.some((row: any) => !["won", "prevented", "warning_closed"].includes(row.status));
  await ctx.db.patch(bookingId, { rentalPaymentDisputeProjection: { version: 1, ...(paymentIntentId ? { paymentIntentId } : {}), observedState: uncertain ? "unknown" : review ? "review" : "clear", observedCases: originalCases.length, complete: false, updatedAt: Date.now() } });
}

export const record = internalMutation({
  args: {
    eventId: v.string(),
    eventType: v.union(v.literal("charge.dispute.created"), v.literal("charge.dispute.updated"), v.literal("charge.dispute.closed"),
      v.literal("charge.dispute.funds_withdrawn"), v.literal("charge.dispute.funds_reinstated")),
    paymentIntentId: v.optional(v.string()),
    chargeId: v.optional(v.string()),
    disputeId: v.optional(v.string()),
    status: v.optional(v.string()),
    reason: v.optional(v.string()),
    eventCreatedAt: v.optional(v.number()),
    paymentLookupFailed: v.optional(v.boolean()),
  },
  handler: async (ctx, { eventId, eventType, paymentIntentId, chargeId, disputeId, status, reason, eventCreatedAt, paymentLookupFailed }) => {
    if (!/^evt_[A-Za-z0-9_]+$/.test(eventId) || eventId.length > 200) throw Error("Invalid dispute event.");
    const intent = paymentIntentId && /^pi_[A-Za-z0-9_]+$/.test(paymentIntentId) && paymentIntentId.length <= 200 ? paymentIntentId : undefined;
    const safeChargeId = chargeId && /^ch_[A-Za-z0-9_]+$/.test(chargeId) && chargeId.length <= 200 ? chargeId : undefined;
    const safeDisputeId = disputeId && /^dp_[A-Za-z0-9_]+$/.test(disputeId) && disputeId.length <= 200 ? disputeId : undefined;
    const safeStatus = typeof status === "string" && /^[a-z_]{1,64}$/.test(status) ? status : undefined;
    const safeReason = typeof reason === "string" && /^[a-z_]{1,80}$/.test(reason) ? reason : undefined;
    const eventAt = Number.isSafeInteger(eventCreatedAt) && eventCreatedAt! > 0 ? eventCreatedAt! * 1000 : Date.now();
    const disputeKey = safeDisputeId ?? `unidentified:${eventId}`;
    const existingCase = await ctx.db.query("stripe_dispute_cases").withIndex("by_dispute_id", query => query.eq("disputeId", disputeKey)).first();
    const priorIntentConflict = !!existingCase?.paymentIntentId && !!intent && existingCase.paymentIntentId !== intent;
    const relatedTables = ["booking_change_requests", "rental_additions", "rental_delivery_quotes", "rental_price_adjustments", "rental_item_swaps", "active_exchange_checkout_attempts"] as const;
    const receiptTables = ["rental_checkout_payment_receipts", "rental_addition_payment_receipts", "rental_operation_payment_receipts"] as const;
    const [bookingMatches, chargeMatches, relatedGroups, receiptGroups, additionReceiptGroups, supportingGroups] = intent ? await Promise.all([
      ctx.db.query("bookings").withIndex("by_stripePaymentIntentId", query => query.eq("stripePaymentIntentId", intent)).take(2),
      ctx.db.query("rental_security_charges").withIndex("by_intent", query => query.eq("intentId", intent)).take(2),
      Promise.all(relatedTables.map(table => (ctx.db as any).query(table).withIndex("by_payment_intent", (query: any) => query.eq("paymentIntentId", intent)).take(2))),
      Promise.all(receiptTables.map(table => (ctx.db as any).query(table).withIndex("by_payment_intent", (query: any) => query.eq("paymentIntentId", intent)).take(2))),
      Promise.all(["by_draft_receipt_intent", "by_credit_receipt_intent"].map(index => (ctx.db as any).query("rental_additions").withIndex(index, (query: any) => query.eq(index === "by_draft_receipt_intent" ? "draftPaymentReceipt.paymentIntentId" : "creditReviewReceipt.paymentIntentId", intent)).take(2))),
      Promise.all([["booking_stock_claims", "by_payment_intent"], ["duplicate_checkout_refunds", "by_payment"]].map(([table, index]) => (ctx.db as any).query(table).withIndex(index, (query: any) => query.eq("paymentIntentId", intent)).take(2))),
    ]) : [[], [], [], [], [], []];
    // An addition can refer to the same payment in both its primary field and
    // a recovery receipt. Count that as one owner, not a collision.
    const related = [...new Map([...relatedGroups.flat(), ...additionReceiptGroups.flat()].map((row: any) => [String(row._id), row])).values()];
    const receipts = [...receiptGroups.flat(), ...supportingGroups.flat()];
    // Receipts corroborate an operation; they are not a second payment. Multiple
    // independent owner records, conflicting receipts or an account mismatch
    // must remain unresolved rather than attaching a dispute to the wrong rental.
    const owners: any[] = [...bookingMatches.map(row => ({ bookingId: row._id })), ...chargeMatches, ...related];
    const addition: any = related.length === 1 && [...relatedGroups[1], ...additionReceiptGroups.flat()].some((row: any) => row._id === (related[0] as any)._id) ? related[0] : undefined;
    const combinedDraft = bookingMatches.length === 1 && chargeMatches.length === 0 && !!addition &&
      String(addition.bookingId) === String(bookingMatches[0]._id) && addition.draftReplacement === true &&
      !!addition.sessionId && addition.sessionId === bookingMatches[0].stripeCheckoutSessionId &&
      addition.draftPaymentReceipt?.sessionId === addition.sessionId && addition.draftPaymentReceipt?.paymentStatus === "paid" &&
      addition.draftPaymentReceipt?.paymentIntentId === intent && (!addition.customerAccountId || String(addition.customerAccountId) === String(bookingMatches[0].accountId));
    const owner = owners.length === 1 || combinedDraft ? owners[0] : undefined;
    const receiptBookingIds = new Set(receipts.map((row: any) => String(row.bookingId)));
    const candidateId = owner?.bookingId ?? (receiptBookingIds.size === 1 ? receipts[0]?.bookingId : undefined);
    const candidate: any = candidateId ? await ctx.db.get(candidateId) : undefined;
    const ownerIsAddition = !!owner?._id && [...relatedGroups[1], ...additionReceiptGroups.flat()].some((row: any) => row._id === owner._id);
    const ownerIsExtension = !!owner?._id && relatedGroups[0].some((row: any) => row._id === owner._id);
    const ownerIsDelivery = !!owner?._id && relatedGroups[2].some((row: any) => row._id === owner._id);
    // Applying a draft addition can persist the verified checkout receipt
    // before the booking's payment-intent projection is populated.
    const pendingDraftReceipt = ownerIsAddition && owner.draftReplacement === true &&
      !!owner.sessionId && owner.sessionId === candidate?.stripeCheckoutSessionId &&
      owner.draftPaymentReceipt?.sessionId === owner.sessionId && owner.draftPaymentReceipt?.paymentStatus === "paid" &&
      owner.draftPaymentReceipt?.paymentIntentId === intent && (!candidate?.stripePaymentIntentId || candidate.stripePaymentIntentId === intent) &&
      receiptGroups[0].length === 1 && receiptGroups[0][0].sessionId === owner.sessionId;
    const receiptIdentityConflict = !!owner && (
      (receiptGroups[0].length > 0 && bookingMatches.length !== 1 && !pendingDraftReceipt) ||
      receiptGroups[1].some((row: any) => combinedDraft ? row.additionId !== addition._id : !ownerIsAddition || row.additionId !== owner._id) ||
      receiptGroups[2].some((row: any) => row.operationId !== owner._id ||
        (row.operation === "extension" ? !ownerIsExtension : row.operation === "delivery" ? !ownerIsDelivery : true))
    );
    const ambiguous = priorIntentConflict || (owners.length > 1 && !combinedDraft) || (!owner && receiptGroups.flat().length > 1) || [...receiptGroups, ...supportingGroups].some((rows: any[]) => rows.length > 1) || receiptBookingIds.size > 1 ||
      receiptIdentityConflict ||
      (!!owner && receipts.some((row: any) => String(row.bookingId) !== String(owner.bookingId))) ||
      (!!candidateId && !candidate) || (!!owner?.accountId && String(owner.accountId) !== String(candidate?.accountId)) ||
      (!!owner?.customerAccountId && String(owner.customerAccountId) !== String(candidate?.accountId));
    const charge = !ambiguous && chargeMatches.length === 1 ? chargeMatches[0] : undefined;
    const booking = !ambiguous ? candidate : undefined;
    if (!ambiguous && charge) {
      const existingAt = charge.stripeDisputeUpdatedAt ?? 0;
      if (shouldApplyState(existingAt, charge.stripeDisputeStatus, eventAt, safeStatus)) {
        await ctx.db.patch(charge._id, {
          ...(safeDisputeId ? { stripeDisputeId: safeDisputeId } : {}),
          ...(safeStatus ? { stripeDisputeStatus: safeStatus } : {}),
          ...(safeReason ? { stripeDisputeReason: safeReason } : {}),
          stripeDisputeEventId: eventId,
          stripeDisputeUpdatedAt: Math.max(existingAt, eventAt),
          disputedAt: charge.disputedAt ?? eventAt,
          updatedAt: Math.max(charge.updatedAt ?? 0, eventAt),
        });
      }
    }
    if (!ambiguous && booking) {
      const existingAt = booking.stripeDisputeUpdatedAt ?? 0;
      if (shouldApplyState(existingAt, booking.stripeDisputeStatus, eventAt, safeStatus)) {
        await ctx.db.patch(booking._id, {
          stripeDisputedAt: booking.stripeDisputedAt ?? eventAt,
          ...(safeDisputeId ? { stripeDisputeId: safeDisputeId } : {}),
          ...(safeStatus ? { stripeDisputeStatus: safeStatus } : {}),
          ...(safeReason ? { stripeDisputeReason: safeReason } : {}),
          stripeDisputeEventId: eventId,
          stripeDisputeUpdatedAt: Math.max(existingAt, eventAt),
        });
      }
    }
    const linked = !ambiguous && (!!booking || !!charge);
    const caseAt = existingCase?.eventCreatedAt ?? 0;
    const caseStatus = existingCase?.status;
    const applyCaseState = !existingCase || shouldApplyState(caseAt, caseStatus, eventAt, safeStatus);
    const casePatch = {
      eventId: applyCaseState ? eventId : existingCase?.eventId ?? eventId,
      eventType: applyCaseState ? eventType : existingCase?.eventType ?? eventType,
      ...(priorIntentConflict && existingCase?.paymentIntentId ? { paymentIntentId: existingCase.paymentIntentId } : intent ? { paymentIntentId: intent } : existingCase?.paymentIntentId ? { paymentIntentId: existingCase.paymentIntentId } : {}),
      ...(safeChargeId ? { chargeId: safeChargeId } : existingCase?.chargeId ? { chargeId: existingCase.chargeId } : {}),
      bookingId: ambiguous ? undefined : booking?._id ?? existingCase?.bookingId,
      securityChargeId: ambiguous ? undefined : charge?._id ?? existingCase?.securityChargeId,
      linkStatus: !ambiguous && (linked || existingCase?.linkStatus === "linked") ? "linked" as const : "unresolved" as const,
      ...(applyCaseState && safeStatus ? { status: safeStatus } : existingCase?.status ? { status: existingCase.status } : {}),
      ...(applyCaseState && safeReason ? { reason: safeReason } : existingCase?.reason ? { reason: existingCase.reason } : {}),
      eventCreatedAt: applyCaseState ? Math.max(caseAt, eventAt) : caseAt,
      statusRank: applyCaseState && safeStatus ? disputeStatusRank(safeStatus) : existingCase?.statusRank ?? disputeStatusRank(caseStatus),
      paymentLookupFailed: !!paymentLookupFailed || (!!existingCase?.paymentLookupFailed && !intent),
      updatedAt: Date.now(),
    };
    if (existingCase) await ctx.db.patch(existingCase._id, casePatch);
    else await ctx.db.insert("stripe_dispute_cases", { disputeId: disputeKey, ...casePatch, createdAt: Date.now() });
    const affectedBookings = new Set([existingCase?.bookingId, booking?._id].filter(Boolean));
    for (const bookingId of affectedBookings) await refreshRentalPaymentDisputeProjection(ctx, bookingId, ambiguous && String(existingCase?.bookingId) === String(bookingId));

    const caseIsLinked = !ambiguous && (linked || existingCase?.linkStatus === "linked");
    const title = !caseIsLinked ? "Stripe dispute needs a payment match" : eventType === "charge.dispute.created" ? "Stripe dispute opened" :
      eventType === "charge.dispute.closed" ? "Stripe dispute closed" :
      eventType === "charge.dispute.funds_withdrawn" ? "Dispute funds withdrawn" :
      eventType === "charge.dispute.funds_reinstated" ? "Dispute funds reinstated" : "Stripe dispute updated";
    const detail = [safeStatus && `Status: ${safeStatus.replaceAll("_", " ")}`, safeReason && `Reason: ${safeReason.replaceAll("_", " ")}`].filter(Boolean).join(" · ");
    const unresolvedDetail = !caseIsLinked
      ? `Dispute ${safeDisputeId ?? "unknown"}${safeChargeId ? ` · charge ${safeChargeId}` : ""} could not be matched to a rental payment${paymentLookupFailed ? " (payment lookup failed)" : ""}. Reconcile it in Stripe before taking action.`
      : booking ? "Check Stripe for the dispute details and any deadline." : "Check Stripe for the dispute details and affected payment.";
    const body = `${detail ? `${detail}. ` : ""}${unresolvedDetail} The website made no charge or refund.`;
    await queueOwnerNotification(ctx, { eventKey: `stripe-dispute:${eventId}`, kind: "stripe_dispute", ...(booking ? { bookingId: booking._id, ...(booking.accountId ? { accountId: booking.accountId } : {}) } : {}), title, body });
  },
});
