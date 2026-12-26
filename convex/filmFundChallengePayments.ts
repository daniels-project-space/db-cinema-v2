"use node";
import Stripe from "stripe";
import { action, internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";

const stripe = () => new Stripe(process.env.STRIPE_SECRET_KEY!);

export const startCheckout = action({
  args: { token: v.string(), applicationId: v.id("film_fund_applications") },
  handler: async (ctx, a): Promise<{ included: boolean; url?: string; paid?: boolean }> => {
    const c: any = await ctx.runQuery(internal.filmFundChallenge.ticketContext, a);
    if (!c.open) throw Error("Film Fund Challenge submissions are closed.");
    if (!c.quote.eligible) throw Error("Film Fund Challenge entry needs an active subscription or at least one completed rental.");
    if (c.quote.ticketType === "subscription_included") {
      await ctx.runMutation(internal.filmFundChallenge.markCovered, { applicationId: a.applicationId });
      return { included: true };
    }
    if (c.app.ticketStatus === "paid") return { included: false, paid: true };
    if (c.app.student || c.quote.ticketType === "student") {
      if (!c.app.studentIdImageId) throw Error("Upload your Student ID before paying the £8 student ticket.");
      if (!c.app.studentIdCheck) throw Error("Run the Student ID check before paying.");
      if (c.app.studentIdCheck.verdict === "failed" || c.app.studentIdCheck.nameMatchesAccount !== true) throw Error("Your Student ID must be valid and match your account name.");
    }
    const reserved: any = await ctx.runMutation(internal.filmFundChallenge.reserveTicket, { applicationId: a.applicationId, amountPence: c.quote.amountPence });
    if (reserved.paid) return { included: false, paid: true };
    const t = reserved.ticket;
    if (t.sessionId) {
      const session = await stripe().checkout.sessions.retrieve(t.sessionId);
      if (session.status === "complete") return ctx.runAction(internal.filmFundChallengePayments.fulfill, { sessionId: session.id });
      if (session.status === "open" && session.url) return { included: false, url: session.url };
      throw Error("Ticket checkout expired. Try again.");
    }
    const appUrl = new URL(process.env.APP_URL ?? "https://dbcinemarentals.com").origin;
    let params: Stripe.Checkout.SessionCreateParams = t.sessionParams ? JSON.parse(t.sessionParams) : {
      mode: "payment",
      customer_email: c.email,
      adaptive_pricing: { enabled: false },
      payment_method_types: ["card"],
      line_items: [{ price_data: { currency: "gbp", unit_amount: t.amountPence, product_data: { name: c.quote.ticketType === "student" ? "DB Cinema Film Fund Challenge · £8 student ticket" : "DB Cinema Film Fund Challenge · entry ticket" } }, quantity: 1 }],
      expires_at: Math.floor(t.expiresAt / 1000),
      metadata: { filmFundChallengeApplicationId: a.applicationId, filmFundChallengeTicketId: t._id },
      payment_intent_data: { metadata: { filmFundChallengeApplicationId: a.applicationId, filmFundChallengeTicketId: t._id } },
      success_url: `${appUrl}/film-fund?challenge_session={CHECKOUT_SESSION_ID}#challenge`,
      cancel_url: `${appUrl}/film-fund#challenge`,
    };
    if (!t.sessionParams) await ctx.runMutation(internal.filmFundChallenge.saveTicketParams, { id: t._id, sessionParams: JSON.stringify(params) });
    const session = await stripe().checkout.sessions.create(params, { idempotencyKey: `dbc-film-fund-challenge-${t._id}` });
    await ctx.runMutation(internal.filmFundChallenge.bindTicket, { id: t._id, sessionId: session.id });
    if (!session.url) throw Error("Ticket checkout URL is unavailable.");
    return { included: false, url: session.url };
  },
});

export const finalize = action({
  args: { sessionId: v.string() },
  handler: async (ctx, a): Promise<{ included: false; paid: boolean }> => ctx.runAction(internal.filmFundChallengePayments.fulfill, a),
});

export const fulfill = internalAction({
  args: { sessionId: v.string() },
  handler: async (ctx, a): Promise<{ included: false; paid: boolean }> => {
    const s = await stripe().checkout.sessions.retrieve(a.sessionId);
    if (!s.metadata?.filmFundChallengeApplicationId) throw Error("Not a Film Fund Challenge payment.");
    if (s.status !== "complete" || s.payment_status !== "paid") return { included: false, paid: false };
    const ticket: any = await ctx.runQuery(internal.filmFundChallenge.ticketBySession, { sessionId: s.id });
    if (!ticket) return { included: false, paid: false };
    const pi = typeof s.payment_intent === "string" ? s.payment_intent : s.payment_intent?.id;
    if (!pi) throw Error("Ticket payment receipt missing.");
    if (s.amount_total != null && s.amount_total !== ticket.amountPence) throw Error("Ticket amount mismatch.");
    const r: any = await ctx.runMutation(internal.filmFundChallenge.markTicketPaid, { ticketId: ticket._id, sessionId: s.id, paymentIntentId: pi, amountPence: ticket.amountPence });
    return { included: false, paid: !!r.paid };
  },
});

export const reconcileRefund = internalAction({
  args: { refundId: v.string() },
  handler: async (ctx, a): Promise<void> => {
    const sb = stripe();
    const refund = await sb.refunds.retrieve(a.refundId);
    if (refund.status !== "succeeded") return;
    const pi = typeof refund.payment_intent === "string" ? refund.payment_intent : refund.payment_intent?.id;
    if (!pi) return;
    const payment = await sb.paymentIntents.retrieve(pi);
    if (!payment.metadata?.filmFundChallengeApplicationId) return;
    const charge = typeof payment.latest_charge === "string" ? await sb.charges.retrieve(payment.latest_charge) : payment.latest_charge;
    if (charge?.refunded) await ctx.runMutation(internal.filmFundChallenge.markTicketRefunded, { paymentIntentId: pi });
  },
});
