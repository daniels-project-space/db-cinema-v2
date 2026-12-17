export const VERIFICATION_PROOF_BACKLOG_AGE_MS = 6 * 60 * 60_000;

export function verificationReadSnapshot(documents: { storageId: string; sha256: string; size: number; contentType: string }[]) {
  return JSON.stringify(documents.map(document => [document.storageId, document.sha256, document.size, document.contentType]));
}
