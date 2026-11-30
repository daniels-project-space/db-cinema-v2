"use client";

import { useState } from "react";
import { useAction, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import type { Id } from "@cvx/_generated/dataModel";

export function GuestRentalRecovery({ token }: { token: string }) {
  return <GuestRentalRecoveryForAccount key={token} token={token} />;
}

function GuestRentalRecoveryForAccount({ token }: { token: string }) {
  const pending = useQuery(api.accountClaims.pendingGuestRecoveries, { token });
  const request = useAction(api.accountAccess.requestGuestRecovery);
  const [busy, setBusy] = useState<Id<"bookings"> | null>(null);
  const [status, setStatus] = useState("");
  if (!pending?.length) return null;
  return <section className="mt-5 rounded-2xl border border-amber-200/20 bg-amber-100/[.05] p-4" aria-label="Restore rental access">
    <h2 className="text-sm font-semibold text-amber-50">Confirm rental access</h2>
    <p className="mt-1 text-xs leading-5 text-white/60">Confirm your email to reopen {pending.length === 1 ? "a previous rental" : `${pending.length} previous rentals`}.</p>
    <div className="mt-3 flex flex-wrap gap-2">{pending.map((rental, index) => <button key={rental._id} type="button" disabled={!!busy} className="rounded-lg border border-amber-200/25 px-3 py-2 text-xs text-amber-100 disabled:opacity-50" onClick={async()=>{
      setBusy(rental._id);setStatus("");
      try { const result=await request({token,bookingId:rental._id});setStatus(result.sent ? "Check your email for the confirmation link." : "A link could not be requested. Please try again later."); }
      catch { setStatus("We couldn’t confirm whether the email was sent. Check your inbox before requesting another link."); }
      finally { setBusy(null); }
    }}>{busy===rental._id ? "Sending…" : pending.length === 1 ? "Email confirmation link" : `Confirm rental ${index+1}`}</button>)}</div>
    {status && <p role="status" className="mt-3 text-xs text-amber-100/80">{status}</p>}
  </section>;
}
