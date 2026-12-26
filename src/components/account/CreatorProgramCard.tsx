"use client";

import Link from "next/link";
import { useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useAccount } from "@/components/account/AccountProvider";

/** Small Creators Program card on /account. Renders nothing when signed out. */
export function CreatorProgramCard() {
  const { token } = useAccount();
  const mine = useQuery(api.creators.myCreator, token ? { token } : "skip");
  if (!token) return null;
  const approved = mine?.profile?.status === "approved";
  return (
    <section className="mt-6 spot gradient-border rounded-2xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display font-semibold text-white/80">Creators Program</h2>
          <p className="mt-1 text-sm text-white/50">
            {approved
              ? `${mine?.verifiedCountThisMonth ?? 0} / ${mine?.postsRequired ?? 5} verified posts this month · ${mine?.statusPill ?? ""}`
              : mine?.application?.status === "pending"
                ? "Your application is under review."
                : "Post about your shoots and unlock up to 30% off your rentals."}
          </p>
        </div>
        {approved && mine?.badge && (
          <span className="rounded-full border border-accent-400/40 bg-accent-500/10 px-3 py-1 text-xs text-accent-300">{mine.badge}</span>
        )}
      </div>
      <Link href={approved ? "/creators/hub" : "/creators"} className="mt-3 inline-block text-sm text-accent-400 underline-offset-2 hover:underline">
        {approved ? "Open your creator hub" : "See the Creators Program"}
      </Link>
    </section>
  );
}
