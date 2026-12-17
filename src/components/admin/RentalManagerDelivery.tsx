"use client";
import { useEffect, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
export function RentalManagerDelivery({ token, bookingId }: { token: string; bookingId: string }) {
  return <div data-testid="rental-manager-sync-status" tabIndex={-1} role="group" aria-label="Rental Manager sync status">
    <RentalManagerDeliveryForRental key={JSON.stringify([token, bookingId])} token={token} bookingId={bookingId} />
  </div>;
}
function RentalManagerDeliveryForRental({ token, bookingId }: { token: string; bookingId: string }) {
  const [readAttempt, setReadAttempt] = useState(0);
  const { data, failed } = useOptionalConvexQuery(api.rmv2Delivery.status, {
    token, bookingId: bookingId as any, ...(readAttempt ? { readAttempt } : {}),
  });
  const timedOut = useChatReadTimeout(data === undefined && !failed ? String(readAttempt) : null);
  const retry = useMutation(api.rmv2Delivery.retry);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [delayed, setDelayed] = useState(false);
  const retryPending = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current !== null) clearTimeout(timer.current); }, []);
  function reloadStatus() {
    setReadAttempt(attempt => attempt + 1);
  }
  if (failed || timedOut || data === null) return <aside aria-label="Rental Manager sync" className="mt-3 rounded-lg border border-white/10 p-3 text-xs text-white/70">
    <p role="status">Couldn’t load the current sync status.</p>
    <button type="button" onClick={reloadStatus} className="mt-2 min-h-11 text-accent-300">Reload sync status</button>
  </aside>;
  if (!data) return <p role="status" className="mt-3 text-xs text-white/55">Checking Rental Manager sync…</p>;
  const latestDelivered = data.status === "delivered" && data.deliveredRevision === data.revision;
  const staleDeliveredRevision = data.status === "delivered" && data.deliveredRevision !== data.revision;
  const returned = data.bookingStatus === "returned";
  const localStockReview = data.localStockReview === true || data.error === "local_stock_review";
  const canRetry = !localStockReview && (staleDeliveredRevision || data.status === "attention" && data.attempts >= 12);
  if (data.overdueReview) {
    const websiteAllocation = data.overdueReview === "website_allocation";
    return <aside aria-label="Paid stock reconciliation" className="mt-3 flex min-w-0 items-start gap-3 rounded-xl border border-amber-200/20 bg-amber-200/[.05] p-3.5 text-xs leading-5 text-white/70">
      <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-lg border border-amber-200/20 bg-amber-200/[.08] font-semibold text-amber-200">!</span>
      <div className="min-w-0">
        <p className="font-semibold text-amber-100">{websiteAllocation ? "Website allocation needs review" : "Rental Manager stock claim unconfirmed"}</p>
        <p className="mt-1">{websiteAllocation
          ? "Check the original item allocation against Rental Manager and verify whether the equipment was collected or returned."
          : "Check the original Rental Manager booking and verify whether the equipment was collected."}</p>
        <p className="mt-2 text-white/50">Paid rental · Scheduled return has passed</p>
      </div>
    </aside>;
  }
  const explanation = returned
    ? latestDelivered ? null : "The website recorded the return. Check Rental Manager stock before accepting another rental for these items."
    : localStockReview
    ? "Paid stock needs a separate inventory review; retrying this sync will not clear that hold."
    : data.error?.startsWith("http_422")
      ? "Rental Manager rejected this rental update. Check the rental and shared availability before handover."
      : data.error
        ? "The rental update could not be confirmed. Check shared availability before handover."
        : null;
  async function queueRetry(revision: number) {
    if (retryPending.current) return;
    retryPending.current = true;
    setBusy(true);
    setError("");
    timer.current = setTimeout(() => setDelayed(true), 45_000);
    try {
      await retry({ token, bookingId: bookingId as any, expectedRevision: revision });
    } catch {
      setError("Could not confirm whether the sync was queued. Check its status before trying again.");
    } finally {
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
      retryPending.current = false;
      setDelayed(false);
      setBusy(false);
    }
  }
  const syncStatus = returned
    ? latestDelivered ? "Return update confirmed"
      : data.outboundPaused ? "Return sync paused"
        : localStockReview || data.status === "attention" ? "Return sync needs review"
          : data.status === "pending" ? "Return update awaiting confirmation · retrying automatically"
            : "Return update unconfirmed"
    : latestDelivered ? "Latest rental update delivered"
      : staleDeliveredRevision ? "A newer rental update is not confirmed"
        : data.outboundPaused ? "Sync paused · latest update not confirmed"
          : data.status === "pending" ? `Waiting for confirmation · ${data.attempts} attempts · retrying automatically`
            : localStockReview ? "Paid stock needs inventory review"
              : data.status === "attention" ? "Needs attention" : "Latest update not confirmed";
  return <section aria-label="Rental Manager sync" className="mt-3 rounded-lg border border-white/10 p-3 text-xs leading-5 text-white/60">
    <p role="status"><span className="font-medium text-white/80">Rental Manager</span> · {syncStatus}</p>
    {!returned && !latestDelivered && data.outboundPaused && <p className="mt-1 text-amber-200">Automatic delivery is disabled. Check Rental Manager and shared availability before handover.</p>}
    {explanation && <p className="mt-1 text-amber-200">{explanation}</p>}
    {!latestDelivered && !data.outboundPaused && canRetry && <button type="button" aria-disabled={busy && !delayed} disabled={busy && !delayed} onClick={() => delayed ? reloadStatus() : void queueRetry(data.revision)} className="mt-2 min-h-11 text-accent-300 disabled:opacity-40">{delayed ? "Reload sync status" : busy ? "Queueing…" : "Queue another sync"}</button>}
    {delayed && <p role="status" className="mt-1 text-amber-100">The original sync request is still pending.</p>}
    {error && <p role="alert" className="mt-1 text-rose-200">{error}</p>}
  </section>;
}
