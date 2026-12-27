import { brandedEmailHtml } from "../../shared/emailBrand";
import { BUSINESS_CONTACT_EMAIL, canonicalBusinessFrom, isBusinessSender } from "../../shared/businessEmail";
import { mailAttachmentContentType } from "../../shared/mailAttachmentMime";
import { internal } from "../_generated/api";

export type MailAttachment = {
  filename: string;
  path?: string;
  content?: string;
  contentType?: string;
};

export type MailInput = {
  deliveryKey?: string;
  privacyClass?: "account_security";
  promotional?: boolean;
  cleanReturnRequired?: boolean;
  from?: string;
  to: string;
  cc?: string[];
  subject: string;
  html: string;
  text?: string;
  replyTo?: string | string[];
  inReplyTo?: string;
  references?: string[];
  attachments?: MailAttachment[];
  providerThreadId?: string;
};

export type MailFailure = {
  provider: "gmail" | "resend" | "none";
  code:
    | "gmail_not_ready"
    | "gmail_payload_unsupported"
    | "gmail_failed_before_dispatch"
    | "gmail_outcome_uncertain"
    | "resend_not_configured"
    | "resend_sender_unverified"
    | "resend_http_rejected"
    | "resend_network_uncertain"
    | "unexpected_sender_error";
  httpStatus?: number;
  ambiguous: boolean;
  fallbackFrom?: "gmail_not_ready" | "gmail_payload_unsupported" | "gmail_failed_before_dispatch";
};

export type MailSendOutcome =
  | { sent: true; provider: "gmail" | "resend" }
  | { sent: false; failure: MailFailure };

/** Safe internal summary: never includes addresses, content, credentials, or provider response bodies. */
export function formatMailFailure(failure: MailFailure): string {
  const reason = failure.code === "gmail_not_ready"
    ? "Gmail sender is unavailable"
    : failure.code === "gmail_payload_unsupported"
      ? "Gmail could not prepare this message"
      : failure.code === "gmail_failed_before_dispatch"
        ? "Gmail confirmed it did not send the message"
        : failure.code === "gmail_outcome_uncertain"
          ? "Gmail did not confirm whether it sent the message"
          : failure.code === "resend_not_configured"
            ? "Resend is not configured"
            : failure.code === "resend_sender_unverified"
              ? "Resend sender is not verified"
              : failure.code === "resend_http_rejected"
                ? `Resend rejected the message${failure.httpStatus ? ` (HTTP ${failure.httpStatus})` : ""}`
                : failure.code === "resend_network_uncertain"
                  ? "Resend did not confirm whether it accepted the message"
                  : "The mail sender failed unexpectedly";
  if (failure.provider === "gmail" && failure.ambiguous) return `${reason}. No fallback was sent to avoid a duplicate.`;
  if (failure.fallbackFrom) return `${reason} after the Gmail fallback path was selected.`;
  return reason;
}

export const OWNER_EMAIL = () => {
  const configured = process.env.OWNER_EMAIL?.trim();
  // The old Gmail inbox is inactive; owner alerts must land in the public business inbox.
  if (!configured || configured.toLowerCase() === "dbcinemarentals@gmail.com") return BUSINESS_CONTACT_EMAIL;
  return configured;
};

export const supportEmailFrom = () => `DB Cinema Rentals <${BUSINESS_CONTACT_EMAIL}>`;

function resendAttachments(attachments: MailAttachment[]) {
  return attachments.map((attachment) => {
    const { contentType: _contentType, ...providerAttachment } = attachment;
    const contentType = mailAttachmentContentType(attachment.filename, attachment.contentType);
    return { ...providerAttachment, ...(contentType ? { content_type: contentType } : {}) };
  });
}

const SHA256_ROUND_CONSTANTS = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function rotateRight(value: number, count: number) {
  return (value >>> count) | (value << (32 - count));
}

function sha256Hex(value: string) {
  const input = new TextEncoder().encode(value);
  const paddedLength = Math.ceil((input.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(input);
  padded[input.length] = 0x80;
  const view = new DataView(padded.buffer);
  const bitLength = input.length * 8;
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000));
  view.setUint32(paddedLength - 4, bitLength >>> 0);

  const state = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const words = new Uint32Array(64);
  for (let blockOffset = 0; blockOffset < paddedLength; blockOffset += 64) {
    for (let wordIndex = 0; wordIndex < 16; wordIndex += 1) {
      words[wordIndex] = view.getUint32(blockOffset + wordIndex * 4);
    }
    for (let wordIndex = 16; wordIndex < 64; wordIndex += 1) {
      const sigma0 = rotateRight(words[wordIndex - 15], 7) ^ rotateRight(words[wordIndex - 15], 18) ^ (words[wordIndex - 15] >>> 3);
      const sigma1 = rotateRight(words[wordIndex - 2], 17) ^ rotateRight(words[wordIndex - 2], 19) ^ (words[wordIndex - 2] >>> 10);
      words[wordIndex] = (words[wordIndex - 16] + sigma0 + words[wordIndex - 7] + sigma1) >>> 0;
    }

    let workingA = state[0];
    let workingB = state[1];
    let workingC = state[2];
    let workingD = state[3];
    let workingE = state[4];
    let workingF = state[5];
    let workingG = state[6];
    let workingH = state[7];
    for (let round = 0; round < 64; round += 1) {
      const sum1 = rotateRight(workingE, 6) ^ rotateRight(workingE, 11) ^ rotateRight(workingE, 25);
      const choose = (workingE & workingF) ^ (~workingE & workingG);
      const temporary1 = (workingH + sum1 + choose + SHA256_ROUND_CONSTANTS[round] + words[round]) >>> 0;
      const sum0 = rotateRight(workingA, 2) ^ rotateRight(workingA, 13) ^ rotateRight(workingA, 22);
      const majority = (workingA & workingB) ^ (workingA & workingC) ^ (workingB & workingC);
      const temporary2 = (sum0 + majority) >>> 0;
      workingH = workingG;
      workingG = workingF;
      workingF = workingE;
      workingE = (workingD + temporary1) >>> 0;
      workingD = workingC;
      workingC = workingB;
      workingB = workingA;
      workingA = (temporary1 + temporary2) >>> 0;
    }
    state[0] = (state[0] + workingA) >>> 0;
    state[1] = (state[1] + workingB) >>> 0;
    state[2] = (state[2] + workingC) >>> 0;
    state[3] = (state[3] + workingD) >>> 0;
    state[4] = (state[4] + workingE) >>> 0;
    state[5] = (state[5] + workingF) >>> 0;
    state[6] = (state[6] + workingG) >>> 0;
    state[7] = (state[7] + workingH) >>> 0;
  }
  return state.map((word) => word.toString(16).padStart(8, "0")).join("");
}

export function deliveryMessageId(deliveryKey: string): string {
  return `<rental-${sha256Hex(deliveryKey)}@dbcinemarentals.com>`;
}

/**
 * Older one-off callers do not have a durable row ID to pass as an idempotency
 * key. Derive a stable, content-addressed key for them so Gmail validation and
 * retry protection still apply. Only the digest is stored by the send ledger;
 * private links and message contents never become the key itself.
 */
function normalizedGmailMail(m: MailInput) {
  const replyTo = Array.isArray(m.replyTo)
    ? (m.replyTo.length === 1 ? m.replyTo[0] : null)
    : m.replyTo;
  if (Array.isArray(m.replyTo) && m.replyTo.length !== 1) return null;
  const attachments = m.attachments?.map((attachment) => {
    if (typeof attachment.content !== "string") return null;
    const contentType = mailAttachmentContentType(attachment.filename, attachment.contentType);
    return { filename: attachment.filename, content: attachment.content, ...(contentType ? { contentType } : {}) };
  });
  if (attachments?.some((attachment) => attachment === null)) return null;
  const normalized = {
    to: m.to.trim().toLowerCase(),
    cc: m.cc?.map((address) => address.trim().toLowerCase()).sort(),
    subject: m.subject,
    html: m.html,
    text: m.text,
    replyTo: replyTo?.trim().toLowerCase(),
    inReplyTo: m.inReplyTo,
    references: m.references,
    providerThreadId: m.providerThreadId,
    attachments: attachments?.map((attachment) => ({ filename: attachment!.filename, contentType: attachment!.contentType, digest: sha256Hex(attachment!.content) })),
  };
  const deliveryKey = m.deliveryKey?.trim() || `mail:auto:${sha256Hex(JSON.stringify(normalized))}`;
  return {
    deliveryKey,
    ...(m.privacyClass ? { privacyClass: m.privacyClass } : {}),
    to: m.to.trim(),
    ...(m.cc?.length ? { cc: m.cc } : {}),
    subject: m.subject,
    html: m.html,
    ...(m.text !== undefined ? { text: m.text } : {}),
    ...(replyTo ? { replyTo } : {}),
    ...(m.inReplyTo ? { inReplyTo: m.inReplyTo } : {}),
    ...(m.references?.length ? { references: m.references } : {}),
    ...(m.providerThreadId ? { providerThreadId: m.providerThreadId } : {}),
    ...(attachments?.length ? { attachments } : {}),
  };
}

function defaultReplyAddress() {
  const inboundAddress = process.env.INBOUND_REPLY_ADDRESS?.trim();
  return inboundAddress && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(inboundAddress)
    ? inboundAddress
    : BUSINESS_CONTACT_EMAIL;
}

async function viaResend(m: MailInput, key: string): Promise<{ sent: boolean; resendEmailId?: string; messageId?: string; ambiguous?: boolean; failure?: MailFailure }> {
  const from = m.from?.trim() || process.env.RESEND_FROM?.trim();
  if (!from || !isBusinessSender(from)) {
    console.error("[mail] refusing customer mail without the verified DB Cinema sender");
    return { sent: false, ambiguous: false, failure: { provider: "resend", code: "resend_sender_unverified", ambiguous: false } };
  }
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json", ...(m.deliveryKey ? { "Idempotency-Key": m.deliveryKey } : {}) },
      signal: AbortSignal.timeout(60_000),
      body: JSON.stringify({
        from,
        to: m.to,
        ...(m.cc?.length ? { cc: m.cc } : {}),
        subject: m.subject,
        html: brandedEmailHtml(m.html),
        ...(m.text ? { text: m.text } : {}),
        reply_to: m.replyTo ?? defaultReplyAddress(),
        ...(m.inReplyTo || m.references?.length ? { headers: {
          ...(m.inReplyTo ? { "In-Reply-To": m.inReplyTo } : {}),
          ...(m.references?.length ? { References: m.references.join(" ") } : {}),
        } } : {}),
        ...(m.attachments?.length ? { attachments: resendAttachments(m.attachments) } : {}),
      }),
    });
    if (!response.ok) {
      let detail = "";
      try { detail = (await response.text()).slice(0, 300); } catch { /* status still classifies the outcome */ }
      console.error(`[mail] resend rejected ${response.status}:`, detail);
      const ambiguous = response.status === 408 || response.status === 409 || response.status >= 500;
      return {
        sent: false,
        ambiguous,
        failure: { provider: "resend", code: "resend_http_rejected", httpStatus: response.status, ambiguous },
      };
    }
    let result: any = null;
    try { result = await response.json(); } catch { /* a successful API status means accepted */ }
    const messageId = typeof result?.message_id === "string" && /^<[^<>\r\n\s]+>$/.test(result.message_id.trim())
      ? result.message_id.trim()
      : undefined;
    return {
      sent: true,
      ambiguous: false,
      ...(typeof result?.id === "string" && result.id.trim() ? { resendEmailId: result.id.trim() } : {}),
      ...(messageId ? { messageId } : {}),
    };
  } catch (error) {
    console.error("[mail] resend send failed:", String((error as any)?.message ?? error));
    return { sent: false, ambiguous: true, failure: { provider: "resend", code: "resend_network_uncertain", ambiguous: true } };
  }
}

function configuredBusinessSender() {
  return canonicalBusinessFrom(process.env.RESEND_FROM);
}

function businessResendConfiguration() {
  const key = process.env.RESEND_API_KEY?.trim();
  const from = configuredBusinessSender();
  return key && from ? { key, from } : null;
}

export function businessResendConfigured() {
  return businessResendConfiguration() !== null;
}

export async function sendBusinessMailTracked(m: MailInput): Promise<{ sent: boolean; resendEmailId?: string; messageId?: string; ambiguous?: boolean; failure?: MailFailure }> {
  const configuration = businessResendConfiguration();
  if (!configuration) {
    console.error("[mail] business Resend sender is not configured for dbcinemarentals.com");
    return { sent: false, ambiguous: false, failure: { provider: "resend", code: "resend_not_configured", ambiguous: false } };
  }
  return viaResend({ ...m, from: configuration.from, replyTo: m.replyTo ?? defaultReplyAddress() }, configuration.key);
}

export type BusinessMailTransport = "gmail" | "resend";

/**
 * Resolve the business mail transport once, before a durable outbox claim is
 * sent. Callers must persist this result with the delivery attempt and reuse
 * it for every retry; changing providers after an ambiguous response can send
 * the same message twice.
 */
export async function preferredBusinessMailTransport(ctx: any): Promise<BusinessMailTransport> {
  try {
    return await ctx.runQuery(internal.gmailConnection.canSendTransactional, {}) === true ? "gmail" : "resend";
  } catch {
    return "resend";
  }
}

/** Send only through a previously pinned provider. This function never falls
 * back to another provider; callers can safely retry its known pre-dispatch
 * failures on the same transport and must stop on ambiguous outcomes. */
export async function sendBusinessMailOnTransport(
  ctx: any,
  transport: BusinessMailTransport,
  mail: MailInput,
): Promise<MailSendOutcome> {
  if (transport === "resend") {
    const result = await sendBusinessMailTracked(mail);
    return result.sent
      ? { sent: true, provider: "resend" }
      : { sent: false, failure: result.failure ?? { provider: "resend", code: "resend_network_uncertain", ambiguous: result.ambiguous === true } };
  }

  let ready = false;
  try { ready = await ctx.runQuery(internal.gmailConnection.canSendTransactional, {}) === true; } catch { ready = false; }
  if (!ready) return { sent: false, failure: { provider: "gmail", code: "gmail_not_ready", ambiguous: false } };
  const normalized = normalizedGmailMail(JSON.parse(JSON.stringify(mail)) as MailInput);
  if (!normalized) return { sent: false, failure: { provider: "gmail", code: "gmail_payload_unsupported", ambiguous: false } };
  try {
    const result = await ctx.runAction(internal.gmailTransport.send, { mail: normalized });
    if (result?.sent === true || result?.status === "accepted") return { sent: true, provider: "gmail" };
    if (result?.status === "failed_before_dispatch") return { sent: false, failure: { provider: "gmail", code: "gmail_failed_before_dispatch", ambiguous: false } };
    return { sent: false, failure: { provider: "gmail", code: "gmail_outcome_uncertain", ambiguous: true } };
  } catch (error) {
    console.error("[mail] pinned Gmail delivery failed with an unknown outcome:", String((error as any)?.message ?? error));
    return { sent: false, failure: { provider: "gmail", code: "gmail_outcome_uncertain", ambiguous: true } };
  }
}

export async function sendBusinessMail(m: MailInput): Promise<boolean> {
  return (await sendBusinessMailTracked(m)).sent;
}

export function sendMailWithOutcome(m: MailInput): Promise<MailSendOutcome>;
export function sendMailWithOutcome(ctx: any, m: MailInput, onReceipt?: (id: string) => void, onTransport?: (provider: "gmail") => void): Promise<MailSendOutcome>;
export async function sendMailWithOutcome(
  ctxOrMail: any,
  legacyMail?: MailInput,
  onReceipt?: (id: string) => void,
  onTransport?: (provider: "gmail") => void,
): Promise<MailSendOutcome> {
  if (!legacyMail) {
    const result = await sendBusinessMailTracked(ctxOrMail as MailInput);
    return result.sent
      ? { sent: true, provider: "resend" }
      : { sent: false, failure: result.failure ?? { provider: "resend", code: "resend_network_uncertain", ambiguous: result.ambiguous === true } };
  }

  const mail = legacyMail;
  const normalized = normalizedGmailMail(JSON.parse(JSON.stringify(mail)) as MailInput);
  const automaticDeliveryKey = `mail:auto:${sha256Hex(JSON.stringify({
    to: mail.to.trim().toLowerCase(),
    cc: mail.cc?.map((address) => address.trim().toLowerCase()).sort(),
    subject: mail.subject,
    html: mail.html,
    text: mail.text,
    replyTo: Array.isArray(mail.replyTo)
      ? mail.replyTo.map((address) => address.trim().toLowerCase())
      : mail.replyTo?.trim().toLowerCase(),
    inReplyTo: mail.inReplyTo,
    references: mail.references,
    providerThreadId: mail.providerThreadId,
    attachments: mail.attachments?.map((attachment) => ({
      filename: attachment.filename,
      contentType: mailAttachmentContentType(attachment.filename, attachment.contentType),
      contentDigest: attachment.content === undefined ? undefined : sha256Hex(attachment.content),
      path: attachment.content === undefined ? attachment.path : undefined,
    })),
  }))}`;
  const deliveryKey = normalized?.deliveryKey ?? (mail.deliveryKey?.trim() || automaticDeliveryKey);
  const sendResendFallback = async (fallbackFrom: MailFailure["fallbackFrom"]): Promise<MailSendOutcome> => {
    const result = await sendBusinessMailTracked({ ...mail, from: undefined, deliveryKey });
    if (!result.sent) {
      return {
        sent: false,
        failure: {
          ...(result.failure ?? { provider: "resend" as const, code: "resend_network_uncertain" as const, ambiguous: result.ambiguous === true }),
          ...(fallbackFrom ? { fallbackFrom } : {}),
        },
      };
    }
    onReceipt?.(`resend:${result.resendEmailId ?? deliveryKey}`);
    return { sent: true, provider: "resend" };
  };

  // Never send from the linked Gmail unless the complete business sender
  // setup (including the verified info@ alias) is enabled. Missing readiness
  // or query errors safely route to the configured business sender.
  let gmailReady = false;
  try {
    gmailReady = await ctxOrMail.runQuery(internal.gmailConnection.canSendTransactional, {}) === true;
  } catch {
    gmailReady = false;
  }
  if (!gmailReady) {
    console.info("[mail] verified Gmail business sender is unavailable; using Resend business sender");
    return sendResendFallback("gmail_not_ready");
  }

  // If local validation or the provider confirms that no dispatch occurred,
  // use the configured DB Cinema business sender instead. Never fall back
  // after an ambiguous Gmail result: the message may already be accepted and
  // a second provider could duplicate it.
  if (!normalized) {
    console.info("[mail] Gmail cannot send this message shape; trying the configured business sender");
    return sendResendFallback("gmail_payload_unsupported");
  }
  try {
    const result = await ctxOrMail.runAction(internal.gmailTransport.send, { mail: normalized });
    const accepted = result?.sent === true || result?.status === "accepted";
    if (accepted) {
      const providerId = typeof result.providerId === "string" ? result.providerId : result.providerMessageId;
      if (typeof providerId === "string") onReceipt?.(`gmail:${providerId}`);
      onTransport?.("gmail");
      return { sent: true, provider: "gmail" };
    }
    if (result?.status === "failed_before_dispatch") return sendResendFallback("gmail_failed_before_dispatch");
    return { sent: false, failure: { provider: "gmail", code: "gmail_outcome_uncertain", ambiguous: true } };
  } catch (error) {
    console.error("[mail] Gmail delivery action failed with an unknown outcome:", String((error as any)?.message ?? error));
    return { sent: false, failure: { provider: "gmail", code: "gmail_outcome_uncertain", ambiguous: true } };
  }
}

export function sendMail(m: MailInput): Promise<boolean>;
export function sendMail(ctx: any, m: MailInput, onReceipt?: (id: string) => void, onTransport?: (provider: "gmail") => void): Promise<boolean>;
export async function sendMail(
  ctxOrMail: any,
  legacyMail?: MailInput,
  onReceipt?: (id: string) => void,
  onTransport?: (provider: "gmail") => void,
): Promise<boolean> {
  return (await sendMailWithOutcome(ctxOrMail, legacyMail as MailInput, onReceipt, onTransport)).sent;
}
