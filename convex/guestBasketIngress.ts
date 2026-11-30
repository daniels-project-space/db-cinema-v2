import { v } from "convex/values";
import { mutation } from "./_generated/server";
import { bump } from "./rateLimit";
import { issueGuestBasketCapability, verifyGuestBasketCapability } from "../shared/guestBasketCapability";
import { executeSnapshot, readSnapshot } from "./guestBasketSnapshot";

async function hash(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

function secretMatches(expected: string | undefined, supplied: string) {
  if (!expected || expected.length < 32 || supplied.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index++) difference |= expected.charCodeAt(index) ^ supplied.charCodeAt(index);
  return difference === 0;
}

export const issue = mutation({
  args: { gatewaySecret: v.string(), clientKey: v.string(), nonce: v.string() },
  handler: async (ctx, args) => {
    if (process.env.GUEST_BASKET_INGRESS_ENABLED !== "true" || !secretMatches(process.env.GUEST_BASKET_GATEWAY_SECRET, args.gatewaySecret)) throw Error("Basket ingress unavailable.");
    if (!/^[a-f0-9]{64}$/.test(args.clientKey) || !/^[a-f0-9]{64}$/.test(args.nonce)) throw Error("Invalid basket request.");
    const signingSecret = process.env.GUEST_BASKET_SIGNING_SECRET;
    if (!signingSecret || signingSecret.length < 32) throw Error("Basket ingress unavailable.");
    const now = Date.now();
    const issued = await issueGuestBasketCapability(signingSecret, args.nonce, now);
    const capabilityHash = await hash(`dbc-guest-snapshot-v1:${args.nonce}`);
    const existing = await ctx.db.query("guest_basket_snapshots").withIndex("by_capability", index => index.eq("capabilityHash", capabilityHash)).take(2);
    if (existing.length) throw Error("Basket capability was already used.");
    const limit = await bump(ctx, `guest-basket-issue:${args.clientKey}`, 10, 60_000);
    if (!limit.allowed) throw Error("Too many basket requests. Try again later.");
    const snapshot = { items: [], promo: null, membership: null };
    const fingerprint = await hash(JSON.stringify(snapshot));
    await ctx.db.insert("guest_basket_snapshots", { capabilityHash, revision: 0, fingerprint, snapshot, lastRequestId: "", lastExpectedRevision: -1, lastCommandHash: "", updatedAt: now, expiresAt: issued.expiresAt });
    return { capability: issued.capability, expiresAt: issued.expiresAt, revision: 0, fingerprint, snapshot };
  },
});

export const execute = mutation({
  args: { gatewaySecret: v.string(), clientKey: v.string(), capability: v.string(), expectedRevision: v.number(), requestId: v.string(), command: v.any() },
  handler: async (ctx, args) => {
    if (process.env.GUEST_BASKET_INGRESS_ENABLED !== "true" || !secretMatches(process.env.GUEST_BASKET_GATEWAY_SECRET, args.gatewaySecret)) throw Error("Basket ingress unavailable.");
    const signingSecret = process.env.GUEST_BASKET_SIGNING_SECRET;
    if (!signingSecret || signingSecret.length < 32 || !/^[a-f0-9]{64}$/.test(args.clientKey)) throw Error("Basket ingress unavailable.");
    const capability = await verifyGuestBasketCapability(signingSecret, args.capability, Date.now());
    if (!capability) throw Error("Basket capability unavailable or expired.");
    const limit = await bump(ctx, `guest-basket-write:${args.clientKey}`, 120, 60_000);
    if (!limit.allowed) throw Error("Too many basket requests. Try again later.");
    return executeSnapshot(ctx, { capability: capability.nonce, expectedRevision: args.expectedRevision, requestId: args.requestId, command: args.command }, capability.expiresAt);
  },
});

export const read = mutation({
  args: { gatewaySecret: v.string(), clientKey: v.string(), capability: v.string() },
  handler: async (ctx, args) => {
    if (process.env.GUEST_BASKET_INGRESS_ENABLED !== "true" || !secretMatches(process.env.GUEST_BASKET_GATEWAY_SECRET, args.gatewaySecret)) throw Error("Basket ingress unavailable.");
    const signingSecret = process.env.GUEST_BASKET_SIGNING_SECRET;
    if (!signingSecret || signingSecret.length < 32 || !/^[a-f0-9]{64}$/.test(args.clientKey)) throw Error("Basket ingress unavailable.");
    const capability = await verifyGuestBasketCapability(signingSecret, args.capability, Date.now());
    if (!capability) throw Error("Basket capability unavailable or expired.");
    const limit = await bump(ctx, `guest-basket-read:${args.clientKey}`, 120, 60_000);
    if (!limit.allowed) throw Error("Too many basket requests. Try again later.");
    const snapshot = await readSnapshot(ctx, capability.nonce);
    if (!snapshot) throw Error("Basket capability unavailable or expired.");
    return snapshot;
  },
});
