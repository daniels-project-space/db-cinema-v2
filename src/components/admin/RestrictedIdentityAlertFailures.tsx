"use client";

import { useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import { withActionDeadline } from "@/lib/withActionDeadline";

export function RestrictedIdentityAlertFailures({ token, onOpen }: { token: string; onOpen: (bookingId: string) => void }) {
  const jobs = useQuery(api.restrictedIdentityAlerts.attention, { token });
  const rechecks = useQuery(api.restrictedIdentityAlerts.recheckAttention, { token });
  const retry = useMutation(api.restrictedIdentityAlerts.retry);
  const retryRecheck = useMutation(api.restrictedIdentityAlerts.retryRecheck);
  const [pending, setPending] = useState<{ scope: { token: string }; id: string } | null>(null);
  const [failure, setFailure] = useState<{ scope: { token: string }; message: string } | null>(null);
  const scope = useRef({ token });
  const retryScope = useRef<{ token: string } | null>(null);
  if (scope.current.token !== token) scope.current = { token };
  if (!jobs?.length && !rechecks?.length) return null;
  async function retryScan(id: string, send: () => Promise<unknown>) {
    const originalScope = scope.current;
    if (retryScope.current === originalScope) return;
    retryScope.current = originalScope;
    setPending({ scope: originalScope, id });
    setFailure(null);
    try {
      await withActionDeadline(send(), "Identity scan retry timed out");
    } catch (error) {
      if (scope.current === originalScope) setFailure({
        scope: originalScope,
        message: error instanceof Error && error.message === "Identity scan retry timed out"
          ? "Still waiting for the retry result. Check the current scan before retrying."
          : "The identity scan could not be retried. Check the current alert.",
      });
    } finally {
      if (scope.current === originalScope) {
        retryScope.current = null;
        setPending(null);
      }
    }
  }
  const total = (jobs?.length ?? 0) + (rechecks?.length ?? 0);
  const retryClass = "inline-flex min-h-11 items-center justify-center rounded-lg border border-[#d6aa77]/35 bg-[#d6aa77]/10 px-3 text-xs font-medium text-[#f5d4aa] transition-colors hover:bg-[#d6aa77]/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f5d4aa] disabled:cursor-not-allowed disabled:opacity-50";
  return <details aria-label="Identity check delivery failures" className="group/identity min-w-0 overflow-hidden rounded-2xl border border-[#d6aa77]/25 bg-[linear-gradient(145deg,rgba(54,43,32,.78),rgba(25,24,22,.88))] text-sm shadow-[0_12px_30px_rgba(0,0,0,0.14)]">
    <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 px-3 py-2.5 focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-[#f5d4aa] sm:px-4">
      <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-xl border border-[#e4b782]/25 bg-[#e4b782]/10 text-[#f0c18a]">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="size-4"><path d="M12 3.5 20 7v5c0 4.1-3.1 7-8 8.5C7.1 19 4 16.1 4 12V7l8-3.5Z"/><path d="M12 8v4.5m0 3h.01" strokeLinecap="round"/></svg>
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-[#faead8]">Identity check</span>
          <span className="rounded-full border border-[#d6aa77]/25 bg-[#d6aa77]/10 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-[#efc699]">{total >= 20 ? "20+" : total}</span>
        </span>
        <span className="mt-0.5 block text-[10px] leading-4 text-[#e5d2be]/65">Scan did not complete · retry below</span>
      </span>
      <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className="size-4 shrink-0 text-[#d7b49b] transition-transform group-open/identity:rotate-180 motion-reduce:transition-none"><path d="m4 6 4 4 4-4" strokeLinecap="round" strokeLinejoin="round"/></svg>
    </summary>
    <div className="grid gap-2 border-t border-white/[0.07] p-2.5 sm:p-3">
      {jobs?.map(job => <div key={job.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-black/15 px-3 py-2.5">
        <div className="min-w-0"><div className="break-words text-xs font-semibold text-white/90">{job.renterName} · DBC-{String(job.bookingId).slice(-8).toUpperCase()}</div><div className="mt-0.5 text-[10px] leading-4 text-white/55">Identity scan could not complete after {job.attempts} {job.attempts === 1 ? "attempt" : "attempts"}.</div></div>
        <div className="flex flex-wrap gap-2"><button type="button" onClick={() => onOpen(job.bookingId)} className="inline-flex min-h-10 items-center justify-center rounded-lg border border-white/15 px-3 text-xs font-medium text-white/80 transition-colors hover:bg-white/[0.06] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f5d4aa]">Open rental</button>
        <button type="button" disabled={pending?.scope === scope.current} onClick={() => void retryScan(job.id, () => retry({ token, id: job.id, generation: job.generation }))} className={retryClass}>{pending?.scope === scope.current && pending.id === job.id ? "Retrying…" : "Retry identity scan"}</button></div>
      </div>)}
      {rechecks?.map(job=><div key={job.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-black/15 px-3 py-2.5"><div className="min-w-0"><div className="break-words text-xs font-semibold text-white/90">{job.accountName} · restricted account</div><div className="mt-0.5 text-[10px] leading-4 text-white/55">Upcoming-rental scan could not complete after {job.attempts} {job.attempts === 1 ? "attempt" : "attempts"}.</div></div><button type="button" disabled={pending?.scope===scope.current} onClick={()=>void retryScan(job.id, () => retryRecheck({ token, id: job.id, generation: job.generation }))} className={retryClass}>{pending?.scope===scope.current&&pending.id===job.id?"Retrying…":"Retry account scan"}</button></div>)}
      {failure?.scope === scope.current && <p role="alert" className="rounded-lg border border-red-300/20 bg-red-400/10 px-3 py-2 text-xs text-red-100">{failure.message}</p>}
    </div>
  </details>;
}
