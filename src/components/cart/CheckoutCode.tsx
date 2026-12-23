"use client";
import { useCart } from "./CartProvider";
import { usePromo } from "./usePromo";
export function CheckoutCode({benefitKind}:{benefitKind?:string}){
 const {eligibleSubtotal}=useCart(),promo=usePromo(eligibleSubtotal);
 return <details className="rounded-2xl border border-white/10 p-4" open={!!promo.applied}>
  <summary className="cursor-pointer text-xs text-white/60">Promo or friend’s referral code</summary>
  <form className="mt-3 flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();void promo.apply();}}><label className="sr-only" htmlFor="checkout-code">Promo or referral code</label><input id="checkout-code" className="input min-w-0 basis-full sm:flex-1" value={promo.draft} onChange={e=>promo.setDraft(e.target.value)} placeholder="Enter code"/><button type="submit" disabled={promo.pending} className="btn-secondary min-h-11 px-4 text-xs">Apply code</button>{promo.applied&&<button type="button" disabled={promo.pending} onClick={promo.remove} className="min-h-11 px-2 text-xs text-white/65">Remove code</button>}</form>
  {promo.error&&<p role="alert" className="mt-2 text-xs text-amber-200">{promo.error}</p>}
  {promo.previewFailed&&!benefitKind&&<p data-testid="promo-preview-failed" role="status" className="mt-2 text-xs text-amber-200">The code preview is unavailable. The confirmed quote will show any saving.</p>}
  {promo.applied&&promo.status&&!promo.status.valid&&<p role="status" className="mt-2 text-xs text-amber-200">{promo.status.reason}</p>}
  {promo.applied&&promo.status?.valid&&<p role="status" className="mt-2 text-xs text-white/50">{benefitKind&&!["promo","referral_friend"].includes(benefitKind)?"A larger saving is selected instead. Your code has not been used.":"Code accepted. The confirmed quote below shows your saving."}</p>}
  <p className="mt-2 text-[10px] leading-5 text-white/35">Only one price benefit applies. Eligible earned and refund credit can pay the remaining balance. Your quote shows the rental-security terms that apply; savings do not reduce this security.</p>
 </details>;
}
