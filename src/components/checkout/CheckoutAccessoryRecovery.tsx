"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { CartItem } from "../cart/CartProvider";
import { CHECKOUT_ACCESSORY_OFFER, type AccessoryOfferRecovery } from "../../../shared/checkoutAccessoryOffer";
import { cartReplacementSnapshot } from "../../../shared/cartReplacementSet";
import { rentalTitle } from "@/lib/rentalPresentation";
import { SmartImage } from "@/components/SmartImage";
import { withActionDeadline } from "@/lib/withActionDeadline";

export function CheckoutAccessoryRecovery({ recovery, items, scope, removeMany, onRemoved }: {
  recovery: AccessoryOfferRecovery | null;
  items: CartItem[];
  scope: string | null;
  removeMany: (keys: string[], expected: {basket: string; scope: string}, isCurrent?: () => boolean) => Promise<void>;
  onRemoved: () => void;
}) {
  const pending = useRef(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const headingId = useId();
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  if (!recovery || scope !== recovery.scope || cartReplacementSnapshot(items) !== recovery.basket) return null;
  const accessories = items.filter(item => recovery.lineKeys.includes(item.key) && item.offerType === CHECKOUT_ACCESSORY_OFFER);
  if (accessories.length !== recovery.lineKeys.length) return null;

  async function remove() {
    if (!recovery || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    const sameScope = () => active.current && currentScope.current === recovery.scope;
    const request = Promise.resolve().then(() => removeMany(recovery.lineKeys, { basket: recovery.basket, scope: recovery.scope }, sameScope));
    try {
      await withActionDeadline(request, "Accessory removal timed out");
      if (sameScope()) onRemoved();
    } catch (error) {
      if (error instanceof Error && error.message === "Accessory removal timed out") {
        if (sameScope()) {
          setChecking(true);
          setError("Still checking your basket. This removal only needs to be sent once.");
        }
        try {
          await request;
          if (sameScope()) onRemoved();
        } catch { if (sameScope()) setError("Couldn’t confirm the removal. Check your basket before trying again."); }
      } else if (sameScope()) {
        setError("Couldn’t confirm the removal. Check your basket before trying again.");
      }
    } finally {
      pending.current = false;
      if (active.current) {
        setBusy(false);
        setChecking(false);
      }
    }
  }

  return <section aria-labelledby={headingId} className="mt-3 min-w-0 rounded-2xl border border-amber-100/20 bg-gradient-to-br from-amber-100/[.09] to-black/20 p-3 text-xs text-amber-100" data-testid="checkout-accessory-recovery">
    <h3 id={headingId} className="text-sm font-semibold">Accessory offer changed</h3>
    <ul className="mt-2 space-y-1.5">
      {accessories.map(item => <li key={item.key} className="flex min-w-0 items-center gap-2 rounded-lg border border-white/10 bg-black/15 p-2 text-white/85">
        {(item.heroImage || item.imageSources?.length) ? <SmartImage src={item.heroImage} fallbackSources={item.imageSources ?? []} alt="" fit="contain" className="h-9 w-9 shrink-0 rounded-md" /> : null}
        <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{rentalTitle(item.title)}</span>
      </li>)}
    </ul>
    <button type="button" onClick={() => void remove()} disabled={busy} className="mt-2 min-h-11 rounded-lg border border-amber-100/25 bg-amber-100/[.07] px-3 font-semibold transition hover:bg-amber-100/[.12] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:opacity-50">
      {checking ? "Checking basket…" : busy ? "Removing…" : accessories.length === 1 ? "Remove accessory" : "Remove these accessories"}
    </button>
    {error && <p role="alert" className="mt-2">{error}</p>}
  </section>;
}
