"use client";

import { useRef, useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";

type BookingEvidence = {
  _id: any;
  diditSessionId?: string;
  diditEventId?: string;
  idVerifyStatus?: string;
  verificationEvidenceRevision?: number;
  manualVerificationDecision?: { reason: string; decidedAt: number; evidenceRevision: number; sessionId: string };
};

export function ManualBookingVerification({ token, booking }: { token: string; booking: BookingEvidence }) {
  return <ManualBookingVerificationForRental key={JSON.stringify([token, booking._id])} token={token} booking={booking} />;
}

function ManualBookingVerificationForRental({ token, booking }: { token: string; booking: BookingEvidence }) {
  const decide = useMutation((api as any).manualBookingVerification.decide);
  const [draft, setDraft] = useState<{ evidence: string; reason: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const pending = useRef<{ decision: "approve" | "revoke"; reason: string; requestId: string; revision: number; sessionId: string; eventId: string | null; status: string } | null>(null);
  const latestBooking = useRef(booking);
  latestBooking.current = booking;
  const current = booking.manualVerificationDecision;
  const currentDecision = current && current.sessionId === booking.diditSessionId && current.evidenceRevision === booking.verificationEvidenceRevision;
  const evidence = JSON.stringify([booking.diditSessionId, booking.diditEventId, booking.idVerifyStatus, booking.verificationEvidenceRevision]);
  const reason = pending.current?.reason ?? (draft?.evidence === evidence ? draft.reason : "");
  const canSubmit = !!pending.current || (!!booking.diditSessionId && !!booking.idVerifyStatus && reason.trim().length >= 10);

  async function submit(decision: "approve" | "revoke") {
    if (busy || !canSubmit) return;
    let request = pending.current;
    if (!request) {
      if (!booking.diditSessionId || !booking.idVerifyStatus) return;
      const requestId = globalThis.crypto?.randomUUID?.();
      if (!requestId) {
        setMessage("A secure request ID could not be created. Try another browser.");
        return;
      }
      request = { decision, reason: reason.trim(), requestId, revision: booking.verificationEvidenceRevision ?? 0, sessionId: booking.diditSessionId, eventId: booking.diditEventId ?? null, status: booking.idVerifyStatus };
    }
    setBusy(true);
    setMessage("");
    pending.current = request;
    try {
      const result = await decide({ token, bookingId: booking._id, requestId: request.requestId, decision: request.decision, reason: request.reason, expectedRevision: request.revision, expectedSessionId: request.sessionId, expectedEventId: request.eventId, expectedStatus: request.status });
      pending.current = null;
      setDraft(null);
      const latest = latestBooking.current;
      const evidenceChanged = latest.diditSessionId !== request.sessionId || (latest.diditEventId ?? null) !== request.eventId || latest.idVerifyStatus !== request.status || (latest.verificationEvidenceRevision ?? 0) > result.revision;
      setMessage(result.superseded || evidenceChanged ? "This decision was recorded, but verification has since changed. Check the current status before deciding again." : request.decision === "approve" ? "Approval saved. The system will check the remaining booking requirements before confirming." : "Manual decision revoked for this rental.");
    } catch (error) {
      setMessage(`${error instanceof Error ? error.message : "Decision not confirmed."} Retry this same decision or refresh the rental before making another.`);
    } finally {
      setBusy(false);
    }
  }

  return <section aria-label="Manual booking verification" className="mt-4 rounded-2xl border border-amber-200/20 bg-amber-200/[.04] p-4 text-xs text-white/75">
    <h3 className="font-semibold text-amber-100">Manual decision · this rental only</h3>
    <p className="mt-1 leading-5 text-white/55">Does not change Didit’s result or grant a 90-day badge. Archived documents and a paid, open rental are required.</p>
    {currentDecision && <p role="status" className="mt-3 rounded-xl bg-white/[.04] p-3">Manually verified for this rental · {new Date(current.decidedAt).toLocaleString("en-GB", { timeZone: "Europe/London" })}<br />{current.reason}</p>}
    <label className="mt-3 block text-white/65" htmlFor={`manual-verification-reason-${booking._id}`}>Reason for team record · not sent to the renter</label>
    <textarea id={`manual-verification-reason-${booking._id}`} value={reason} onChange={event => setDraft({ evidence, reason: event.target.value })} maxLength={400} rows={2} disabled={busy || !!pending.current} className="input mt-2 w-full" />
    <button type="button" disabled={busy || !canSubmit} onClick={() => void submit(pending.current?.decision ?? (currentDecision ? "revoke" : "approve"))} className="mt-3 min-h-10 rounded-full border border-amber-200/25 px-4 text-amber-100 disabled:opacity-40">{busy ? "Saving…" : pending.current ? pending.current.decision === "approve" ? "Retry manual approval" : "Retry decision revocation" : currentDecision ? "Revoke manual decision" : "Approve this rental manually"}</button>
    {message && <p role="status" className="mt-3 leading-5">{message}</p>}
  </section>;
}
