"use client";
import { useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";

export function WaitlistDemandAdmin({ token }: { token: string }) {
  const data = useQuery(api.waitlistEntries.demandLog, token ? { token } : "skip");
  const onboarding = useQuery(api.renterOnboarding.adminSummary, token ? { token } : "skip");
  if (!data?.authorized) return null;
  return (
    <section className="mt-6 rounded-2xl border border-white/10 bg-white/[0.025] p-4" data-testid="waitlist-demand">
      <h2 className="font-medium text-white">Waitlist & Gear Demand</h2>
      <div className="mt-3 grid gap-4 lg:grid-cols-2">
        <div>
          <h3 className="text-xs uppercase tracking-wide text-white/45">Live waitlist</h3>
          <ul className="mt-2 space-y-1 text-sm text-white/75">
            {data.entries.slice(0, 12).map((entry) => (
              <li key={String(entry.id)}>{entry.itemTitle} · {new Date(entry.startDate).toISOString().slice(0, 10)}–{new Date(entry.endDate).toISOString().slice(0, 10)} · {entry.status}</li>
            ))}
            {data.entries.length === 0 && <li className="text-white/45">No waitlist entries yet.</li>}
          </ul>
        </div>
        <div>
          <h3 className="text-xs uppercase tracking-wide text-white/45">Demand leaderboard</h3>
          <ul className="mt-2 space-y-1 text-sm text-white/75">
            {data.leaderboard.slice(0, 8).map((row) => (
              <li key={row.slug}>{row.itemTitle} · {row.count}</li>
            ))}
          </ul>
        </div>
      </div>
      {onboarding?.authorized && (
        <div className="mt-4">
          <h3 className="text-xs uppercase tracking-wide text-white/45">Audience & acquisition</h3>
          <p className="mt-2 text-sm text-white/70">
            {onboarding.roles.map((row) => row.role + " " + row.count).join(" · ") || "No onboarding roles yet."}
          </p>
          <p className="mt-1 text-sm text-white/70">
            {onboarding.sources.slice(0, 6).map((row) => row.source + " " + row.count).join(" · ") || "No referral sources yet."}
          </p>
        </div>
      )}
    </section>
  );
}
