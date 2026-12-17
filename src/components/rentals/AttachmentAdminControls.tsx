"use client";
import { useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";

export function AttachmentAdminControls({token,id}:{token:string;id:string}) {
  return <ScopedAttachmentAdminControls key={JSON.stringify([token, id])} token={token} id={id} />;
}

function ScopedAttachmentAdminControls({token,id}:{token:string;id:string}) {
  const [open,setOpen]=useState(false),[reason,setReason]=useState(""),[confirmedRevision,setConfirmedRevision]=useState<number|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
  const [readAttempt, setReadAttempt] = useState(0);
  const { data: retention, failed } = useOptionalConvexQuery(api.chatAttachments.retention, open ? { token, id: id as any, ...(readAttempt ? { readAttempt } : {}) } : "skip");
  const timedOut = useChatReadTimeout(open && retention === undefined && !failed ? String(readAttempt) : null);
  const confirmed=retention!=null&&confirmedRevision!==null&&retention.holdRevision===confirmedRevision;
  const hold=useMutation(api.chatAttachments.setRetentionHold),remove=useMutation(api.chatAttachments.removePublished);
  async function run(action:"hold"|"release"|"remove") {
    if(busy||!confirmed)return;setBusy(true);setMessage("");
    try{if(action==="remove")await remove({token,id:id as any,reason,confirmed,expectedRevision:confirmedRevision!});else await hold({token,id:id as any,hold:action==="hold",reason,confirmed,expectedRevision:confirmedRevision!});setReason("");setConfirmedRevision(null);setMessage(action==="remove"?"Attachment removed.":"Retention setting updated.");}
    catch(error:any){setConfirmedRevision(null);setMessage(error?.data?.message??error?.message??"The attachment could not be updated.");}finally{setBusy(false);}
  }
  const expiryLabel = retention?.caseArchived
    ? "Permanent case archive"
    : retention?.expiresAt
    ? `Retention date · ${new Date(retention.expiresAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}`
    : retention?.needsReview ? "Deletion paused for review." : "Retained until 90 days after closure.";

  return (
    <details className="mt-2 text-xs" onToggle={event => { const next = event.currentTarget.open; setOpen(next); if (!next) setConfirmedRevision(null); else setMessage(""); }}>
      <summary className="cursor-pointer underline underline-offset-4">Manage attachment</summary>
      {open && <div className="mt-2 space-y-2 rounded-2xl border border-white/[.09] bg-white/[.035] p-3 backdrop-blur-xl">
        {failed || timedOut ? <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p role="status" className="text-amber-100/85">Couldn’t check file retention.</p>
          <button type="button" className="min-h-11 underline underline-offset-4" onClick={() => { setConfirmedRevision(null); setReadAttempt(attempt => attempt + 1); }}>Retry retention check</button>
        </div> : retention === undefined ? <p role="status" className="text-white/60">Checking retention…</p> : retention === null ? <p className="text-white/60">Attachment unavailable.</p> : <>
          {retention.caseArchived ? <p className="text-white/70">Permanent case archive · file kept with the rental chat.</p> : <>
            <p className="text-white/70">{retention.needsReview ? "Retention review needed" : "No open cases"}</p>
            {retention.holdReason && <p className="text-amber-100/75">On hold · {retention.holdReason}</p>}
            <p className="text-white/60">{expiryLabel}</p>
            {retention.holdReason && <p className="text-white/60">File deletion can resume under the retention rules when this hold is removed, including if the file is already due for deletion.</p>}
            <label className="block">Why are you changing this file? <span className="text-white/50">At least 10 characters</span><textarea className="mt-1 block w-full rounded border border-current/20 bg-black/30 p-2" maxLength={500} value={reason} disabled={busy} onChange={event => { setReason(event.target.value); setConfirmedRevision(null); }} /></label>
            <label className="flex items-start gap-2 text-white/70"><input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmedRevision(event.target.checked ? retention.holdRevision : null)} /><span>I understand this can change when the file is deleted, or delete it now.</span></label>
            <div className="flex flex-wrap gap-2"><button type="button" disabled={busy || !confirmed || reason.trim().length < 10} onClick={() => void run(retention.holdReason ? "release" : "hold")} className="rounded-xl border border-white/15 bg-white/[.045] px-3 py-2 text-white/80 disabled:opacity-40">{retention.holdReason ? "Allow automatic deletion" : "Pause file deletion"}</button><button type="button" disabled={busy || !confirmed || reason.trim().length < 10 || !!retention.holdReason || retention.needsReview} onClick={() => void run("remove")} className="rounded-xl border border-red-200/25 bg-red-200/[.06] px-3 py-2 text-red-100 disabled:opacity-40">Delete file now</button></div>
          </>}
        </>}
        {message && !retention?.caseArchived && <p role="status">{message}</p>}
      </div>}
    </details>
  );
}
