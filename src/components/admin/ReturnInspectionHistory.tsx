"use client";
import { useEffect, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { api } from "@cvx/_generated/api";

function caseDate(value: number | undefined) {
  if (value === undefined || !Number.isFinite(value) || value <= 0 || !Number.isFinite(new Date(value).getTime())) return "Missing or invalid";
  return new Date(value).toLocaleString("en-GB", {timeZone:"Europe/London",dateStyle:"medium",timeStyle:"short"}) + " London time";
}

function CaseReadRetry({ label, onRetry }: { label: string; onRetry: () => void }) {
  return <div className="mt-2 text-xs text-amber-100">
    <p role="status">{label} couldn’t load.</p>
    <button type="button" onClick={onRetry} className="mt-1 min-h-11 rounded-lg border border-amber-200/30 px-3">Retry {label.toLowerCase()}</button>
  </div>;
}

function CaseUpdates({token,bookingId,caseId,title,open,closedAt,resolution,version}:{token:string;bookingId:string;caseId:string;title:string;open:boolean;closedAt?:number;resolution?:string;version:number}) {
  const [expanded,setExpanded]=useState(false),[details,setDetails]=useState(""),[reviewed,setReviewed]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
  const [reopenReason,setReopenReason]=useState(""),[reopenReview,setReopenReview]=useState(false);
  const [exportReview,setExportReview]=useState(false);
  const exportVersion=useRef<number|null>(null),exportUpdateCount=useRef<number|null>(null),mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  const reopenRequest=useRef<string|null>(null);
  const reviewedVersion=useRef<number|null>(null);
  useEffect(()=>{if(reopenReview)reviewedVersion.current=version;},[reopenReview]);
  const [retryingHistory, setRetryingHistory] = useState(false);
  useEffect(() => {
    if (retryingHistory) setRetryingHistory(false);
  }, [retryingHistory]);
  const historyArgs = expanded && !retryingHistory ? {token, bookingId:bookingId as any, caseId:caseId as any} : "skip";
  const { data: updates, failed: updatesFailed } = useOptionalConvexQuery(api.returnInspections.caseUpdates, historyArgs);
  const { data: reopens, failed: reopensFailed } = useOptionalConvexQuery(api.returnInspections.caseReopens, historyArgs);
  const add=useMutation(api.returnInspections.addCaseUpdate);
  const updateStorageKey=`dbc-case-update-recovery:${bookingId}:${caseId}`;
  const updateRequest=useRef<{requestId:string;fingerprint:string}|null>(null),updateLock=useRef(false);
  const [updateStorageReady,setUpdateStorageReady]=useState(false),[updateRecovering,setUpdateRecovering]=useState(false);
  useEffect(()=>{try{const saved=sessionStorage.getItem(updateStorageKey);if(saved){const value=JSON.parse(saved);if(!/^[a-f0-9]{64}$/.test(value.fingerprint)||!/^[a-zA-Z0-9-]{16,80}$/.test(value.requestId))throw Error("Invalid recovery record");updateRequest.current={fingerprint:value.fingerprint,requestId:value.requestId};setUpdateRecovering(true);}setUpdateStorageReady(true);}catch{setMessage("Update recovery is unavailable in this browser. Check the existing case history before proceeding.");}},[updateStorageKey]);
  useEffect(()=>{if(!updateStorageReady||!updateRequest.current||!updates?.some(update=>update.requestId===updateRequest.current?.requestId))return;try{sessionStorage.removeItem(updateStorageKey);}catch{setUpdateStorageReady(false);setMessage("The update was saved, but its recovery record could not be cleared.");return;}updateRequest.current=null;setUpdateRecovering(false);setReviewed(false);setDetails("");setMessage("Case update saved.");},[updates,updateStorageKey,updateStorageReady]);
  async function saveUpdate(){
    if(busy||updateLock.current||!updateStorageReady)return;
    updateLock.current=true;setBusy(true);setMessage("");let submitted=false;
    try{
      const trimmed=details.trim();const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(trimmed));const fingerprint=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
      if(updateRequest.current&&updateRequest.current.fingerprint!==fingerprint)throw Error("A previous update is unresolved. Re-enter the same details or check the case history before submitting another update.");
      if(!updateRequest.current){const next={requestId:crypto.randomUUID(),fingerprint};sessionStorage.setItem(updateStorageKey,JSON.stringify(next));updateRequest.current=next;setUpdateRecovering(true);}
      submitted=true;await add({token,bookingId:bookingId as any,caseId:caseId as any,details:trimmed,requestId:updateRequest.current.requestId,confirmed:true});
      sessionStorage.removeItem(updateStorageKey);updateRequest.current=null;setUpdateRecovering(false);setDetails("");setReviewed(false);setMessage("Case update saved.");
    }catch(error){setMessage(submitted?"We couldn’t confirm whether the note was saved. Check the case history; if needed, retry with the same details.":error instanceof Error?error.message:"The note could not be prepared. Check the case history before retrying.");}finally{updateLock.current=false;setBusy(false);}
  }
  const exportSummary=useMutation(api.returnInspections.exportCaseSummary);
  const reopenMutation=useMutation(api.returnInspections.reopenCase);
  const reopen=(args:Omit<Parameters<typeof reopenMutation>[0],"expectedVersion">)=>{if(reviewedVersion.current===null)throw Error("Wait for the case version before confirming.");return reopenMutation({...args,expectedVersion:reviewedVersion.current});};
  return <details className="mt-3 rounded-xl border border-[#d5a474]/20 bg-[#d5a474]/[.04]" onToggle={event=>setExpanded(event.currentTarget.open)}><summary className="cursor-pointer break-words px-3 py-3 font-medium text-[#ead2b7]">Case notes & history · {title} · {caseId.slice(-6)}</summary><div className="space-y-3 border-t border-white/10 p-3 [&_p]:break-words">
    <p className="leading-5 text-white/60">Text notes only; files are not uploaded here. This does not submit a claim, notify the renter or charge a card.</p>
    {updatesFailed || reopensFailed ? <div data-testid="case-history-read-error"><CaseReadRetry label="Case history" onRetry={() => setRetryingHistory(true)} /></div> : null}
    {!updatesFailed && (updates===undefined?<p>Loading case updates…</p>:updates.length===0?<p>No updates recorded yet.</p>:<ul className="space-y-2">{updates.map(update=><li key={update._id} className="rounded-lg border border-white/10 bg-black/20 p-3"><p className="text-white/50">{caseDate(update.addedAt)}</p><p className="mt-1 whitespace-pre-wrap break-words text-white/80">{update.details}</p></li>)}</ul>)}
    {reopens?.map(event=><div key={event._id} className="rounded-lg border border-white/10 bg-black/20 p-3"><p>Reopened {caseDate(event.reopenedAt)}</p><p className="mt-1 whitespace-pre-wrap break-words">Reason: {event.reason}</p><p className="mt-1 whitespace-pre-wrap break-words">Prior resolution ({caseDate(event.previousClosedAt)}): {event.previousResolution}</p></div>)}
    {exportReview?<div aria-label="Confirm case summary download" className="rounded-lg border border-[#d5a474]/25 bg-black/20 p-3"><p>This downloads private case details and notes to this device. It does not include ID files or chat attachments, and does not submit a claim.</p><div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={async()=>{if(exportVersion.current===null||exportUpdateCount.current===null)return;setBusy(true);setMessage("");try{const result=await exportSummary({token,bookingId:bookingId as any,caseId:caseId as any,expectedVersion:exportVersion.current,expectedUpdateCount:exportUpdateCount.current,confirmed:true});if(!mounted.current)return;const url=URL.createObjectURL(new Blob([result.report],{type:"text/plain;charset=utf-8"}));try{const link=document.createElement("a");link.href=url;link.download=`db-cinema-case-${caseId}.txt`;link.click();}finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}setExportReview(false);setMessage("Private summary prepared for download. No insurer was contacted.");}catch(error){if(mounted.current)setMessage(error instanceof Error?error.message:"The summary could not be prepared.");}finally{if(mounted.current)setBusy(false);}}} className="min-h-11 rounded-lg bg-[#c89b6d] px-4 font-semibold text-[#21170e] disabled:opacity-50">Confirm download</button><button type="button" disabled={busy} onClick={()=>setExportReview(false)} className="min-h-11 rounded-lg border border-white/20 px-4">Cancel</button></div></div>:<button type="button" disabled={busy||updates===undefined} onClick={()=>{if(!updates)return;exportVersion.current=version;exportUpdateCount.current=updates.length;setExportReview(true);setMessage("");}} className="min-h-11 rounded-lg border border-[#d5a474]/35 px-4 text-[#edc89f] disabled:opacity-50">Download case summary</button>}
    {open&&<>{updateRecovering&&<div role="status" className="flex gap-3 rounded-xl border border-[#b99261]/30 bg-gradient-to-br from-[#30281d] to-[#1d1b18] p-3 text-[#e9d8bd]"><span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[#d5a474]/25 bg-[#d5a474]/10 text-base">↻</span><div><p className="font-semibold text-[#f3e6d5]">Checking your last update</p><p className="mt-1 leading-5 text-[#cbbba8]">If it is not listed yet, re-enter the same details to retry before submitting a different update.</p></div></div>}<label className="block">New evidence or progress<textarea aria-label="Case update" rows={3} maxLength={2000} disabled={busy} value={details} onChange={event=>{setDetails(event.target.value);setReviewed(false);setMessage("");}} className="input mt-2 w-full" /></label>{reviewed?<div className="overflow-hidden rounded-xl border border-[#d5a474]/30 bg-gradient-to-br from-[#29231e] to-[#171716] shadow-[0_8px_24px_#0003]" role="group" aria-label="Review case update"><div className="flex items-center gap-3 border-b border-white/10 px-3 py-3"><span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-[#d5a474]/25 bg-[#d5a474]/10 text-[#e8bb84]"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-5 w-5"><path d="M5 4.5h10l4 4V20H5zM15 4.5v4h4M8 12h8M8 15.5h8"/></svg></span><div><p className="text-[10px] font-semibold uppercase tracking-[.14em] text-[#d8a66f]">Case history</p><p className="mt-1 font-semibold text-[#f5eadc]">Review this update</p></div></div><div className="space-y-3 p-3"><p className="whitespace-pre-wrap break-words leading-5 text-white/80">{details.trim()}</p><p className="leading-5 text-white/50">This note is not saved yet. Saving it adds it to the case only; no customer message or charge is sent.</p><div className="flex flex-wrap gap-2"><button type="button" disabled={busy||!updateStorageReady} onClick={()=>void saveUpdate()} className="min-h-11 rounded-lg bg-[#c89b6d] px-4 font-semibold text-[#21170e] disabled:opacity-50">{busy?"Saving…":"Save case note"}</button><button type="button" disabled={busy} onClick={()=>setReviewed(false)} className="min-h-11 rounded-lg border border-white/20 px-4">Cancel</button></div></div></div>:<button type="button" disabled={busy||!updateStorageReady||details.trim().length<10} onClick={()=>setReviewed(true)} className="min-h-11 rounded-lg border border-[#d5a474]/35 px-4 text-[#edc89f] disabled:opacity-50">Review case note</button>}</>}
    {!open&&<><p className="leading-5 text-amber-100/75">Reopening preserves eligible documents while the case is open. Expired or deleted copies cannot be restored; this does not change payments or submit a claim.</p><label className="block">Reason to reopen<textarea aria-label="Reopen reason" rows={3} maxLength={2000} disabled={busy} value={reopenReason} onChange={event=>{setReopenReason(event.target.value);setReopenReview(false);reopenRequest.current=null;setMessage("");}} className="input mt-2 w-full" /></label>{reopenReview?<div role="group" aria-label="Review case reopening" className="rounded-lg border border-[#d5a474]/25 p-3"><p className="whitespace-pre-wrap break-words">{reopenReason.trim()}</p><p className="mt-2">Previous resolution: {resolution}</p><div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={busy||!closedAt||!resolution} onClick={async()=>{if(!closedAt||!resolution)return;setBusy(true);setMessage("");try{reopenRequest.current??=crypto.randomUUID();const result=await reopen({token,bookingId:bookingId as any,caseId:caseId as any,requestId:reopenRequest.current,reason:reopenReason.trim(),expectedClosedAt:closedAt,expectedResolution:resolution,confirmed:true});setReopenReview(false);setReopenReason("");reopenRequest.current=null;setMessage(result.status==="replayed"?"Previous reopening confirmed. Check the current case status.":"Case reopened. Eligible documents remain protected.");}catch(error){setMessage(error instanceof Error?error.message:"Outcome unknown. Retry the same reason or check the case status.");}finally{setBusy(false);}}} className="min-h-11 rounded-lg bg-[#c89b6d] px-4 font-semibold text-[#21170e] disabled:opacity-50">{busy?"Saving…":"Reopen case"}</button><button type="button" disabled={busy} onClick={()=>setReopenReview(false)} className="min-h-11 rounded-lg border border-white/20 px-4">Cancel</button></div></div>:<button type="button" disabled={busy||!closedAt||!resolution||reopenReason.trim().length<10} onClick={()=>setReopenReview(true)} className="min-h-11 rounded-lg border border-[#d5a474]/35 px-4 text-[#edc89f] disabled:opacity-50">Review reopening case</button>}</>}
    {message&&<p role="status" className="text-amber-100">{message}</p>}
  </div></details>;
}

function caseTypeName(value?: string) {
  const labels: Record<string, string> = { damage: "Damage", loss: "Loss", theft: "Theft", insurance_follow_up: "Insurance follow-up", other: "Other" };
  return labels[value ?? "damage"] ?? "Damage";
}

export function ReturnInspectionHistory({ token, bookingId }: { token: string; bookingId: string }) {
  return <History key={JSON.stringify([token, bookingId])} token={token} bookingId={bookingId}/>;
}
function History({ token, bookingId }: { token: string; bookingId: string }) {
  const [retryingSchedule, setRetryingSchedule] = useState(false);
  useEffect(() => {
    if (retryingSchedule) setRetryingSchedule(false);
  }, [retryingSchedule]);
  const { data, failed: scheduleFailed } = useOptionalConvexQuery(api.returnInspections.schedule,
    retryingSchedule ? "skip" : { token, bookingId: bookingId as any });
  const closeCase = useMutation(api.returnInspections.closeCase);
  const [selected, setSelected] = useState<string | null>(null), [reason, setReason] = useState(""), [reviewed, setReviewed] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [selectedVersion,setSelectedVersion]=useState<number|null>(null);
  const [retryingNotes, setRetryingNotes] = useState(false);
  useEffect(() => {
    if (retryingNotes) setRetryingNotes(false);
  }, [retryingNotes]);
  const { data: selectedUpdates, failed: caseNotesFailed } = useOptionalConvexQuery(
    api.returnInspections.caseUpdates,
    selected && !retryingNotes ? {token, bookingId:bookingId as any, caseId:selected as any} : "skip",
  );
  const reviewedUpdateCount=useRef<number|null>(null);
  useEffect(()=>{if(reviewed)reviewedUpdateCount.current=selectedUpdates?.length??null;else reviewedUpdateCount.current=null;},[reviewed]);
  useEffect(()=>{const record=data?.cases.find(item=>item._id===selected);setSelectedVersion(record?(record.lifecycleVersion??0):null);},[selected]);
  const close=async(args:Parameters<typeof closeCase>[0])=>{if(selectedVersion===null||reviewedUpdateCount.current===null)throw Error("Wait for the case history before confirming.");return closeCase({...args,expectedVersion:selectedVersion,expectedUpdateCount:reviewedUpdateCount.current});};
  if (scheduleFailed) return <div data-testid="return-record-read-error"><CaseReadRetry label="Return history" onRetry={() => setRetryingSchedule(true)} /></div>;
  if (!data || (!data.inspection.length && !data.cases.length)) return null;
  return <details data-testid="admin-return-inspection-history" className="mt-4 rounded-lg border border-white/10 p-3 text-xs text-white/65"><summary className="cursor-pointer font-medium text-white/85">Return inspection & cases · {data.cases.filter(c => c.status === "open").length} open</summary>
    {data.inspection.map(item => <div key={item.key} className="mt-3 border-t border-white/10 pt-3"><strong className="text-white/80">{item.title}</strong><p className="mt-1">{item.condition === "good" ? "Good condition" : "Issue found"}{item.details ? ` · ${item.details}` : ""}</p></div>)}
    {data.cases.map(record => <section key={record._id} className="mt-3 overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-br from-white/[.08] to-white/[.02] text-[13px] shadow-lg shadow-black/10">
      <div className="p-4"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="text-[10px] font-semibold uppercase tracking-[.14em] text-[#d7b18a]">{caseTypeName(record.caseType)} case</p><p className="mt-1 break-words text-base font-semibold text-white/90">{record.title}</p></div><span className="shrink-0 rounded-full border border-[#d5a474]/25 bg-[#d5a474]/10 px-2.5 py-1 text-[10px] text-[#efd2aa]">{record.status === "open" ? "Open" : "Closed"}</span></div>
        <p className="mt-3 break-words leading-5 text-white/75">{record.details}</p><p className="mt-3 break-all text-[11px] text-white/45">Case ID: {record._id}</p><p className="mt-1 text-[11px] text-white/50">Opened: {caseDate(record.openedAt)}{record.status === "closed" ? ` · Closed: ${caseDate(record.closedAt)}` : ""}</p>{record.resolution && <p className="mt-2 text-emerald-200">Resolution: {record.resolution}</p>}
        {record.status === "open" && (selected !== record._id ? <button onClick={() => { setSelected(record._id); setReason(""); setReviewed(false); setError(""); }} className="mt-4 min-h-11 rounded-xl border border-[#d5a474]/35 px-4 font-medium text-[#edc89f]">Write case resolution</button> : <div className="mt-4 space-y-3 border-t border-white/10 pt-4">
          <div aria-label="Case notes for closure" className="rounded-xl border border-white/10 bg-black/20 p-3"><p className="font-semibold text-white/85">Case notes</p>{caseNotesFailed ? <div data-testid="case-closure-notes-error" className="mt-2 text-amber-100">
            <p role="status">Case notes couldn’t load.</p>
            <button type="button" onClick={() => {setReviewed(false);setRetryingNotes(true);}} className="mt-1 min-h-11 rounded-lg border border-amber-200/30 px-3">Retry case notes</button>
          </div> : selectedUpdates===undefined?<p className="mt-2 text-white/55">Loading notes…</p>:selectedUpdates.length===0?<p className="mt-2 text-white/55">No notes yet.</p>:<ul className="mt-2 space-y-2">{selectedUpdates.map(update=><li key={update._id} className="whitespace-pre-wrap break-words leading-5 text-white/75">{update.details}</li>)}</ul>}</div>
          <p className="leading-5 text-white/55">Eligible documents stay protected while open and for at least 90 days after closure. Deleted copies cannot be restored. Payments are unchanged.</p>
          <label className="block font-medium text-white/80">Resolution<textarea rows={3} maxLength={2000} disabled={busy} value={reason} onChange={e => {setReason(e.target.value);setReviewed(false);}} className="input mt-2 w-full" /></label>
          {!reviewed ? <button disabled={busy || selectedUpdates===undefined || reason.trim().length < 10} onClick={() => setReviewed(true)} className="min-h-11 rounded-xl border border-[#d5a474]/35 px-4 font-medium text-[#edc89f] disabled:opacity-40">Review closing case</button> : <div className="rounded-xl border border-[#d5a474]/25 bg-black/20 p-3" role="group" aria-label="Confirm case resolution"><p className="font-semibold text-white/90">Close this case?</p><p className="mt-2 break-words leading-5 text-white/70">{reason.trim()}</p><div className="mt-3 flex flex-wrap gap-2"><button disabled={busy || selectedUpdates===undefined || reason.trim().length < 10} onClick={async () => { setBusy(true); setError(""); try { await close({ token, bookingId:bookingId as any, caseId: record._id, resolution: reason, confirmed: true }); setSelected(null); setReviewed(false); } catch (e) { setError(e instanceof Error ? e.message : "Case could not be resolved."); } finally { setBusy(false); } }} className="min-h-11 rounded-xl bg-[#d5a474] px-4 font-semibold text-[#24170f] disabled:opacity-40">{busy ? "Saving…" : "Close case"}</button><button disabled={busy} onClick={() => setReviewed(false)} className="min-h-11 rounded-xl border border-white/15 px-4 text-white/75">Cancel</button></div></div>}
        </div>)}
      </div>
    </section>)}
    {data.cases.map(record=><CaseUpdates key={`updates-${record._id}`} token={token} bookingId={bookingId} caseId={record._id} title={record.title} open={record.status==="open"} closedAt={record.closedAt} resolution={record.resolution} version={record.lifecycleVersion??0}/>)}
    {error && <p role="alert" className="mt-2 text-rose-200">{error}</p>}
  </details>;
}
