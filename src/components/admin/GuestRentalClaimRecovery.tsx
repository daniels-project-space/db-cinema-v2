"use client";
import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";

export function GuestRentalClaimRecovery({token,accountId}:{token:string;accountId:string}) {
  return <GuestRentalClaimRecoveryForAccount key={JSON.stringify([token,accountId])} token={token} accountId={accountId}/>;
}

function GuestRentalClaimRecoveryForAccount({token,accountId}:{token:string;accountId:string}) {
  const status=useQuery((api as any).guestRentalClaims.reviewStatus,{token,accountId});
  const retry=useMutation((api as any).guestRentalClaims.retryReview);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  if (!status?.needsReview) return null;
  return <section aria-label="Rental account linking" className="rounded-xl border border-amber-200/30 bg-amber-100/[.06] p-3 text-xs text-amber-100">
    <strong>Guest rental linking needs attention</strong>
    <p className="mt-1 text-amber-100/70">Check the verified account email and rental records. Retry schedules automatic linking in the background; some rentals may already be linked.</p>
    <button type="button" disabled={busy} className="mt-2 rounded-lg border border-amber-200/30 px-3 py-2 disabled:opacity-50" onClick={async()=>{setBusy(true);setError("");try{await retry({token,accountId});}catch{setError("Could not confirm whether linking restarted. Check this account’s linking status before trying again.");}finally{setBusy(false);}}}>{busy?"Starting linking…":"Retry automatic linking"}</button>
    {error && <p role="alert" className="mt-2">{error}</p>}
  </section>;
}
