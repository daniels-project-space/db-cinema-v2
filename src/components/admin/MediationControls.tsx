"use client";

import { useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";

const gbp = (pence: number | null | undefined) =>
  typeof pence === "number" && Number.isFinite(pence) ? `£${(Math.round(pence) / 100).toFixed(2)}` : "—";

const when = (at: number | null | undefined) =>
  typeof at === "number" ? new Date(at).toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";

const toPence = (value: string) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 100) : null;
};

export function MediationControls({ token, bookingId }: { token: string; bookingId: string }) {
  const { data } = useOptionalConvexQuery(api.mediationCases.forAdmin, { token, bookingId: bookingId as any });
  const setClaimAmount = useMutation(api.mediationCases.setClaimAmount);
  const closeMediation = useMutation(api.mediationCases.closeMediation);
  const [claim, setClaim] = useState("");
  const [downtimeDays, setDowntimeDays] = useState("");
  const [evidenced, setEvidenced] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const cases = data?.cases ?? [];
  if (!cases.length) return null;

  async function run(fn: () => Promise<unknown>, done: string) {
    setBusy(true); setMessage("");
    try { await fn(); setMessage(done); }
    catch (e: any) { setMessage(e?.message ?? "The mediation update failed."); }
    finally { setBusy(false); }
  }

  return (
    <section data-testid="mediation-controls" className="mt-4 space-y-3 rounded-2xl border border-white/10 bg-white/[.03] p-4">
      <h4 className="text-xs font-semibold uppercase tracking-[.14em] text-[#d8a66f]">48-hour mediation</h4>
      {cases.map((row: any) => {
        const open = !row.outcome;
        const claimPence = toPence(claim);
        const days = downtimeDays.trim() === "" ? undefined : Number(downtimeDays);
        const evidencedPence = toPence(evidenced);
        return (
          <div key={String(row.caseId)} className="space-y-3 rounded-xl border border-white/10 bg-black/20 p-3 text-xs text-white/80">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-white">{row.title}</span>
              <span className="rounded-full border border-white/15 px-2 py-0.5 text-[10px] uppercase tracking-[.12em] text-white/70">{row.statusLabel}</span>
            </div>
            <p className="text-white/60">Deadline {when(row.deadline)} · Claim {gbp(row.claimAmountPence)}</p>
            <p className="text-white/60">Fee {gbp(row.feePence)} · Downtime {gbp(row.downtimePence)} · Total after settlement {gbp(row.totalPence)}</p>
            {row.note && <p className="text-amber-100">{row.note}</p>}
            {open && (
              <>
                <div className="grid gap-2 sm:grid-cols-3">
                  <label className="grid gap-1">Claim amount (GBP)
                    <input value={claim} onChange={e => setClaim(e.target.value)} inputMode="decimal" placeholder="0.00" data-testid="mediation-claim-amount" className="min-h-11 rounded-lg border border-white/15 bg-black/30 px-3 text-white" />
                  </label>
                  <label className="grid gap-1">Downtime days
                    <input value={downtimeDays} onChange={e => setDowntimeDays(e.target.value)} inputMode="numeric" placeholder="0" data-testid="mediation-downtime-days" className="min-h-11 rounded-lg border border-white/15 bg-black/30 px-3 text-white" />
                  </label>
                  <label className="grid gap-1">Evidenced extra handling costs (GBP)
                    <input value={evidenced} onChange={e => setEvidenced(e.target.value)} inputMode="decimal" placeholder="0.00" data-testid="mediation-evidenced-costs" className="min-h-11 rounded-lg border border-white/15 bg-black/30 px-3 text-white" />
                  </label>
                </div>
                <button
                  type="button"
                  data-testid="mediation-save-claim"
                  disabled={busy || claimPence === null || (days !== undefined && (!Number.isInteger(days) || days < 0))}
                  onClick={() => void run(() => setClaimAmount({
                    token,
                    bookingId: bookingId as any,
                    caseId: row.caseId,
                    claimAmountPence: claimPence ?? 0,
                    ...(days !== undefined ? { downtimeDays: days } : {}),
                    ...(evidencedPence !== null ? { evidencedExtraCostsPence: evidencedPence } : {}),
                  }), "Claim amount saved.")}
                  className="min-h-11 rounded-lg bg-[#c89b6d] px-4 font-semibold text-[#21170e] disabled:bg-white/10 disabled:text-white/55"
                >Save claim amount</button>
                <label className="grid gap-1">Close reason
                  <input value={reason} onChange={e => setReason(e.target.value)} placeholder="Why mediation is closing" data-testid="mediation-close-reason" className="min-h-11 rounded-lg border border-white/15 bg-black/30 px-3 text-white" />
                </label>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    data-testid="mediation-close-unresolved"
                    disabled={busy || reason.trim().length < 3}
                    onClick={() => void run(() => closeMediation({ token, bookingId: bookingId as any, caseId: row.caseId, reason: reason.trim(), outcome: "unresolved" }), "Mediation closed unresolved.")}
                    className="min-h-11 rounded-lg border border-white/20 px-4 text-white/80 disabled:opacity-50"
                  >Close mediation early: unresolved</button>
                  <button
                    type="button"
                    data-testid="mediation-close-resolved"
                    disabled={busy || reason.trim().length < 3}
                    onClick={() => void run(() => closeMediation({ token, bookingId: bookingId as any, caseId: row.caseId, reason: reason.trim(), outcome: "resolved" }), "Mediation marked resolved within 48 hours.")}
                    className="min-h-11 rounded-lg border border-[#d5a474]/35 bg-[#d5a474]/10 px-4 font-semibold text-[#edc89f] disabled:opacity-50"
                  >Mark resolved within 48 hours</button>
                </div>
              </>
            )}
          </div>
        );
      })}
      {message && <p role="status" className="text-xs leading-5 text-amber-100">{message}</p>}
    </section>
  );
}
