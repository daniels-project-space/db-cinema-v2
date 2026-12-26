"use client";
import { CaseEvidencePackDownload } from "./CaseEvidencePackDownload";
import { MediationControls } from "./MediationControls";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";

const CASE_TYPES = [
  ["damage", "Damage"],
  ["loss", "Loss"],
  ["theft", "Theft"],
  ["insurance_follow_up", "Insurance follow-up"],
  ["other", "Other"],
] as const;
type CaseType = typeof CASE_TYPES[number][0];

export function RentalCasePanel({ token, bookingId }: { token: string; bookingId: string }) {
  return <><RentalCaseForm key={JSON.stringify([token, bookingId])} token={token} bookingId={bookingId}/><CaseEvidencePackDownload token={token} bookingId={bookingId}/><MediationControls token={token} bookingId={bookingId}/></>;
}

function RentalCaseForm({ token, bookingId }: { token: string; bookingId: string }) {
  const schedule = useQuery(api.returnInspections.schedule, { token, bookingId: bookingId as any });
  const openCase = useMutation(api.returnInspections.openCase);
  const [itemKey, setItemKey] = useState(""), [caseType, setCaseType] = useState<CaseType>("damage"), [details, setDetails] = useState(""), [confirm, setConfirm] = useState(false), [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const [matches, setMatches] = useState<Array<{id:string;status:string;openedAt:number}>>([]);
  const storageKey = `dbc-case-recovery:${bookingId}`;
  const pending = useRef<{ fingerprint: string; requestId: string } | null>(null), submitLock = useRef(false);
  const [storageReady, setStorageReady] = useState(false), [recovering, setRecovering] = useState(false);
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (saved) {
        const value = JSON.parse(saved);
        if (!/^[a-f0-9]{64}$/.test(value.fingerprint) || !/^[a-zA-Z0-9-]{16,80}$/.test(value.requestId)) throw Error("Invalid recovery record");
        pending.current = { fingerprint: value.fingerprint, requestId: value.requestId };
        setRecovering(true);
      }
      setStorageReady(true);
    } catch { setMessage("Case recovery is unavailable in this browser. Do not submit another case until the team checks the existing records."); }
  }, [storageKey]);
  useEffect(() => {
    if (!storageReady || !pending.current || !schedule?.cases.some(record => record.requestId === pending.current?.requestId)) return;
    try { sessionStorage.removeItem(storageKey); } catch { setMessage("The case was opened, but its recovery record could not be cleared. Check the existing case before proceeding."); setStorageReady(false); return; }
    pending.current = null; setRecovering(false); setConfirm(false); setItemKey(""); setCaseType("damage"); setDetails("");
    setMessage("Internal case opened. Review its status under Return inspection & cases.");
  }, [schedule, storageKey, storageReady]);
  const ready = storageReady && !!itemKey && details.trim().length >= 10 && details.trim().length <= 2000;
  async function submit(reviewedMatches?: Array<{id:string;status:string;openedAt:number}>) {
    if (!confirm || !ready || busy || submitLock.current) return;
    submitLock.current = true;
    setBusy(true); setMessage("");
    let submitted = false;
    try {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([itemKey, caseType, details.trim()])));
      const fingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
      if (pending.current && pending.current.fingerprint !== fingerprint) throw Error("An earlier case request is unresolved. Re-enter its exact item, type and details to retry, or check the existing case records before proceeding.");
      if (!pending.current) {
        const next = { fingerprint, requestId: crypto.randomUUID() };
        sessionStorage.setItem(storageKey, JSON.stringify(next));
        pending.current = next; setRecovering(true);
      }
      submitted = true;
      await openCase({ token, bookingId: bookingId as any, itemKey, caseType, details: details.trim(), requestId: pending.current.requestId, confirmed: true, ...(reviewedMatches ? { reviewedMatches: reviewedMatches as any } : {}) });
      sessionStorage.removeItem(storageKey);
      setConfirm(false); setDetails(""); setItemKey(""); setCaseType("damage"); pending.current = null;
      setRecovering(false); setMatches([]);
      setMessage(`${caseType === "insurance_follow_up" ? "Insurance follow-up" : "Internal case"} opened. Review it under Return inspection & cases.`);
    } catch (error: any) {
      if (error?.data?.code === "CASE_MATCH_REVIEW" && Array.isArray(error.data.matches) && error.data.matches.length && error.data.matches.every((match:any) => typeof match.id === "string" && ["open", "closed"].includes(match.status) && Number.isFinite(match.openedAt))) {
        setMatches(error.data.matches); setMessage("");
      } else { setMatches([]); setMessage(error?.data?.code === "CASE_MATCH_REVIEW" ? "The matching case history changed. Check the existing case records before retrying." : submitted ? "We couldn’t confirm whether the case opened. Check Return inspection & cases; if needed, retry with the same item, type and details." : error instanceof Error ? error.message : "The case request could not be prepared. Check the existing case before retrying."); }
    }
    finally { submitLock.current = false; setBusy(false); }
  }
  return <details data-testid="admin-rental-case" className="group mt-3 min-w-0 overflow-hidden rounded-2xl border border-[#b48a5e]/30 bg-[radial-gradient(ellipse_at_bottom_right,rgba(202,153,94,.1),transparent_55%),linear-gradient(145deg,rgba(42,43,46,.96),rgba(23,24,27,.98))] text-sm shadow-[inset_0_1px_rgba(255,255,255,.09),0_12px_35px_#0003] backdrop-blur-xl">
    <summary className="flex min-h-16 cursor-pointer items-center gap-3 bg-[#c8986510] px-4 py-3 text-left text-[#f2e7da] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-amber-100 [&::-webkit-details-marker]:hidden"><span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-[#d5a474]/25 bg-[#d5a474]/10 text-[#e8bb84]"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-5 w-5"><path d="M12 3 4.5 6v5.5c0 4.4 2.8 7.7 7.5 9.5 4.7-1.8 7.5-5.1 7.5-9.5V6L12 3Z"/><path d="M12 8v4m0 3h.01"/></svg></span><span className="min-w-0 flex-1"><span className="block text-[10px] font-semibold uppercase tracking-[.16em] text-[#d8a66f]">Rental case</span><span className="mt-1 block font-semibold leading-5">Record an issue</span></span><span aria-hidden="true" className="text-lg text-[#d5a474] transition-transform motion-reduce:transition-none group-open:rotate-45">＋</span></summary>
    <div className="space-y-4 border-t border-white/10 p-4">
      <p className="rounded-xl border border-[#d5a474]/15 bg-[#d5a474]/[.06] p-3 text-xs leading-5 text-[#d8c5ad]">Internal record only · insurer not contacted. No card is charged. The rental chat, if present, is archived; available verification copies are protected while the case is open.</p>
      {recovering && matches.length === 0 && <p className="rounded-xl border border-amber-300/25 bg-amber-300/5 p-3 text-xs leading-5 text-amber-100">A previous case request is being checked. If it is not listed yet, re-enter the exact item and details and review before retrying. Do not start a different case until its outcome is known.</p>}
      <label className="block text-xs font-medium text-white/75">Case type<select aria-label="Case type" value={caseType} disabled={busy} onChange={event => { setCaseType(event.target.value as CaseType); setConfirm(false); setMatches([]); }} className="mt-2 min-h-11 w-full rounded-xl border border-white/10 bg-[#202020] px-3 py-2 text-sm text-white/85 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">{CASE_TYPES.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
      {caseType === "insurance_follow_up" && <p className="rounded-xl border border-sky-300/15 bg-sky-300/[.05] p-3 text-xs leading-5 text-sky-100/80">Internal preparation only. This does not file a claim or confirm cover.</p>}
      <label className="block text-xs font-medium text-white/75">Affected item<select aria-label="Affected case item" value={itemKey} disabled={busy || !schedule} onChange={event => { setItemKey(event.target.value); setConfirm(false); setMatches([]); }} className="mt-2 min-h-11 w-full rounded-xl border border-white/10 bg-[#202020] px-3 py-2 text-sm text-white/85 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100"><option value="">{schedule ? "Select an item" : "Loading rental items…"}</option>{schedule?.items.map(item => <option key={item.key} value={item.key}>{item.title}</option>)}</select></label>
      <label className="block text-xs font-medium text-white/75">Issue and evidence references · text only<textarea aria-label="Case issue and evidence" value={details} maxLength={2000} rows={3} disabled={busy} onChange={event => { setDetails(event.target.value); setConfirm(false); setMatches([]); }} className="mt-2 min-h-24 w-full rounded-xl border border-white/10 bg-white/[.04] px-3 py-2 text-sm text-white/85 placeholder:text-white/30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100" placeholder="Describe the issue and evidence references. Don’t paste ID details."/></label>
      {matches.length > 0 && <div aria-label="Matching cases" className="overflow-hidden rounded-xl border border-[#b48a5e]/35 bg-[#1d1b18]"><div className="flex items-start gap-3 border-b border-white/10 p-4"><span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-[#d5a474]/25 bg-[#d5a474]/10 text-[#e8bb84]"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-5 w-5"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4M11 8v3m0 3h.01"/></svg></span><div className="min-w-0"><p className="text-[10px] font-semibold uppercase tracking-[.14em] text-[#d8a66f]">Check existing records</p><h5 className="mt-1 text-sm font-semibold text-[#f6eee4]">A matching case already exists</h5><p className="mt-1 text-xs leading-5 text-[#c5b4a0]">This item and issue are already recorded. Review Return inspection &amp; cases before opening another.</p></div></div><div className="space-y-2 p-4"><p className="break-words text-xs font-semibold text-white">{CASE_TYPES.find(([value]) => value === caseType)?.[1]} · {schedule?.items.find(item => item.key === itemKey)?.title}</p><p className="whitespace-pre-wrap break-words text-xs leading-5 text-white/70">{details.trim()}</p><ul className="space-y-2">{matches.map(match => <li key={match.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.07] bg-black/20 px-3 py-2.5 text-xs"><span className="font-medium text-[#e9ddce]">Case · {match.id.slice(-6)}</span><span className="text-[#c9b29a]">{match.status === "open" ? "Open" : "Closed"} · {new Date(match.openedAt).toLocaleDateString("en-GB", { timeZone:"Europe/London" })}</span></li>)}</ul><div className="flex flex-wrap gap-2 pt-1"><button type="button" disabled={busy || !confirm || !ready} onClick={() => void submit(matches)} className="min-h-11 rounded-lg bg-[#c89b6d] px-4 text-xs font-semibold text-[#21170e] disabled:bg-white/10 disabled:text-white/55">Open separate internal case</button><button type="button" disabled={busy} onClick={() => { setMatches([]); setConfirm(false); }} className="min-h-11 rounded-lg border border-white/20 px-4 text-xs text-white/80 disabled:opacity-50">Back to case details</button></div></div></div>}
      {matches.length === 0 && (confirm ? <div aria-label="Review internal case" className="space-y-3 rounded-xl border border-[#d5a474]/25 bg-[#d5a474]/[.05] p-3"><p className="text-[10px] font-semibold uppercase tracking-[.14em] text-[#d8a66f]">Review before opening</p><p className="text-xs font-semibold text-white">{CASE_TYPES.find(([value]) => value === caseType)?.[1]} · {schedule?.items.find(item => item.key === itemKey)?.title}</p><p className="whitespace-pre-wrap break-words text-xs leading-5 text-white/70">{details.trim()}</p><div className="flex flex-wrap gap-2"><button type="button" disabled={busy || !ready} onClick={() => void submit()} className="min-h-11 rounded-lg bg-[#c89b6d] px-4 text-xs font-semibold text-[#21170e] disabled:opacity-50">{busy ? "Opening…" : "Open internal case"}</button><button type="button" disabled={busy} onClick={() => setConfirm(false)} className="min-h-11 rounded-lg border border-white/20 px-4 text-xs text-white/80 disabled:opacity-50">Back to case details</button></div></div> : <button type="button" disabled={!ready || busy} onClick={() => { setConfirm(true); setMessage(""); }} className="min-h-11 rounded-lg border border-[#d5a474]/35 bg-[#d5a474]/10 px-4 text-xs font-semibold text-[#edc89f] disabled:opacity-50">Review case</button>)}
      {message && <p role="status" className="text-xs leading-5 text-amber-100">{message}</p>}
    </div>
  </details>;
}
