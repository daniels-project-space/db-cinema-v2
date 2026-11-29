"use node";

import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { sendBusinessMailTracked } from "./lib/mailer";

/** Keep the provider client behind a Node action and return only provider receipts. */
export const sendBusinessReply = internalAction({
  args: {
    deliveryKey: v.string(),
    to: v.string(),
    subject: v.string(),
    html: v.string(),
    replyTo: v.union(v.string(),v.array(v.string())),
    cc: v.optional(v.array(v.string())),
    inReplyTo: v.optional(v.string()),
    references: v.array(v.string()),
    providerThreadId: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ sent: boolean; ambiguous?: boolean; messageId?: string; resendEmailId?: string; gmailThreadId?: string }> => {
    if (process.env.GMAIL_CHAT_REPLY_ENABLED === "true") {
      const { deliveryKey, to, subject, html, cc, inReplyTo, references, providerThreadId } = args;
      const replyTo = typeof args.replyTo === "string" ? args.replyTo : args.replyTo.length === 1 ? args.replyTo[0] : "";
      if (!replyTo) return { sent: false };
      const receipt: { status: "accepted" | "uncertain" | "busy" | "failed_before_dispatch"; messageId?: string; providerThreadId?: string } = await ctx.runAction((internal as any).gmailTransport.send, { mail: { deliveryKey, to, subject, html, replyTo, ...(cc?.length ? { cc } : {}), ...(inReplyTo ? { inReplyTo } : {}), ...(providerThreadId && inReplyTo ? { providerThreadId } : {}), references } });
      if (receipt.status === "accepted") return { sent: true, messageId: receipt.messageId, ...(receipt.providerThreadId ? { gmailThreadId: receipt.providerThreadId } : {}) };
      return { sent: false, ambiguous: receipt.status !== "failed_before_dispatch" };
    }
    const result = await sendBusinessMailTracked({
      deliveryKey: args.deliveryKey,
      to: args.to,
      cc: args.cc,
      subject: args.subject,
      html: args.html,
      replyTo: args.replyTo,
      inReplyTo: args.inReplyTo,
      references: args.references,
    });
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
