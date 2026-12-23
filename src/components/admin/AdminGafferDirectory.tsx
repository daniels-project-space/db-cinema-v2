"use client";

import { useState } from "react";
import { api } from "@cvx/_generated/api";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { findInteractiveAccountControls } from "./accountControlSearch";

/** Read-only entry point available before a rental has been selected. */
export function AdminGafferDirectory({ token, onOpenRental, onOpenCustomers }: { token: string; onOpenRental: (bookingId: string) => void; onOpenCustomers?: (query: string) => void }) {
  const [open, setOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [query, setQuery] = useState("");
  const { data, failed } = useOptionalConvexQuery((api as any).adminGafferScope.awaitingVerificationGlobal, open ? { token } : "skip");
  const result = data as { items: { bookingId: string; status: string }[]; incomplete: boolean } | undefined;
  const controls = query.trim() ? findInteractiveAccountControls(query).slice(0, 5) : [];
  return <section className="admin-tool-panel" aria-label="Ask Gaffer about rentals">
    <h2>Ask Gaffer</h2>
    <button type="button" className="rounded-lg border border-amber-200/30 px-3 py-2 text-sm text-amber-100" onClick={() => setGuideOpen(value => !value)} aria-expanded={guideOpen}>Find a control</button>
    {guideOpen && <div className="mt-3 space-y-3 rounded-xl border border-white/10 bg-white/[.025] p-3 text-sm">
      <label className="grid gap-1 text-white/85">
        <span>What do you need to do?</span>
        <input type="search" maxLength={100} value={query} onChange={event => setQuery(event.target.value)} placeholder="e.g. refund a rental" className="min-w-0 rounded-lg border border-white/15 bg-black/20 px-3 py-2 text-white" />
      </label>
      {query.trim() && <div aria-live="polite" className="space-y-2">
        {controls.length ? controls.map(control => <div key={control.id} className="rounded-lg border border-white/10 px-3 py-2">
          <strong className="block text-white/90">{control.label}</strong>
          <span className="block text-white/70">{control.description}</span>
          <small className="text-amber-100/80">Customers &amp; members · {control.rental ? "Select the customer and rental chat" : "Select the customer"}</small>
        </div>) : <p>No single control matched. Try one action at a time.</p>}
      </div>}
      {controls.length > 0 && onOpenCustomers && <button type="button" onClick={() => onOpenCustomers(query)} className="rounded-lg border border-amber-200/30 px-3 py-2 text-amber-100">Open Customers &amp; members</button>}
    </div>}
    <button type="button" className="rounded-lg border border-amber-200/30 px-3 py-2 text-sm text-amber-100" onClick={() => setOpen(value => !value)} aria-expanded={open}>Rentals awaiting verification</button>
    {open && <div aria-live="polite" className="mt-3 space-y-2 text-sm">
      {failed ? <p>Couldn’t load rentals. Close and reopen to try again.</p> : !result ? <p>Checking rentals…</p> : <>
        {result.items.length === 0 && <p>No matching linked rentals found in the records checked.</p>}
        {result.items.map(item => <button key={item.bookingId} type="button" onClick={() => onOpenRental(item.bookingId)} className="flex min-h-11 w-full flex-wrap justify-between gap-2 rounded-lg border border-white/15 px-3 py-2 text-left"><span>DBC-{item.bookingId.slice(-8).toUpperCase()} · {item.status}</span><span>Open rental →</span></button>)}
        {result.incomplete && <p className="text-xs text-white/65">This list is incomplete. Check the rental directory for more.</p>}
      </>}
    </div>}
  </section>;
}
