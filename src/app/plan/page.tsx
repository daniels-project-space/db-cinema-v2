"use client";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { KitPlanner } from "@/components/plans/KitPlanner";
import {RecoveryBasket} from "@/components/plans/RecoveryBasket";
import { ShootLists } from "@/components/plans/ShootLists";
import { SiteHeader } from "@/components/SiteHeader";
import { useAccount } from "@/components/account/AccountProvider";
import Link from "next/link";

function SavedShootLists() {
  const { loading, me, token } = useAccount();
  return <>
    <SiteHeader />
    <main className="section-window mx-auto max-w-4xl px-6 py-12">
      {loading ? <p role="status" className="text-sm text-white/55">Loading your shoot lists…</p> : me && token ? <ShootLists /> : <>
        <h1 className="mt-6 font-display text-2xl text-white">Shoot lists</h1>
        <Link href="/account#plans" className="btn-primary mt-5 inline-flex">Sign in to see your saved shoot lists</Link>
      </>}
    </main>
  </>;
}

function Planner() {
  const q = useSearchParams();
  const recoveryId=q.get("recovery");
  if(recoveryId)return <RecoveryBasket key={recoveryId} recoveryId={recoveryId}/>;
  if(q.get("view")==="saved")return <SavedShootLists />;
  return (
    <KitPlanner
      key={q.toString()}
      planId={q.get("plan") ?? undefined}
      bookingId={q.get("booking") ?? undefined}
    />
  );
}
export default function Page() {
  return (
    <Suspense
      fallback={<p className="p-12 text-white/45">Loading your kit…</p>}
    >
      <Planner />
    </Suspense>
  );
}
