"use client";
import { useState } from "react";
import { useQuery, useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
export function RentalManagerDelivery({ token, bookingId }: { token: string; bookingId: string }) {
  return <RentalManagerDeliveryForRental key={JSON.stringify([token, bookingId])} token={token} bookingId={bookingId} />;
}
function RentalManagerDeliveryForRental({ token, bookingId }: { token: string; bookingId: string }) {
  const data = useQuery(api.rmv2Delivery.status, { token, bookingId: bookingId as any });
  const retry = useMutation(api.rmv2Delivery.retry);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  if (!data) return null;
  const latestDelivered = data.status === "delivered" && data.deliveredRevision === data.revision;
  const staleDeliveredRevision = data.status === "delivered" && data.deliveredRevision !== data.revision;
  const localStockReview = data.localStockReview === true || data.error === "local_stock_review";
  const canRetry = !localStockReview && (staleDeliveredRevision || data.status === "attention" && data.attempts >= 12);
  const explanation = localStockReview
    ? "Paid stock needs a separate inventory review; retrying this sync will not clear that hold."
    : data.error?.startsWith("http_422")
      ? "Rental Manager rejected this rental update. Check the rental and shared availability before handover."
      : data.error
        ? "The rental update could not be confirmed. Check shared availability before handover."
        : null;
  return <div className="mt-3 rounded-lg border border-white/10 p-3 text-[11px] text-white/50"><p>Rental Manager sync · {latestDelivered ? "Latest rental update delivered" : staleDeliveredRevision ? "A newer rental update is not confirmed" : data.outboundPaused ? "Sync paused · latest update not confirmed" : data.status === "pending" ? `Waiting for confirmation · ${data.attempts} attempts · retrying automatically` : localStockReview ? "Paid stock needs inventory review" : data.status === "attention" ? "Needs attention" : "Latest update not confirmed"}</p>{!latestDelivered && data.outboundPaused && <p className="mt-1 text-amber-200">Automatic delivery is disabled. Check Rental Manager and shared availability before handover.</p>}{explanation && <p className="mt-1 text-amber-200">{explanation}</p>}<p className="mt-1">This sync is not the customer's delivery choice or a live availability check.</p>{!latestDelivered && !data.outboundPaused && canRetry && <button disabled={busy} onClick={async () => { setBusy(true); setError(""); try { await retry({ token, bookingId: bookingId as any }); } catch { setError("Could not confirm whether the sync was queued. Check its status before trying again."); } finally { setBusy(false); } }} className="mt-2 text-accent-300 disabled:opacity-40">{busy ? "Queueing…" : "Queue another sync"}</button>}{error && <p role="alert" className="mt-1 text-rose-200">{error}</p>}</div>;
}
