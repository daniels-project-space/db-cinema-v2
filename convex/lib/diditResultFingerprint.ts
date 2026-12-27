export function diditDiscrepancyKey(rows: { feature: string; state: string }[] | undefined) {
  return JSON.stringify([...(rows ?? [])].map(row => [row.feature, row.state]).sort());
}

/** Provider result fields, without the sweep's fresh event id or reconcile clock. */
export function diditProviderResultFingerprint(parts: {
  status: string;
  providerStatus: string | null;
  checks: { identity?: string; selfie?: string; address?: string } | null;
  discrepancies: { feature: string; state: string }[] | undefined;
  note: string | null;
  documentExpiresAt: number | null;
  decisionAt: number | null;
  verifiedAt: number | null;
  expiresAt: number | null;
  approvedAt: number | null;
  personKey: string | null;
  manualApproval: boolean;
}) {
  const checks = parts.checks
    ? { identity: parts.checks.identity ?? null, selfie: parts.checks.selfie ?? null, address: parts.checks.address ?? null }
    : null;
  return JSON.stringify({
    status: parts.status, providerStatus: parts.providerStatus, checks,
    discrepancies: diditDiscrepancyKey(parts.discrepancies), note: parts.note,
    documentExpiresAt: parts.documentExpiresAt, decisionAt: parts.decisionAt, verifiedAt: parts.verifiedAt,
    expiresAt: parts.expiresAt, approvedAt: parts.approvedAt, personKey: parts.personKey, manualApproval: parts.manualApproval,
  });
}

export function lateDiditApprovalEventKey(bookingId: string, sessionId: string, decisionAt: number | null) {
  const decisionIdentity = typeof decisionAt === "number" && Number.isSafeInteger(decisionAt) && decisionAt > 0
    ? `approved-${decisionAt}`
    : "approved-final";
  return `didit-late-approval:${bookingId}:${sessionId}:${decisionIdentity}`;
}
