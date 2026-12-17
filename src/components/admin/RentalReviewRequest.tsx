"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import { withActionDeadline } from "@/lib/withActionDeadline";

const labels: Record<string, string> = {
  sent: "A review invitation is already recorded. Check the rental chat and email status for delivery details.",
  sending: "A review follow-up is already being sent. Check the rental chat before sending anything else.",
  delivery_uncertain: "Email delivery could not be confirmed. Check the renter’s messages before sending anything else.",
  closed: "The queued invitation was skipped after the rental or recipient changed.",
  not_due: "Available at least 24 hours after the latest scheduled or actual return, once settlement is complete.",
  reviewed: "This rental already has a review.",
  not_settled: "A review cannot be requested yet. Check the pickup, return, verification and security settlement.",
  check_required: "The latest security settlement must be checked before requesting a review.",
  no_account: "A linked customer account is needed for the review form.",
  not_found: "This rental could not be found.",
};

export function RentalReviewRequest({ token, bookingId }: { token: string; bookingId: string }) {
  return <RentalReviewRequestForm key={JSON.stringify([token, bookingId])} token={token} bookingId={bookingId} />;
}

function RentalReviewRequestForm({ token, bookingId }: { token: string; bookingId: string }) {
  const [readAttempt, setReadAttempt] = useState(0);
  const { data: status, failed: statusReadFailed } = useOptionalConvexQuery(api.reviewInvitations.adminStatus, {
    token, bookingId: bookingId as any, ...(readAttempt ? { readAttempt } : {}),
  });
  const statusTimedOut = useChatReadTimeout(status === undefined && !statusReadFailed ? String(readAttempt) : null);
  const statusUnavailable = statusReadFailed || statusTimedOut;
  const send = useMutation(api.reviewInvitations.sendByAdmin);
  const scope = JSON.stringify([token, bookingId]);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [finished, setFinished] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [recheckAttempt, setRecheckAttempt] = useState<number | null>(null);
  const [message, setMessage] = useState<{ scope: string; text: string } | null>(null);
  const pending = useRef(new Set<string>());
  useEffect(() => {
    if (status && status.state !== "ready") {
      setConfirm(null);
      setFinished(false);
      setUncertain(false);
      setMessage(null);
    }
  }, [status?.state]);
  useEffect(() => {
    if (recheckAttempt !== readAttempt || !status || statusReadFailed) return;
    setRecheckAttempt(null);
    if (status.state === "ready") {
      setFinished(false);
      setUncertain(false);
      setMessage({ scope, text: "No invitation is recorded. You can try again." });
    }
  }, [readAttempt, recheckAttempt, scope, status, statusReadFailed]);
  const waitingForUpdate = finished && (status?.state === "ready" || status === undefined);
  const heading = statusUnavailable ? "Review status unavailable" : status === undefined ? "Checking review availability" : status === null ? "Review access unavailable" : waitingForUpdate ? uncertain ? "Check invitation status" : "Review request submitted" : status.state === "ready" ? "Request a review" : status.state === "sent" ? "Review invitation recorded" : status.state === "sending" ? "Review request sending" : status.state === "reviewed" ? "Review received" : status.state === "not_due" ? "Review request not yet due" : status.state === "delivery_uncertain" ? "Review delivery needs checking" : status.state === "closed" ? "Review request closed" : "Review request unavailable";
  async function submit() {
    if (confirm !== scope || pending.current.has(scope) || status?.state !== "ready") return;
    pending.current.add(scope);
    setBusy(scope);
    setMessage(null);
    try {
      const result = await withActionDeadline(send({ token, bookingId: bookingId as any }), "Review invitation timed out");
      setConfirm(current => current === scope ? null : current);
      setFinished(true);
      setMessage({ scope, text: result.state === "sent" ? "A review invitation is recorded. Check the rental chat and email status for delivery details."
        : labels[result.state] ?? "We couldn’t confirm the invitation status. Check the rental chat and email before trying again." });
    } catch {
      setUncertain(true);
      setFinished(true);
      setConfirm(null);
      setMessage({ scope, text: "We couldn’t confirm if the invitation was sent. Check this rental chat before trying again." });
    } finally {
      pending.current.delete(scope);
      setBusy(current => current === scope ? null : current);
    }
  }
  return <details className="group mt-3 overflow-hidden rounded-2xl border border-[#d0a16c]/25 bg-[#1b1a19]/90 text-sm shadow-[0_12px_36px_#0003] backdrop-blur-xl" data-testid="admin-review-request">
    <summary className="flex min-h-16 cursor-pointer items-center gap-3 bg-gradient-to-r from-[#c8986512] to-transparent px-4 py-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-amber-100 [&::-webkit-details-marker]:hidden"><span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-[#d5a474]/25 bg-[#d5a474]/10 text-[#e8bb84]"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-5 w-5"><path d="M2.5 12s3.5-5.5 9.5-5.5 9.5 5.5 9.5 5.5-3.5 5.5-9.5 5.5S2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.5"/></svg></span><span className="min-w-0 flex-1"><span className="block text-[10px] font-semibold uppercase tracking-[.15em] text-[#d8a66f]">Renter feedback</span><span className="mt-1 block font-semibold text-[#f5eadc]">{heading}</span></span><span aria-hidden="true" className="text-lg text-[#d8a66f] transition-transform motion-reduce:transition-none group-open:rotate-45">＋</span></summary>
    <div className="space-y-3 border-t border-white/10 p-4">
    {statusUnavailable && <p role="alert" className="text-xs leading-5 text-amber-100">Couldn’t load the review status.</p>}
    {!statusUnavailable && !waitingForUpdate && confirm !== scope && <p className="rounded-xl border border-white/10 bg-white/[.035] px-3 py-2.5 text-xs leading-5 text-[#c8baaa]">{status === undefined ? "Checking rental eligibility…" : status === null ? "Admin access required." : status.state === "ready" ? "Send a review form in this rental chat. An email is also queued if the account has an email address." : labels[status.state] ?? "This request is unavailable."}</p>}
    {!finished && status?.state === "ready" && (confirm === scope ? <div role="group" aria-label="Review request confirmation" className="rounded-xl border border-[#d5a474]/25 bg-gradient-to-br from-[#c8986510] to-black/10 p-3"><p className="text-[10px] font-semibold uppercase tracking-[.14em] text-[#d8a66f]">Confirm before sending</p><p className="mt-2 text-xs leading-5 text-[#eadbcb]">The review form goes to this rental chat. An email is also queued if the account has an email address.</p><div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={busy === scope} onClick={() => void submit()} className="min-h-11 w-full sm:w-auto sm:flex-1 rounded-xl bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 text-xs font-semibold text-[#21170e] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:opacity-50">{busy === scope ? "Sending…" : "Send review invitation"}</button><button type="button" disabled={busy === scope} onClick={() => setConfirm(null)} className="min-h-11 w-full sm:w-auto rounded-xl border border-white/20 px-4 text-xs text-white/75 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:opacity-50">Back to invitation</button></div></div> : <button type="button" onClick={() => setConfirm(scope)} className="min-h-11 w-full rounded-xl border border-[#d5a474]/35 bg-[#d5a474]/10 px-4 text-xs font-semibold text-[#edc89f] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Review invitation before sending</button>)}
    {message?.scope === scope && (waitingForUpdate || !finished) && <p role="status" className="text-xs leading-5 text-[#ead3b5]">{message.text}</p>}
    {(statusUnavailable || waitingForUpdate || (readAttempt > 0 && status === undefined)) && <button type="button" aria-disabled={!statusUnavailable && status === undefined} onClick={() => {
      if (statusUnavailable || status !== undefined) {
        const nextAttempt = readAttempt + 1;
        if (finished && uncertain) setRecheckAttempt(nextAttempt);
        setReadAttempt(nextAttempt);
      }
    }} className="min-h-11 w-full rounded-xl border border-[#d5a474]/35 px-4 text-xs font-semibold text-[#edc89f] focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100 aria-disabled:opacity-60">{!statusUnavailable && status === undefined ? "Checking status…" : "Check invitation status"}</button>}
    </div>
  </details>;
}
