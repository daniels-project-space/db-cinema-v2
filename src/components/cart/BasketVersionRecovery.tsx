"use client";

import { useState } from "react";
import { rentalTitle } from "@/lib/rentalPresentation";
import { useCart, type CartItem } from "./CartProvider";

export function BasketVersionRecovery() {
  const { basketRecoveryEnabled, previewBasketRecovery, chooseBasketRecovery } = useCart();
  const [versions, setVersions] = useState<{ legacy: CartItem[]; server: CartItem[]; legacyPromo: string | null; serverPromo: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!basketRecoveryEnabled) return null;
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await action(); } catch (reason) { setVersions(null); setConfirmed(false); setError(reason instanceof Error ? reason.message : "Could not review your basket. Try again."); }
    finally { setBusy(false); }
  };
  return <section className="mb-4 rounded-2xl border border-amber-300/25 bg-amber-300/5 p-4 text-sm text-white/85" aria-label="Basket recovery">
    <h3 className="font-semibold">Review basket versions</h3>
    {!versions ? <button type="button" disabled={busy} className="mt-2 underline" onClick={() => void run(async () => setVersions(await previewBasketRecovery()))}>Compare saved baskets</button> : <>
      <p className="mt-2 text-white/65">Choose a snapshot to keep. Changes made later in older tabs are not included. Membership terms must be accepted again.</p>
      <label className="mt-3 flex items-start gap-2 text-white/75"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />I have reviewed these basket versions.</label>
      {(["legacy", "server"] as const).map(source => <div key={source} className="mt-3 rounded-xl border border-white/10 p-3">
        <strong>{source === "legacy" ? "Saved on this device" : "Saved to your basket"}</strong>
        <ul className="mt-1 text-white/70">{versions[source].length ? versions[source].map(item => <li key={item.key}>{rentalTitle(item.title)} · {item.start}{item.pickupTime ? ` ${item.pickupTime}` : ""} – {item.end}{item.returnTime ? ` ${item.returnTime}` : ""}</li>) : <li>Empty basket</li>}</ul>
        <p className="mt-1 text-white/60">Promo: {(source === "legacy" ? versions.legacyPromo : versions.serverPromo) || "None"}</p>
        <button type="button" disabled={busy || !confirmed} className="mt-2 underline disabled:opacity-50" onClick={() => void run(async () => { await chooseBasketRecovery(source); setVersions(null); setConfirmed(false); })}>Use this basket</button>
      </div>)}
    </>}
    {error && <p role="alert" className="mt-2 text-amber-200">{error}</p>}
  </section>;
}
