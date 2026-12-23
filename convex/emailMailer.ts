"use node";

import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { sendBusinessMailTracked } from "./lib/mailer";
import { createHmac } from "node:crypto";

export type BusinessReplyReceipt = { sent: boolean; ambiguous?: boolean; recipientChanged?: boolean; messageId?: string; resendEmailId?: string; gmailMessageId?: string; gmailThreadId?: string; transport?: "gmail" | "resend" };

/** Keep the provider client behind a Node action and return only provider receipts. */
export const sendBusinessReply = internalAction({
  args: {
    deliveryKey: v.string(),
    ownerReplyId: v.optional(v.id("email_messages")),
    linkedOwnerReply: v.optional(v.object({
      threadId: v.id("email_threads"), accountId: v.id("accounts"),
      bookingId: v.optional(v.id("bookings")), replyKey: v.string(),
    })),
    to: v.string(),
    subject: v.string(),
    html: v.string(),
    text: v.optional(v.string()),
    replyTo: v.union(v.string(),v.array(v.string())),
    cc: v.optional(v.array(v.string())),
    inReplyTo: v.optional(v.string()),
    references: v.array(v.string()),
    providerThreadId: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<BusinessReplyReceipt> => {
    let gmailReady=false;
    if(process.env.GMAIL_CHAT_REPLY_ENABLED === "true"){
      try{gmailReady=await ctx.runQuery(internal.gmailConnection.canSendTransactional,{})===true;}catch{gmailReady=false;}
    }
    const linkedRecipientCurrent = async () => {
      if (!args.linkedOwnerReply) return true;
      if (!args.ownerReplyId) return false;
      const { bookingId, ...binding } = args.linkedOwnerReply;
      const lookup = { ...binding, expectedEmail: args.to, outboundId: args.ownerReplyId };
      return bookingId
        ? ctx.runQuery(internal.emailInbox.rentalOwnerEmailRecipientCurrent, { ...lookup, bookingId })
        : ctx.runQuery(internal.emailInbox.generalOwnerEmailRecipientCurrent, lookup);
    };
    if (!await linkedRecipientCurrent()) return { sent: false, recipientChanged: true };
    if (gmailReady) {
      const { deliveryKey, to, subject, html, text, cc, inReplyTo, references, providerThreadId } = args;
      const replyTo = typeof args.replyTo === "string" ? args.replyTo : args.replyTo.length === 1 ? args.replyTo[0] : "";
      if (!replyTo) return { sent: false };
      const receipt: { status: "accepted" | "uncertain" | "busy" | "failed_before_dispatch"; messageId?: string; providerMessageId?: string; providerThreadId?: string } = await ctx.runAction((internal as any).gmailTransport.send, { ...(args.ownerReplyId ? { ownerReplyId: args.ownerReplyId } : {}), mail: { deliveryKey, to, subject, html, ...(text !== undefined ? { text } : {}), replyTo, ...(cc?.length ? { cc } : {}), ...(inReplyTo ? { inReplyTo } : {}), ...(providerThreadId && inReplyTo ? { providerThreadId } : {}), references } });
      if (receipt.status === "accepted") return { sent: true, transport: "gmail", messageId: receipt.messageId, ...(receipt.providerMessageId ? { gmailMessageId: receipt.providerMessageId } : {}), ...(receipt.providerThreadId ? { gmailThreadId: receipt.providerThreadId } : {}) };
      if(receipt.status!=="failed_before_dispatch")return { sent: false, ambiguous: true };
      if (!await linkedRecipientCurrent()) return { sent: false, recipientChanged: true };
    }
    // A previous Gmail request may have succeeded even if its response was
    // lost. A disconnected mailbox must not cause a second send via Resend.
    const fingerprintKey = Buffer.from(process.env.GMAIL_DELIVERY_FINGERPRINT_KEY ?? "", "base64");
    const keyDigest = fingerprintKey.length === 32
      ? createHmac("sha256", fingerprintKey).update("event\0").update(args.deliveryKey).digest("hex")
      : undefined;
    let fallbackSafe = false;
    try {
      fallbackSafe = await ctx.runQuery(internal.gmailSendAttempts.businessReplyFallbackSafe, {
        ...(keyDigest ? { keyDigest } : {}), ...(args.ownerReplyId ? { ownerReplyId: args.ownerReplyId } : {}),
      });
    } catch { /* An unavailable ledger cannot establish a safe fallback. */ }
    if (!fallbackSafe) return { sent: false, ambiguous: true };
    const resend = await sendBusinessMailTracked({
      deliveryKey: args.deliveryKey,
      to: args.to,
      cc: args.cc,
      subject: args.subject,
      html: args.html,
      text: args.text,
      replyTo: args.replyTo,
      inReplyTo: args.inReplyTo,
      references: args.references,
    });
    const result = resend.sent ? { ...resend, transport: "resend" as const } : resend;
    if (!result.sent || result.messageId || !result.resendEmailId || !/^[a-zA-Z0-9_-]{1,128}$/.test(result.resendEmailId) || !process.env.RESEND_API_KEY) return result;
    try {
      const response = await fetch(`https://api.resend.com/emails/${encodeURIComponent(result.resendEmailId)}`, { headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}` }, signal: AbortSignal.timeout(15_000) });
      if (response.ok) {
        const value = await response.json() as { message_id?: unknown };
        if (typeof value.message_id === "string" && /^<[^<>\r\n\s]{1,510}>$/.test(value.message_id)) return { ...result, messageId: value.message_id };
      }
    } catch {}
    return result;
  },
});
