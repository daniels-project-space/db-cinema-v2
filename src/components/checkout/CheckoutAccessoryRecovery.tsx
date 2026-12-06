"use client";

import { useRef, useState } from "react";
import type { CartItem } from "../cart/CartProvider";
import { CHECKOUT_ACCESSORY_OFFER, type AccessoryOfferRecovery } from "../../../shared/checkoutAccessoryOffer";
import { cartReplacementSnapshot } from "../../../shared/cartReplacementSet";
import { rentalTitle } from "@/lib/rentalPresentation";

export function CheckoutAccessoryRecovery({ recovery, items, scope, removeMany, onRemoved }: {
  recovery: AccessoryOfferRecovery | null;
  items: CartItem[];
  scope: string | null;
  removeMany: (keys: string[], expected: {basket: string; scope: string}) => Promise<void>;
  onRemoved: () => void;
}) {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!recovery || scope !== recovery.scope || cartReplacementSnapshot(items) !== recovery.basket) return null;
  const accessories = items.filter(item => recovery.lineKeys.includes(item.key) && item.offerType === CHECKOUT_ACCESSORY_OFFER);
  if (accessories.length !== recovery.lineKeys.length) return null;

  async function remove() {
    if (!recovery || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await removeMany(recovery.lineKeys, { basket: recovery.basket, scope: recovery.scope });
      onRemoved();
    } catch {
      setError("Couldn’t remove the accessory. Review your basket and try again.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <div className="mt-2 rounded-xl border border-amber-100/20 bg-amber-100/[.045] p-3 text-xs text-amber-100" data-testid="checkout-accessory-recovery">
    <p className="break-words font-medium">{accessories.map(item => rentalTitle(item.title)).join(", ")}</p>
    <button type="button" onClick={() => void remove()} disabled={busy} className="mt-2 min-h-11 rounded-lg border border-amber-100/25 px-3 font-medium transition hover:bg-amber-100/[.1] disabled:opacity-50">
      {busy ? "Removing…" : accessories.length === 1 ? "Remove accessory" : "Remove these accessories"}
    </button>
    {error && <p role="alert" className="mt-2">{error}</p>}
  </div>;
}
