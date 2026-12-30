"use node";

import { createHash } from "node:crypto";
import { v } from "convex/values";
import { redactAccountBearerLinks } from "../shared/redactAccountBearerLinks";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { decryptGmailRefreshToken } from "../shared/gmailOAuth";
import { emailHtmlToText } from "../shared/emailHtmlToText";
import { gmailReplyContentDigest } from "../shared/gmailReplyContent";
import { BUSINESS_GMAIL_ADDRESS, isBusinessGmailAccountEmail } from "../shared/businessGmailAddress";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";

const parseMailAddresses: (value: string, options?: { flatten?: boolean }) => Array<{ address?: string }> = require("nodemailer/lib/addressparser");

type GmailHistory = {
  id?: string;
  messagesAdded?: Array<{ message?: { id?: string; threadId?: string } }>;
};
type GmailInboundQuarantineReason = "invalid_sender" | "missing_recipient" | "invalid_thread_headers" | "delivery_status_report";

async function refreshAccessToken(refreshToken: string) {
  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error("Gmail OAuth client is not configured");
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: "refresh_token" }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`Gmail access token refresh failed (${response.status})`);
  const body = await response.json() as { access_token?: unknown; token_type?: unknown };
  if (typeof body.access_token !== "string" || body.token_type !== "Bearer") throw new Error("Gmail access token response was invalid");
  return body.access_token;
}

export function gmailApiResourceUnavailableMessage(path: string) {
  const resource = path === "profile"
    ? "mailbox profile"
    : path.startsWith("messages?")
      ? "message list"
      : "mailbox data";
  return `Gmail API resource unavailable (404: ${resource}). Reconnect the business Gmail account and verify the info@ send-as alias.`;
}

async function gmailApi(token: string, path: string, options?: { missingMessageIsGone?: boolean; missingBodyAttachmentIsUnavailable?: boolean }) {
  const response = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) {
    // Gmail also returns 403 for quota exhaustion. Only classify documented
    // quota reasons, and never persist the provider's raw error body.
    if (response.status === 403) {
      const body = await response.json().catch(() => null) as {
        error?: { errors?: Array<{ reason?: string }>; status?: string };
      } | null;
      const reasons = body?.error?.errors;
      if (body?.error?.status === "RESOURCE_EXHAUSTED" ||
          Array.isArray(reasons) && reasons.some(entry =>
            ["rateLimitExceeded", "userRateLimitExceeded", "dailyLimitExceeded", "quotaExceeded"].includes(entry?.reason ?? ""))) {
        throw new Error("Gmail API quota exceeded (403). The inbox will retry automatically.");
      }
    }
    if (response.status === 404 && path.startsWith("history?")) throw new Error("History checkpoint expired; historical recovery is required.");
    if (response.status === 404 && options?.missingMessageIsGone && /^messages\/[^/?]+\?format=full$/.test(path)) return null;
    if (response.status === 404 && options?.missingBodyAttachmentIsUnavailable && /^messages\/[^/?]+\/attachments\/[^/?]+$/.test(path)) return null;
    if (response.status === 404) throw new Error(gmailApiResourceUnavailableMessage(path));
    throw new Error(`Gmail API request failed (${response.status})`);
  }
  return response.json() as Promise<any>;
}

function decodeBytes(bytes: Uint8Array, charset: string) {
  if (/^(?:windows-1252|cp1252|iso-8859-1|latin1|us-ascii)$/i.test(charset.trim())) {
    const special = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ";
    return Array.from(bytes, byte => byte >= 0x80 && byte <= 0x9f ? special[byte - 0x80] : String.fromCharCode(byte)).join("");
  }
  try { return new TextDecoder(charset).decode(bytes); }
  catch { return new TextDecoder("utf-8").decode(bytes); }
}

function decodeHeader(value: string) {
  return value.replace(/(\?=)\s+(?==\?)/g, "$1").replace(/=\?([^?]+)\?([bq])\?([^?]+)\?=/gi, (_whole, charset: string, encoding: string, data: string) => {
    try {
      const bytes = encoding.toLowerCase() === "b" ? Buffer.from(data, "base64") : Buffer.from(data.replace(/_/g, " ").replace(/=([0-9a-f]{2})/gi, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16))), "latin1");
      return decodeBytes(bytes, charset);
    } catch { return _whole; }
  });
}

function header(headers: Array<{ name?: string; value?: string }> | undefined, name: string) {
  return headers?.find((entry) => entry.name?.toLowerCase() === name.toLowerCase())?.value?.trim() ?? "";
}

function addresses(value: string) {
  return parseMailAddresses(value, { flatten: true })
    .map(entry => entry.address?.trim().toLowerCase() ?? "")
    .filter(entry => /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(entry));
}

function address(value: string) {
  return addresses(value)[0] ?? "";
}

function messageSender(headers: Array<{ name?: string; value?: string }> | undefined) {
  const from = (headers ?? []).filter(entry => entry.name?.toLowerCase() === "from");
  if (from.length !== 1) return "";
  const value = from[0].value?.trim() ?? "";
  return parseMailAddresses(value, { flatten: true }).length === 1 ? address(value) : "";
}

function displayName(value?: string) {
  if (!value) return undefined;
  const before = value.match(/^\s*"?([^"<]+?)"?\s*<[^>]+>/)?.[1]?.trim();
  return before ? decodeHeader(before) : undefined;
}

async function bodyParts(token: string, messageId: string, payload: any, output: { plain: string[]; html: string[]; incomplete: boolean; skipSentAttachments?: boolean; skippedAttachments?: boolean; counts?: { plain: number; html: number; parts: number } }) {
  const counts = output.counts ??= { plain: 0, html: 0, parts: 0 };
  if (++counts.parts > 256) { output.incomplete = true; return; }
  const disposition = header(payload?.headers, "content-disposition").toLowerCase();
  const mimeType = (payload?.mimeType ?? "").toLowerCase();
  const inlineImage = /^inline(?:\s*;|\s*$)/.test(disposition) && /^image\//.test(mimeType) && !!header(payload?.headers, "content-id");
  if (payload?.filename || /^attachment(?:\s*;|\s*$)/.test(disposition) || mimeType === "message/rfc822" || (mimeType && !mimeType.startsWith("multipart/") && mimeType !== "text/plain" && mimeType !== "text/html")) {
    if (!inlineImage) {
      // SENT replay may discard an already-confirmed provider receipt without
      // importing the attachment. Unknown messages still go to manual review.
      if (output.skipSentAttachments) output.skippedAttachments = true;
      else output.incomplete = true;
    }
    return;
  }
  const charset = header(payload?.headers, "content-type").match(/(?:^|;)\s*charset\s*=\s*(?:"([^"]+)"|([^;\s]+))/i);
  const decodeBody = (data: string) => decodeBytes(Buffer.from(data, "base64url"), charset?.[1] ?? charset?.[2] ?? "utf-8");
  if (mimeType === "text/plain" || mimeType === "text/html") {
    const kind = mimeType === "text/plain" ? "plain" : "html";
    let data = payload.body?.data;
    if (counts[kind] >= 100_000 && (data || payload.body?.attachmentId)) { output.incomplete = true; return; }
    if (!data && typeof payload.body?.attachmentId === "string") {
      if (typeof payload.body.size === "number" && payload.body.size > 512_000) output.incomplete = true;
      else {
        const attachment = await gmailApi(token, `messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(payload.body.attachmentId)}`, { missingBodyAttachmentIsUnavailable: true });
        if (!attachment) output.incomplete = true;
        else if (typeof attachment.data !== "string") throw new Error("Gmail message body was unavailable");
        else data = attachment.data;
      }
    }
    if (typeof data === "string") {
      if (data.length > 683_000) output.incomplete = true;
      else {
        const decoded = decodeBody(data);
        const remaining = 100_000 - counts[kind];
        if (decoded.length > remaining) output.incomplete = true;
        output[kind].push(decoded.slice(0, remaining));
        counts[kind] += Math.min(decoded.length, remaining);
      }
    }
  }
  for (const part of payload?.parts ?? []) {
    if (counts.parts >= 256) { output.incomplete = true; break; }
    await bodyParts(token, messageId, part, output);
  }
}

/** Hash only the single expected bounded PDF; never import its private contents. */
async function returnStatementPdfDigest(token: string, messageId: string, payload: any, expected: {filename:string;size:number}): Promise<string | null> {
  if (!Number.isSafeInteger(expected.size) || expected.size < 5 || expected.size > 10_000_000) return null;
  const pending = [payload], attachments: any[] = [];
  let visited = 0;
  while (pending.length) {
    const part = pending.pop();
    if (!part || ++visited > 256) return null;
    const mime = String(part.mimeType ?? "").toLowerCase();
    const disposition = header(part.headers, "content-disposition").toLowerCase();
    const inlineImage = /^inline(?:\s*;|\s*$)/.test(disposition) && /^image\//.test(mime) && !!header(part.headers, "content-id");
    if (!inlineImage && (part.filename || /^attachment(?:\s*;|\s*$)/.test(disposition) || mime === "message/rfc822" || (mime && !mime.startsWith("multipart/") && mime !== "text/plain" && mime !== "text/html"))) attachments.push(part);
    if (Array.isArray(part.parts)) pending.push(...part.parts);
  }
  if (attachments.length !== 1) return null;
  const part = attachments[0];
  if (part.filename !== expected.filename || String(part.mimeType ?? "").toLowerCase() !== "application/pdf" || part.body?.size !== expected.size) return null;
  let data = part.body?.data;
  if (!data && typeof part.body?.attachmentId === "string" && /^[A-Za-z0-9_-]{1,512}$/.test(part.body.attachmentId)) {
    const attachment = await gmailApi(token, `messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(part.body.attachmentId)}`, { missingBodyAttachmentIsUnavailable: true });
    data = attachment?.data;
  }
  if (typeof data !== "string" || data.length > Math.ceil(expected.size / 3) * 4 + 4 || !/^[A-Za-z0-9_-]+={0,2}$/.test(data)) return null;
  const pdf = Buffer.from(data, "base64url");
  if (pdf.length !== expected.size || pdf.subarray(0,5).toString() !== "%PDF-") return null;
  return createHash("sha256").update(pdf).digest("hex");
}

async function loadNextHistoryPage(token: string, startHistoryId: string, pageToken?: string) {
  const params = new URLSearchParams({ startHistoryId, historyTypes: "messageAdded", maxResults: "100" });
  if (pageToken) params.set("pageToken", pageToken);
  const result = await gmailApi(token, `history?${params}`) as { history?: GmailHistory[]; historyId?: string; nextPageToken?: string };
  const ids = [...new Set((result.history ?? []).flatMap((entry) => (entry.messagesAdded ?? []).map((added) => added.message?.id).filter((id): id is string => !!id)))];
  return { ids, pageToken: result.nextPageToken, targetHistoryId: result.historyId ?? startHistoryId };
}

async function processMessage(token: string, messageId: string, generation: number, stageSent: (messageId: string, historical: boolean) => Promise<void>, recordMissing: (messageId: string, historical: boolean) => Promise<void>, quarantine: (messageId: string, historical: boolean, reason: GmailInboundQuarantineReason, threadId?: string) => Promise<void>, historical = false) {
  const message = await gmailApi(token, `messages/${encodeURIComponent(messageId)}?format=full`, { missingMessageIsGone: true }) as any;
  if (!message) {
    await recordMissing(messageId, historical);
    return;
  }
  if (message.id !== messageId) throw new Error("Gmail returned an unexpected message ID");
  if (!Array.isArray(message.labelIds)) throw new Error("Gmail message labels are unavailable");
  if (message.labelIds.includes("SENT")) {
    await stageSent(messageId, historical);
    return;
  }
  if (message.labelIds.some((label: unknown) => label === "DRAFT" || label === "SPAM" || label === "TRASH")) return;
  const headers = message.payload?.headers as Array<{ name?: string; value?: string }> | undefined;
  if (!message.labelIds.includes("INBOX")) {
    // Gmail filters can archive a new customer message before the history
    // worker fetches it. Only import archived messages addressed to this
    // business mailbox or a valid Gaffer reply address on its configured domain.
    const destinations = (headers ?? []).filter(entry => /^(delivered-to|to|cc|x-original-to|envelope-to)$/i.test(entry.name ?? ""))
      .flatMap(entry => addresses(entry.value ?? ""));
    const replyDomain = process.env.INBOUND_REPLY_ADDRESS?.trim().toLowerCase().split("@")[1];
    if (!destinations.some(destination => isBusinessGmailAccountEmail(destination) ||
      (!!replyDomain && /^[^@\s]+@[^@\s]+$/.test(process.env.INBOUND_REPLY_ADDRESS?.trim() ?? "") &&
        new RegExp(`^gaffer\\+[a-f0-9]{24}@`).test(destination) && destination.split("@")[1] === replyDomain))) return;
  }
  const autoSubmitted = header(headers, "auto-submitted").toLowerCase();
  const precedence = header(headers, "precedence").toLowerCase();
  const contentType = header(headers, "content-type");
  const isDeliveryReport = String(message.payload?.mimeType ?? "").toLowerCase() === "multipart/report" &&
    (/;\s*report-type\s*=\s*"?(?:global-)?delivery-status(?:"|\s|;|$)/i.test(contentType) ||
      Array.isArray(message.payload.parts) && message.payload.parts.slice(0, 256).some((part: { mimeType?: string } | null) =>
        /^message\/(?:global-)?delivery-status$/i.test(part?.mimeType ?? "")));
  if (isDeliveryReport) {
    // Keep reports in the mailbox. Their MIME content is not verified evidence
    // about the recipient or a particular sent message.
    await quarantine(messageId, historical, "delivery_status_report", typeof message.threadId === "string" ? message.threadId : undefined);
    return;
  }
  if ((autoSubmitted && autoSubmitted !== "no") || /^(bulk|list|junk)$/.test(precedence)) return;

  const rawFrom = header(headers, "from");
  const from = messageSender(headers);
  const recipient = address(header(headers, "delivered-to")) || address(header(headers, "to"));
  if (!from || !recipient) {
    await quarantine(messageId, historical, !from ? "invalid_sender" : "missing_recipient", typeof message.threadId === "string" ? message.threadId : undefined);
    return;
  }
  const recipients = (headers ?? []).filter(entry => /^(delivered-to|to|cc|x-original-to|envelope-to)$/i.test(entry.name ?? ""))
    .map(entry => entry.value?.slice(0, 4097)).filter((value): value is string => !!value).slice(0, 31);
  const inReplyTo = header(headers, "in-reply-to") || undefined;
  const references = (header(headers, "references").match(/<[^>]+>|[^\s,]+/g) ?? []).slice(-20);
  const messageIdHeader = header(headers, "message-id") || undefined;
  const invalidHeader = [inReplyTo, messageIdHeader, ...references].some(value => value && (value.length > 512 || /[\r\n]/.test(value)));
  if (invalidHeader || (message.threadId !== undefined && (typeof message.threadId !== "string" || !/^[A-Za-z0-9_-]{1,255}$/.test(message.threadId)))) {
    await quarantine(messageId, historical, "invalid_thread_headers", typeof message.threadId === "string" ? message.threadId : undefined);
    return;
  }
  const textParts = { plain: [] as string[], html: [] as string[], incomplete: false };
  await bodyParts(token, messageId, message.payload, textParts);
  const readableText = textParts.plain.join("\n\n").trim() || emailHtmlToText(textParts.html.join("\n"));
  const safeText = redactAccountBearerLinks(readableText);
  const incomplete = textParts.incomplete || readableText.length > 100_000 || safeText.length > 100_000;
  const text = safeText
    ? `${safeText.slice(0, 100_000)}${incomplete ? "\n\n[Message incomplete. Open Gmail to read the full message and any attachments.]" : ""}`
    : "No readable message text was available. Open Gmail to check the full message and any attachments.";
  const subject = redactAccountBearerLinks(decodeHeader(header(headers, "subject")).replace(/[\r\n\t]+/g, " ").trim().slice(0, 500) || "Customer rental enquiry");
  const name = displayName(rawFrom);
  const providerReceivedAt = Number(message.internalDate);
  const inboundSecret = process.env.INBOUND_EMAIL_SECRET;
  const appUrl = process.env.APP_URL;
  if (!inboundSecret || !appUrl) throw new Error("Gmail inbound worker is not configured");
  const response = await fetch(new URL("/api/email/inbound", appUrl), {
    method: "POST",
    headers: { authorization: `Bearer ${inboundSecret}`, "content-type": "application/json" },
    body: JSON.stringify({
      source: "gmail",
      gmailLease: { generation, historical },
      message: {
        providerId: `gmail:${message.id}`,
        ...(Number.isSafeInteger(providerReceivedAt) && providerReceivedAt > 0 ? { providerReceivedAt } : {}),
        providerThreadId: message.threadId,
        messageId: messageIdHeader,
        inReplyTo,
        references,
        from,
        name,
        to: recipient,
        recipients,
        subject,
        text,
        ...(historical || !readableText || incomplete ? { noAutoReply: true } : {}),
      },
    }),
    signal: AbortSignal.timeout(190_000),
  });
  if (!response.ok) throw new Error(`Gaffer did not complete Gmail message ${messageId} (${response.status})`);
}

export const sync = internalAction({
  args: {},
  handler: async (ctx): Promise<{ synced: number; busy?: boolean }> => {
    if (!backgroundJobsEnabled()) return { synced: 0, busy: true };
    if (process.env.GMAIL_INBOUND_ENABLED !== "true") return { synced: 0, busy: true };
    const claim = await ctx.runMutation((internal as any).gmailConnection.claimSync, {});
    if (!claim) return { synced: 0, busy: true };
    const mutate = async (ref: any, args: Record<string, unknown>) => {
      if (!await ctx.runMutation(ref, { ...args, generation: claim.generation })) throw new Error("Gmail sync lease lost");
    };
    const stageSent = async (messageId: string, historical: boolean) => mutate((internal as any).gmailConnection.stageSentMessage, { messageId, historical });
    const recordMissing = async (messageId: string, historical: boolean) => mutate((internal as any).gmailConnection.recordMissingGmailMessage, { messageId, historical });
    const quarantine = async (messageId: string, historical: boolean, reason: GmailInboundQuarantineReason, threadId?: string) => mutate((internal as any).gmailConnection.quarantineInboundMessage, { messageId, historical, reason, ...(threadId ? { threadId } : {}) });
    let processed = 0;
    try {
      const connection = await ctx.runQuery((internal as any).gmailConnection.getForWorker, {});
      const encryptionKey = process.env.GMAIL_TOKEN_ENCRYPTION_KEY;
      if (!connection || !encryptionKey) throw new Error("Gmail connection is unavailable");
      const token = await refreshAccessToken(decryptGmailRefreshToken(connection.encryptedRefreshToken, encryptionKey));
      if (process.env.GMAIL_SENT_RECONCILIATION_ENABLED === "true") {
        const staged = await ctx.runQuery((internal as any).gmailConnection.nextStagedSent, { generation: claim.generation });
        if (staged) {
          const message = await gmailApi(token, `messages/${encodeURIComponent(staged.messageId)}?format=full`, { missingMessageIsGone: true });
          if (message && (message.id !== staged.messageId || !Array.isArray(message.labelIds) || !message.labelIds.includes("SENT") || message.labelIds.includes("TRASH") || message.labelIds.includes("SPAM"))) {
            await ctx.runMutation((internal as any).gmailConnection.quarantineStagedSent, { generation: claim.generation, messageId: staged.messageId });
          } else {
            const headers = message?.payload?.headers as Array<{ name?: string; value?: string }> | undefined;
            const content = { plain: [] as string[], html: [] as string[], incomplete: false, skipSentAttachments: true, skippedAttachments: false };
            await bodyParts(token, staged.messageId, message?.payload, content);
            const recipientHeaders = (headers ?? []).filter(entry => /^(to|cc|bcc)$/i.test(entry.name ?? ""));
            const recipients = recipientHeaders.flatMap(entry => addresses(entry.value ?? ""));
            const references = [...(header(headers, "references").match(/<[^>]+>/g) ?? []), ...(header(headers, "in-reply-to").match(/<[^>]+>/g) ?? [])].slice(-20);
            const rfcId = header(headers, "message-id");
            const text = content.incomplete ? "" : content.plain.join("\n\n").trim() || emailHtmlToText(content.html.join("\n"));
            const attemptKey = rfcId.match(/^<rental-([a-f0-9]{64})@dbcinemarentals\.com>$/i)?.[1]?.toLowerCase();
            const candidate = content.skippedAttachments && attemptKey ? await ctx.runQuery((internal as any).gmailSendAttempts.returnStatementEvidenceCandidate, {keyDigest:attemptKey,mailbox:connection.email,generation:claim.generation,gmailId:staged.messageId}) : null;
            const pdfDigest = candidate && recipients.length === 1 && recipients[0].trim().toLowerCase() === candidate.recipient &&
              messageSender(headers).trim().toLowerCase() === BUSINESS_GMAIL_ADDRESS
              ? await returnStatementPdfDigest(token,staged.messageId,message?.payload,candidate) : null;
            await ctx.runMutation((internal as any).emailInbox.reconcileGmailSent, {
              generation: claim.generation, mailbox: connection.email, gmailId: staged.messageId,
              rfcId, sender: messageSender(headers), recipients,
              subject: redactAccountBearerLinks(decodeHeader(header(headers, "subject")).slice(0, 500)), text: redactAccountBearerLinks(text),
              at: Number(message?.internalDate) || staged.stagedAt, references,
              ...(content.skippedAttachments ? { skippedAttachments: true } : {}),
              ...(pdfDigest ? {returnStatementPdfDigest:pdfDigest} : {}),
              ...(text && /^<rental-[a-f0-9]{64}@dbcinemarentals\.com>$/i.test(rfcId) ? { contentDigest: await gmailReplyContentDigest(text) } : {}),
              ...(typeof message?.threadId === "string" ? { providerThreadId: message.threadId } : {}),
            });
          }
        }
      }
      if (claim.sentDeferredStart && !claim.sentReplayGap && process.env.GMAIL_SENT_RECONCILIATION_ENABLED === "true") {
        const start = claim.sentDeferredStart;
        try {
        let pending: string[] = claim.sentReplayPendingIds ?? [];
        let loaded = Boolean(claim.sentReplayLoaded);
        let nextPage = claim.sentReplayPageToken;
        if (!loaded) {
          let page: Awaited<ReturnType<typeof loadNextHistoryPage>>;
          try { page = await loadNextHistoryPage(token, start, nextPage); }
          catch (error) {
            const reason = String((error as any)?.message ?? error);
            if (reason.startsWith("History checkpoint expired")) throw new Error(`Gmail SENT replay gap: ${reason}`);
            throw error;
          }
          if (nextPage && page.pageToken === nextPage) throw new Error("Gmail SENT replay gap: history pagination did not advance");
          pending = page.ids;
          nextPage = page.pageToken;
          await mutate((internal as any).gmailConnection.saveSentReplayPage, { start, pageToken: nextPage, pendingIds: pending });
          loaded = true;
        }
        if (pending.length) {
          const messageId = pending[0];
          if (!/^[A-Za-z0-9_-]{1,255}$/.test(messageId)) throw new Error("Gmail SENT replay gap: invalid message ID");
          const message = await gmailApi(token, `messages/${encodeURIComponent(messageId)}?format=full`, { missingMessageIsGone: true });
          if (!message || message.id !== messageId || !Array.isArray(message.labelIds)) throw new Error(`Gmail SENT replay gap: message ${messageId} unavailable or invalid`);
          const classification = !message.labelIds.includes("SENT") ? "other" : message.labelIds.includes("TRASH") || message.labelIds.includes("SPAM") ? "quarantine" : "sent";
          await mutate((internal as any).gmailConnection.acknowledgeSentReplay, { start, messageId, classification });
          pending = pending.slice(1);
        }
        if (!pending.length) await mutate((internal as any).gmailConnection.finishSentReplayPage, { start });
        await mutate((internal as any).gmailConnection.finishSync, { keepPage: true });
        return { synced: 0 };
        } catch (error) {
          const reason = String((error as any)?.message ?? error);
          if (!reason.startsWith("Gmail SENT replay gap:")) throw error;
          await mutate((internal as any).gmailConnection.parkSentReplay, { start, reason });
        }
      }
      if (claim.backfillRequired && process.env.GMAIL_HISTORY_RECOVERY_ENABLED !== "true")
        throw new Error("Gmail history recovery is not configured. Enable the inbox history recovery worker before syncing.");
      if (claim.backfillRequired && process.env.GMAIL_HISTORY_RECOVERY_ENABLED === "true") {
        let historyId = claim.backfillHistoryId;
        let pageToken = claim.backfillPageToken;
        let pending = claim.backfillPendingMessageIds ?? [];
        if (!historyId) {
          const profile = await gmailApi(token, "profile") as { historyId?: unknown };
          if (typeof profile.historyId !== "string" || !/^\d{1,30}$/.test(profile.historyId)) throw new Error("Gmail profile history checkpoint is unavailable");
          historyId = profile.historyId;
        } else if (!pending.length && !pageToken) {
          await mutate((internal as any).gmailConnection.finishBackfill, { historyId });
          return { synced: 0 };
        }
        if (!pending.length) {
          const params = new URLSearchParams({ maxResults: "100" });
          if (pageToken) params.set("pageToken", pageToken);
          const page = await gmailApi(token, `messages?${params}`) as { messages?: Array<{ id?: string }>; nextPageToken?: string };
          if (pageToken && page.nextPageToken === pageToken) throw new Error("Gmail backfill pagination did not advance");
          pending = [...new Set((page.messages ?? []).map((entry) => entry.id).filter((id): id is string => typeof id === "string" && /^[A-Za-z0-9_-]{1,255}$/.test(id)))];
          pageToken = page.nextPageToken;
          await mutate((internal as any).gmailConnection.saveBackfill, { historyId, pageToken, pendingMessageIds: pending });
        }
        if (pending.length) {
          await processMessage(token, pending[0], claim.generation, stageSent, recordMissing, quarantine, true);
          pending = pending.slice(1);
          await mutate((internal as any).gmailConnection.saveBackfill, { historyId, pageToken, pendingMessageIds: pending });
          processed++;
        }
        if (!pending.length && !pageToken) await mutate((internal as any).gmailConnection.finishBackfill, { historyId });
        else await mutate((internal as any).gmailConnection.finishSync, { keepPage: true });
        return { synced: processed };
      }
      let startHistoryId = claim.syncStartHistoryId ?? claim.historyId;
      let pageToken = claim.syncPageToken;
      let pending = claim.syncPendingMessageIds ?? [];
      let targetHistoryId = claim.syncTargetHistoryId;
      let pages = 0;

      while (processed < 1) {
        if (!pending.length && targetHistoryId && !pageToken) {
          await mutate((internal as any).gmailConnection.finishSync, { historyId: targetHistoryId });
          return { synced: processed };
        }
        if (!pending.length) {
          const page = await loadNextHistoryPage(token, startHistoryId, pageToken);
          if (pageToken && page.pageToken === pageToken) throw new Error("Gmail history pagination did not advance");
          pages++;
          pending = page.ids;
          pageToken = page.pageToken;
          targetHistoryId = page.targetHistoryId;
          await mutate((internal as any).gmailConnection.saveSyncBatch, {
            startHistoryId,
            pageToken,
            pendingMessageIds: pending,
            targetHistoryId,
          });
          if (!pending.length && !pageToken) {
            await mutate((internal as any).gmailConnection.finishSync, { historyId: targetHistoryId });
            return { synced: processed };
          }
          if (!pending.length && pages >= 10) break;
          if (!pending.length) continue;
        }
        const messageId = pending[0];
        await processMessage(token, messageId, claim.generation, stageSent, recordMissing, quarantine);
        await mutate((internal as any).gmailConnection.acknowledgeSyncMessage, { messageId });
        pending = pending.slice(1);
        processed++;
      }
      if (!pending.length && !pageToken && targetHistoryId) {
        await mutate((internal as any).gmailConnection.finishSync, { historyId: targetHistoryId });
      } else {
        await mutate((internal as any).gmailConnection.finishSync, { keepPage: true });
      }
      return { synced: processed };
    } catch (error) {
      const message = String((error as any)?.message ?? error);
      console.error("[gmail sync] failed:", message);
      await ctx.runMutation((internal as any).gmailConnection.finishSync, { generation: claim.generation, error: message });
      throw error;
    }
  },
});
