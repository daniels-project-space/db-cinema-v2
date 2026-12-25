"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../convex/_generated/api";

/** Global verification-history repair; only server-verified evidence can be linked. */
export function OrphanProposalRecovery({ token }: { token: string }) {
  const [cursor, setCursor] = useState<string | null>(null);
  const [reason, setReason] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const page = useQuery(api.verificationRetentionReview.orphanProposalEvents, { token, cursor });
  const reconcile = useMutation(api.verificationRetentionReview.reconcileOrphanProposal);

  if (!page || !Array.isArray(page.events) || (!page.events.length && cursor === null && !notice)) return null;

  return <details className="min-w-0 rounded-2xl border border-[#d6ad7840] bg-[#211e1a]/85 p-3 text-sm text-stone-100" data-testid="orphan-proposal-recovery">
    <summary className="cursor-pointer font-semibold text-[#f4d4a9]">Verification history · attention</summary>
    <p className="mt-2 text-xs leading-5 text-stone-300">All accounts · history remains protected until its source is known.</p>
    <div className="mt-3 grid gap-2">
      {page.events.map(event => <div key={event.inboxId} className="min-w-0 rounded-xl border border-white/10 bg-black/20 p-3">
        <p className="break-all text-xs text-stone-300">Event {event.eventId}</p>
        {event.evidenceState === "exact" && event.archiveId && event.bookingId ? <>
          <p className="mt-1 break-words text-xs text-emerald-200">{event.customerName} · DBC-{String(event.bookingId).slice(-8).toUpperCase()}</p>
          <label className="mt-2 block text-xs text-stone-200" htmlFor={`orphan-reason-${event.inboxId}`}>Evidence checked</label>
          <textarea id={`orphan-reason-${event.inboxId}`} rows={2} maxLength={400} value={reason[event.inboxId] ?? ""} onChange={e=>setReason(old=>({...old,[event.inboxId]:e.target.value}))} placeholder="Describe the matching verification record" className="mt-1 w-full min-w-0 rounded-lg border border-white/15 bg-black/30 p-2 text-sm text-white" />
          <button type="button" disabled={busy !== null || (reason[event.inboxId]?.trim().length ?? 0)<10} onClick={async()=>{setBusy(event.inboxId);setNotice("");try{await reconcile({token,inboxId:event.inboxId,archiveId:event.archiveId!,reason:reason[event.inboxId].trim()});setNotice("Source saved. History remains protected.");}catch{setNotice("Could not link this history. Refresh and check the evidence.");}finally{setBusy(null);}}} className="mt-2 min-h-11 rounded-lg bg-[#d6a86f] px-4 font-semibold text-[#20170e] disabled:opacity-45">{busy === event.inboxId ? "Linking…" : "Save verified source"}</button>
        </> : <p className="mt-1 text-xs leading-5 text-amber-100">{event.evidenceState === "automatic" ? "Automatic history check pending." : "No matching evidence · history retained."}</p>}
      </div>)}
    </div>
    <p role="status" className="mt-2 text-xs text-stone-200">{notice}</p>
    <div className="mt-2 flex flex-wrap gap-2">
      {cursor !== null && <button type="button" onClick={()=>setCursor(null)} className="min-h-11 rounded-lg border border-white/15 px-3 text-xs">First page</button>}
      {!page.isDone && <button type="button" onClick={()=>setCursor(page.continueCursor)} className="min-h-11 rounded-lg border border-white/15 px-3 text-xs">Next page</button>}
    </div>
  </details>;
}
