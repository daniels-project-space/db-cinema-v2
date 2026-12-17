export const CHECKOUT_RECOVERY_MAX_LINES = 100;

export type CheckoutRecoveryIngressLine = {
  listingId: string;
  qty: number;
  start: number;
  end: number;
  pickupTime?: string;
  returnTime?: string;
  offerType?: "checkout-accessory-v1";
};

export type CheckoutRecoveryIngressPayload = {
  email: string;
  sessionId: string;
  emailFollowupConsent: boolean;
  operation?: CheckoutRecoveryGuestOperation;
  consentVersion?: string;
  basketVersion?: string;
  lines: CheckoutRecoveryIngressLine[];
};

export type CheckoutRecoveryGuestOperation = "enable" | "refresh" | "disable";

export type CheckoutRecoveryIngressProof = { issuedAt: number; nonce: string; ipDigest: string; signature: string };

function canonicalPayload(payload: CheckoutRecoveryIngressPayload, proof: Omit<CheckoutRecoveryIngressProof, "signature">) {
  const lines = [...payload.lines].map((line) => ({
    listingId: line.listingId, qty: line.qty, start: line.start, end: line.end,
    pickupTime: line.pickupTime ?? null, returnTime: line.returnTime ?? null, offerType: line.offerType ?? null,
  })).sort((left, right) => `${left.listingId}|${left.start}|${left.end}|${left.qty}`.localeCompare(`${right.listingId}|${right.start}|${right.end}|${right.qty}`));
  return JSON.stringify({
    version: payload.operation ? "dbc-checkout-recovery-ingress-v2" : "dbc-checkout-recovery-ingress-v1",
    issuedAt: proof.issuedAt, nonce: proof.nonce, ipDigest: proof.ipDigest,
    email: payload.email.trim().toLowerCase(), sessionId: payload.sessionId.trim(), emailFollowupConsent: payload.emailFollowupConsent, lines,
    ...(payload.operation && { operation: payload.operation, consentVersion: payload.consentVersion ?? null, basketVersion: payload.basketVersion ?? null }),
  });
}

async function hmac(secret: string, value: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bytes = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function checkoutRecoveryIpDigest(ip: string, secret: string) {
  if (secret.length < 32) throw new Error("Checkout recovery ingress is not configured.");
  return hmac(secret, `dbc-checkout-recovery-ip-v1|${ip}`);
}

export async function signCheckoutRecoveryIngress(payload: CheckoutRecoveryIngressPayload, proof: Omit<CheckoutRecoveryIngressProof, "signature">, secret: string) {
  if (secret.length < 32) throw new Error("Checkout recovery ingress is not configured.");
  return hmac(secret, canonicalPayload(payload, proof));
}

export async function verifyCheckoutRecoveryIngress(payload: CheckoutRecoveryIngressPayload, proof: CheckoutRecoveryIngressProof, secret: string, now = Date.now()) {
  if (secret.length < 32 || !Number.isSafeInteger(proof.issuedAt) || Math.abs(now - proof.issuedAt) > 2 * 60_000 || !/^[a-f0-9]{32}$/.test(proof.nonce) || !/^[a-f0-9]{64}$/.test(proof.ipDigest) || !/^[a-f0-9]{64}$/.test(proof.signature)) return false;
  const expected = await signCheckoutRecoveryIngress(payload, proof, secret);
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) difference |= expected.charCodeAt(index) ^ proof.signature.charCodeAt(index);
  return difference === 0;
}
