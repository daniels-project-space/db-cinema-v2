"use node";
import Stripe from "stripe";
import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";

const idOf = (value: any) => typeof value === "string" ? value : value?.id;
const timestamp = (seconds: any) => Number.isSafeInteger(seconds) && seconds > 0 && seconds <= Math.floor((Date.now() + 60_000) / 1000) ? seconds * 1000 : null;

/** Read-only provider reconciliation. No charge, refund or customer message is created. */
export const recover = internalAction({
  args: { bookingId: v.id("bookings"), accountId: v.string(), livemode: v.boolean() },
  handler: async (ctx, args): Promise<{ changed: boolean; refunds: number }> => {
    const source: any = await ctx.runQuery((internal as any).historicalCheckoutRecovery.candidate, { bookingId: args.bookingId });
    const b = source.booking;
    if (!b?.stripeCheckoutSessionId || !b.stripePaymentIntentId || !/^acct_[A-Za-z0-9]+$/.test(args.accountId))
      throw Error("The original checkout needs review.");
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key || !(args.livemode ? /^(sk|rk)_live_/ : /^(sk|rk)_test_/).test(key)) throw Error("Stripe mode mismatch.");
    const stripe = new Stripe(key);
    const account = await stripe.accounts.retrieve(null);
    if (account.id !== args.accountId) throw Error("Stripe account mismatch.");
    const session = await stripe.checkout.sessions.retrieve(b.stripeCheckoutSessionId);
    const invoiceId = idOf(session.invoice), subscriptionId = idOf(session.subscription);
    if (session.id !== b.stripeCheckoutSessionId || session.livemode !== args.livemode || session.status !== "complete" ||
        session.payment_status !== "paid" || session.currency !== "gbp" || !["payment", "subscription"].includes(session.mode ?? "") ||
        !Number.isSafeInteger(session.amount_total) || (session.amount_total ?? 0) <= 0 ||
        session.metadata?.bookingId !== String(b._id) || !/^\d+$/.test(session.metadata?.rentalPaidPence ?? "") ||
        session.metadata?.pendingAdditionId || session.metadata?.rentalAdditionId ||
        (b.membershipCheckoutId ? session.mode !== "subscription" || session.metadata?.membershipCheckoutId !== String(b.membershipCheckoutId) || !invoiceId || !subscriptionId :
          session.mode !== "payment" || !!session.metadata?.membershipCheckoutId || !!invoiceId || !!subscriptionId))
      throw Error("The Stripe session does not match the rental.");
    let paymentIntentId = idOf(session.payment_intent);
    if (session.mode === "subscription") {
      const payments = await stripe.invoicePayments.list({ invoice: invoiceId, status: "paid", limit: 100 });
      if (payments.has_more) throw Error("The membership invoice has too many payments.");
      const intents = payments.data.filter(p => p.payment.type === "payment_intent" && p.payment.payment_intent)
        .map(p => idOf(p.payment.payment_intent));
      if (intents.length !== 1) throw Error("The membership invoice does not have one matching payment.");
      paymentIntentId = intents[0];
    }
    if (paymentIntentId !== b.stripePaymentIntentId) throw Error("The checkout is linked to a different payment.");
    const payment = await stripe.paymentIntents.retrieve(paymentIntentId, { expand: ["latest_charge.balance_transaction"] });
    const charge: any = typeof payment.latest_charge === "object" ? payment.latest_charge : null;
    const transaction: any = charge && typeof charge.balance_transaction === "object" ? charge.balance_transaction : null;
    const paidAt = timestamp(transaction?.created);
    if (payment.id !== paymentIntentId || payment.livemode !== args.livemode || payment.status !== "succeeded" ||
        payment.currency !== "gbp" || payment.amount_received !== session.amount_total ||
        !charge || charge.object !== "charge" || charge.livemode !== args.livemode || !charge.paid || !charge.captured || charge.disputed ||
        idOf(charge.payment_intent) !== paymentIntentId || charge.currency !== "gbp" || charge.amount_captured !== session.amount_total ||
        !transaction || transaction.object !== "balance_transaction" || transaction.type !== "charge" || transaction.currency !== "gbp" ||
        transaction.amount !== session.amount_total || idOf(transaction.source) !== charge.id || !paidAt)
      throw Error("Stripe capture and balance transaction do not match the checkout.");
    const page = await stripe.refunds.list({ payment_intent: paymentIntentId, limit: 100, expand: ["data.balance_transaction"] });
    if (page.has_more) throw Error("The payment has too many refunds for automatic reconciliation.");
    let refunded = 0;
    const refunds = page.data.map(refund => {
      const tx: any = typeof refund.balance_transaction === "object" ? refund.balance_transaction : null;
      const occurredAt = timestamp(tx?.created);
      if (refund.status !== "succeeded" || idOf(refund.payment_intent) !== paymentIntentId || refund.currency !== "gbp" ||
          !Number.isSafeInteger(refund.amount) || refund.amount <= 0 || !tx || tx.object !== "balance_transaction" ||
          tx.type !== "refund" || tx.currency !== "gbp" || tx.amount !== -refund.amount || idOf(tx.source) !== refund.id || !occurredAt)
        throw Error("A Stripe refund is not fully settled or linked to its balance transaction.");
      refunded += refund.amount;
      return { refundId: refund.id, amountPence: refund.amount, transactionId: tx.id, occurredAt };
    });
    if (!Number.isSafeInteger(refunded) || refunded !== charge.amount_refunded || refunded > payment.amount_received)
      throw Error("Stripe refund totals changed; retry reconciliation.");
    return await ctx.runMutation((internal as any).historicalCheckoutRecovery.apply, {
      bookingId: args.bookingId, snapshot: source.snapshot, sessionId: session.id, paymentIntentId,
      amountPence: session.amount_total!, rentalPaidPence: Number(session.metadata!.rentalPaidPence), livemode: args.livemode,
      ...(invoiceId ? { invoiceId } : {}), ...(subscriptionId ? { subscriptionId } : {}),
      payment: { sourceId: charge.id, transactionId: transaction.id, amountPence: transaction.amount, occurredAt: paidAt }, refunds,
    });
  },
});
