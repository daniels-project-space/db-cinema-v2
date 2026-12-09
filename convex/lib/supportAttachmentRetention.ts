export const CHAT_FILE_RETENTION_MS = 90 * 24 * 60 * 60_000;

/** Reopening a thread cannot extend a deadline that already elapsed. Retain
 * only the latest elapsed closure, which also covers all earlier attachments. */
export function reopenThreadAttachmentRetention(thread: {
  bookingId?: unknown;
  closedAt?: number;
  expiredSupportAttachmentsThroughAt?: number;
} | null | undefined, now: number) {
  const closedAt = thread?.closedAt;
  const cutoff = thread?.expiredSupportAttachmentsThroughAt;
  const elapsedSupportClosure = thread?.bookingId == null && typeof closedAt === "number" &&
    Number.isSafeInteger(closedAt) && closedAt > 0 && closedAt <= now - CHAT_FILE_RETENTION_MS &&
    (cutoff === undefined || Number.isSafeInteger(cutoff) && cutoff > 0 && cutoff < closedAt);
  return {
    closedAt: undefined,
    ...(elapsedSupportClosure ? { expiredSupportAttachmentsThroughAt: closedAt } : {}),
  };
}
