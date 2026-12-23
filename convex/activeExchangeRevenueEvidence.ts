import { internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";

const RETRY_DELAYS = [60_000, 300_000, 1_800_000];

/** Enqueue once per paid attempt. Scheduler writes commit with the state. */
export const enqueue = internalMutation({
  args: { id: v.id("active_exchange_checkout_attempts") },
  handler: async (ctx, { id }) => {
    const attempt = await ctx.db.get(id);
    if (!attempt || attempt.state !== "paid" || !attempt.sessionId || !attempt.paymentIntentId || attempt.revenueEvidenceRetry) return false;
    await ctx.db.patch(id, { revenueEvidenceRetry: { attempts: 0, state: "pending" } });
    await ctx.scheduler.runAfter(0, (internal as any).activeExchangeCheckout.recordRevenueEvidence, { id, expectedAttempts: 0 });
    return true;
  },
});

/** Schedule the next attempt before reading Stripe, even if this action dies. */
export const claim = internalMutation({
  args: { id: v.id("active_exchange_checkout_attempts"), expectedAttempts: v.number() },
  handler: async (ctx, { id, expectedAttempts }) => {
    const attempt = await ctx.db.get(id);
    const retry = attempt?.revenueEvidenceRetry;
    if (!attempt || attempt.state !== "paid" || !attempt.sessionId || !attempt.paymentIntentId ||
        !retry || retry.state !== "pending" || retry.attempts !== expectedAttempts ||
        !Number.isSafeInteger(expectedAttempts) || expectedAttempts < 0 || expectedAttempts > RETRY_DELAYS.length) return null;
    const attempts = expectedAttempts + 1;
    await ctx.db.patch(id, { revenueEvidenceRetry: { attempts, state: expectedAttempts === RETRY_DELAYS.length ? "exhausted" : "pending" } });
    if (expectedAttempts < RETRY_DELAYS.length)
      await ctx.scheduler.runAfter(RETRY_DELAYS[expectedAttempts], (internal as any).activeExchangeCheckout.recordRevenueEvidence, { id, expectedAttempts: attempts });
    return attempt;
  },
});

/** Save provider evidence only for the exact paid exchange attempt. */
export const record = internalMutation({
  args: {
    attemptId: v.id("active_exchange_checkout_attempts"), sessionId: v.string(), paymentIntentId: v.string(),
    sourceId: v.string(), transactionId: v.string(), amountPence: v.number(), occurredAt: v.number(), livemode: v.boolean(),
  },
  handler: async (ctx, args) => {
    const attempt = await ctx.db.get(args.attemptId);
    if (!attempt || attempt.state !== "paid" || attempt.sessionId !== args.sessionId ||
        attempt.paymentIntentId !== args.paymentIntentId || attempt.amountPence !== args.amountPence ||
        !/^cs_(?:test|live)_[A-Za-z0-9]+$/.test(args.sessionId) || !/^pi_[A-Za-z0-9]+$/.test(args.paymentIntentId) ||
        !/^ch_[A-Za-z0-9]+$/.test(args.sourceId) || !/^txn_[A-Za-z0-9]+$/.test(args.transactionId) ||
        !Number.isSafeInteger(args.amountPence) || args.amountPence <= 0 || !Number.isSafeInteger(args.occurredAt) ||
        args.occurredAt % 1000 !== 0 || args.occurredAt < Math.floor(attempt._creationTime / 1000) * 1000 ||
        args.occurredAt > Date.now() + 60_000 || args.sessionId.startsWith("cs_live_") !== args.livemode)
      throw Error("Equipment payment evidence needs review.");
    const receipt = { bookingId: attempt.bookingId, kind: "payment" as const, sessionId: args.sessionId,
      paymentIntentId: args.paymentIntentId, sourceId: args.sourceId, transactionId: args.transactionId,
      amountPence: args.amountPence, occurredAt: args.occurredAt, currency: "GBP" as const, livemode: args.livemode };
    const rows = await ctx.db.query("rental_provider_balance_receipts")
      .withIndex("by_transaction", q => q.eq("transactionId", args.transactionId)).take(2);
    if (rows.length > 1 || rows.length === 1 && Object.keys(receipt).some(key =>
      (rows[0] as any)[key] !== (receipt as any)[key])) throw Error("Equipment payment evidence conflicts.");
    if (!rows.length) await ctx.db.insert("rental_provider_balance_receipts", receipt);
    if (attempt.revenueEvidenceRetry && attempt.revenueEvidenceRetry.state !== "complete")
      await ctx.db.patch(attempt._id, { revenueEvidenceRetry: { ...attempt.revenueEvidenceRetry, state: "complete" } });
    return { recorded: true };
  },
});
