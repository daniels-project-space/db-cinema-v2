"use client";
import {useEffect,useState} from "react";
import { SmartImage } from "@/components/SmartImage";
import Link from "next/link";
import {useMutation} from "convex/react";
import {useRouter} from "next/navigation";
import {api} from "@cvx/_generated/api";
import {useAccount} from "@/components/account/AccountProvider";
import {useCart,type CartItem} from "@/components/cart/CartProvider";
import {SiteHeader} from "@/components/SiteHeader";
import { rentalTitle } from "@/lib/rentalPresentation";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import {expandKitCart} from "../../../shared/kitCart";
const date=(n:number)=>new Intl.DateTimeFormat("en-GB",{day:"numeric",month:"short",year:"numeric",timeZone:"UTC"}).format(n);
export function RecoveryBasket({recoveryId}:{recoveryId:string}){
 const account=useAccount(),cart=useCart(),router=useRouter();
 const disableFollowups=useMutation(api.checkoutRecovery.disableFollowups);
 const confirmGuest=useMutation((api as any).checkoutRecovery.confirmGuest);
 const disableGuest=useMutation((api as any).checkoutRecovery.disableGuestFollowups);
 const [guestToken,setGuestToken]=useState<string | null>(null);
 useEffect(()=>{setGuestToken(new URLSearchParams(window.location.hash.slice(1)).get("guest") ?? "");},[]);
 const isGuest=Boolean(guestToken);
 const [readAttempt,setReadAttempt]=useState(0);
 const readyForAccountRead=guestToken === ""&&!!account.token&&!!account.me;
 const retryArgs=readAttempt?{readAttempt}:{};
 const {data:accountData,failed:accountReadFailed}=useOptionalConvexQuery(api.checkoutRecovery.resume,readyForAccountRead?{token:account.token!,id:recoveryId,...retryArgs}:"skip");
 const {data:guestData,failed:guestReadFailed}=useOptionalConvexQuery(api.checkoutRecovery.resumeGuest,guestToken?{id:recoveryId,token:guestToken,...retryArgs}:"skip");
 const data:any=isGuest?guestData:accountData;
 const readFailed=isGuest?guestReadFailed:accountReadFailed;
 const readTimedOut=useChatReadTimeout((isGuest||readyForAccountRead)&&data===undefined&&!readFailed
   ? JSON.stringify([recoveryId,isGuest,account.me?._id,readAttempt]) : null);
 const [followupsEnabled,setFollowupsEnabled]=useState<boolean|null>(null),[followupBusy,setFollowupBusy]=useState(false),[followupMessage,setFollowupMessage]=useState("");
 const remindersEnabled=followupsEnabled??Boolean(data?.emailFollowupsEnabled);
 const valid=data?.cartLines?.filter((line:any)=>line!==null)??[];
 async function restore(){if(!valid.length)return;try{await cart.replaceAsync(expandKitCart(valid) as CartItem[]);router.push("/cart");}catch{setFollowupMessage("Couldn’t restore this kit. Review your basket before trying again.");}}
 async function stopReminders(){setFollowupBusy(true);setFollowupMessage("");try{const stopped=isGuest?await disableGuest({id:recoveryId,token:guestToken}):await disableFollowups({token:account.token!,id:recoveryId});if(!stopped)throw new Error("Please reopen this link and try again.");setFollowupsEnabled(false);setFollowupMessage("Reminders turned off.");}catch(error){setFollowupMessage((error as Error).message||"Could not update reminders.");}finally{setFollowupBusy(false);}}
 async function confirmReminders(){setFollowupBusy(true);setFollowupMessage("");try{const result=await confirmGuest({id:recoveryId,token:guestToken});if(!result.confirmed)throw new Error("This confirmation link is no longer active.");setFollowupsEnabled(true);setFollowupMessage("Email confirmed. Your basket reminders are on.");}catch(error){setFollowupMessage((error as Error).message||"Could not confirm reminders.");}finally{setFollowupBusy(false);}}
 return <><SiteHeader/><main className="mx-auto max-w-5xl px-6 pb-24 pt-28" aria-label="Saved rental basket">
  <p className="font-mono text-xs uppercase tracking-[.2em] text-accent-300">Your saved kit</p>
  <h1 className="mt-3 font-display text-4xl text-white">Pick up where you left off</h1>
  {guestToken===null||(!isGuest&&account.loading)?<p role="status" className="mt-6 text-white/60">Loading your basket…</p>
   :!readyForAccountRead&&!isGuest?<p className="mt-6 text-white/60"><Link className="text-accent-300 underline" href="/account">Sign in</Link> with the account you used for this kit, then reopen this link.</p>
   :readFailed||readTimedOut?<section className="mt-6 max-w-lg rounded-2xl border border-amber-200/20 bg-white/[.035] p-4">
     <p role="status" className="text-sm text-white/75">Couldn’t load your saved basket.</p>
     <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
       <button type="button" data-testid="retry-saved-basket" onClick={()=>setReadAttempt(attempt=>attempt+1)} className="min-h-11 rounded-lg border border-amber-200/30 px-3 text-sm text-amber-100 hover:bg-amber-100/[.08] focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">Retry saved basket</button>
       <Link href="/cart" className="inline-flex min-h-11 items-center text-sm text-white/70 underline underline-offset-4">Open your current basket</Link>
     </div>
   </section>
   :data===undefined?<p role="status" className="mt-6 text-white/60">Loading your basket…</p>:!data?<p role="status" className="mt-6 text-white/60">This saved basket is no longer available. <Link href="/cart" className="text-accent-300 underline">Open your current basket</Link>.</p>:data.confirmationRequired?<section className="mt-8 max-w-xl rounded-2xl border border-white/10 bg-white/[.035] p-6"><h2 className="font-display text-2xl text-white">Confirm your email</h2><p className="mt-2 text-sm text-white/60">Confirm to receive up to two reminders about this saved basket. Your items are not reserved.</p><div className="mt-5 flex flex-wrap gap-3"><button type="button" onClick={confirmReminders} disabled={followupBusy} className="rounded-full bg-accent-500 px-5 py-2.5 font-medium text-black disabled:opacity-50">{followupBusy?"Updating…":"Confirm reminders"}</button><button type="button" onClick={stopReminders} disabled={followupBusy} className="rounded-full border border-white/15 px-5 py-2.5 text-sm text-white/70 disabled:opacity-50">Cancel request</button></div>{followupMessage&&<p role="status" className="mt-3 text-sm text-white/60">{followupMessage}</p>}</section>:<>
   <p className="mt-4 max-w-2xl text-sm text-white/55">Your dates, times and quantities are saved. Review current availability and replacement options in the basket before checkout.</p>
   {remindersEnabled&&<div className="mt-5 flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-white/[.025] px-4 py-3"><span className="mr-auto text-xs text-white/55">Two optional basket reminders are on.</span><button type="button" onClick={stopReminders} disabled={followupBusy} className="rounded-full border border-white/15 px-3 py-1.5 text-xs text-white/70 transition hover:border-white/30 disabled:opacity-50">{followupBusy?"Updating…":"Turn reminders off"}</button></div>}
   {followupMessage&&<p role="status" className="mt-2 text-xs text-white/55">{followupMessage}</p>}
   <div className="mt-8 grid gap-4 sm:grid-cols-2">{data.lines.map((line:any,index:number)=>{const item=data.items[index],priced=data.cartLines[index];return <article key={`${line.listingId}-${index}`} className="flex gap-4 rounded-2xl border border-white/10 bg-white/[.025] p-4">
    <SmartImage fit="contain" src={item.heroImage} fallbackSources={item.imageSources} alt={rentalTitle(item.title)} className="h-24 w-24 shrink-0 rounded-xl"/>
    <div className="min-w-0"><h2 className="text-sm font-medium text-white">{rentalTitle(item.title)} <span className="text-white/40">× {line.qty}</span></h2>
     <p className="mt-2 text-xs text-white/55">Pickup {date(line.start)}{line.pickupTime?` at ${line.pickupTime}`:""}</p>
     <p className="mt-1 text-xs text-white/55">Return {date(line.end)}{line.returnTime?` at ${line.returnTime}`:""}</p>
     <p className="mt-2 text-xs text-white/40">London time</p>
     <p className="mt-2 text-sm text-accent-300">{priced?`£${(priced.total*line.qty).toFixed(2)} ${priced.offerType?"before accessory offer":"rental"}`:"This item is no longer listed."}</p>
    </div>
   </article>})}</div>
   {valid.length<data.lines.length?<p role="status" className="mt-5 text-sm text-white/60">Items no longer listed cannot be restored. You can review the remaining kit or contact our team for alternatives.</p>:null}
   <button onClick={restore} disabled={!valid.length} className="mt-8 rounded-full bg-accent-500 px-6 py-3 font-medium text-black disabled:opacity-40">{valid.length<data.lines.length?"Restore remaining items":cart.items.length?"Replace my basket with this kit":"Restore my basket"}</button>
  </>}
 </main></>;
}
