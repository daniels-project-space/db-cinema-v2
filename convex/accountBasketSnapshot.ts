import { v } from "convex/values";
import { internalMutation, internalQuery, mutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { accountForToken } from "./lib/rentalChat";
import { executeSnapshot, initializeSnapshot, readSnapshot, reserveCheckoutSnapshot, transferGuestSnapshot } from "./guestBasketSnapshot";
import { MEMBERSHIP_TERMS_VERSION } from "../shared/membership";
import { bump } from "./rateLimit";
import { verifyGuestBasketCapability } from "../shared/guestBasketCapability";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";

async function proofHash(proof: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(proof));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function accountCapability(ctx: any, token: string) {
  if (process.env.ACCOUNT_BASKET_SNAPSHOT_ENABLED !== "true" || typeof token !== "string" || !token || token.length > 512) throw Error("Account basket unavailable.");
  const account = await accountForToken(ctx, token, true);
  const secret = process.env.ACCOUNT_BASKET_SNAPSHOT_SECRET;
  if (!account || !secret || secret.length < 32) throw Error("Account basket unavailable.");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`dbc-account-basket-v1:${account._id}`));
  return Array.from(new Uint8Array(signature), byte => byte.toString(16).padStart(2, "0")).join("");
}

export const read = mutation({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const capability = await accountCapability(ctx, args.token);
    return await readSnapshot(ctx, capability) ?? await initializeSnapshot(ctx, { capability });
  },
});

export const execute = mutation({
  args: { token: v.string(), expectedRevision: v.number(), requestId: v.string(), command: v.any() },
  handler: async (ctx, args) => {
    const capability = await accountCapability(ctx, args.token);
    return executeSnapshot(ctx, { capability, expectedRevision: args.expectedRevision, requestId: args.requestId, command: args.command });
  },
});

export const copyGuestBasket = mutation({
  args: { token:v.string(), guestCapability:v.string(), guestRevision:v.number(), guestFingerprint:v.string(), accountRevision:v.number(), accountFingerprint:v.string(), requestId:v.string() },
  handler: async (ctx, args) => {
    if (process.env.GUEST_BASKET_TRANSFER_ENABLED !== "true" || process.env.GUEST_BASKET_INGRESS_ENABLED !== "true") throw Error("Basket transfer is unavailable.");
    const capability = await accountCapability(ctx, args.token);
    const secret = process.env.GUEST_BASKET_SIGNING_SECRET;
    if (!secret || secret.length < 32) throw Error("Basket transfer is unavailable.");
    const guest = await verifyGuestBasketCapability(secret, args.guestCapability, Date.now());
    if (!guest) throw Error("Guest basket unavailable or expired.");
    const account = await accountForToken(ctx, args.token, true);
    if (!account || !(await bump(ctx, `account-basket-transfer:${account._id}`, 30, 60_000)).allowed) throw Error("Basket transfer is unavailable.");
    return transferGuestSnapshot(ctx,{sourceCapability:guest.nonce,targetCapability:capability,sourceRevision:args.guestRevision,sourceFingerprint:args.guestFingerprint,targetRevision:args.accountRevision,targetFingerprint:args.accountFingerprint,requestId:args.requestId});
  },
});

export const resolveOwner = internalQuery({
  args: { token: v.string() },
  handler: async (ctx, args) => accountCapability(ctx, args.token),
});

export const acceptMembership = mutation({
  args: { token:v.string(), revision:v.number(), fingerprint:v.string(), quoteProof:v.string(), termsVersion:v.string(), requestId:v.string(), leaseId:v.string(), tier:v.string(), intro:v.string() },
  handler: async (ctx, args) => {
    const capability = await accountCapability(ctx, args.token);
    const account = await accountForToken(ctx, args.token, true);
    const expiresAt = Number(args.quoteProof.split(".")[0]);
    if (!account || !/^[A-Za-z0-9_-]{32,100}$/.test(args.requestId) || !/^[A-Za-z0-9_-]{16,100}$/.test(args.leaseId) || !/^\d{13}\.[a-f0-9]{64}$/.test(args.quoteProof) || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now() || expiresAt > Date.now()+15*60_000 || args.termsVersion !== MEMBERSHIP_TERMS_VERSION) throw Error("Review and accept the current membership quote.");
    const basket = await readSnapshot(ctx, capability);
    if (!basket || basket.revision !== args.revision || basket.fingerprint !== args.fingerprint || basket.snapshot.membership?.tier !== args.tier || basket.snapshot.membership?.intro !== args.intro) throw Error("Your basket changed. Review it before accepting membership.");
    if (!(await bump(ctx, `account-basket-consent:${account._id}`, 30, 60_000)).allowed) throw Error("Too many attempts. Try again later.");
    const quoteProofHash = await proofHash(args.quoteProof);
    const rows = await ctx.db.query("account_basket_consents").withIndex("by_account_request", query => query.eq("accountId", account._id).eq("requestId", args.requestId)).take(2);
    if (rows.length > 1) throw Error("Membership acceptance needs review.");
    if (rows[0]) {
      const prior = rows[0];
      if (prior.leaseId !== args.leaseId || prior.revision !== args.revision || prior.fingerprint !== args.fingerprint || prior.quoteProofHash !== quoteProofHash || prior.termsVersion !== args.termsVersion || prior.tier !== args.tier || prior.intro !== args.intro) throw Error("Membership acceptance cannot be reused.");
      return { accepted: true };
    }
    await ctx.db.insert("account_basket_consents", { accountId:account._id, requestId:args.requestId, revision:args.revision, fingerprint:args.fingerprint, quoteProofHash, termsVersion:args.termsVersion, tier:args.tier, intro:args.intro, leaseId:args.leaseId, expiresAt });
    return { accepted: true };
  },
});

export const reserveCheckout = internalMutation({
  args: { token: v.string(), expectedRevision: v.number(), fingerprint: v.string(), leaseId: v.string(), checkout: v.any(), authoritativeTotalPence: v.number(), membershipRequestId:v.optional(v.string()), quoteProof:v.optional(v.string()) },
  handler: async (ctx, args) => {
    const capability = await accountCapability(ctx, args.token);
    const account = await accountForToken(ctx, args.token, true);
    let consent: any;
    if (args.checkout?.selectedMembership) {
      if (!account || !args.membershipRequestId || !args.quoteProof) throw Error("Accept the membership quote again.");
      const rows = await ctx.db.query("account_basket_consents").withIndex("by_account_request", query => query.eq("accountId", account._id).eq("requestId", args.membershipRequestId!)).take(2);
      consent = rows.length === 1 ? rows[0] : null;
      if (!consent || consent.expiresAt <= Date.now() || consent.leaseId !== args.leaseId || consent.revision !== args.expectedRevision || consent.fingerprint !== args.fingerprint || consent.quoteProofHash !== await proofHash(args.quoteProof) || consent.termsVersion !== MEMBERSHIP_TERMS_VERSION || consent.tier !== args.checkout.selectedMembership.tier || consent.intro !== args.checkout.selectedMembership.intro || consent.usedLeaseId && consent.usedLeaseId !== args.leaseId) throw Error("Accept the membership quote again.");
    }
    const reservation = await reserveCheckoutSnapshot(ctx, { ...args, capability });
    if (consent?.usedLeaseId && consent.usedGeneration !== reservation.generation) throw Error("Accept the membership quote again.");
    if (consent && !consent.usedLeaseId) await ctx.db.patch(consent._id, { usedLeaseId:args.leaseId, usedGeneration:reservation.generation });
    return { capability, ...reservation };
  },
});

export const purgeExpiredConsent = internalMutation({
  args: {},
  handler: async ctx => {
    if (!backgroundJobsEnabled()) return;
    const rows = await ctx.db.query("account_basket_consents").withIndex("by_expiry", query => query.lte("expiresAt", Date.now())).take(100);
    for (const row of rows) await ctx.db.delete(row._id);
    if (rows.length === 100) await ctx.scheduler.runAfter(0, (internal as any).accountBasketSnapshot.purgeExpiredConsent, {});
    return { deleted:rows.length };
  },
});
