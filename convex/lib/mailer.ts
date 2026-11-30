import { brandedEmailHtml } from "../../shared/emailBrand";
import { BUSINESS_CONTACT_EMAIL, isBusinessSender } from "../../shared/businessEmail";
import { internal } from "../_generated/api";

export type MailAttachment = {
  filename: string;
  path?: string;
  content?: string;
};

export type MailInput = {
  deliveryKey?: string;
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

export const OWNER_EMAIL = () => process.env.OWNER_EMAIL?.trim() || BUSINESS_CONTACT_EMAIL;

export const supportEmailFrom = () =>
  process.env.SUPPORT_EMAIL_FROM?.trim() || `DB Cinema Rentals <${BUSINESS_CONTACT_EMAIL}>`;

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

function defaultReplyAddress() {
  const inboundAddress = process.env.INBOUND_REPLY_ADDRESS?.trim();
  return inboundAddress && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(inboundAddress)
    ? inboundAddress
    : OWNER_EMAIL();
}

async function viaResend(m: MailInput, key: string): Promise<{ sent: boolean; resendEmailId?: string; messageId?: string; ambiguous?: boolean }> {
  const from = m.from?.trim() || process.env.RESEND_FROM?.trim();
  if (!from || !isBusinessSender(from)) {
    console.error("[mail] refusing customer mail without the verified DB Cinema sender");
    return { sent: false };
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
        ...(m.attachments?.length ? { attachments: m.attachments } : {}),
      }),
    });
    if (!response.ok) {
      let detail = "";
      try { detail = (await response.text()).slice(0, 300); } catch { /* status still classifies the outcome */ }
      console.error(`[mail] resend rejected ${response.status}:`, detail);
      return { sent: false, ambiguous: response.status === 408 || response.status === 409 || response.status >= 500 };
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
    return { sent: false, ambiguous: true };
  }
}

function configuredBusinessSender() {
  const from = process.env.RESEND_FROM?.trim();
  if (!from) return null;
  const email = from.match(/<([^>]+)>/)?.[1]?.trim() ?? from;
  if (!isBusinessSender(email)) return null;
  return { from, email: email.toLowerCase() };
}

export async function sendBusinessMailTracked(m: MailInput): Promise<{ sent: boolean; resendEmailId?: string; messageId?: string; ambiguous?: boolean }> {
  const key = process.env.RESEND_API_KEY?.trim();
  const sender = configuredBusinessSender();
  if (!key || !sender) {
    console.error("[mail] business Resend sender is not configured for dbcinemarentals.com");
    return { sent: false, ambiguous: false };
  }
  return viaResend({ ...m, from: sender.from, replyTo: m.replyTo ?? defaultReplyAddress() }, key);
}

export async function sendBusinessMail(m: MailInput): Promise<boolean> {
  return (await sendBusinessMailTracked(m)).sent;
}

export function sendMail(m: MailInput): Promise<boolean>;
export function sendMail(ctx: any, m: MailInput, onReceipt?: (id: string) => void, onTransport?: (provider: "gmail") => void): Promise<boolean>;
export async function sendMail(
  ctxOrMail: any,
  legacyMail?: MailInput,
  onReceipt?: (id: string) => void,
  onTransport?: (provider: "gmail") => void,
): Promise<boolean> {
  if (!legacyMail) return sendBusinessMail(ctxOrMail as MailInput);
  try {
    const mail = JSON.parse(JSON.stringify(legacyMail)) as MailInput;
    const result = await ctxOrMail.runAction(internal.gmailTransport.send, { mail });
    const accepted = result?.sent === true || result?.status === "accepted";
    if (!accepted) return false;
    const providerId = typeof result.providerId === "string" ? result.providerId : result.providerMessageId;
    if (typeof providerId === "string") onReceipt?.(`gmail:${providerId}`);
    onTransport?.("gmail");
    return true;
  } catch (error) {
    console.error("[mail] Gmail delivery action failed:", String((error as any)?.message ?? error));
    return false;
  }
}
