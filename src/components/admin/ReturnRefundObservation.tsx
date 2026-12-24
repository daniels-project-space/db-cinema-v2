"use client";
import { useEffect, useRef, useState } from "react";
import { useAction } from "convex/react";
import { api } from "@cvx/_generated/api";
import { withActionDeadline } from "@/lib/withActionDeadline";
import { currentRefundStatus, refundObservationTime } from "./returnRefundObservationDisplay";

type Observation = { cash?: { state?: string }; capturedHold?: { state?: string }; stale?: boolean; checkedAt?: number };

/** A deliberate provider read; checking never issues or retries a refund. */
export function ReturnRefundObservation({ token, bookingId }: { token: string; bookingId: string }) {
  return <ScopedObservation key={JSON.stringify([token, bookingId])} token={token} bookingId={bookingId} />;
}
function ScopedObservation({ token, bookingId }: { token: string; bookingId: string }) {
  const observe = useAction(api.checkout.observeIssuedReturnRefunds);
  const [result, setResult] = useState<Observation | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const inFlight = useRef(false), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  async function check() {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setFailed(false); setResult(null);
    try {
      const value = await withActionDeadline(observe({ token, bookingId: bookingId as any }), "The provider check took too long.");
      if (alive.current) value ? setResult(value) : setFailed(true);
    } catch { if (alive.current) setFailed(true); }
    finally { inFlight.current = false; if (alive.current) setBusy(false); }
  }
  return <section data-testid="issued-return-observation" className="mt-3 rounded-xl border border-white/10 bg-white/[.025] p-3 text-xs text-white/75">
    <h4 className="font-semibold text-white">Current refund status</h4>
    <p className="mt-1">The issued statement stays unchanged. Checking provider records does not issue or retry a refund.</p>
    <button type="button" disabled={busy} onClick={check} className="mt-2 min-h-11 rounded-lg border border-white/20 px-3 font-semibold disabled:opacity-50">{busy ? "Checking…" : result || failed ? "Check again" : "Check provider status"}</button>
    {failed && <p role="status" className="mt-2 text-amber-200">Could not confirm the provider status. Check again or review the recorded refund.</p>}
    {result && <div role="status" className="mt-2">{result.stale ? <p>The rental changed during the check. Check again before relying on this status.</p> : <><p>{refundObservationTime(result.checkedAt)}</p><dl className="mt-2 space-y-2"><div><dt className="text-white/55">Cash deposit</dt><dd className="font-medium text-white">{currentRefundStatus(result.cash?.state)}</dd></div><div><dt className="text-white/55">Captured card hold</dt><dd className="font-medium text-white">{currentRefundStatus(result.capturedHold?.state)}</dd></div></dl></>}</div>}
  </section>;
}
