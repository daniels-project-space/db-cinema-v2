"use node";

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import * as nodemailer from "nodemailer";
import { v } from "convex/values";
import type { ActionCtx } from "./_generated/server";
import { action, internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { dispatchGmailOnce } from "./lib/gmailDispatch";
import { BUSINESS_GMAIL_ADDRESS, hasVerifiedBusinessGmailSenderAlias, isBusinessGmailAccountEmail } from "../shared/businessGmailAddress";
import { decryptGmailRefreshToken } from "../shared/gmailOAuth";
import { emailHtmlToText } from "../shared/emailHtmlToText";
import { gmailReplyContentDigest } from "../shared/gmailReplyContent";
import type { ReturnStatementGmailEvidence } from "./lib/returnStatementGmail";

type GmailMail = {
  deliveryKey: string;
  to: string;
  cc?: string[];
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  inReplyTo?: string;
  references?: string[];
  providerThreadId?: string;
  attachments?: { filename: string; content: string; contentType?: string }[];
  privacyClass?: "account_security";
};

const mailValidator = v.object({
  deliveryKey: v.string(),
  to: v.string(),
  cc: v.optional(v.array(v.string())),
  subject: v.string(),
  html: v.string(),
  text: v.optional(v.string()),
  replyTo: v.optional(v.string()),
  inReplyTo: v.optional(v.string()),
  references: v.optional(v.array(v.string())),
  providerThreadId: v.optional(v.string()),
  attachments: v.optional(v.array(v.object({ filename: v.string(), content: v.string(), contentType: v.optional(v.string()) }))),
  privacyClass: v.optional(v.literal("account_security")),
});

async function getAccessToken(ctx: ActionCtx): Promise<string> {
  const connection = await ctx.runQuery(internal.gmailConnection.getForWorker, {});
  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  const encryptionKey = process.env.GMAIL_TOKEN_ENCRYPTION_KEY;
  if (!connection || !isBusinessGmailAccountEmail(connection.email) || connection.senderAliasEmail !== BUSINESS_GMAIL_ADDRESS ||
      !Number.isSafeInteger(connection.senderAliasVerifiedAt) || !clientId || !clientSecret || !encryptionKey) throw new Error("Business Gmail sender is not verified; reconnect the mailbox after adding info@dbcinemarentals.com as a verified send-as alias.");
  const refreshToken = decryptGmailRefreshToken(connection.encryptedRefreshToken, encryptionKey);
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: "refresh_token" }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error("Gmail token refresh failed");
  const token = await response.json() as { access_token?: unknown; token_type?: unknown };
  if (typeof token.access_token !== "string" || token.token_type !== "Bearer") throw new Error("Invalid Gmail token response");
  const aliasResponse = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/settings/sendAs", {
    headers: { authorization: `Bearer ${token.access_token}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!aliasResponse.ok) throw new Error("Gmail sender alias could not be verified before sending");
  const aliases = await aliasResponse.json() as { sendAs?: unknown };
  if (!Array.isArray(aliases.sendAs) || !aliases.sendAs.some(hasVerifiedBusinessGmailSenderAlias))
    throw new Error("Gmail no longer has the verified info@dbcinemarentals.com send-as alias");
  return token.access_token;
}

export const send = internalAction({
  args: { mail: mailValidator, ownerReplyId: v.optional(v.id("email_messages")), returnStatement: v.optional(v.object({bookingId:v.id("bookings"),generation:v.number(),statementSnapshot:v.string()})) },
  handler: async (ctx, { mail, ownerReplyId, returnStatement }) => sendGmail(ctx, mail, { ...(ownerReplyId ? { ownerReplyId } : {}), ...(returnStatement ? { returnStatement } : {}) }),
});

export async function sendGmail(ctx: ActionCtx, mail: GmailMail, options?: { signInLinkId?: string; verificationDeliveryId?: string; verificationGeneration?: number; verificationSecretHash?: string; ownerReplyId?: import("./_generated/dataModel").Id<"email_messages">; returnStatement?: {bookingId:import("./_generated/dataModel").Id<"bookings">;generation:number;statementSnapshot:string} }) {
  if (process.env.GMAIL_OUTBOUND_ENABLED !== "true") return { status: "failed_before_dispatch" as const };
  if (mail.replyTo) {
    const configured = process.env.INBOUND_REPLY_ADDRESS?.trim().toLowerCase();
    const match = /^gaffer\+[a-f0-9]{24}@([^@\s]+\.[^@\s]+)$/i.exec(mail.replyTo);
    if (!configured || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(configured) || !match || match[1].toLowerCase() !== configured.slice(configured.lastIndexOf("@") + 1)) {
      return { status: "failed_before_dispatch" as const };
    }
  }
  const fingerprintKey = Buffer.from(process.env.GMAIL_DELIVERY_FINGERPRINT_KEY ?? "", "base64");
  if (fingerprintKey.length !== 32) return { status: "failed_before_dispatch" as const };
  const digest = (scope: string, value: string) => createHmac("sha256", fingerprintKey).update(scope).update("\0").update(value).digest("hex");
  if (!mail.deliveryKey.trim() || mail.deliveryKey.length > 512) throw new Error("A stable delivery key is required");
  const owner = randomBytes(32).toString("hex");
  const refs = internal as any;
  const payload = mail;
  const ownerReplyEvidence = options?.ownerReplyId ? {
    ownerReplyId: options.ownerReplyId,
    ownerReplyKey: mail.deliveryKey,
    ownerReplyContentDigest: await gmailReplyContentDigest(mail.text?.trim() || emailHtmlToText(mail.html)),
  } : {};
  let returnStatementEvidence: ReturnStatementGmailEvidence | undefined;
  if (options?.returnStatement) {
    const request = options.returnStatement, attachment = mail.attachments?.[0];
    if (mail.deliveryKey !== `return-statement:${request.bookingId}` || mail.cc?.length || mail.privacyClass || !mail.replyTo ||
        !mail.text || mail.attachments?.length !== 1 || !attachment || attachment.filename !== `DbCinema-return-${String(request.bookingId).slice(-8)}.pdf` ||
        attachment.content.length > 20_000_000 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(attachment.content)) return { status: "failed_before_dispatch" as const };
    const pdf = Buffer.from(attachment.content, "base64");
    if (pdf.length < 5 || pdf.length > 10_000_000 || pdf.subarray(0, 5).toString() !== "%PDF-") return { status: "failed_before_dispatch" as const };
    returnStatementEvidence = { ...request, recipientEmail: mail.to.trim().toLowerCase(), replyTo: mail.replyTo, replyDigest: createHash("sha256").update(mail.replyTo).digest("hex"),
      textDigest: await gmailReplyContentDigest(mail.text), pdfDigest: createHash("sha256").update(pdf).digest("hex"), pdfFilename: attachment.filename, pdfSize: pdf.length };
  }
  return await dispatchGmailOnce({
    keyDigest: digest("event", mail.deliveryKey),
    payloadDigest: digest("payload", JSON.stringify(payload)),
    owner,
    claim: (args) => ctx.runMutation(refs.gmailSendAttempts.claim, { ...args, ...ownerReplyEvidence, ...(returnStatementEvidence ? {returnStatement:returnStatementEvidence} : {}), ...(mail.privacyClass ? { privacyClass: mail.privacyClass } : {}), ...(options?.signInLinkId ? { signInLinkId: options.signInLinkId } : {}), ...(options?.verificationDeliveryId ? { verificationDeliveryId: options.verificationDeliveryId, verificationGeneration: options.verificationGeneration, verificationSecretHash: options.verificationSecretHash } : {}) }),
    beginDispatch: (args) => ctx.runMutation(refs.gmailSendAttempts.beginDispatch, args),
    failBeforeDispatch: (args) => ctx.runMutation(refs.gmailSendAttempts.failBeforeDispatch, args),
    finish: (args) => ctx.runMutation(refs.gmailSendAttempts.finish, args),
    prepare: async (messageId) => {
      try {
      const token = await getAccessToken(ctx);
      const transport = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "unix", disableFileAccess: true, disableUrlAccess: true });
      const rendered = await transport.sendMail({
        from: `DB Cinema Rentals <${BUSINESS_GMAIL_ADDRESS}>`,
        to: mail.to,
        ...(mail.cc?.length ? { cc: mail.cc } : {}),
        subject: mail.subject,
        html: payload.html,
        text: mail.text,
        replyTo: mail.replyTo ?? BUSINESS_GMAIL_ADDRESS,
        messageId,
        inReplyTo: mail.inReplyTo,
        references: mail.references,
        attachments: mail.attachments?.map((attachment) => ({
          filename: attachment.filename,
          content: attachment.content,
          encoding: "base64" as const,
          ...((attachment.contentType ?? (/\.pdf$/i.test(attachment.filename) ? "application/pdf" : undefined))
            ? { contentType: attachment.contentType ?? "application/pdf" }
            : {}),
        })),
      });
      const message = (rendered as { message?: Buffer | string }).message;
      if (!message) throw new Error("MIME rendering failed");
      return { token, raw: Buffer.from(message).toString("base64url") };
      } catch (error) {
        console.error("[gmail] message preparation failed before dispatch:", String((error as any)?.message ?? error).slice(0, 240));
        throw error;
      }
    },
    send: async ({ token, raw }) => {
      const response = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ raw, ...(mail.providerThreadId ? { threadId: mail.providerThreadId } : {}) }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) throw new Error("Gmail send outcome uncertain");
      const receipt = await response.json() as { id?: unknown; threadId?: unknown };
      if (typeof receipt.id !== "string" || !receipt.id.trim()) throw new Error("Gmail receipt missing");
      return { providerMessageId: receipt.id, ...(typeof receipt.threadId === "string" && receipt.threadId ? { providerThreadId: receipt.threadId } : {}) };
    },
  });
}

/** Server-to-server entry point; delivery still goes through the idempotent tracked sender. */
export const sendFromSite = action({
  args: { secret: v.string(), mail: mailValidator },
  handler: async (ctx: ActionCtx, args: { secret: string; mail: GmailMail }): Promise<Awaited<ReturnType<typeof sendGmail>>> => {
    const expected = process.env.INBOUND_EMAIL_SECRET ?? "";
    const provided = Buffer.from(args.secret);
    const configured = Buffer.from(expected);
    if (!expected || provided.length !== configured.length || !timingSafeEqual(provided, configured)) throw new Error("unauthorized");
    return await ctx.runAction(internal.gmailTransport.send, { mail: args.mail });
  },
});

export const status = internalAction({
  args: { messageId: v.string() },
  handler: async (ctx, { messageId }) => {
    const token = await getAccessToken(ctx);
    const response = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}?format=minimal`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
    if (response.status === 404) return { status: "not_found" };
    if (!response.ok) return { status: "unknown" };
    const value = await response.json() as { labelIds?: string[] };
    return { status: value.labelIds?.includes("SENT") ? "sent" : "unknown" };
  },
});

export const revoke = internalAction({
  args: {},
  handler: async (ctx) => {
    const connection = await ctx.runQuery(internal.gmailConnection.getForWorker, {});
    const encryptionKey = process.env.GMAIL_TOKEN_ENCRYPTION_KEY;
    if (!connection || !encryptionKey) return { revoked: false };
    const refreshToken = decryptGmailRefreshToken(connection.encryptedRefreshToken, encryptionKey);
    const response = await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: refreshToken }),
      signal: AbortSignal.timeout(15_000),
    });
    return { revoked: response.ok || response.status === 400 };
  },
});
