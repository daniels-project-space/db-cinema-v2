export function recoveryConsentVersion(row: { _id: unknown; consentAt: number; state: string; followupStage?: string; consentRevision?: number } | null | undefined) {
  return row ? JSON.stringify([String(row._id), row.consentAt, row.state, row.followupStage ?? null, row.consentRevision ?? 0]) : "none";
}
