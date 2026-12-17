"use client";
import { useEffect, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useAccount } from "@/components/account/AccountProvider";
import { useCart } from "@/components/cart/CartProvider";
import Link from "next/link";
import { dayMs } from "@/lib/dates";
import { BasketRecoveryConsent } from "@/components/cart/BasketRecoveryConsent";
import { SAVED_SHOOT_LISTS_PATH } from "@/lib/siteNavigation";
import { createClientRequestId } from "@/lib/clientRequestId";
import { withActionDeadline } from "@/lib/withActionDeadline";
export function BasketRecoveryStatus() {
  const cart = useCart();
  return cart.recoveryError ? <p role="alert" className="mt-2 text-xs text-rose-300">{cart.recoveryError}</p> : null;
}
export function CartPlanning() {
  const { token, me } = useAccount();
  return <ScopedCartPlanning key={JSON.stringify([token, me?._id])} />;
}

function ScopedCartPlanning() {
  const cart = useCart(),
    account = useAccount(),
    save = useMutation(api.kitPlans.save);
  const [name, setName] = useState(""),
    [message, setMessage] = useState<{text:string;confirmed:boolean;fingerprint:string}|null>(null),
    [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const sequence = useRef(0);
  const attempts = useRef(new Map<string,string>());
  const counts = new Map<string, number>();
  for (const item of cart.items) counts.set(item.listingId, (counts.get(item.listingId) ?? 0) + 1);
  const first = cart.items[0];
  const sameDates = first && cart.items.every(item => item.start === first.start && item.end === first.end);
  const draft = {
    title: name.trim() || "My shoot kit",
    lines: [...counts].map(([listingId, qty])=>({listingId:listingId as any, qty})),
    ...(sameDates ? {start:dayMs(first.start),end:dayMs(first.end)} : {}),
  };
  const fingerprint = JSON.stringify(draft);
  const currentDraft = useRef(fingerprint);
  currentDraft.current=fingerprint;
  useEffect(()=>()=>{sequence.current++;},[]);
  async function persist() {
    if (!account.token || pending.current || !first) return;
    pending.current = true;
    const requestId = attempts.current.get(fingerprint) ?? createClientRequestId();
    attempts.current.set(fingerprint,requestId);
    const attempt = ++sequence.current;
    const isCurrent = () => sequence.current===attempt&&currentDraft.current===fingerprint;
    setBusy(true);
    setMessage(null);
    try {
      const request=save({token:account.token,...draft,createRequestId:requestId});
      void request.then(id=>{
        if (id && isCurrent()) setMessage({text:"Shoot list saved.",confirmed:true,fingerprint});
      },()=>{});
      await withActionDeadline(request,"Couldn’t confirm the save.");
    } catch {
      if (isCurrent()) setMessage({text:"Couldn’t confirm the save. Try again with the same kit.",confirmed:false,fingerprint});
    } finally {
      if(sequence.current===attempt){pending.current=false;setBusy(false);}
    }
  }
  if (!cart.items.length) return null;
  return (
    <section className="mb-7 rounded-2xl border border-white/10 bg-white/[0.025] p-5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <h2 className="font-medium text-white">Keep this kit</h2>
          <p className="mt-1 text-xs text-white/40">
            Save it for a shoot or share a live quote.
          </p>
        </div>
        {account.me && (
          <>
            <input
              aria-label="Shoot list name"
              maxLength={80}
              value={name}
              onChange={(e) => {setName(e.target.value);setMessage(null);}}
              placeholder="Shoot name"
              className="input w-44 text-sm"
            />
            <button
              disabled={busy}
              onClick={persist}
              className="rounded-full border border-white/15 px-4 py-2 text-sm text-white disabled:opacity-50"
            >
              {busy ? "Saving…" : "Save shoot list"}
            </button>
          </>
        )}
      </div>
      {message?.fingerprint===fingerprint && (
        <p role={message.confirmed?"status":"alert"} className="mt-3 text-xs text-white/65">
          {message.text}{" "}
          {message.confirmed&&<Link className="underline" href={SAVED_SHOOT_LISTS_PATH}>
            Shoot lists ↗
          </Link>}
        </p>
      )}
      <BasketRecoveryConsent showError={false} />
      <BasketRecoveryStatus />
    </section>
  );
}
