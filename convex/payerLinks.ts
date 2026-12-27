import { v } from "convex/values";
import { action, internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { assertAdmin } from "./adminAuth";
import type { MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { accountForToken, ownedBooking } from "./lib/rentalChat";
import { isPayerTokenFormat, normalisePayerIdentity, payerAcceptanceComplete, payerLinkState, PAYER_LINK_LEGAL_VERSION, PAYER_LINK_TTL_MS } from "../shared/payerLink";
import { LOSS_THEFT_AUTHORISATION_TEXT } from "../shared/legal-history/2026-12-v39";

async function sha256Hex(value: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

function newToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

async function issuePayerLink(ctx: MutationCtx, booking: Doc<"bookings">, createdByAdmin: boolean) {
  if (booking.status !== "pending_payment") throw Error("A payer link can be created while this rental is awaiting payment.");
  const now = Date.now();
  const existing = await ctx.db.query("payer_links").withIndex("by_booking", q => q.eq("bookingId", booking._id)).take(20);
  for (const link of existing) if (!link.revokedAt && !link.paidAt) await ctx.db.patch(link._id, { revokedAt: now });
  const raw = newToken();
  await ctx.db.insert("payer_links", { bookingId: booking._id, ...(booking.accountId ? { accountId: booking.accountId } : {}), ...(createdByAdmin ? { createdByAdmin: true } : {}), tokenHash: await sha256Hex(raw), createdAt: now, expiresAt: now + PAYER_LINK_TTL_MS });
  return { token: raw, path: "/pay/" + raw, expiresAt: now + PAYER_LINK_TTL_MS };
}

/** Renter creates (or replaces) a shareable payer link for their own booking. Only the hash is stored. */
export const create = mutation({
  args: { token: v.string(), bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    const account = await accountForToken(ctx, args.token, true);
    const booking = await ownedBooking(ctx, account, args.bookingId);
    if (!booking) throw Error("Rental not found.");
    return await issuePayerLink(ctx, booking, false);
  },
});

/** Admin creates (or replaces) a shareable payer link for a rental awaiting payment. */
export const createByAdmin = mutation({
  args: { token: v.string(), bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    await assertAdmin(ctx, args.token, "payerLinks.createByAdmin", { entityId: String(args.bookingId) });
    const booking = await ctx.db.get(args.bookingId);
    if (!booking) throw Error("Rental not found.");
    return await issuePayerLink(ctx, booking, true);
  },
});

export const view = query({
  args: { payerToken: v.string() },
  handler: async (ctx, args) => {
    if (!isPayerTokenFormat(args.payerToken)) return { state: "invalid" as const };
    const hash = await sha256Hex(args.payerToken);
    const link = await ctx.db.query("payer_links").withIndex("by_token", q => q.eq("tokenHash", hash)).unique();
    const state = payerLinkState(link, Date.now());
    if (!link || state === "invalid") return { state: "invalid" as const };
    const b = await ctx.db.get(link.bookingId);
    if (!b) return { state: "invalid" as const };
    const bookingState = b.status !== "pending_payment" ? "paid" as const : state;
    return {
      state: bookingState,
      legalVersion: PAYER_LINK_LEGAL_VERSION,
      lossTheftAuthorisationText: LOSS_THEFT_AUTHORISATION_TEXT,
      expiresAt: link.expiresAt,
      accepted: !!link.acceptedAt,
      summary: {
        reference: (b as any).reference ?? String(b._id).slice(-8).toUpperCase(),
        customerName: b.agreementName ?? null,
        fulfilment: b.fulfilment ?? null,
        pickupTime: b.pickupTime ?? null,
        returnTime: b.returnTime ?? null,
        total: b.total,
        currency: b.currency ?? "GBP",
        savedCardLimit: b.savedCardLimit ?? null,
        items: (b.lineItems ?? []).map((l: any) => ({ title: l.title ?? "Equipment", qty: l.qty ?? 1, start: l.start ?? null, end: l.end ?? null, lineTotal: l.lineTotal ?? null })),
      },
    };
  },
});

export const _accept = internalMutation({
  args: { payerToken: v.string(), payerName: v.string(), payerEmail: v.string(), acceptedTerms: v.boolean(), savedCardAuthorisation: v.boolean(), lossTheftSavedCardConsent: v.boolean(), ip: v.optional(v.string()), userAgent: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (!isPayerTokenFormat(args.payerToken)) throw Error("This payer link is invalid.");
    if (!payerAcceptanceComplete(args)) throw Error("Please accept the rental terms and both Saved-Card Authorisations.");
    const identity = normalisePayerIdentity(args.payerName, args.payerEmail);
    const hash = await sha256Hex(args.payerToken);
    const link = await ctx.db.query("payer_links").withIndex("by_token", q => q.eq("tokenHash", hash)).unique();
    if (payerLinkState(link, Date.now()) !== "valid" || !link) throw Error("This payer link is no longer valid.");
    const b = await ctx.db.get(link.bookingId);
    if (!b || b.status !== "pending_payment" || !b.stripeCheckoutSessionId) throw Error("This rental is no longer awaiting payment.");
    const acceptedAt = Date.now();
    const acceptance = {
      ...identity, acceptedAt, agreementVersion: PAYER_LINK_LEGAL_VERSION, lossTheftSavedCardConsent: true,
      ...(args.ip?.trim() ? { ip: args.ip.trim().slice(0, 64) } : {}),
      ...(args.userAgent?.trim() ? { userAgent: args.userAgent.trim().slice(0, 400) } : {}),
      stripeSessionId: b.stripeCheckoutSessionId,
    };
    const previous = (b.payerAcceptances ?? []).filter(p => !(p.payerEmail === identity.payerEmail && p.stripeSessionId === b.stripeCheckoutSessionId));
    await ctx.db.patch(b._id, { payerAcceptances: [...previous, acceptance] });
    await ctx.db.patch(link._id, { acceptedAt, payerName: identity.payerName, payerEmail: identity.payerEmail });
    return { sessionId: b.stripeCheckoutSessionId, bookingId: b._id };
  },
});

export const _markPaid = internalMutation({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }) => {
    const links = await ctx.db.query("payer_links").withIndex("by_booking", q => q.eq("bookingId", bookingId)).take(20);
    for (const link of links) if (!link.paidAt) await ctx.db.patch(link._id, { paidAt: Date.now() });
  },
});

export const _sessionForLink = internalQuery({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }) => (await ctx.db.get(bookingId))?.stripeCheckoutSessionId ?? null,
});

/** Records the payer's acceptance, then returns the booking's open Stripe Checkout URL. */
export const acceptAndPay = action({
  args: { payerToken: v.string(), payerName: v.string(), payerEmail: v.string(), acceptedTerms: v.boolean(), savedCardAuthorisation: v.boolean(), lossTheftSavedCardConsent: v.boolean(), ip: v.optional(v.string()), userAgent: v.optional(v.string()) },
  handler: async (ctx, args): Promise<{ url: string }> => {
    const { sessionId } = await ctx.runMutation(internal.payerLinks._accept, args);
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) throw Error("Payment is unavailable right now.");
    // Plain HTTPS call keeps this action in the default Convex runtime (no Node-only Stripe SDK).
    if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) throw Error("The payment session for this rental is unavailable.");
    const response = await fetch("https://api.stripe.com/v1/checkout/sessions/" + sessionId, { headers: { Authorization: "Bearer " + key } });
    if (!response.ok) throw Error("The payment session for this rental could not be loaded. Ask the renter to restart checkout.");
    const session = await response.json() as { status?: string; url?: string | null };
    if (session.status !== "open" || !session.url) throw Error("The payment session for this rental has expired. Ask the renter to restart checkout.");
    return { url: session.url };
  },
});
