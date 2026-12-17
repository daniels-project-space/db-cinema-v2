"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useConvex, useMutation, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import type { Id } from "@cvx/_generated/dataModel";
import { withActionDeadline } from "@/lib/withActionDeadline";

type Decision = "approve" | "reject";
type ModerationRequest = {
  key: string;
  token: string;
  reviewId: Id<"reviews">;
  submissionDate: number;
  failed: boolean;
};

const moderationTimeout = "Review moderation timed out";

function moderationNotice(status: "approved" | "rejected", noteShared: boolean) {
  if (status === "approved") return "Review approved and published.";
  return noteShared
    ? "Review kept private. The renter can see your note and revise it."
    : "Review kept private. The renter can revise it.";
}

export function NativeReviewModeration() {
  const [token, setToken] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [sharedNotes, setSharedNotes] = useState<Record<string, boolean>>({});
  const [operation, setOperation] = useState<{ key: string; phase: "saving" | "checking" | "unconfirmed" } | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [invalidNote, setInvalidNote] = useState<string | null>(null);
  const activeRequest = useRef<ModerationRequest | null>(null);
  const activeStatusRead = useRef<ModerationRequest | null>(null);
  const readAttempt = useRef(0);
  const convex = useConvex();
  useEffect(() => {
    setToken(localStorage.getItem("dbc_admin"));
    function syncAdminSession(event: StorageEvent) {
      if (event.key === "dbc_admin" || event.key === null) changeAdminSession(localStorage.getItem("dbc_admin"));
    }
    window.addEventListener("storage", syncAdminSession);
    return () => {
      window.removeEventListener("storage", syncAdminSession);
      activeRequest.current = null;
    };
  }, []);
  const authorized = useQuery(api.bookings.adminAuthorized, token ? { token } : "skip");
  const queue = useQuery(api.reviews.adminPendingNative, token && authorized === true ? { token, limit: 60 } : "skip");
  const moderate = useMutation(api.reviews.moderateNative);

  function changeAdminSession(value: string | null) {
    activeRequest.current = null;
    setToken(value);
    setOperation(null);
    setNotes({});
    setSharedNotes({});
    setError("");
    setInvalidNote(null);
    setNotice("");
  }

  function enter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = input.trim();
    if (!value) return;
    localStorage.setItem("dbc_admin", value);
    changeAdminSession(value);
    setInput("");
  }

  function lock() {
    localStorage.removeItem("dbc_admin");
    changeAdminSession(null);
  }

  function finish(request: ModerationRequest, status: "approved" | "rejected", noteShared: boolean) {
    if (activeRequest.current !== request) return;
    activeRequest.current = null;
    setOperation(null);
    setError("");
    setNotice(moderationNotice(status, noteShared));
    setNotes(current => ({ ...current, [request.key]: "" }));
    setSharedNotes(current => ({ ...current, [request.key]: false }));
  }

  async function checkStatus(request: ModerationRequest) {
    if (activeRequest.current !== request || activeStatusRead.current === request) return;
    activeStatusRead.current = request;
    setOperation({ key: request.key, phase: "checking" });
    setError("");
    try {
      const { token, reviewId, submissionDate } = request;
      const status = await withActionDeadline(
        convex.query(api.reviews.adminNativeModerationStatus, { token, reviewId, submissionDate, readAttempt: ++readAttempt.current }),
        "Review status check timed out",
      );
      if (activeRequest.current !== request) return;
      if (status.status === "approved" || status.status === "rejected") {
        finish(request, status.status, status.status === "rejected" && status.noteShared);
        return;
      }
      if (status.status === "changed" || status.status === "unauthorized") {
        activeRequest.current = null;
        setOperation(null);
        setError(status.status === "changed" ? "This submission changed. Review the current submission before deciding." : "Admin access expired. Unlock the queue to continue.");
        return;
      }
      if (request.failed) {
        activeRequest.current = null;
        setOperation(null);
        setError("The decision wasn’t saved. This review is still pending.");
        return;
      }
      setOperation({ key: request.key, phase: "unconfirmed" });
      setError("This review is still pending. Check again before sending another decision.");
    } catch {
      if (activeRequest.current !== request) return;
      setOperation({ key: request.key, phase: "unconfirmed" });
      setError("Couldn’t check the review status. Try the status check again.");
    } finally {
      if (activeStatusRead.current === request) activeStatusRead.current = null;
    }
  }

  async function decide(reviewId: Id<"reviews">, submissionDate: number, decision: Decision, noteField?: HTMLTextAreaElement | null) {
    if (!token || authorized !== true || activeRequest.current) return;
    const key = `${reviewId}:${submissionDate}`;
    const note = decision === "reject" ? notes[key]?.trim() : undefined;
    if (decision === "reject" && (!note || note.length < 5)) {
      setInvalidNote(key);
      setError("");
      setNotice("");
      noteField?.focus({ preventScroll: true });
      noteField?.scrollIntoView({ block: "center" });
      return;
    }
    const request = { key, token, reviewId, submissionDate, failed: false };
    activeRequest.current = request;
    setOperation({ key, phase: "saving" });
    setInvalidNote(null);
    setError("");
    setNotice("");
    const shareNoteWithRenter = decision === "reject" && sharedNotes[key] === true;
    let timedOut = false;
    const result = moderate({ token, reviewId, submissionDate, decision, ...(note ? { note } : {}), ...(shareNoteWithRenter ? { shareNoteWithRenter } : {}) })
      .then(receipt => {
        if (receipt?.status === (decision === "approve" ? "approved" : "rejected")) {
          finish(request, receipt.status, shareNoteWithRenter);
        } else {
          void checkStatus(request);
        }
      }, () => {
        if (activeRequest.current !== request) return;
        // A pre-deadline rejection can be retried after reviewing the current submission.
        // After the deadline, use the same read path as any other uncertain outcome.
        if (timedOut) {
          request.failed = true;
          void checkStatus(request);
        } else {
          activeRequest.current = null;
          setOperation(null);
          setError("Couldn’t save the decision. Check the current submission and try again.");
        }
      });
    try {
      await withActionDeadline(result, moderationTimeout);
    } catch {
      timedOut = true;
      void checkStatus(request);
    }
  }

  return <section aria-label="Website review moderation" className="mt-5 space-y-4">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="text-[10px] font-semibold uppercase tracking-[.18em] text-[#d4a574]">Renter feedback</p><h2 className="mt-1 font-display text-2xl text-[#f3e8db]">Review submissions</h2><p className="mt-1 text-sm text-white/50">New reviews stay private until approved.</p></div>
      {token && <button type="button" onClick={lock} className="rounded-lg border border-white/10 px-3 py-2 text-xs text-white/55 hover:text-white/85">Lock admin</button>}
    </header>

    {!token && <form onSubmit={enter} className="max-w-md rounded-2xl border border-white/10 bg-white/[.035] p-4">
      <label htmlFor="review-admin-passcode" className="text-xs text-white/70">Admin passcode</label>
      <div className="mt-2 flex gap-2"><input id="review-admin-passcode" type="password" autoComplete="current-password" value={input} onChange={event => setInput(event.target.value)} className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/25 px-3 py-2.5 text-sm text-white outline-none focus:border-[#d4a574]/60"/><button className="rounded-lg bg-[#c89b6d] px-4 text-xs font-semibold text-[#21170e]">Unlock</button></div>
    </form>}
    {token && authorized === false && <p role="alert" className="rounded-xl border border-rose-300/15 bg-rose-300/[.05] p-3 text-sm text-rose-100/75">Admin access was not accepted. Return to the admin page to sign in again.</p>}
    {authorized === true && queue === undefined && <p role="status" className="text-sm text-white/50">Loading submissions…</p>}
    {token && authorized === true && queue?.authorized && queue.items.length === 0 && <div className="rounded-2xl border border-white/10 bg-white/[.025] p-5 text-sm text-white/55">No reviews need attention.</div>}
    {token && authorized === true && queue?.authorized && queue.items.map(review => {
      const key = `${review._id}:${review.date}`;
      const noteId = `moderation-note-${review._id}`;
      const noteErrorId = `${noteId}-error`;
      const noteInvalid = invalidNote === key;
      const editingDisabled = operation?.key === key;
      return <article key={key} data-testid="review-moderation-card" className="overflow-hidden rounded-2xl border border-white/[.09] bg-[#171615]/90 shadow-[0_18px_50px_-36px_#000]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[.07] px-4 py-3"><div className="min-w-0"><h3 className="truncate text-sm font-semibold text-white/90">{review.author}</h3><p className="mt-1 text-[11px] text-white/45">{review.product ?? "Rental review"} · {review.rating}/5 stars · {new Date(review.date).toLocaleDateString("en-GB")}</p></div>
          {review.bookingId && <a href={`/admin?rental=${encodeURIComponent(String(review.bookingId))}`} className="rounded-lg border border-white/10 px-3 py-2 text-[11px] text-white/65 hover:border-[#d4a574]/35 hover:text-[#f1c48f]">Open rental ↗</a>}
        </div>
        <p className="whitespace-pre-wrap break-words px-4 py-4 text-sm leading-6 text-white/75">{review.text}</p>
        {review.incentivized && <p className="px-4 pb-2 text-[10px] text-[#dfb57f]">Disclosure: incentivised {review.prizeEntry ? "· story prize entry" : review.encoreReward ? "· Encore benefit" : ""}</p>}
        <div className="space-y-3 border-t border-white/[.07] bg-black/10 p-4">
          <label htmlFor={noteId} className="block text-[10px] font-medium uppercase tracking-[.12em] text-white/55">Rejection note</label>
          {noteInvalid && <p id={noteErrorId} role="alert" className="text-xs text-rose-200">Enter at least 5 characters for the rejection reason.</p>}
          <textarea id={noteId} aria-label={`Rejection note for ${review.author}`} aria-invalid={noteInvalid || undefined} aria-describedby={noteInvalid ? noteErrorId : undefined} disabled={editingDisabled} maxLength={500} value={notes[key] ?? ""} onChange={event => {
            const value = event.target.value;
            setNotes(current => ({ ...current, [key]: value }));
            if (noteInvalid && value.trim().length >= 5) setInvalidNote(null);
          }} placeholder="Required only if rejecting" rows={2} className="w-full resize-y rounded-xl border border-white/10 bg-black/20 px-3 py-2.5 text-xs leading-5 text-white/80 outline-none placeholder:text-white/30 focus:border-[#d4a574]/50 aria-invalid:border-rose-300/50" />
          <label className="flex min-h-10 items-center gap-2 text-xs text-white/70">
            <input type="checkbox" disabled={editingDisabled} checked={sharedNotes[key] === true} onChange={event => setSharedNotes(current => ({ ...current, [key]: event.target.checked }))} className="size-4 shrink-0 accent-[#d4a574]"/>
            Share this note with the renter
          </label>
          <div className="flex flex-wrap gap-2"><button type="button" disabled={operation !== null} onClick={() => void decide(review._id, review.date, "approve")} className="min-h-11 rounded-lg bg-[#c89b6d] px-4 text-xs font-semibold text-[#21170e] disabled:opacity-50">Approve & publish</button><button type="button" disabled={operation !== null} onClick={event => void decide(review._id, review.date, "reject", event.currentTarget.closest("article")?.querySelector("textarea"))} className="min-h-11 rounded-lg border border-white/15 px-4 text-xs text-white/70 hover:border-rose-200/30 hover:text-rose-100 disabled:opacity-50">Keep private</button></div>
        </div>
      </article>;
    })}
    {operation?.phase === "saving" && <p role="status" className="text-sm text-white/65">Saving decision…</p>}
    {operation?.phase === "checking" && <p role="status" className="text-sm text-white/65">Checking review status…</p>}
    {notice && <p role="status" className="text-sm text-emerald-200/80">{notice}</p>}
    {error && <p role="alert" className="text-sm text-rose-200/80">{error}</p>}
    {operation?.phase === "unconfirmed" && <button type="button" onClick={() => {
      if (activeRequest.current) void checkStatus(activeRequest.current);
    }} className="min-h-10 rounded-lg border border-white/15 px-4 text-xs text-white/80">Check review status</button>}
  </section>;
}
