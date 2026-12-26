"use client";
import { useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";

export function ChallengeShowcase() {
  const rows = useQuery(api.filmFundChallenge.showcase, {});
  if (!rows?.length) return null;
  return (
    <div className="mt-8">
      <h3 className="text-lg text-white">Published challenge entries</h3>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {rows.map((r: any) => (
          <article key={r.id} className="rounded-2xl border border-white/10 p-4">
            {r.profileImageUrl && <img src={r.profileImageUrl} alt="" className="h-16 w-16 rounded-full object-cover" />}
            <h4 className="mt-2 text-white">{r.projectTitle}</h4>
            <p className="text-xs text-white/50">{r.fullName} · @{r.instagramHandle}</p>
            <p className="mt-2 text-sm text-white/70">{r.logline}</p>
          </article>
        ))}
      </div>
    </div>
  );
}
