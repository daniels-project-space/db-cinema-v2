import { readAgreementSnapshot } from "./rentalAgreement";

/** v39 permits up to three off-session saved-card attempts with no spacing rule.
 * Every earlier accepted version keeps its single-attempt authority. */
export const V39_SAVED_CARD_LEGAL_VERSION = "2026-12-v39";
export const V39_SAVED_CARD_ATTEMPT_LIMIT = 3;

export function bookingLegalVersion(b: { agreementSnapshot?: string; agreementDocs?: { kind: string; version: string }[] } | null | undefined) {
  const snapshot = readAgreementSnapshot(b?.agreementSnapshot);
  if (snapshot?.version) return snapshot.version;
  return b?.agreementDocs?.find(d => d.kind === "rental-agreement")?.version;
}

export function savedCardAttemptLimit(b: Parameters<typeof bookingLegalVersion>[0]) {
  return bookingLegalVersion(b) === V39_SAVED_CARD_LEGAL_VERSION ? V39_SAVED_CARD_ATTEMPT_LIMIT : 1;
}

/** Attempts already made on this charge. Legacy rows with an attempt but no counter count as one. */
export function savedCardAttemptsUsed(charge: { collectionAttempts?: number; attemptedAt?: number }) {
  return charge.collectionAttempts ?? (charge.attemptedAt ? 1 : 0);
}

export function canRetryFailedSavedCardAttempt(
  b: Parameters<typeof bookingLegalVersion>[0],
  charge: { state: string; collectionAttempts?: number; attemptedAt?: number; paidPence?: number },
) {
  return charge.state === "failed" && !(charge.paidPence ?? 0) &&
    savedCardAttemptsUsed(charge) >= 1 && savedCardAttemptsUsed(charge) < savedCardAttemptLimit(b);
}

export function savedCardAttemptIdempotencyKey(chargeId: string, attempt: number) {
  return attempt <= 1 ? "dbc-security-charge-" + chargeId : "dbc-security-charge-" + chargeId + "-attempt-" + attempt;
}
