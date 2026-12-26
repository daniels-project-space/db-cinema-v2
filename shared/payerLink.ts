/** Client / team payer link helpers (pure). */
export const PAYER_LINK_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const PAYER_LINK_LEGAL_VERSION = "2026-12-v39";

export function isPayerTokenFormat(token: unknown): token is string {
  return typeof token === "string" && /^[a-f0-9]{64}$/.test(token);
}

export function normalisePayerIdentity(name: unknown, email: unknown) {
  const payerName = typeof name === "string" ? name.trim().replace(/\s+/g, " ") : "";
  const payerEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (payerName.length < 3 || payerName.length > 120) throw Error("Enter the payer's full name.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payerEmail) || payerEmail.length > 200) throw Error("Enter a valid payer email address.");
  return { payerName, payerEmail };
}

export type PayerLinkRecord = { expiresAt: number; revokedAt?: number; paidAt?: number } | null | undefined;

export function payerLinkState(link: PayerLinkRecord, now: number): "valid" | "invalid" | "expired" | "revoked" | "paid" {
  if (!link) return "invalid";
  if (link.revokedAt) return "revoked";
  if (link.paidAt) return "paid";
  if (!(link.expiresAt > now)) return "expired";
  return "valid";
}

export function payerAcceptanceComplete(a: { acceptedTerms?: boolean; savedCardAuthorisation?: boolean; lossTheftSavedCardConsent?: boolean }) {
  return a.acceptedTerms === true && a.savedCardAuthorisation === true && a.lossTheftSavedCardConsent === true;
}
