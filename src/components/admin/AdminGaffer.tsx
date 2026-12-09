"use client";

import { useEffect, useRef, useState } from "react";
import { useAction, useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import { accountControls, type AccountControl } from "./accountControlSearch";
import { AuthenticatedBookingDownload } from "@/components/account/AuthenticatedBookingDownload";

export function AdminGaffer({ token, accountId, bookingId, onOpenControl, onSearchCustomer }: { token: string; accountId: string; bookingId: string; onOpenControl?: (control: AccountControl) => void; onSearchCustomer?: (email: string) => void }) {
  return <ScopedAdminGaffer key={JSON.stringify([token, accountId, bookingId])} token={token} accountId={accountId} bookingId={bookingId} onOpenControl={onOpenControl} onSearchCustomer={onSearchCustomer} />;
}

function ScopedAdminGaffer({ token, accountId, bookingId, onOpenControl, onSearchCustomer }: { token: string; accountId: string; bookingId: string; onOpenControl?: (control: AccountControl) => void; onSearchCustomer?: (email: string) => void }) {
  const ask = useAction((api as any).adminGaffer.answer);
  const setStarred = useMutation((api as any).accountAdmin.setStarredFromRental);
  const addNote = useMutation((api as any).accountAdmin.addNote);
  const setEncoreLevel = useMutation((api as any).accountAdmin.setEncoreLevel);
  const grantCredit = useMutation((api as any).accountCredits.grantAdmin);
  const [question, setQuestion] = useState("");
  const [turns, setTurns] = useState<{ question: string; answer: string; controlIds: string[]; customerSearchEmail?: string; invoiceReady?: true }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [proposal, setProposal] = useState<"star" | "unstar" | "note" | "encore" | "credit" | null>(null);
  const [credit, setCredit] = useState<{ amount: number; reason: string; expectedRevision: number; accountLabel: string; requestId: string } | null>(null);
  const [encore, setEncore] = useState<{ level: "automatic" | 1 | 2 | 3; expectedLevel: "automatic" | 1 | 2 | 3; expectedRevision: number; requestId: string; reason: string } | null>(null);
  const [note, setNote] = useState("");
  const noteRequestId = useRef<string | null>(null);
  const starRequest = useRef<{ revision: number; requestId: string } | null>(null);
  const scope = `${token}:${accountId}:${bookingId}`;
  const currentScope = useRef(scope);
  currentScope.current = scope;
  useEffect(() => { setQuestion(""); setTurns([]); setError(""); setBusy(false); setProposal(null); }, [scope]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !question.trim()) return;
    setBusy(true);
    setError("");
    setProposal(null);
    const submittedQuestion = question.trim();
    try {
      const result = await ask({ token, accountId, bookingId, question: submittedQuestion, previousQuestions: turns.slice(-4).map(turn => turn.question.slice(0, 300)), previousAnswers: turns.slice(-4).map(turn => turn.answer.slice(0, 1600)) });
      if (currentScope.current === scope) {
        setTurns(current => [...current, { question: submittedQuestion, answer: result.answer, controlIds: Array.isArray(result.controlIds) ? result.controlIds : [], ...(typeof result.customerSearchEmail === "string" ? { customerSearchEmail: result.customerSearchEmail } : {}), ...(result.invoiceReady === true ? { invoiceReady: true as const } : {}) }].slice(-5));
        const validLevel = (value: unknown): value is "automatic" | 1 | 2 | 3 => value === "automatic" || value === 1 || value === 2 || value === 3;
        const validEncore = result.proposedAction === "encore" && validLevel(result.encoreLevel) && validLevel(result.expectedEncoreLevel) && Number.isSafeInteger(result.expectedEncoreRevision) && result.expectedEncoreRevision >= 0 && typeof result.encoreReason === "string" && !!result.encoreReason.trim();
        setEncore(validEncore ? { level: result.encoreLevel, expectedLevel: result.expectedEncoreLevel, expectedRevision: result.expectedEncoreRevision, requestId: crypto.randomUUID(), reason: result.encoreReason } : null);
        const validStar = (result.proposedAction === "star" || result.proposedAction === "unstar") && Number.isSafeInteger(result.expectedStarRevision) && result.expectedStarRevision >= 0;
        const validCredit = result.proposedAction === "credit" && Number.isFinite(result.creditAmount) && result.creditAmount > 0 && Number.isSafeInteger(Math.round(result.creditAmount * 100)) && Number.isSafeInteger(result.expectedCreditRevision) && result.expectedCreditRevision >= 0 && typeof result.creditReason === "string" && !!result.creditReason.trim() && typeof result.creditAccountLabel === "string" && !!result.creditAccountLabel.trim();
        setCredit(validCredit ? { amount: result.creditAmount, reason: result.creditReason, expectedRevision: result.expectedCreditRevision, accountLabel: result.creditAccountLabel, requestId: crypto.randomUUID() } : null);
        starRequest.current = validStar ? { revision: result.expectedStarRevision, requestId: crypto.randomUUID() } : null;
        setProposal(validStar || (result.proposedAction === "note" && typeof result.noteText === "string" && result.noteText.trim()) || validEncore || validCredit ? result.proposedAction : null);
        setNote(result.proposedAction === "note" && typeof result.noteText === "string" ? result.noteText : "");
        noteRequestId.current = null;
        setQuestion(current => current.trim() === submittedQuestion ? "" : current);
      }
    } catch {
      if (currentScope.current === scope) setError("Gaffer couldn't check this rental. Please try again.");
    } finally {
      if (currentScope.current === scope) setBusy(false);
    }
  }

  async function confirmProposal() {
    if (!proposal || busy) return;
    const action = proposal;
    setBusy(true);
    setError("");
    try {
      if (action === "note") {
        noteRequestId.current ??= crypto.randomUUID();
        await addNote({ token, accountId, bookingId, text: note, requestId: noteRequestId.current });
      } else if (action === "credit") {
        if (!credit) throw Error("Credit proposal unavailable.");
        await grantCredit({ token, accountId, bookingId, amount: credit.amount, reason: credit.reason, expectedRevision: credit.expectedRevision, requestId: credit.requestId });
      } else if (action === "encore") {
        if (!encore) throw Error("Encore proposal unavailable.");
        await setEncoreLevel({ token, accountId, bookingId, ...encore });
      } else {
        if (!starRequest.current) throw Error("Star proposal unavailable.");
        await setStarred({ token, accountId, bookingId, starred: action === "star", expectedRevision: starRequest.current.revision, requestId: starRequest.current.requestId });
      }
      if (currentScope.current === scope) {
        setProposal(null);
        setTurns(current => [...current, { question: "Confirmed", answer: action === "note" ? "Private note saved." : action === "credit" ? "Account credit issued." : action === "encore" ? "Encore assignment updated." : action === "star" ? "Customer starred." : "Customer unstarred.", controlIds: [] }].slice(-5));
      }
    } catch {
      if (currentScope.current === scope) setError("Couldn't update the customer. Please try again.");
    } finally {
      if (currentScope.current === scope) setBusy(false);
    }
  }

  return <section aria-label="Private Gaffer assistant" className="rounded-2xl border border-amber-200/20 bg-white/[0.04] p-4">
    <h3 className="font-semibold text-amber-100">Ask Gaffer</h3>
    <p className="mt-1 text-xs text-neutral-400">Staff-only assistant · suggestions change nothing until you choose the named action.</p>
    {turns.length > 0 && <div aria-label="Gaffer conversation" aria-live="polite" className="mt-3 max-h-72 space-y-3 overflow-y-auto text-sm">
      {turns.map((turn, index) => <div key={`${index}:${turn.question}`} className="space-y-1"><p className="text-amber-100/80">{turn.question}</p><p className="whitespace-pre-wrap text-neutral-100">{turn.answer}</p>{turn.invoiceReady && <AuthenticatedBookingDownload
        bookingId={bookingId} expectedAccountId={accountId} token={token} kind="invoice" label="Download invoice PDF"
        className="min-h-11 rounded-lg border border-amber-200/30 px-3 text-xs text-amber-100 hover:bg-amber-200/10"
      />}{turn.customerSearchEmail && onSearchCustomer && <button type="button" onClick={() => onSearchCustomer(turn.customerSearchEmail!)} className="rounded-lg border border-amber-200/30 px-3 py-1.5 text-xs text-amber-100 hover:bg-amber-200/10">Search customer directory</button>}{onOpenControl && <div className="flex flex-wrap gap-2">{turn.controlIds.map(id => accountControls.find(control => control.id === id)).filter((control): control is AccountControl => Boolean(control)).map(control => <button type="button" key={control.id} onClick={() => onOpenControl(control)} className="rounded-lg border border-amber-200/30 px-3 py-1.5 text-xs text-amber-100 hover:bg-amber-200/10">Open {control.label}</button>)}</div>}</div>)}
    </div>}
    {proposal && <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-amber-200/25 bg-amber-200/5 p-3" role="group" aria-label="Review proposed account action"><span className="mr-auto text-sm text-amber-100">{proposal === "note" ? <>Save private note: <span className="whitespace-pre-wrap break-words">{note}</span></> : proposal === "credit" && credit ? <>Add £{credit.amount.toFixed(2)} account credit to <strong>{credit.accountLabel}</strong>. Reason: <span className="whitespace-pre-wrap break-words">{credit.reason}</span>. A message will appear in their account chat.</> : proposal === "encore" && encore ? <>Manual Encore: {encore.expectedLevel} → {encore.level}. This changes benefits; earned progress stays separate. Reason: <span className="whitespace-pre-wrap break-words">{encore.reason}</span></> : proposal === "star" ? "Star this customer?" : "Remove customer star?"}</span><button type="button" disabled={busy} onClick={() => void confirmProposal()} className="rounded-lg bg-amber-200 px-3 py-2 text-xs font-semibold text-black disabled:opacity-40">{proposal === "credit" ? "Add account credit" : proposal === "encore" ? "Update Encore tier" : proposal === "note" ? "Save private note" : proposal === "star" ? "Star customer" : "Remove star"}</button><button type="button" disabled={busy} onClick={() => setProposal(null)} className="rounded-lg border border-white/20 px-3 py-2 text-xs text-white disabled:opacity-40">Dismiss suggestion</button></div>}
    <form onSubmit={submit} className="mt-3 flex gap-2">
      <input aria-label="Question for Gaffer" value={question} onChange={event => setQuestion(event.target.value)} maxLength={1000} placeholder="Ask about this rental…" className="min-w-0 flex-1 rounded-xl border border-white/15 bg-black/20 px-3 py-2 text-sm text-white" />
      <button type="submit" disabled={busy || !question.trim()} className="rounded-xl bg-amber-200 px-3 py-2 text-sm font-semibold text-black disabled:opacity-40">{busy ? "Checking…" : "Ask"}</button>
    </form>
    {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}
  </section>;
}
