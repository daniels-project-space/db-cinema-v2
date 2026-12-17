import { internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { preparedVerificationClaimCurrent } from "./rentalEmailDelivery";

const LEASE_MS = 5 * 60_000;
const digestPattern = /^[a-f0-9]{64}$/;
const ownerPattern = /^[a-f0-9]{64}$/;

function validate(keyDigest: string, payloadDigest: string, owner: string) {
  if (!digestPattern.test(keyDigest) || !digestPattern.test(payloadDigest) || !ownerPattern.test(owner)) {
    throw new Error("Invalid Gmail attempt identity");
  }
}

async function eligibleSignIn(ctx: any, linkId: any, keyDigest: string, now: number) {
  const link = await ctx.db.get(linkId);
  if (!link?.signInOutbox || link.signInOutbox.keyVersion !== 1 || link.signInOutbox.transport !== "gmail" || link.gmailAttemptKey !== keyDigest || link.bookingId || link.purpose || link.usedAt || link.expiresAt <= now) return false;
  const account = await ctx.db.get(link.accountId);
  return !!account && account.blockedAt == null && account.email.trim().toLowerCase() === link.signInOutbox.recipientEmail;
}

export const claim = internalMutation({
  args: { keyDigest: v.string(), payloadDigest: v.string(), owner: v.string(), privacyClass: v.optional(v.literal("account_security")), signInLinkId: v.optional(v.id("account_access_links")),verificationDeliveryId:v.optional(v.id("rental_email_deliveries")),verificationGeneration:v.optional(v.number()),verificationSecretHash:v.optional(v.string()),ownerReplyId:v.optional(v.id("email_messages")),ownerReplyKey:v.optional(v.string()),ownerReplyContentDigest:v.optional(v.string()) },
  handler: async (ctx, args) => {
    validate(args.keyDigest, args.payloadDigest, args.owner);
    const now = Date.now();
    const prior = await ctx.db.query("gmail_send_attempts").withIndex("by_key", query => query.eq("keyDigest", args.keyDigest)).unique();
    if (prior && prior.payloadDigest !== args.payloadDigest) throw new Error("Gmail attempt payload mismatch");
    if (prior && prior.privacyClass !== args.privacyClass) throw new Error("Gmail attempt classification mismatch");
    if (prior && prior.signInLinkId !== args.signInLinkId) throw new Error("Gmail attempt purpose mismatch");
    const ownerReplyId = args.ownerReplyId;
    const ownerReply = ownerReplyId ? await ctx.db.get(ownerReplyId) : null;
    if (ownerReplyId && (args.privacyClass || !args.ownerReplyKey || !digestPattern.test(args.ownerReplyContentDigest ?? "") ||
        (prior?.ownerReplyContentDigest && prior.ownerReplyContentDigest !== args.ownerReplyContentDigest) ||
        !ownerReply || ownerReply.direction !== "out" ||
        (ownerReply.chatSender !== "owner" && !(ownerReply.chatSender === "bot" && !ownerReply.humanRequested && args.ownerReplyKey.startsWith("email-auto:"))) ||
        ownerReply.providerId !== `out:${args.ownerReplyKey}` ||
        ownerReply.quarantineReason || ownerReply.state !== "processing" || (ownerReply.leaseUntil ?? 0) <= now ||
        (ownerReply.gmailOwnerReplyAttempt && ownerReply.gmailOwnerReplyAttempt !== prior?._id))) {
      return { status: "uncertain" as const };
    }
    if (prior && !prior.privacyClass) {
      const linked = await ctx.db.query("email_messages").withIndex("by_gmail_owner_reply_attempt", q => q.eq("gmailOwnerReplyAttempt", prior._id)).take(2);
      if (linked.length > 1 || (linked[0] && linked[0]._id !== ownerReplyId)) {
        // A conflicting claim must not trigger Resend fallback or borrow a receipt.
        return { status: "uncertain" as const };
      }
    }
    if(prior&&(prior.verificationDeliveryId!==args.verificationDeliveryId||prior.verificationSecretHash!==args.verificationSecretHash))throw new Error("Gmail attempt purpose mismatch");
    const verification=!!args.verificationDeliveryId;
    if(verification){
      const delivery=await ctx.db.get(args.verificationDeliveryId!);
      if(args.signInLinkId||args.privacyClass!=="account_security"||!Number.isSafeInteger(args.verificationGeneration)||!args.verificationSecretHash||!delivery?.recipientEmail||delivery.privateVerificationPayloadVersion!==1||delivery.privateVerificationGmailKey!==args.keyDigest||!await preparedVerificationClaimCurrent(ctx,{deliveryId:args.verificationDeliveryId!,generation:args.verificationGeneration!,secretHash:args.verificationSecretHash,recipientEmail:delivery.recipientEmail}))return {status:"failed_before_dispatch" as const};
    }else if(args.verificationGeneration!==undefined||args.verificationSecretHash!==undefined)throw Error("Invalid Gmail attempt purpose");
    if (args.signInLinkId && (args.privacyClass !== "account_security" || !await eligibleSignIn(ctx, args.signInLinkId, args.keyDigest, now))) return { status: "failed_before_dispatch" as const };
    if (prior?.privacyClass === "account_security" && !args.signInLinkId && !verification && prior.state === "failed_before_dispatch") return { status: "failed_before_dispatch" as const };
    const connection = await ctx.db.query("gmail_connections").first();
    const credentialsStillMatch = !!connection && connection.disconnectGeneration === undefined &&
      connection._id === prior?.credentialConnectionId &&
      (connection.credentialGeneration ?? 0) === prior?.credentialGeneration;
    if (prior?.state === "dispatching" && !credentialsStillMatch) {
      // The provider call may have reached Gmail before the connection changed.
      // Mark the outcome uncertain immediately instead of presenting it as
      // "busy" until the full lease expires. Never retry this payload: the
      // first send may already have been delivered.
      await ctx.db.patch(prior._id, { state: "uncertain", updatedAt: now });
      return { status: "uncertain" as const };
    }
    if (prior?.privacyClass === "account_security" && !args.signInLinkId && !verification && prior.state === "claimed" && prior.leaseUntil <= now) {
      await ctx.db.patch(prior._id, { state: "failed_before_dispatch", updatedAt: now });
      return { status: "failed_before_dispatch" as const };
    }
    if (prior?.state === "dispatching" && prior.leaseUntil <= now) {
      await ctx.db.patch(prior._id, { state: "uncertain", updatedAt: now });
      return { status: "uncertain" as const };
    }
    if (prior && (prior.state === "accepted" || prior.state === "uncertain" || prior.state === "dispatching" || (prior.state === "claimed" && prior.leaseUntil > now))) {
      if (prior.state === "accepted") return { status: "accepted" as const, providerMessageId: prior.providerMessageId, providerThreadId: prior.providerThreadId, messageId: prior.messageId };
      return { status: prior.state === "claimed" || prior.state === "dispatching" ? "busy" as const : prior.state };
    }
    if (!connection || connection.disconnectGeneration !== undefined) return { status: "failed_before_dispatch" as const };
    const generation = (prior?.generation ?? 0) + 1;
    const messageId = `<rental-${args.keyDigest}@dbcinemarentals.com>`;
    if (prior) {
      await ctx.db.patch(prior._id, { state: "claimed", generation, owner: args.owner, credentialConnectionId: connection._id, credentialGeneration: connection.credentialGeneration ?? 0, leaseUntil: now + LEASE_MS, updatedAt: now, ...(ownerReplyId ? { ownerReplyContentDigest: args.ownerReplyContentDigest } : {}), ...(verification?{verificationGeneration:args.verificationGeneration}: {}) });
      if (ownerReplyId && !ownerReply?.gmailOwnerReplyAttempt) await ctx.db.patch(ownerReplyId, { gmailOwnerReplyAttempt: prior._id });
      return { status: "claimed" as const, id: prior._id, generation, messageId };
    }
    const { ownerReplyId: _ownerReplyId, ownerReplyKey: _ownerReplyKey, ...attempt } = args;
    const id = await ctx.db.insert("gmail_send_attempts", { ...attempt, messageId, state: "claimed", generation, credentialConnectionId: connection._id, credentialGeneration: connection.credentialGeneration ?? 0, leaseUntil: now + LEASE_MS, createdAt: now, updatedAt: now });
    if (ownerReplyId) await ctx.db.patch(ownerReplyId, { gmailOwnerReplyAttempt: id });
    return { status: "claimed" as const, id, generation, messageId };
  },
});

const identity = { id: v.id("gmail_send_attempts"), generation: v.number(), owner: v.string() };

export const beginDispatch = internalMutation({
  args: identity,
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.id), now = Date.now();
    if (!row || row.state !== "claimed" || row.generation !== args.generation || row.owner !== args.owner || row.leaseUntil <= now) return false;
    const connection = await ctx.db.query("gmail_connections").first();
    if (!connection || connection.disconnectGeneration !== undefined || connection._id !== row.credentialConnectionId || (connection.credentialGeneration ?? 0) !== row.credentialGeneration) return false;
    if (!row.privacyClass) {
      const replies = await ctx.db.query("email_messages").withIndex("by_gmail_owner_reply_attempt", q => q.eq("gmailOwnerReplyAttempt", row._id)).take(2);
      const reply = replies[0];
      if (replies.length > 1 || (reply && (reply.quarantineReason || reply.state !== "processing" || (reply.leaseUntil ?? 0) <= now))) return false;
    }
    if (row.signInLinkId && !await eligibleSignIn(ctx, row.signInLinkId, row.keyDigest, now)) return false;
    if(row.verificationDeliveryId){
      const delivery=await ctx.db.get(row.verificationDeliveryId);
      if(!delivery?.recipientEmail||delivery.privateVerificationPayloadVersion!==1||delivery.privateVerificationGmailKey!==row.keyDigest||row.verificationGeneration===undefined||!row.verificationSecretHash||!await preparedVerificationClaimCurrent(ctx,{deliveryId:row.verificationDeliveryId,generation:row.verificationGeneration,secretHash:row.verificationSecretHash,recipientEmail:delivery.recipientEmail}))return false;
    }
    await ctx.db.patch(row._id, { state: "dispatching", leaseUntil: now + LEASE_MS, updatedAt: now });
    return true;
  },
});

export const failBeforeDispatch = internalMutation({
  args: identity,
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.id), now = Date.now();
    if (!row || row.state !== "claimed" || row.generation !== args.generation || row.owner !== args.owner || row.leaseUntil <= now) return false;
    const connection = await ctx.db.query("gmail_connections").first();
    if (!connection || connection._id !== row.credentialConnectionId || (connection.credentialGeneration ?? 0) !== row.credentialGeneration) return false;
    await ctx.db.patch(row._id, { state: "failed_before_dispatch", updatedAt: now });
    return true;
  },
});

export const finish = internalMutation({
  args: { ...identity, outcome: v.union(v.literal("accepted"), v.literal("uncertain")), providerMessageId: v.optional(v.string()), providerThreadId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.id);
    if (!row || !["dispatching", "uncertain", "accepted"].includes(row.state) || row.generation !== args.generation || row.owner !== args.owner) return false;
    const connection = await ctx.db.query("gmail_connections").first();
    if (!connection || connection.disconnectGeneration !== undefined || connection._id !== row.credentialConnectionId || (connection.credentialGeneration ?? 0) !== row.credentialGeneration) return false;
    if (args.outcome === "accepted" && (!args.providerMessageId || args.providerMessageId.length > 512 || (args.providerThreadId?.length ?? 0) > 512)) throw new Error("Missing or invalid Gmail receipt");
    if (row.state === "accepted") return args.outcome === "accepted" && row.providerMessageId === args.providerMessageId &&
      (!args.providerThreadId || args.providerThreadId === row.providerThreadId);
    if (args.outcome === "uncertain" && row.state === "uncertain") return true;
    await ctx.db.patch(row._id, { state: args.outcome, updatedAt: Date.now(), ...(args.outcome === "accepted" ? { providerMessageId: args.providerMessageId, ...(args.providerThreadId ? { providerThreadId: args.providerThreadId } : {}) } : {}) });
    return true;
  },
});
