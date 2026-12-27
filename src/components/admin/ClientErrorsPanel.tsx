"use client";

import { useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";

const when = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

/** /admin Client Errors: renter-side crashes captured by the error boundaries and window listeners. */
export function ClientErrorsPanel({ token }: { token: string }) {
  const data = useQuery(api.clientErrors.recent, { token });
  if (!data?.authorized) return null;
  return (
    <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-display text-lg font-semibold text-white/90">Client errors</h2>
        <span className="text-xs text-white/40">Last 50 distinct crashes · UK time</span>
      </div>
      {data.rows.length === 0 ? (
        <p className="mt-3 text-sm text-white/50">No renter-side crashes recorded.</p>
      ) : (
        <ul className="mt-3 divide-y divide-white/5">
          {data.rows.map(row => (
            <li key={row.id} className="py-2 text-sm">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-white/40">{when.format(row.lastSeenAt)}</span>
                <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs text-white/70">{row.source}</span>
                <code className="text-xs text-accent-300">{row.route}</code>
                <span className="text-xs text-white/40">×{row.count}</span>
              </div>
              <div className="mt-1 break-words text-white/80">{row.message}</div>
              {(row.stack || row.userAgent) && (
                <details className="mt-1 text-xs text-white/40">
                  <summary className="cursor-pointer">Details</summary>
                  {row.userAgent && <div className="mt-1">{row.userAgent}</div>}
                  {row.stack && <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap">{row.stack}</pre>}
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
