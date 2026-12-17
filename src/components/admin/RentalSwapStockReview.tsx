"use client";

import { useEffect, useRef, useState } from "react";
import { useAction, useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";

export function RentalSwapStockReview({ token, bookingId }: { token: string; bookingId: string }) {
  const [readAttempt, setReadAttempt] = useState(0);
  const { data: conflicts, failed: readFailed } = useOptionalConvexQuery(api.swapStockAudit.conflicts, {
    token, bookingId: bookingId as any, ...(readAttempt ? { readAttempt } : {}),
  });
  const readTimedOut = useChatReadTimeout(conflicts === undefined && !readFailed
    ? JSON.stringify([token, bookingId, readAttempt])
    : null);
  const recheck = useAction(api.swapStockAudit.recheck);
  const retryLegacy = useMutation(api.swapStockAudit.retryLegacyDelivery);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const actionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [delayed, setDelayed] = useState(false);
  useEffect(() => () => {
    if (actionTimer.current !== null) clearTimeout(actionTimer.current);
  }, []);

  async function checkStock(row: NonNullable<typeof conflicts>[number]) {
    if (actionTimer.current !== null || busy) return;
    setBusy(row.id);
    setMessage("");
    actionTimer.current = setTimeout(() => setDelayed(true), 45_000);
    const args = { token, bookingId: bookingId as any, id: row.id };
    try {
      if (row.legacy) {
        await retryLegacy({ ...args, confirmed: true });
        setMessage("Equipment update queued for Rental Manager. Handover remains paused until it is confirmed.");
      } else {
        const result = await recheck(args);
        setMessage(result.status === "clear"
          ? "Rental Manager confirmed this equipment is clear. Any other booking checks still apply."
          : "Equipment change still needs review. Check the booking and availability before handover.");
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : "";
      setMessage(!detail || /failed to fetch|network\s*(?:error|request failed)|connection (?:was )?lost|timed?\s*out|load failed/i.test(detail)
        ? "Could not confirm the stock check outcome. Check this rental and Rental Manager before retrying."
        : detail);
    } finally {
      if (actionTimer.current !== null) clearTimeout(actionTimer.current);
      actionTimer.current = null;
      setDelayed(false);
      setBusy(null);
    }
  }
  const unavailable = readFailed || readTimedOut;
  if (unavailable || (readAttempt > 0 && conflicts === undefined)) {
    return <div role="status" className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200/20 bg-amber-100/[.04] p-3 text-xs text-amber-100">
      <span>{unavailable ? "Couldn’t load the equipment change status." : "Checking equipment change status…"}</span>
      <button type="button" aria-disabled={!unavailable} onClick={() => {
        if (unavailable) setReadAttempt(attempt => attempt + 1);
      }} className="min-h-11 rounded-lg border border-amber-200/25 px-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">
        {unavailable ? "Retry status check" : "Checking…"}
      </button>
    </div>;
  }
  if (delayed && !conflicts?.length) {
    return <p role="status" className="mt-3 rounded-xl border border-amber-200/20 bg-amber-100/[.04] p-3 text-xs text-amber-100">
      The stock update is still being checked. Wait for the result before sending it again.
    </p>;
  }
  if (!conflicts?.length && !message) return null;
  if (conflicts && !conflicts.length) return <p role="status" className="mt-3 rounded-lg border border-[#927554]/25 bg-[#ae8050]/10 p-3 text-xs leading-5 text-[#f1d2ad]">{message}</p>;
  return <section aria-label="Equipment availability review" className="mt-3 overflow-hidden rounded-2xl border border-[#8b6842]/60 bg-[#171614]/90 text-[#f3eee7] shadow-[0_16px_40px_rgba(0,0,0,0.24)] backdrop-blur-xl">
    <div className="flex items-start gap-3 border-b border-white/[0.08] bg-[#58442e]/20 px-4 py-4">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#a97c4b]/40 bg-[#b98a51]/15 text-[#e6bb81]"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6"><rect x="3" y="5" width="12" height="12" rx="2.5"/><path d="M6 8h6M6 11h3"/><circle cx="15" cy="15" r="4" fill="#3a2c20"/><path d="m18 18 2.5 2.5"/></svg></span>
      <div className="min-w-0"><p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#d7ad79]">Handover paused</p><h4 className="mt-1 text-[15px] font-semibold leading-5">Review equipment change</h4><p className="mt-1 text-xs leading-5 text-[#b8a998]">Check availability in Rental Manager and review the booking before handover.</p></div>
    </div>
    <div className="space-y-3 p-4">{conflicts?.map(row => <div key={row.id} className="rounded-xl border border-white/[0.09] bg-white/[0.035] p-3">
      <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#a99b8b]">Equipment change</p><p className="mt-1 break-words text-sm leading-5">{row.oldTitle} <span aria-hidden="true" className="text-[#cba477]">→</span> {row.newTitle}</p>
      {row.legacy && <p className="mt-2 text-xs leading-5 text-[#d2bda1]">Rental Manager has not confirmed this equipment change. Send the update again after checking the stock record.</p>}
      {row.pending && <p className="mt-2 text-xs leading-5 text-[#d2bda1]">Waiting for Rental Manager to confirm the update. Handover remains paused.</p>}
      {!row.pending && <button type="button" disabled={busy !== null} onClick={() => void checkStock(row)} className="mt-3 min-h-11 rounded-lg border border-[#b18c60]/45 bg-[#ae8050]/15 px-4 text-xs font-semibold text-[#f4d3ab] transition hover:bg-[#ae8050]/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#e5bd8d] disabled:opacity-40">{busy===row.id?(row.legacy?"Sending…":"Checking…"):row.legacy?"Resend equipment update":"Check live stock again"}</button>}
    </div>)}
      {delayed && <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200/20 bg-amber-100/[.04] p-3 text-xs text-amber-100">
        <p>Still waiting for the stock update.</p>
        <button type="button" className="min-h-11 rounded-lg border border-amber-200/25 px-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100" onClick={() => setReadAttempt(attempt => attempt + 1)}>Refresh stock status</button>
      </div>}
      {message && <p role="status" className="rounded-lg border border-[#927554]/25 bg-[#ae8050]/10 p-3 text-xs leading-5 text-[#f1d2ad]">{message}</p>}
    </div>
  </section>;
}
