export function nextVerificationEvidenceRevision(booking: { verificationEvidenceRevision?: number }): number {
  const revision = booking.verificationEvidenceRevision ?? 0;
  if (!Number.isSafeInteger(revision) || revision < 0 || revision >= Number.MAX_SAFE_INTEGER)
    throw Error("Verification evidence revision is invalid.");
  return revision + 1;
}
