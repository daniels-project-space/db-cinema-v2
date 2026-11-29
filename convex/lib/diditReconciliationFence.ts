import { diditSessionRefreshAllowed } from "../../shared/verificationProgress";

export function diditFailureState(booking: any) {
  return JSON.stringify([booking.status, booking.idVerifyStatus ?? null, booking.verificationEvidenceRevision ?? null,
    booking.verificationChecks?.identity ?? null, booking.verificationChecks?.selfie ?? null, booking.verificationChecks?.address ?? null,
    booking.accountId ?? null, booking.accountAccessRequired ?? null, booking.accountAccessEmailVerifiedAt ?? null]);
}

export function diditSnapshotRevision(snapshot: string): number | null {
  try {
    const state = JSON.parse(snapshot);
    const revision = Array.isArray(state) && state.length === 9 ? state[2] : undefined;
    if (revision === null) return 0;
    return Number.isSafeInteger(revision) && revision >= 0 && revision < Number.MAX_SAFE_INTEGER ? revision : null;
  } catch { return null; }
}

export function matchesDiditFailureSnapshot(booking: any, snapshot: {
  sessionId: string; email: string; eventId: string | null; eventAt: number | null;
  manualDecisionAt: number | null; lateEventId: string | null; lateEventAt: number | null;
  stateSnapshot: string;
}) {
  return !!booking && booking.verificationProvider === "didit" && diditSessionRefreshAllowed(booking) &&
    booking.diditSessionId === snapshot.sessionId && booking.guestEmail === snapshot.email &&
    diditFailureState(booking) === snapshot.stateSnapshot &&
    (booking.diditEventId ?? null) === snapshot.eventId && (booking.diditEventAt ?? null) === snapshot.eventAt &&
    (booking.diditManualDecisionAt ?? null) === snapshot.manualDecisionAt &&
    (booking.verificationLateBlockedEventId ?? null) === snapshot.lateEventId &&
    (booking.verificationLateBlockedEventAt ?? null) === snapshot.lateEventAt;
}
