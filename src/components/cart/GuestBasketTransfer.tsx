"use client";
import { useState } from "react";
import { rentalTitle } from "@/lib/rentalPresentation";
import { useCart, type CartItem } from "./CartProvider";

export function GuestBasketTransfer() {
  const {guestTransferRequired,previewGuestTransfer,confirmGuestTransfer,keepAccountBasketFromTransfer}=useCart();
  const [review,setReview]=useState<{guest:CartItem[];account:CartItem[];guestPromo:string|null;accountPromo:string|null}|null>(null);
  const [confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null);
  if(!guestTransferRequired)return null;
  const run=async(action:()=>Promise<void>)=>{setBusy(true);setError(null);try{await action()}catch(reason){setError(reason instanceof Error?reason.message:"Could not transfer your basket. Try again.")}finally{setBusy(false)}};
  return <section aria-label="Guest basket transfer" className="mb-4 rounded-2xl border border-amber-300/25 bg-amber-300/5 p-4 text-sm text-white/85">
    <h3 className="font-semibold">Your guest basket is separate</h3>
    {!review?<button type="button" disabled={busy} className="mt-2 underline" onClick={()=>void run(async()=>setReview(await previewGuestTransfer()))}>Compare baskets</button>:<>
      <p className="mt-2 text-white/65">Moving the guest basket replaces your account basket. Keeping your account basket does not copy the guest basket. Membership terms must be accepted again.</p>
      {(["guest","account"] as const).map(source=><div key={source} className="mt-3 rounded-xl border border-white/10 p-3"><strong>{source==="guest"?"Guest basket":"Account basket"}</strong><ul className="mt-1 text-white/70">{review[source].length?review[source].map(item=><li key={item.key}>{rentalTitle(item.title)} · {item.start}{item.pickupTime?` ${item.pickupTime}`:""} – {item.end}{item.returnTime?` ${item.returnTime}`:""}</li>):<li>Empty basket</li>}</ul><p className="mt-1 text-white/60">Promo: {(source==="guest"?review.guestPromo:review.accountPromo)||"None"}</p></div>)}
      <label className="mt-3 flex items-start gap-2"><input type="checkbox" checked={confirmed} onChange={event=>setConfirmed(event.target.checked)}/>I have reviewed both baskets.</label>
      <button type="button" disabled={busy||!confirmed} className="mt-3 underline disabled:opacity-50" onClick={()=>void run(async()=>{await confirmGuestTransfer();setReview(null);setConfirmed(false)})}>Move guest basket</button>
      <button type="button" disabled={busy||!confirmed} className="ml-4 mt-3 underline disabled:opacity-50" onClick={()=>void run(async()=>{await keepAccountBasketFromTransfer();setReview(null);setConfirmed(false)})}>Keep account basket</button>
      <button type="button" disabled={busy} className="ml-4 mt-3 underline disabled:opacity-50" onClick={()=>void run(async()=>{setConfirmed(false);setReview(await previewGuestTransfer())})}>Compare again</button>
    </>}
    {error&&<p role="alert" className="mt-2 text-amber-200">{error}</p>}
  </section>;
}
