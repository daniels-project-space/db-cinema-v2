import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import type { QueryCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { assertRentalAllocation } from "./lib/rentalAllocation";
import { agreementRequestFingerprint, readAgreementSnapshot } from "../shared/rentalAgreement";
import { bookingVerificationProvenance, hasValidPaidCheckoutTimestamp, renterRentalActionReady } from "../shared/renterRentalActionGate";
import { assertStockRecoveryEnabled, invalidateStockChecksForQuarantineChange } from "./lib/sharedStockQuarantine";
import { rentalVerificationSourceAllowed } from "./lib/renterRentalActionGate";
import { SOURCE_LEVEL_FENCE_READY } from "../shared/verificationSourceRollout";
import { hasStockCheckoutPaymentEvidence } from "./lib/bookingStockClaim";

function stockLines(lines: any[]) {
  return lines.map(line => agreementRequestFingerprint({
    listingId: String(line.listingId), start: line.start, end: line.end, qty: line.qty,
    pickupTime: line.pickupTime ?? null, returnTime: line.returnTime ?? null,
    physicalAllocation: line.physicalAllocation ?? null,
  })).sort();
}

export async function inspectRecoveryEvidence(ctx: QueryCtx, args: { bookingId: Id<"bookings">; revision: number; quarantineGeneration: number }) {
    if (!Number.isSafeInteger(args.revision) || args.revision < 0 || !Number.isSafeInteger(args.quarantineGeneration) || args.quarantineGeneration < 1)
      throw Error("Invalid stock recovery evidence request.");
    const [booking, quarantines, generations, claims, refunds] = await Promise.all([
      ctx.db.get(args.bookingId),
      ctx.db.query("shared_stock_quarantine").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).take(2),
      ctx.db.query("shared_stock_quarantine_generation").withIndex("by_key", q => q.eq("key", "shared-stock")).take(2),
      ctx.db.query("booking_stock_claims").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).take(2),
      ctx.db.query("rental_refunds").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).take(1),
    ]);
    const risk = quarantines[0];
    if (!booking || (booking.rmv2Revision ?? 0) !== args.revision || quarantines.length !== 1 || !risk || risk.state !== "open" ||
        risk.evidenceConflict || !risk.evidenceFingerprint || !/^[a-f0-9]{64}$/.test(risk.evidenceFingerprint) ||
        !Number.isSafeInteger(risk.revision) || risk.revision < 0 || risk.revision > args.revision ||
        !Number.isSafeInteger(risk.generation) || risk.generation < 1 ||
        generations.length !== 1 || generations[0].generation !== args.quarantineGeneration || risk.generation > args.quarantineGeneration || claims.length > 1)
      throw Error("Stock recovery state changed or needs reconciliation.");
    if (!["pending_verification", "confirmed", "active"].includes(booking.status) || booking.cancellationDecision || booking.cancelledAt || booking.returnDecision || booking.returnedAt || refunds.length || !hasValidPaidCheckoutTimestamp(booking) ||
        !booking.stripeCheckoutSessionId || booking.stripeDisputedAt ||
        (booking.status !== "pending_verification" && !renterRentalActionReady(booking)))
      throw Error("The booking's payment or verification evidence needs reconciliation.");
    if (booking.status !== "pending_verification" && !await rentalVerificationSourceAllowed(ctx, booking))
      throw Error("The booking's verification source needs reconciliation before stock recovery.");
    const verificationSource = SOURCE_LEVEL_FENCE_READY && booking.status !== "pending_verification" && booking.verificationReusedFrom
      ? await ctx.db.get(booking.verificationReusedFrom) : null;
    const paid = booking.checkoutPaymentStatus === "paid" && !!booking.stripePaymentIntentId &&
      Number.isSafeInteger(booking.checkoutPaymentAmountPence) && booking.checkoutPaymentAmountPence! > 0 &&
      hasStockCheckoutPaymentEvidence(booking, booking.stripePaymentIntentId);
    const free = booking.checkoutPaymentStatus === "no_payment_required" && !booking.stripePaymentIntentId && booking.checkoutPaymentAmountPence === 0 && hasStockCheckoutPaymentEvidence(booking);
    if ((!paid && !free) || booking.checkoutPaymentCurrency?.toLowerCase() !== "gbp" ||
        !Number.isSafeInteger(booking.checkoutExpectedAmountPence) || booking.checkoutExpectedAmountPence !== booking.checkoutPaymentAmountPence)
      throw Error("The booking's payment evidence needs reconciliation.");
    const signed = readAgreementSnapshot(booking.agreementSnapshot);
    if (!signed || !signed.signer.trim() || !signed.documents.some(doc => doc.kind === "rental-agreement" && doc.version === signed.version) ||
        signed.signer !== booking.agreementName || signed.acceptedAt !== booking.agreementSignedAt ||
        !Number.isSafeInteger(signed.acceptedAt) || signed.acceptedAt <= 0 || signed.acceptedAt > booking.checkoutPaidAt! ||
        !Array.isArray(booking.agreementDocs) || agreementRequestFingerprint(booking.agreementDocs.map(doc => [doc.kind, doc.version]).sort()) !==
          agreementRequestFingerprint(signed.documents.map(doc => [doc.kind, doc.version]).sort()) ||
        !booking.lineItems?.length || agreementRequestFingerprint(stockLines(booking.lineItems)) !== agreementRequestFingerprint(stockLines(signed.particulars.lineItems)))
      throw Error("The signed allocation needs reconciliation.");
    if (claims[0] && claims[0].state !== "applied") throw Error("The booking stock claim needs reconciliation.");
    const rows = await ctx.db.query("reservations").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).take(513);
    if (rows.length > 512) throw Error("Too many stock reservations to reconcile.");
    if (rows.some(row => (row.extensionRequestId || row.externalRef) && ["hold", "confirmed", "active"].includes(row.status)))
      throw Error("Additional stock reservations need reconciliation.");
    if (rows.some(row => !row.extensionRequestId && !row.externalRef &&
        (booking.status === "pending_verification" ? ["confirmed", "active"].includes(row.status) : row.status === "hold")))
      throw Error("Stock reservation states need reconciliation.");
    const relevant = rows.filter(row => !row.extensionRequestId && !row.externalRef &&
      (row.status === "confirmed" || row.status === "active" || booking.status === "pending_verification" && row.status === "hold"));
    await assertRentalAllocation(ctx, booking, relevant.map(row => row.status === "hold" ? { ...row, status: "confirmed" } : row));
    const windows = [];
    for (const row of relevant) {
      const unit = await ctx.db.get(row.inventoryUnitId);
      if (!unit?.active || !unit.rmv2ItemId || !Number.isSafeInteger(row.start) || !Number.isSafeInteger(row.end) || row.end < row.start ||
          !Number.isSafeInteger(row.qty) || row.qty < 1 || !Number.isSafeInteger(row.turnaroundBufferMinutes ?? 0) ||
          (row.turnaroundBufferMinutes ?? 0) < 0 || (row.turnaroundBufferMinutes ?? 0) > 1440) throw Error("The stock mapping needs reconciliation.");
      const mappings = await ctx.db.query("inventory_units").withIndex("by_rmv2ItemId", q => q.eq("rmv2ItemId", unit.rmv2ItemId)).take(2);
      if (mappings.length !== 1 || mappings[0]._id !== unit._id) throw Error("The stock mapping needs reconciliation.");
      windows.push({ reservationId: String(row._id), inventoryUnitId: String(row.inventoryUnitId), listingId: String(row.listingId), managerItemId: unit.rmv2ItemId,
        start: row.start, end: row.end, quantity: row.qty, endExclusive: row.endExclusive === true, turnaroundBufferMinutes: row.turnaroundBufferMinutes ?? 0 });
    }
    windows.sort((left, right) => left.reservationId.localeCompare(right.reservationId));
    if (claims[0]) {
      const claim = claims[0];
      const saved = (claim.windows ?? []).map(window => agreementRequestFingerprint({ reservationId: String(window.reservationId), inventoryUnitId: String(window.inventoryUnitId),
        managerItemId: window.managerItemId, start: window.start, end: window.end, quantity: window.quantity, endExclusive: window.endExclusive, turnaroundBufferMinutes: window.turnaroundBufferMinutes })).sort();
      const current = windows.map(({ listingId: _listingId, ...window }) => agreementRequestFingerprint(window)).sort();
      if (claim.bookingRevision !== args.revision || claim.sessionId !== booking.stripeCheckoutSessionId ||
          (claim.paymentIntentId ?? null) !== (booking.stripePaymentIntentId ?? null) || !claim.fingerprint || !claim.managerRequestId ||
          !saved.length || agreementRequestFingerprint(saved) !== agreementRequestFingerprint(current))
        throw Error("The booking stock claim needs reconciliation.");
    }
    const evidence = { version: 1, bookingId: String(booking._id), revision: args.revision, quarantineGeneration: args.quarantineGeneration,
      warningRevision: risk.revision, warningFingerprint: risk.evidenceFingerprint, status: booking.status,
      payment: { status: booking.checkoutPaymentStatus, checkoutSessionId: booking.stripeCheckoutSessionId, paymentIntentId: booking.stripePaymentIntentId ?? null, paidAt: booking.checkoutPaidAt, amountPence: booking.checkoutPaymentAmountPence, currency: booking.currency, checkoutCurrency: booking.checkoutPaymentCurrency,
        ...(free ? { creditState: booking.checkoutCreditState, creditApplied: booking.creditApplied, subtotal: booking.subtotal, discount: booking.discount, deliveryFee: booking.deliveryFee, sameDayFee: booking.sameDayFee, depositAmount: booking.depositAmount } : {}) },
      verification: { provider: booking.verificationProvider ?? null, status: booking.idVerifyStatus ?? null, provenance: bookingVerificationProvenance(booking),
        source: booking.idVerificationSource ?? null, verifiedAt: booking.idVerifiedAt ?? null, checks: booking.verificationChecks ?? null,
        sessionId: booking.diditSessionId ?? null, pendingRevision: booking.diditProviderPendingRevision ?? null, reusedFrom: booking.verificationReusedFrom ?? null, reusedSourceSessionId:booking.verificationReusedSourceSessionId ?? null,
        lateBlockedAt: booking.verificationLateBlockedAt ?? null, lateOverrideAt: booking.verificationLateOverrideAt ?? null },
      ...(verificationSource ? { verificationSource: { id: verificationSource._id, accountId: verificationSource.accountId ?? null,
        provider: verificationSource.verificationProvider ?? null, source: verificationSource.idVerificationSource ?? null,
        status: verificationSource.idVerifyStatus ?? null, sessionId: verificationSource.diditSessionId ?? null,
        verifiedAt: verificationSource.idVerifiedAt ?? null, checks: verificationSource.verificationChecks ?? null,
        blockedSessionId: verificationSource.verificationReuseBlockedSessionId ?? null, pendingRevision: verificationSource.diditProviderPendingRevision ?? null, laterHandoverSourceId:verificationSource.diditLaterHandoverSourceId ?? null } } : {}),
      agreement: booking.agreementSnapshot, claim: claims[0] ?? null, windows };
    const basis = { version: 1, bookingId: evidence.bookingId, payment: evidence.payment, agreement: evidence.agreement, windows };
    const basisDigest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(agreementRequestFingerprint(basis)));
    const basisFingerprint = Array.from(new Uint8Array(basisDigest), byte => byte.toString(16).padStart(2, "0")).join("");
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(agreementRequestFingerprint(evidence)));
    return { bookingId: String(booking._id), revision: args.revision, quarantineGeneration: args.quarantineGeneration, warningRevision: risk.revision,
      warningFingerprint: risk.evidenceFingerprint, evidenceFingerprint: Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join(""), basisFingerprint, bookingStatus: booking.status, windows, recoveryAuthorized: false };
}

export const inspect = internalQuery({
  args: { bookingId: v.id("bookings"), revision: v.number(), quarantineGeneration: v.number() },
  handler: inspectRecoveryEvidence,
});

async function releaseIdentity(ctx: QueryCtx, args: { bookingId: Id<"bookings">; revision: number; quarantineGeneration: number }) {
  const evidence = await inspectRecoveryEvidence(ctx, args);
  const saved = await ctx.db.query("shared_stock_recovery_receipts").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).take(2);
  const prior = saved[0];
  if (saved.length !== 1 || !prior || prior.quarantineGeneration !== args.quarantineGeneration ||
      prior.warningRevision !== evidence.warningRevision || prior.warningFingerprint !== evidence.warningFingerprint)
    throw Error("Recovery receipt changed; reconcile it before continuing.");
  if (prior.revision === args.revision && prior.evidenceFingerprint === evidence.evidenceFingerprint) return { evidence, prior, successor: null };
  if (prior.bookingStatus !== "pending_verification" || !["confirmed", "active"].includes(evidence.bookingStatus) ||
      !Number.isSafeInteger(prior.revision) || prior.revision >= args.revision || !prior.basisFingerprint ||
      prior.basisFingerprint !== evidence.basisFingerprint || !/^[a-f0-9]{64}$/.test(prior.evidenceFingerprint))
    throw Error("Recovery successor evidence changed; reconcile it before continuing.");
  return { evidence, prior, successor: { receiptVersion: 2 as const, priorBookingRevision: prior.revision, priorEvidenceFingerprint: prior.evidenceFingerprint, basisFingerprint: prior.basisFingerprint } };
}

export const inspectReleaseIdentity = internalQuery({
  args: { bookingId: v.id("bookings"), revision: v.number(), quarantineGeneration: v.number() },
  handler: async (ctx, args) => {
    const { successor } = await releaseIdentity(ctx, args);
    return successor;
  },
});

export const recordReservationReceipt = internalMutation({
  args: { bookingId: v.id("bookings"), revision: v.number(), quarantineGeneration: v.number(), receipt: v.object({
    version: v.literal(1), ok: v.literal(true), operation: v.literal("reserveRecoveryFirstImport"), bookingId: v.string(), bookingRevision: v.number(),
    warningRevision: v.number(), warningFingerprint: v.string(), evidenceFingerprint: v.string(), basisFingerprint: v.string(), managerEpoch: v.number(), stockFingerprint: v.string(),
    replayed: v.boolean(), reservesStock: v.literal(true), recoveryAuthorized: v.literal(false),
  }) },
  handler: async (ctx, args) => {
    assertStockRecoveryEnabled();
    const current = await inspectRecoveryEvidence(ctx, args);
    const receipt = args.receipt;
    const rows = current.windows.map(window => {
      if (!window.endExclusive || window.turnaroundBufferMinutes !== 60 || window.end - 3600000 <= window.start)
        throw Error("Recovery needs precise buffered equipment windows.");
      return { itemId: window.managerItemId, start: window.start, end: window.end, quantity: window.quantity };
    }).sort((left, right) => left.itemId.localeCompare(right.itemId) || left.start - right.start || left.end - right.end || left.quantity - right.quantity);
    const stockFingerprint = JSON.stringify(rows.map(row => [row.itemId, row.start, row.end, row.quantity]));
    if (receipt.bookingId !== String(args.bookingId) || receipt.bookingRevision !== args.revision || receipt.warningRevision !== current.warningRevision ||
        receipt.warningFingerprint !== current.warningFingerprint || receipt.evidenceFingerprint !== current.evidenceFingerprint || receipt.basisFingerprint !== current.basisFingerprint ||
        !Number.isSafeInteger(receipt.managerEpoch) || receipt.managerEpoch < 1 || receipt.stockFingerprint !== stockFingerprint)
      throw Error("The Manager reservation receipt changed; reconcile it before continuing.");
    const existing = await ctx.db.query("shared_stock_recovery_receipts").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).take(2);
    if (existing.length > 1) throw Error("Duplicate recovery receipts need reconciliation.");
    const fields = { bookingId: args.bookingId, revision: args.revision, quarantineGeneration: args.quarantineGeneration, managerEpoch: receipt.managerEpoch,
      warningRevision: current.warningRevision, warningFingerprint: current.warningFingerprint, evidenceFingerprint: current.evidenceFingerprint, basisFingerprint: current.basisFingerprint, bookingStatus: current.bookingStatus, stockFingerprint };
    if (existing[0]) {
      const prior = existing[0];
      if (agreementRequestFingerprint(fields) !== agreementRequestFingerprint({ bookingId: prior.bookingId, revision: prior.revision, quarantineGeneration: prior.quarantineGeneration,
        managerEpoch: prior.managerEpoch, warningRevision: prior.warningRevision, warningFingerprint: prior.warningFingerprint, evidenceFingerprint: prior.evidenceFingerprint, basisFingerprint: prior.basisFingerprint, bookingStatus: prior.bookingStatus, stockFingerprint: prior.stockFingerprint }))
        throw Error("The stored recovery receipt changed; reconcile it before continuing.");
      return { recorded: true, replayed: true, recoveryAuthorized: false };
    }
    await ctx.db.insert("shared_stock_recovery_receipts", { ...fields, receivedAt: Date.now() });
    return { recorded: true, replayed: false, recoveryAuthorized: false };
  },
});

export const recordReleasePreparation = internalMutation({
  args: { bookingId: v.id("bookings"), revision: v.number(), quarantineGeneration: v.number(), receipt: v.object({
    version: v.union(v.literal(1), v.literal(2)), ok: v.literal(true), operation: v.literal("prepareRecoveryRelease"), bookingId: v.string(), bookingRevision: v.number(),
    warningRevision: v.number(), warningFingerprint: v.string(), evidenceFingerprint: v.string(), managerEpoch: v.number(), siteGeneration: v.number(),
    stockFingerprint: v.string(), replayed: v.boolean(), releaseAuthorized: v.literal(false), basisFingerprint: v.optional(v.string()), priorBookingRevision: v.optional(v.number()), priorEvidenceFingerprint: v.optional(v.string()),
  }) },
  handler: async (ctx, args) => {
    assertStockRecoveryEnabled();
    const { evidence, prior, successor } = await releaseIdentity(ctx, args);
    const receipt = args.receipt;
    const generations = await ctx.db.query("shared_stock_quarantine_generation").withIndex("by_key", q => q.eq("key", "shared-stock")).take(2);
    const generation = generations[0], minimumEpoch = receipt.managerEpoch + 1;
    if (generations.length !== 1 || !generation || generation.generation !== args.quarantineGeneration ||
        !Number.isSafeInteger(receipt.managerEpoch) || receipt.managerEpoch < 1 || !Number.isSafeInteger(minimumEpoch) ||
        receipt.bookingId !== String(args.bookingId) || receipt.bookingRevision !== args.revision || receipt.siteGeneration !== args.quarantineGeneration ||
        receipt.warningRevision !== evidence.warningRevision || receipt.warningFingerprint !== evidence.warningFingerprint || receipt.evidenceFingerprint !== evidence.evidenceFingerprint ||
        prior.managerEpoch !== receipt.managerEpoch || prior.stockFingerprint !== receipt.stockFingerprint ||
        (successor ? receipt.version !== 2 || receipt.basisFingerprint !== successor.basisFingerprint || receipt.priorBookingRevision !== successor.priorBookingRevision || receipt.priorEvidenceFingerprint !== successor.priorEvidenceFingerprint :
          receipt.version !== 1 || receipt.basisFingerprint !== undefined || receipt.priorBookingRevision !== undefined || receipt.priorEvidenceFingerprint !== undefined) ||
        (generation.minimumManagerEpoch !== undefined && (!Number.isSafeInteger(generation.minimumManagerEpoch) || generation.minimumManagerEpoch < 1)))
      throw Error("Recovery release preparation changed; reconcile it before continuing.");
    if ((generation.minimumManagerEpoch ?? 0) >= minimumEpoch) return { recorded: true, replayed: true, releaseAuthorized: false };
    await invalidateStockChecksForQuarantineChange(ctx);
    await ctx.db.patch(generation._id, { minimumManagerEpoch: minimumEpoch });
    return { recorded: true, replayed: false, releaseAuthorized: false };
  },
});
