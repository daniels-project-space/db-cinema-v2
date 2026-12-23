"use client";

import { useEffect, useRef, useState } from "react";
import { withActionDeadline } from "@/lib/withActionDeadline";

export function CheckoutRemoveUnavailable({ itemKey, title, basket, scope, disabled, removeMany, onRemoved }: {
  itemKey: string;
  title: string;
  basket: string;
  scope: string | null;
  disabled?: boolean;
  removeMany: (keys: string[], expected: { basket: string; scope: string }, isCurrent?: () => boolean) => Promise<void>;
  onRemoved: () => void;
}) {
  const pending = useRef(false);
  const mounted = useRef(false);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const [status, setStatus] = useState<"idle" | "removing" | "checking">("idle");
  const [error, setError] = useState("");
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function remove() {
    if (!scope || disabled || pending.current) return;
    pending.current = true;
    setStatus("removing");
    setError("");
    const sameScope = () => mounted.current && currentScope.current === scope;
    const request = Promise.resolve().then(() => removeMany([itemKey], { basket, scope }, sameScope));
    try {
      try {
        await withActionDeadline(request, "Removal timed out");
      } catch (reason) {
        if (!(reason instanceof Error) || reason.message !== "Removal timed out") throw reason;
        if (sameScope()) setStatus("checking");
        // A timed-out write may still succeed. Keep the action locked until
        // the original request settles, avoiding a second removal.
        await request;
      }
      if (sameScope()) onRemoved();
    } catch {
      if (sameScope()) setError("Couldn’t confirm the removal. Check your basket before trying again.");
    } finally {
      pending.current = false;
      if (sameScope()) setStatus("idle");
    }
  }

  return <div className="mt-2 text-xs">
    <button type="button" data-testid="checkout-remove-unavailable" disabled={!scope || disabled || status !== "idle"} onClick={() => void remove()}
      aria-label={`Remove ${title} from checkout`}
      className="min-h-11 rounded-lg border border-white/15 px-3 font-medium text-white/75 hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100 disabled:opacity-50">
      {status === "checking" ? "Checking basket…" : status === "removing" ? "Removing…" : "Remove this item"}
    </button>
    {status === "checking" && <p role="status" className="mt-1 text-white/65">Waiting for the basket update. Please don’t repeat it.</p>}
    {error && <p role="alert" className="mt-1 text-amber-200">{error}</p>}
  </div>;
}
