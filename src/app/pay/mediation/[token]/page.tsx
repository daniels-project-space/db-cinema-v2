"use client";

import { use, useEffect, useRef, useState } from "react";
import { useAction } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { useAccount } from "@/components/account/AccountProvider";

const gbp = (pence: number | null | undefined) =>
  typeof pence === "number" && Number.isFinite(pence) ? `£${(Math.round(pence) / 100).toFixed(2)}` : "—";

export default function MediationPayPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const account = useAccount();
  const { data } = useOptionalConvexQuery(api.mediationCases.viewByPayToken, { payToken: token });
  const startPayment = useAction(api.mediationCases.startPayment);
  const confirmPayment = useAction(api.mediationCases.confirmPayment);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [returned, setReturned] = useState(false);

  useEffect(() => {
    const query = typeof window === "undefined" ? "" : window.location.search;
    if (/[?&]paid=1/.test(query) || /[?&]session_id=/.test(query)) setReturned(true);
  }, []);

  async function pay() {
    if (!account.token) { setError("Sign in with the account that made this booking to pay this mediation."); return; }
    setBusy(true); setError("");
    try {
      const result = await startPayment({ token: account.token, payToken: token });
      window.location.assign(result.url);
    } catch (e: any) { setError(e?.message ?? "Payment could not be started."); setBusy(false); }
  }

  async function confirm() {
    setBusy(true); setError(""); setStatus("");
    try {
      const result = await confirmPayment({ payToken: token });
      setStatus(result.outcome === "resolved" ? "Payment confirmed. This mediation is resolved within 48 hours." : result.outcome === "unresolved" ? "Payment confirmed after the 48-hour window." : "Payment is still pending. Check again in a moment.");
    } catch (e: any) { setError(e?.message ?? "The payment status could not be checked."); }
    finally { setBusy(false); }
  }

  const autoConfirmed = useRef(false);
  useEffect(() => {
    if (!returned || autoConfirmed.current) return;
    if (!data || data.outcome) return;
    autoConfirmed.current = true;
    void confirm();
  }, [returned, data]);

  if (data === undefined) return <main className="mx-auto max-w-2xl px-4 py-12 text-white/70">Loading mediation…</main>;
  if (data === null) return <main className="mx-auto max-w-2xl px-4 py-12 text-white/80" data-testid="mediation-pay-unavailable"><h1 className="text-2xl font-semibold text-white">This mediation payment link is invalid</h1><p className="mt-3">Ask the DB Cinema Rentals team for a new link if payment is still needed.</p></main>;

  const closed = !!data.outcome;
  return <main className="mx-auto max-w-2xl px-4 py-10 text-white/80" data-testid="mediation-pay-page">
    <h1 className="text-2xl font-semibold text-white">{data.title}</h1>
    <p className="mt-2 text-sm text-white/60">48-hour direct mediation for your DB Cinema Rentals booking. Resolving within 48 hours waives the 15% handling fee and downtime.</p>
    <section className="mt-6 rounded-2xl border border-white/10 bg-white/[.03] p-4" aria-label="Mediation summary">
      <p className="text-sm">Claim amount <strong className="text-white" data-testid="mediation-pay-claim-amount">{gbp(data.claimAmountPence)}</strong></p>
      <p className="mt-1 text-xs text-white/60">Status: {data.statusLabel}</p>
      {!closed && <p className="mt-1 text-xs text-amber-100">Not charged if resolved within 48 hours.</p>}
      {closed && <p className="mt-1 text-xs text-white/60">This mediation is already closed.</p>}
    </section>
    <section className="mt-6 grid gap-3">
      {!closed && <button type="button" onClick={pay} disabled={busy || !account.token} className="rounded-full bg-accent-500 px-5 py-3 text-sm font-medium text-white disabled:opacity-40" data-testid="mediation-pay-now">{busy ? "Opening Stripe…" : "Accept & Pay Now (waives 15% fee & downtime)"}</button>}
      {!account.token && !closed && <p className="text-xs text-white/60">Sign in with the account that made this booking to pay. You can also settle by UK bank transfer within the mediation window.</p>}
      {(returned || closed) && <button type="button" onClick={confirm} disabled={busy} className="rounded-full border border-white/20 px-5 py-3 text-sm text-white/80 disabled:opacity-40" data-testid="mediation-confirm-payment">{busy ? "Checking…" : "Confirm payment"}</button>}
      {status && <p role="status" className="text-sm text-emerald-200">{status}</p>}
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
    </section>
  </main>;
}
