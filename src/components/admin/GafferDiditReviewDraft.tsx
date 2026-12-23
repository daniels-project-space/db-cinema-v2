"use client";

import { useRef, useState } from "react";
import { useAction } from "convex/react";
import { api } from "@cvx/_generated/api";
import type { Id } from "@cvx/_generated/dataModel";
import { createClientRequestId } from "@/lib/clientRequestId";
import { withActionDeadline } from "@/lib/withActionDeadline";

export type GafferDiditReviewDraft = {
  decision: "approve" | "resubmit" | "decline";
  sessionId: string;
  event: { id: string | null; at: number | null };
};

export function validGafferDiditReviewDraft(value: unknown): value is GafferDiditReviewDraft {
  if (!value || typeof value !== "object") return false;
  const draft = value as GafferDiditReviewDraft;
  return ["approve", "resubmit", "decline"].includes(draft.decision) &&
    typeof draft.sessionId === "string" && draft.sessionId.length > 0 && draft.sessionId.length <= 160 &&
    !!draft.event && (draft.event.id === null || typeof draft.event.id === "string" && draft.event.id.length <= 200) &&
    (draft.event.at === null || Number.isSafeInteger(draft.event.at) && draft.event.at >= 0);
}

type Step = { node_id: string; feature: string; label: string };

export function GafferDiditReviewCard({ draft, token, accountId, bookingId, onDone }: {
  draft: GafferDiditReviewDraft; token: string; accountId: string; bookingId: string; onDone: (message: string) => void;
}) {
  const review = useAction(api.didit.adminReview);
  const loadOptions = useAction(api.didit.adminResubmissionOptions);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [locked, setLocked] = useState(false);
  const [message, setMessage] = useState("");
  const [reason, setReason] = useState("");
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const inFlight = useRef(false);
  const requestId = useRef(createClientRequestId().replace(/_/g, "-"));
  const title = draft.decision === "approve" ? "Approve verification" : draft.decision === "decline" ? "Decline verification" : "Request resubmission";

  async function openReview() {
    if (inFlight.current || locked) return;
    setOpen(true);
    if (draft.decision !== "resubmit" || steps) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const result = await withActionDeadline(loadOptions({
        token, bookingId: bookingId as Id<"bookings">, expectedSessionId: draft.sessionId, expectedReviewEvent: draft.event,
      }), "Loading verification steps timed out");
      setSteps(result);
      if (!result.length) setMessage("Didit has no steps available for resubmission. Refresh Verification.");
    } catch {
      setMessage("Couldn’t load current Didit steps. Refresh Verification before retrying.");
      setLocked(true);
    } finally { inFlight.current = false; setBusy(false); }
  }

  async function confirm() {
    const note = reason.trim();
    if (inFlight.current || locked || note.length < 5 || note.length > 400 ||
        draft.decision === "resubmit" && (!steps || !selected.length)) return;
    inFlight.current = true;
    setBusy(true);
    setMessage("");
    try {
      const result = await withActionDeadline(review({
        token, bookingId: bookingId as Id<"bookings">, expectedOwnerAccountId: accountId as Id<"accounts">, decision: draft.decision,
        expectedSessionId: draft.sessionId, expectedReviewEvent: draft.event,
        note, requestId: requestId.current,
        ...(draft.decision === "resubmit" ? {
          resubmissionSessionId: draft.sessionId,
          resubmissionNodes: steps!.filter(step => selected.includes(step.feature + ":" + step.node_id))
            .map(({ node_id, feature }) => ({ node_id, feature })),
        } : {}),
      }), "Didit decision timed out");
      const expected = draft.decision === "approve" ? ["verified", "Approved"] :
        draft.decision === "decline" ? ["rejected", "Declined"] : ["requires_input", "Resubmitted"];
      if (result.status !== expected[0] || result.providerStatus !== expected[1]) throw Error("Unconfirmed decision");
      onDone("Didit confirmed the decision and the rental was synced. Check the rental for its current status.");
    } catch {
      setLocked(true);
      setMessage("Decision not confirmed. Check the current Didit and rental status before making another decision.");
    } finally { inFlight.current = false; setBusy(false); }
  }

  if (!open) return <button type="button" onClick={() => void openReview()} disabled={locked}
    className="min-h-11 rounded-lg border border-amber-200/30 px-3 text-xs text-amber-100">Review {title.toLowerCase()}</button>;
  return <section aria-label="Didit decision draft" className="space-y-3 rounded-xl border border-amber-200/25 bg-amber-200/5 p-3">
    <p className="text-sm font-semibold text-amber-100">{title}</p>
    <p className="text-xs text-white/70">This updates Didit and the selected rental. Review the case before confirming.</p>
    {draft.decision === "resubmit" && steps && <fieldset className="space-y-2">
      <legend className="text-xs text-white/75">Choose steps to repeat</legend>
      {steps.map(step => {
        const key = step.feature + ":" + step.node_id;
        return <label key={key} className="flex items-center gap-2 text-sm text-white/85">
          <input type="checkbox" checked={selected.includes(key)} disabled={busy || locked}
            onChange={event => setSelected(current => event.target.checked ? [...current, key] : current.filter(item => item !== key))} />
          {step.label}
        </label>;
      })}
    </fieldset>}
    <label className="block space-y-1 text-xs text-white/75">Review reason
      <textarea value={reason} onChange={event => setReason(event.target.value)} maxLength={400} disabled={busy || locked}
        className="block w-full rounded-lg border border-white/15 bg-black/20 p-2 text-sm text-white" />
    </label>
    {message && <p role="status" className="text-xs text-amber-100">{message}</p>}
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={busy || locked || reason.trim().length < 5 || draft.decision === "resubmit" && !selected.length}
        onClick={() => void confirm()} className="min-h-11 rounded-lg bg-amber-200 px-3 text-xs font-semibold text-black disabled:opacity-40">
        {busy ? "Working…" : "Confirm decision"}
      </button>
      <button type="button" disabled={busy} onClick={() => { if (locked) onDone("Decision not confirmed. Refresh Verification before retrying."); else setOpen(false); }}
        className="min-h-11 rounded-lg border border-white/20 px-3 text-xs text-white">{locked ? "Close" : "Cancel"}</button>
    </div>
  </section>;
}
