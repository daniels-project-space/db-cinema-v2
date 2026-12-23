export type AdminGafferRefundDraft = { amountPence: number; reason: string; item?: { index: number; identity: string; title: string }; settlement?: "credit" };

/** Prepare item account credit using the same reviewed item settlement form. */
export function parseAdminGafferItemCredit(question: string) {
  const match = /^(?:please\s+)?(?:prepare|draft|preview)\s+(?:an?\s+)?(?:account\s+)?credit\s+(?:of\s+)?£\s*([0-9]+(?:\.[0-9]{1,2})?)\s+for\s+item\s+([1-9][0-9]?)\s+(?:because|reason:)\s+([\s\S]+)$/i.exec(question.trim());
  if (!match) return null;
  const amountPence = Math.round(Number(match[1]) * 100), index = Number(match[2]) - 1, reason = match[3].trim();
  return validAdminGafferRefundDraft({ amountPence, reason }) ? { amountPence, reason, index } : null;
}

/** Match the selected line again when the refund form opens. */
export function adminGafferRefundLineIdentity(line: {
  lineInstanceId?: unknown; listingId?: unknown; qty?: unknown; start?: unknown; end?: unknown;
}, index: number) {
  return JSON.stringify([index, line.lineInstanceId ?? null, line.listingId, line.qty, line.start, line.end]);
}

export function parseAdminGafferItemRefund(question: string) {
  const match = /^(?:please\s+)?(?:prepare|draft|preview)\s+(?:a\s+)?(?:rental\s+)?refund\s+(?:of\s+)?£\s*([0-9]+(?:\.[0-9]{1,2})?)\s+for\s+item\s+([1-9][0-9]?)\s+(?:because|reason:)\s+([\s\S]+)$/i.exec(question.trim());
  if (!match) return null;
  const amountPence = Math.round(Number(match[1]) * 100), index = Number(match[2]) - 1, reason = match[3].trim();
  return validAdminGafferRefundDraft({ amountPence, reason }) ? { amountPence, reason, index } : null;
}

/** Explicit, bounded admin instructions only. A draft never authorises a refund. */
export function parseAdminGafferRefundDraft(question: string): AdminGafferRefundDraft | null {
  const match = /^(?:please\s+)?(?:prepare|draft|preview)\s+(?:a\s+)?(?:rental\s+)?refund\s+(?:of\s+)?£\s*([0-9]+(?:\.[0-9]{1,2})?)\s+(?:because|reason:)\s+([\s\S]+)$/i.exec(question.trim());
  if (!match) return null;
  const amountPence = Math.round(Number(match[1]) * 100);
  const reason = match[2].trim();
  if (!validAdminGafferRefundDraft({ amountPence, reason })) return null;
  return { amountPence, reason };
}

export function validAdminGafferRefundDraft(value: unknown): value is AdminGafferRefundDraft {
  if (!value || typeof value !== "object") return false;
  const { amountPence, reason } = value as AdminGafferRefundDraft;
  const item = (value as AdminGafferRefundDraft).item;
  const settlement = (value as AdminGafferRefundDraft).settlement;
  return Number.isSafeInteger(amountPence) && amountPence > 0 &&
    typeof reason === "string" && reason.trim().length >= 5 && reason.trim().length <= 400 &&
    (settlement === undefined || settlement === "credit" && !!item) &&
    (item === undefined || !!item && Number.isSafeInteger(item.index) && item.index >= 0 && item.index < 99 &&
      typeof item.identity === "string" && item.identity.length > 0 && item.identity.length <= 500 &&
      typeof item.title === "string" && item.title.trim().length > 0 && item.title.length <= 120);
}
