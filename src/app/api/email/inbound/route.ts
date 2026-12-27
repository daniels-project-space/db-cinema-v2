import { generalConversationSubject } from "../../../../../shared/unifiedConversation";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { ConvexHttpClient } from "convex/browser";
import { api } from "@cvx/_generated/api";
import { handleChat } from "@/lib/gaffer";
import { CONTACT_EMAIL } from "@/lib/site";
import { emailCardOptions, emailAlternativeConsent, emailQuoteCustomerContext, ensureEmailRentalConversationLink, formatGafferEmailReply, hasSpecificModelQuoteMismatch, inboundReplyRoute, isGmailForwardingConfirmation, isHumanHandoffRequested, newTextOnly, plainBody, recipientCandidates, senderFrom } from "@/lib/inboundEmail";
import { minimumRentalBasketLines } from "../../../../../shared/gafferEmailQuote";
import type { ResendDeliveryStatus } from "../../../../../shared/emailDeliveryStatus";
import { redactAccountBearerLinks } from "../../../../../shared/redactAccountBearerLinks";
import { emailHtmlToText } from "../../../../../shared/emailHtmlToText";
import { accountAccessDestination } from "../../../../../shared/accountAccess";
import { NO_HOURS_USED } from "../../../../../shared/gafferHours";
import { accountFunnelUrl, basketQuoteUrl, parseBasketQuoteUrl, undatedBasketLines } from "../../../../../shared/basketLinks";

export const runtime = "nodejs";
export const maxDuration = 180;
export const dynamic = "force-dynamic";

const OWNER_EMAIL = CONTACT_EMAIL;
const GMAIL_AUTO_REPLY_TEXT_LIMIT = 4_000;
const GMAIL_INBOX_TEXT_LIMIT = 12_000;

function verifyResendSignature(req: NextRequest, raw: string): boolean {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  const id = req.headers.get("svix-id");
  const timestamp = req.headers.get("svix-timestamp");
  const signature = req.headers.get("svix-signature");
  if (!secret || !id || !timestamp || !signature) return false;
  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds) || Math.abs(Date.now() / 1000 - seconds) > 300) return false;
  try {
    const encodedSecret = secret.startsWith("whsec_") ? secret.slice(6) : secret;
    const key = Buffer.from(encodedSecret, "base64");
    const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${raw}`).digest();
    return signature.split(/\s+/).some((part) => {
      const [version, value] = part.split(",", 2);
      if (version !== "v1" || !value) return false;
      const received = Buffer.from(value, "base64");
      return received.length === expected.length && timingSafeEqual(received, expected);
    });
  } catch {
    return false;
  }
}

function headerValue(headers: any, key: string): string {
  if (!headers) return "";
  if (Array.isArray(headers)) {
    const match = headers.find((entry) => String(entry?.name ?? "").toLowerCase() === key.toLowerCase());
    return typeof match?.value === "string" ? match.value : "";
  }
  const value = headers[key] ?? headers[key.toLowerCase()] ?? headers[key.toUpperCase()];
  return Array.isArray(value) ? value.join(" ") : typeof value === "string" ? value : "";
}

function nameFrom(rawFrom: unknown): string | undefined {
  if (typeof rawFrom !== "string") return undefined;
  const match = rawFrom.match(/^\s*([^<]+?)\s*<[^>]+>\s*$/);
  return match?.[1]?.replace(/^"|"$/g, "").trim() || undefined;
}

function addressList(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(addressList);
  if (typeof value !== "string") return [];
  return value.split(/[;,]/).map((part) => {
    const match = part.match(/<([^>]+)>/);
    return (match?.[1] ?? part).trim().toLowerCase();
  }).filter((part) => part.includes("@"));
}

function inboundRecipient(value: unknown): string {
  const received = addressList(value)[0];
  if (received) return received;
  const configured = process.env.INBOUND_REPLY_ADDRESS?.trim().toLowerCase();
  return configured && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(configured) ? configured : OWNER_EMAIL;
}

function referencesFrom(headers: any, field: string): string[] {
  return headerValue(headers, field).match(/<[^>]+>|[^\s,]+/g)?.filter(Boolean).slice(-20) ?? [];
}

type PriorEmailMessage = { providerId: string; subject: string; text: string; at: number };
type InboundEmail = {
  gmailLease?: { generation: number; historical: boolean };
  providerReceivedAt?: number;
  providerId: string;
  providerThreadId?: string;
  messageId?: string;
  inReplyTo?: string;
  references: string[];
  from: string;
  name?: string;
  to: string;
  subject: string;
  text: string;
  noAutoReply?: boolean;
  replyThreadId?: any;
  replyCapabilityKey?: string;
  quarantineReason?: string;
  priorMessage?: PriorEmailMessage;
};

async function processGafferInboundEmail(message: InboundEmail) {
  const secret = process.env.INBOUND_EMAIL_SECRET;
  const url = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!secret || !url) return NextResponse.json({ error: "Inbound email storage is not configured." }, { status: 503 });
  if (!message.from || !message.text) return NextResponse.json({ ok: true, ignored: !message.from ? "no sender" : "empty body" });
  if (message.from === OWNER_EMAIL.toLowerCase() && !message.providerId.startsWith("contact-form:")) {
    return NextResponse.json({ ok: true, ignored: "self mail" });
  }
  const safeSubject = redactAccountBearerLinks(message.subject);
  const safeText = redactAccountBearerLinks(message.text);
  const forwardingConfirmation = isGmailForwardingConfirmation(message.from, safeSubject);

  const client = new ConvexHttpClient(url);
  let stored: any = null;
  let explicitlyRequestedHuman = false;
  try {
    let replyThreadId: any;
    let replyCapabilityKey: string | undefined;
    let quarantineReason = message.quarantineReason;
    let legacyPriorMessage = message.priorMessage;
    const candidateReplyKey = message.replyCapabilityKey?.trim().toLowerCase();
    if (candidateReplyKey && /^[a-f0-9]{24}$/.test(candidateReplyKey)) {
      const resolved: any = await client.mutation(api.emailInbox.resolveReplyKey, {
        secret,
        replyKey: candidateReplyKey,
        email: message.from,
      });
      if (resolved?.ok && (!message.replyThreadId || resolved.threadId === message.replyThreadId)) {
        replyThreadId = resolved.threadId;
        replyCapabilityKey = candidateReplyKey;
      } else if (!resolved?.conflict && !message.replyThreadId) {
        const followUp: any = await client.mutation(api.followUp.resolveInbound, { secret, replyKey: candidateReplyKey, email: message.from });
        if (followUp?.ok) legacyPriorMessage = { providerId: `gaffer-follow-up:${candidateReplyKey}`, subject: followUp.original.subject, text: followUp.original.body, at: followUp.original.at };
        else quarantineReason = "Reply address could not be safely matched";
      } else {
        quarantineReason = "Reply address could not be safely matched";
      }
    }
    stored = await client.mutation(api.emailInbox.ingest, {
      secret,
      ...(message.gmailLease ? { gmailLease: message.gmailLease } : {}),
      providerId: message.providerId,
      ...(message.providerReceivedAt !== undefined ? { providerReceivedAt: message.providerReceivedAt } : {}),
      ...(message.noAutoReply || forwardingConfirmation ? { noAutoReply: true } : {}),
      ...(message.providerThreadId ? { providerThreadId: message.providerThreadId } : {}),
      references: message.references,
      from: message.from,
      to: message.to,
      subject: safeSubject,
      text: safeText,
      ...(message.messageId ? { messageId: message.messageId } : {}),
      ...(message.inReplyTo ? { inReplyTo: message.inReplyTo } : {}),
      ...(replyThreadId && replyCapabilityKey ? { replyThreadId, replyCapabilityKey } : {}),
      ...(quarantineReason ? { quarantineReason } : {}),
      ...(legacyPriorMessage ? { priorMessage: { ...legacyPriorMessage, subject: redactAccountBearerLinks(legacyPriorMessage.subject), text: redactAccountBearerLinks(legacyPriorMessage.text) }, disableHeaderThreading: true } : {}),
    });
    if (message.noAutoReply || forwardingConfirmation || stored.quarantined) {
      return NextResponse.json({ ok: true, stored: true, requiresAdminAction: true });
    }
    explicitlyRequestedHuman = isHumanHandoffRequested(safeSubject, safeText);
    const claim: any = await client.mutation(api.emailInbox.claimInbound, {
      secret,
      inboundId: stored.inboundId,
      humanRequested: explicitlyRequestedHuman,
      ...(message.gmailLease ? { gmailLease: message.gmailLease } : {}),
    });
    if (claim.state === "done") return NextResponse.json({ ok: true, duplicate: true });
    if (claim.state === "superseded") return NextResponse.json({ ok: true, superseded: true });
    if (claim.state === "human_waiting") return NextResponse.json({ ok: true, humanRequested: true });
    // A 2xx acknowledges the provider event permanently. Keep it retryable
    // while another delivery owns the lease so a crashed worker cannot strand
    // this message in `processing` forever.
    if (claim.state === "busy") {
      return NextResponse.json(
        { error: "Email is still processing; retry this delivery." },
        { status: 503, headers: { "Retry-After": "120" } },
      );
    }

    const addition = claim.equipmentAddition;
    const assistant: Awaited<ReturnType<typeof handleChat>> = addition ? {
      reply: [
        addition.bookingId
          ? addition.reviewAvailable
            ? "I’ve got your equipment request in your rental conversation. The team can check stock and send the price there for you to review."
            : "Your rental can’t accept changes automatically right now. Open its chat to follow the request with the team."
          : "Open your rental chat and tell us what gear you want to add. The team can check the right booking and send a price there.",
        `[Open rental chat](https://dbcinemarentals.com${accountAccessDestination(addition.bookingId ?? undefined, "chat")})`,
      ].join("\n\n"),
      cards: [], suggestions: [], booking: null, resolvedInquiry: false, hoursEvidence: NO_HOURS_USED,
    } : await handleChat(
      { messages: claim.history, channel: "email", emailSubject: safeSubject },
      // claim.customerMemory is resolved by claimInbound only for a verified account-owned thread.
      claim.customerMemory ? { ...(claim.rentalContext ?? {}), customerMemory: claim.customerMemory } : claim.rentalContext ?? null,
    );
    if (!assistant?.reply?.trim() || assistant.reply.includes("The assistant isn't configured yet.")) {
      throw new Error("Gaffer could not produce an email reply");
    }
    const quote = assistant.enquiry;
    const customerEmailText = addition ? "" : emailQuoteCustomerContext(safeSubject, claim.history ?? [], safeText);
    const alternativeConsent = emailAlternativeConsent(safeSubject, claim.history ?? [], assistant.enquiry);
    const alternativesAllowed = alternativeConsent.allowed;
    const mismatchedQuote = hasSpecificModelQuoteMismatch(customerEmailText, assistant.enquiry, alternativesAllowed, alternativeConsent.history);
    const humanRequested = explicitlyRequestedHuman || assistant.humanRequested === true || mismatchedQuote;
    const exactTimes = !!quote?.timed && !quote.pickupTimeWindow && !quote.returnTimeWindow && !quote.availabilityWindow?.suggested;
    const completeQuoteResolved = Boolean(quote && exactTimes && quote.start && quote.end && quote.complete && quote.stockVerified &&
      !quote.requests.some(request => request.lines.some(line => line.alternative)));
    const resolvedInquiry = !humanRequested && (assistant.resolvedInquiry === true || completeQuoteResolved);
    if (humanRequested) {
      await client.mutation(api.emailInbox.markHumanRequested, { secret, inboundId: stored.inboundId, ...(message.gmailLease ? { gmailLease: message.gmailLease } : {}) });
    }
    let preparedBasketUrl: string | undefined;
    const proposedLines = quote ? minimumRentalBasketLines(quote) : null;
    const dateOnlyChecked = !!quote && !quote.timed && !quote.estimated && quote.availabilityWindow?.suggested === true;
    if (!mismatchedQuote && quote && (quote.timed || dateOnlyChecked) && quote.start && quote.end && ((quote.complete && quote.stockVerified) || proposedLines)) {
      const lines = proposedLines ?? quote.requests.flatMap(request => request.lines.flatMap(line =>
        Array.from({ length: Math.min(100, line.quantity) }, () => ({ listingId: line.listingId, start: Date.parse(quote.start + "T00:00:00Z"), end: Date.parse(quote.end + "T00:00:00Z"), pickupTime: quote.pickupTime, returnTime: quote.returnTime }))));
      if (lines.length && lines.length <= 100) {
        const shareKey = createHmac("sha256", secret).update(`email-cart:${stored.inboundId}`).digest("base64url");
        const prepared = await client.mutation(api.emailInbox.prepareQuotedCart, {
          secret, inboundId: stored.inboundId, shareKey,
          lines: lines.map(({ listingId, start, end, pickupTime, returnTime }) =>
            ({ listingId: listingId as any, start, end, ...(exactTimes ? { pickupTime, returnTime } : {}) })),
          ...(message.gmailLease ? { gmailLease: message.gmailLease } : {}),
        });
        if (prepared?.ok) preparedBasketUrl = basketQuoteUrl(shareKey);
      }
    } else if (!addition && !quote && !mismatchedQuote) {
      // Undated basket: the gear this email recommends, ready for the renter to pick dates in /cart.
      const lines = undatedBasketLines(emailCardOptions(assistant.cards));
      if (lines.length) {
        const shareKey = createHmac("sha256", secret).update(`email-cart:${stored.inboundId}`).digest("base64url");
        const prepared = await client.mutation(api.emailInbox.prepareQuotedCart, {
          secret, inboundId: stored.inboundId, shareKey,
          lines: lines.map(({ listingId, qty }) => ({ listingId: listingId as any, ...(qty ? { qty } : {}) })),
          ...(message.gmailLease ? { gmailLease: message.gmailLease } : {}),
        });
        if (prepared?.ok) preparedBasketUrl = basketQuoteUrl(shareKey);
      }
    }
    // Signed-in renters live in web chat already have an account open; everyone else gets a funnel that keeps this basket.
    const basketShareKey = parseBasketQuoteUrl(preparedBasketUrl);
    const funnelUrl = basketShareKey && !claim.chatActive ? accountFunnelUrl(basketShareKey, stored.accountId ? "signin" : "signup") : undefined;
    const firstReply = !(claim.history ?? []).some((turn: { role: string }) => turn.role === "assistant");
    const formattedReply = formatGafferEmailReply(assistant.reply, assistant.cards, assistant.enquiry, preparedBasketUrl, assistant.additionalAnswer, message.name, customerEmailText, alternativesAllowed, alternativeConsent.history, firstReply, funnelUrl);
    const trustedBookingId = claim.rentalContext?.booking?._id ? String(claim.rentalContext.booking._id) : undefined;
    const replyText = ensureEmailRentalConversationLink(formattedReply, trustedBookingId);
    const delivered: any = await client.action(api.emailInbox.sendAssistantReply, {
      secret,
      threadId: stored.threadId,
      inboundId: stored.inboundId,
      text: replyText,
      ...(assistant.hoursEvidence ? { hoursEvidence: assistant.hoursEvidence } : {}),
      humanRequested,
      resolvedInquiry,
      ...(message.gmailLease ? { gmailLease: message.gmailLease } : {}),
    });
    if (delivered?.superseded) return NextResponse.json({ ok: true, superseded: true });
    if (!delivered?.ok) {
      return NextResponse.json(
        { error: "Email reply is not complete; retry this delivery." },
        { status: 503, headers: { "Retry-After": "120" } },
      );
    }
    return NextResponse.json({ ok: true, replied: true, humanRequested, resolvedInquiry, linkedProfile: !!stored.accountId });
  } catch (error) {
    if (stored?.inboundId) {
      // failInbound raises the actionable failure alert while leaving the
      // message eligible for a retry. Marking a human request here would put
      // the whole thread in handoff and prevent the next automatic attempt.
      try {
        await client.mutation(api.emailInbox.failInbound, {
          secret,
          inboundId: stored.inboundId,
          error: String((error as any)?.message ?? error),
          ...(message.gmailLease ? { gmailLease: message.gmailLease } : {}),
        });
      } catch { /* the provider retries if this request returns 5xx */ }
    }
    console.error("[email/inbound] failed to process customer email", String((error as any)?.message ?? error));
    return NextResponse.json({ error: "email processing failed" }, { status: 500 });
  }
}

async function processResendEmail(req: NextRequest, raw: string) {
  if (!process.env.INBOUND_EMAIL_SECRET || !process.env.NEXT_PUBLIC_CONVEX_URL) {
    return NextResponse.json({ error: "Inbound email storage is not configured." }, { status: 503 });
  }
  if (!verifyResendSignature(req, raw)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let event: any;
  try { event = JSON.parse(raw); } catch { return NextResponse.json({ error: "bad payload" }, { status: 400 }); }
  const eventName = String(event?.type ?? "");
  const deliveryStatusByEvent: Record<string, ResendDeliveryStatus | "sent"> = {
    "email.sent": "sent",
    "email.delivered": "delivered",
    "email.delivery_delayed": "delivery_delayed",
    "email.bounced": "bounced",
    "email.suppressed": "suppressed",
    "email.failed": "failed",
    "email.complained": "complained",
  };
  const deliveryStatus = deliveryStatusByEvent[eventName];
  if (deliveryStatus) {
    const resendEmailId = String(event?.data?.email_id ?? "").trim();
    const webhookEventId = String(req.headers.get("svix-id") ?? "").trim();
    if (!resendEmailId || !webhookEventId) return NextResponse.json({ error: "missing delivery event identity" }, { status: 400 });
    const date = Date.parse(String(event?.data?.created_at ?? event?.created_at ?? ""));
    const detail = event?.data?.bounce?.message ?? event?.data?.suppressed?.message ??
      event?.data?.failed?.message ?? event?.data?.failed?.reason ?? event?.data?.reason;
    const reason = typeof detail === "string" ? detail.replace(/[\r\n\t]+/g, " ").trim().slice(0, 500) : undefined;
    const client = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL);
    try {
      const result: any = await client.mutation(api.emailInbox.recordResendDeliveryEvent, {
        secret: process.env.INBOUND_EMAIL_SECRET,
        webhookEventId,
        resendEmailId,
        eventType: deliveryStatus,
        recipients: addressList(event?.data?.to).slice(0, 25),
        from: String(event?.data?.from ?? ""),
        occurredAt: Number.isFinite(date) ? date : Date.now(),
        ...(typeof event?.data?.message_id === "string" ? { messageId: event.data.message_id } : {}),
        ...(reason ? { reason } : {}),
      });
      return NextResponse.json({ ok: true, ...result });
    } catch (error) {
      console.error("[email/inbound] could not record Resend delivery status", String((error as any)?.message ?? error));
      return NextResponse.json({ error: "delivery status could not be recorded" }, { status: 503, headers: { "Retry-After": "120" } });
    }
  }
  if (eventName === "email.received") return NextResponse.json({ error: "Resend inbound email is disabled. Gmail sync is the active mailbox connection." }, { status: 410 });
  return NextResponse.json({ ok: true, ignored: "event type" });
}

async function processLegacyFollowUp(req: NextRequest, raw: string, secret: string) {
  if (req.nextUrl.searchParams.get("key") !== secret) return null;
  let payload: any;
  try { payload = JSON.parse(raw); } catch { return NextResponse.json({ error: "bad payload" }, { status: 400 }); }
  const msg = payload?.data ?? payload;
  const replyRoute = inboundReplyRoute(process.env.INBOUND_REPLY_ADDRESS, ...recipientCandidates(msg));
  if (replyRoute.kind === "none") return NextResponse.json({ ok: true, ignored: "no reply key" });
  const email = senderFrom(msg);
  if (!email) return NextResponse.json({ ok: true, ignored: "no sender" });
  const body = newTextOnly(plainBody(msg) || emailHtmlToText(msg?.html ?? msg?.HtmlBody ?? msg?.["body-html"] ?? ""));
  if (!body) return NextResponse.json({ ok: true, ignored: "empty body" });
  const url = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!url) return NextResponse.json({ error: "not configured" }, { status: 503 });

  const headers = msg?.headers ?? msg?.Headers ?? {};
  const messageId = headerValue(headers, "message-id") || String(msg?.message_id ?? msg?.MessageId ?? "").trim();
  const subject = String(msg?.subject ?? msg?.Subject ?? "Customer email reply").trim().slice(0, 500);
  if (replyRoute.kind === "quarantine") {
    const providerHash = messageId || createHash("sha256").update(`${email}\0${subject}\0${body}`).digest("hex");
    return processGafferInboundEmail({ providerId: `gaffer-quarantine:${providerHash}`, from: email, to: inboundRecipient(msg?.to ?? msg?.To ?? msg?.envelope?.to), subject, text: body, references: [], quarantineReason: "Conflicting or invalid reply addresses" });
  }
  const replyKey = replyRoute.key;
  const providerHash = messageId || createHash("sha256").update(`${email}\0${replyKey}\0${subject}\0${body}`).digest("hex");
  const providerId = `gaffer-reply:${replyKey}:${providerHash}`;
  const client = new ConvexHttpClient(url);
  try {
    const resolved: any = await client.mutation(api.emailInbox.resolveReplyKey, { secret, replyKey, email });
    if (resolved.ok) {
      const recipient = inboundRecipient(msg?.to ?? msg?.To ?? msg?.envelope?.to);
      return processGafferInboundEmail({
        providerId,
        messageId: messageId || undefined,
        inReplyTo: headerValue(headers, "in-reply-to") || undefined,
        references: referencesFrom(headers, "references"),
        from: email,
        name: nameFrom(msg?.from ?? msg?.From ?? msg?.sender ?? email),
        to: recipient,
        subject,
        text: body,
        replyThreadId: resolved.threadId,
        replyCapabilityKey: replyKey,
      });
    }

    if (resolved.conflict) return processGafferInboundEmail({ providerId, from: email, to: inboundRecipient(msg?.to ?? msg?.To ?? msg?.envelope?.to), subject, text: body, references: [], quarantineReason: "Reply address could not be safely matched" });

    const followUp: any = await client.mutation(api.followUp.resolveInbound, { secret, replyKey, email });
    if (!followUp.ok) return processGafferInboundEmail({ providerId, from: email, to: inboundRecipient(msg?.to ?? msg?.To ?? msg?.envelope?.to), subject, text: body, references: [], quarantineReason: "Reply address could not be safely matched" });
    const recipient = inboundRecipient(msg?.to ?? msg?.To ?? msg?.envelope?.to);
    return processGafferInboundEmail({
      providerId,
      messageId: messageId || undefined,
      inReplyTo: headerValue(headers, "in-reply-to") || undefined,
      references: referencesFrom(headers, "references"),
      from: email,
      name: nameFrom(msg?.from ?? msg?.From ?? msg?.sender ?? email) || followUp.original.name,
      to: recipient,
      subject: subject === "Customer email reply" ? `Re: ${followUp.original.subject}` : subject,
      text: body,
      priorMessage: {
        providerId: `gaffer-follow-up:${replyKey}`,
        subject: followUp.original.subject,
        text: followUp.original.body,
        at: followUp.original.at,
      },
    });
  } catch (error) {
    console.error("[email/inbound] failed to resolve Gaffer reply address", String((error as any)?.message ?? error));
    return NextResponse.json({ error: "routing failed" }, { status: 500 });
  }
}

async function processContactFormReply(raw: string) {
  let payload: any;
  try {
    payload = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "bad contact form payload" }, { status: 400 });
  }

  const contactId = typeof payload?.contactId === "string" ? payload.contactId.trim() : "";
  const name = typeof payload?.name === "string" ? payload.name.trim().slice(0, 120) : "";
  const from = typeof payload?.email === "string" ? payload.email.trim().toLowerCase().slice(0, 200) : "";
  const text = typeof payload?.message === "string" ? payload.message.trim().slice(0, 4000) : "";
  if (payload?.source !== "contact-form" || !contactId || contactId.length > 128 || !name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(from) || text.length < 2) {
    return NextResponse.json({ error: "invalid contact form payload" }, { status: 400 });
  }

  return processGafferInboundEmail({
    providerId: `contact-form:${contactId}`,
    from,
    name,
    to: CONTACT_EMAIL,
    subject: generalConversationSubject(name),
    text,
    references: [],
  });
}

async function processGmailMessage(raw: string) {
  if (process.env.GMAIL_INBOUND_ENABLED !== "true") return NextResponse.json({ error: "Gmail inbound is disabled" }, { status: 503 });
  let message: any;
  let gmailLease: any;
  let source: unknown;
  try { const payload = JSON.parse(raw); message = payload?.message; gmailLease = payload?.gmailLease; source = payload?.source; } catch { return NextResponse.json({ error: "bad Gmail payload" }, { status: 400 }); }
  if (!Number.isSafeInteger(gmailLease?.generation) || gmailLease.generation < 1 || typeof gmailLease.historical !== "boolean") return NextResponse.json({ error: "invalid Gmail lease" }, { status: 400 });
  if (gmailLease.historical && message?.noAutoReply !== true) return NextResponse.json({ error: "historical Gmail cannot trigger replies" }, { status: 400 });
  const providerId = typeof message?.providerId === "string" ? message.providerId : "";
  const from = typeof message?.from === "string" ? message.from.trim().toLowerCase() : "";
  const to = typeof message?.to === "string" ? message.to.trim().toLowerCase() : "";
  const emailPattern = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
  const safeHeader = (value: unknown) => typeof value === "string" && value.length <= 512 && !/[\r\n]/.test(value);
  if (source !== "gmail" || !message || typeof message !== "object" || !/^gmail:[A-Za-z0-9_-]{1,255}$/.test(providerId) || !emailPattern.test(from) || !emailPattern.test(to) || typeof message.text !== "string" || typeof message.subject !== "string" || message.subject.length > 500) {
    return NextResponse.json({ error: "invalid Gmail payload" }, { status: 400 });
  }
  if (from === OWNER_EMAIL.toLowerCase()) return NextResponse.json({ ok: true, ignored: "self mail" });
  const references = Array.isArray(message.references) && message.references.length <= 20 && message.references.every(safeHeader) ? message.references as string[] : [];
  if (Array.isArray(message.references) && (message.references.length > 20 || !message.references.every(safeHeader))) return NextResponse.json({ error: "invalid Gmail headers" }, { status: 400 });
  if (message.messageId !== undefined && !safeHeader(message.messageId)) return NextResponse.json({ error: "invalid Gmail message ID" }, { status: 400 });
  if (message.inReplyTo !== undefined && !safeHeader(message.inReplyTo)) return NextResponse.json({ error: "invalid Gmail reply header" }, { status: 400 });
  if (message.providerThreadId !== undefined && (typeof message.providerThreadId !== "string" || !/^[A-Za-z0-9_-]{1,255}$/.test(message.providerThreadId))) return NextResponse.json({ error: "invalid Gmail thread ID" }, { status: 400 });
  const recipients = Array.isArray(message.recipients) ? message.recipients : [];
  const invalidRecipients = recipients.length > 30 || recipients.some((value: unknown) => typeof value !== "string" || value.length > 4096);
  const replyRoute = invalidRecipients ? { kind: "quarantine" as const } : inboundReplyRoute(process.env.INBOUND_REPLY_ADDRESS, to, recipients);
  const newText = newTextOnly(message.text, GMAIL_INBOX_TEXT_LIMIT + 1);
  const previewNotice = "\n\n[Open Gmail to read the complete message.]";
  const text = !newText ? "No new text was found. Open Gmail to review the message." :
    newText.length > GMAIL_INBOX_TEXT_LIMIT ? newText.slice(0, GMAIL_INBOX_TEXT_LIMIT - previewNotice.length) + previewNotice : newText;
  return processGafferInboundEmail({
    providerId, from, to, text, references, gmailLease: { generation: gmailLease.generation, historical: gmailLease.historical },
    ...(Number.isSafeInteger(message.providerReceivedAt) && message.providerReceivedAt > 0 ? { providerReceivedAt: message.providerReceivedAt } : {}),
    ...(message.noAutoReply === true || !newText || newText.length > GMAIL_AUTO_REPLY_TEXT_LIMIT ? { noAutoReply: true } : {}),
    ...(typeof message.providerThreadId === "string" && /^[A-Za-z0-9_-]{1,255}$/.test(message.providerThreadId) ? { providerThreadId: message.providerThreadId } : {}),
    subject: message.subject.replace(/[\r\n\t]+/g, " ").slice(0, 500),
    ...(typeof message.name === "string" && message.name.length <= 120 ? { name: message.name } : {}),
    ...(typeof message.messageId === "string" && message.messageId.length <= 512 ? { messageId: message.messageId } : {}),
    ...(typeof message.inReplyTo === "string" && message.inReplyTo.length <= 512 ? { inReplyTo: message.inReplyTo } : {}),
    ...(replyRoute.kind === "reply" ? { replyCapabilityKey: replyRoute.key } : {}),
    ...(replyRoute.kind === "quarantine" ? { quarantineReason: "Conflicting or invalid reply addresses" } : {}),
  });
}

function hasContactWorkerAuthorization(req: NextRequest, secret: string) {
  const provided = req.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  const providedBytes = Buffer.from(provided);
  const expectedBytes = Buffer.from(expected);
  return providedBytes.length === expectedBytes.length && timingSafeEqual(providedBytes, expectedBytes);
}

export async function POST(req: NextRequest) {
  const raw = await req.text();
  if (raw.length > 1_000_000) return NextResponse.json({ error: "payload too large" }, { status: 413 });
  const legacySecret = process.env.INBOUND_EMAIL_SECRET;
  if (legacySecret) {
    if (hasContactWorkerAuthorization(req, legacySecret)) {
      try {
        if (JSON.parse(raw)?.source === "gmail") return processGmailMessage(raw);
      } catch { return NextResponse.json({ error: "bad payload" }, { status: 400 }); }
      return processContactFormReply(raw);
    }
    const legacy = await processLegacyFollowUp(req, raw, legacySecret);
    if (legacy) return legacy;
  }
  return processResendEmail(req, raw);
}
