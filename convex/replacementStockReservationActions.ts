"use node";

import Stripe from "stripe";
import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { checkoutSessionState } from "./lib/checkoutSessionRecovery";

const state = (internal as any).replacementStockReservation;
const bridge = (internal as any).sharedStockBridge.send;
function stripe() {
  if (!process.env.STRIPE_SECRET_KEY) throw Error("Stripe is unavailable.");
  return new Stripe(process.env.STRIPE_SECRET_KEY);
}
async function send(ctx: any, operation: string, args: any) {
  const response = await ctx.runAction(bridge, { request: { operation, args } });
  if (response.status !== "confirmed") throw Error(response.status === "capacity_conflict"
    ? "This equipment is no longer available." : "The stock reservation needs reconciliation.");
  return response.result;
}

export const reserve = internalAction({
  args: { bookingId:v.id("bookings") },
  handler: async (ctx, {bookingId}) => {
    const row = await ctx.runMutation(state.prepare, {bookingId});
    if (row.state !== "reserving") return {ok:true};
    const receipt = await send(ctx, "reserveBooking", {
      requestId:`booking_${bookingId}`, bookingId:String(bookingId), bookingRevision:row.bookingRevision, items:row.items,
    });
    await ctx.runMutation(state.advance, {bookingId, step:"reserved", fingerprint:receipt.fingerprint});
    return {ok:true};
  },
});

export const bindSession = internalAction({
  args: { bookingId:v.id("bookings"), sessionId:v.string() },
  handler: async (ctx, {bookingId,sessionId}) => {
    let row = await ctx.runQuery(state.context, {bookingId});
    if (!row) return {ok:true,legacy:true};
    if (row.bookingSessionId !== sessionId || !row.fingerprint) throw Error("The checkout session does not match the reservation.");
    if (row.state === "bound" && row.sessionId === sessionId) return {ok:true};
    const session = await stripe().checkout.sessions.retrieve(sessionId);
    if (session.id !== sessionId || session.metadata?.bookingId !== String(bookingId))
      throw Error("The Stripe checkout does not match this reservation.");
    await ctx.runMutation(state.advance, {bookingId, step:"binding", sessionId});
    await send(ctx, "bindBookingReservation", {requestId:`booking_${bookingId}`,fingerprint:row.fingerprint,sessionId});
    await ctx.runMutation(state.advance, {bookingId, step:"bound", sessionId});
    return {ok:true};
  },
});

export const releaseExpired = internalAction({
  args: { bookingId:v.id("bookings"), sessionId:v.string() },
  handler: async (ctx, {bookingId,sessionId}) => {
    const row = await ctx.runQuery(state.context, {bookingId});
    if (!row) return {ok:true,legacy:true};
    if (row.bookingSessionId !== sessionId || row.sessionId !== sessionId || !row.fingerprint)
      throw Error("The expired checkout does not match the reservation.");
    const session = await stripe().checkout.sessions.retrieve(sessionId);
    if (session.id !== sessionId || session.metadata?.bookingId !== String(bookingId) || checkoutSessionState(session) !== "expired_unpaid")
      throw Error("Stripe has not confirmed that this checkout expired unpaid.");
    if (row.state === "released") return {ok:true};
    await ctx.runMutation(state.advance, {bookingId, step:"releasing", sessionId});
    await send(ctx, "releaseBookingReservation", {requestId:`booking_${bookingId}`,fingerprint:row.fingerprint,sessionId,sessionStatus:"expired",paymentStatus:"unpaid"});
    await ctx.runMutation(state.advance, {bookingId, step:"released", sessionId});
    return {ok:true};
  },
});
