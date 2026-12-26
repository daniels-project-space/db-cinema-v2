"use client";

import { useEffect, useState } from "react";
import { api } from "@cvx/_generated/api";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";

const gbp = (pence: number | null | undefined) =>
  typeof pence === "number" && Number.isFinite(pence) ? `£${(Math.round(pence) / 100).toFixed(2)}` : "—";

function countdown(ms: number) {
  if (ms <= 0) return "Window closed";
  const totalMinutes = Math.floor(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours}h ${minutes}m remaining`;
}

export function MediationCaseStatus({ token, bookingId, admin }: { token: string; bookingId: string; admin?: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const args = token && bookingId ? { token, bookingId: bookingId as any } : "skip";
  const adminRead = useOptionalConvexQuery(api.mediationCases.forAdmin, admin ? args : "skip");
  const renterRead = useOptionalConvexQuery(api.mediationCases.forRenter, admin ? "skip" : args);
  const cases = (admin ? adminRead.data?.cases : renterRead.data?.cases) ?? [];
  if (!cases.length) return null;

  return (
    <aside data-testid="mediation-case-status" className="renter-chat-glass mx-3 my-2 min-w-0 rounded-2xl border border-white/10 p-3 text-xs text-white/80">
      {cases.map((row: any) => {
        const open = !row.outcome;
        const remaining = Math.max(0, (row.deadline ?? 0) - now);
        return (
          <div key={String(row.caseId)} className="space-y-1 border-b border-white/10 py-2 last:border-b-0 last:pb-0 first:pt-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-white">{row.title}</span>
              <span className="rounded-full border border-white/15 px-2 py-0.5 text-[10px] uppercase tracking-[.12em] text-white/70">{row.statusLabel}</span>
            </div>
            <p>Claim amount <strong className="text-white">{gbp(row.claimAmountPence)}</strong></p>
            {open && <p className="text-amber-100">{countdown(remaining)}</p>}
            <p className="text-white/60">
              Handling fee {gbp(row.feePence)} · Downtime {gbp(row.downtimePence)} · Total {gbp(row.totalPence)}
            </p>
            {open && <p className="text-white/55">Not charged if resolved within 48 hours</p>}
            {open && row.payPath && (
              <a
                href={row.payPath}
                data-testid="mediation-accept-and-pay"
                className="mt-1 inline-flex min-h-11 items-center rounded-xl bg-accent-500 px-3 font-semibold text-white hover:bg-accent-400"
              >Accept &amp; Pay Now (waives 15% fee &amp; downtime)</a>
            )}
          </div>
        );
      })}
    </aside>
  );
}
