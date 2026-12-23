"use client";
import { useState, useEffect, useRef } from "react";
import { useAction, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import type { Id } from "@cvx/_generated/dataModel";
import { useAccount } from "@/components/account/AccountProvider";
import { SiteHeader } from "@/components/SiteHeader";
import Link from "next/link";
import { legalVersionForPolicy, CURRENT_PRIVACY_NOTICE_VERSION } from "../../../../shared/legalVersioning";
import { accountAccessDestination, accountAccessTarget, type AccountAccessSection } from "../../../../shared/accountAccess";
import { withCheckoutReadDeadline } from "../../../lib/withCheckoutReadDeadline";
import { withActionDeadline } from "../../../lib/withActionDeadline";
function SetupField({ label, children }: { label: string; children: React.ReactNode }) {
 return <label className="text-xs font-medium text-white/75" style={{ display: "grid", gap: 6 }}><span>{label}</span>{children}</label>;
}
const PASSWORD_SAVE_UNCERTAIN = "We couldn’t confirm the password was saved. Try signing in with the password you just chose. If that doesn’t work, reset it from sign-in.";

export default function AccountSetup(){
 const account=useAccount(),request=useAction(api.accountCodes.request),verify=useAction(api.accountCodes.verify),complete=useAction(api.accountCodes.complete);
 const returnRental=useRef<string|null>(null);
 const returnSection=useRef<AccountAccessSection|undefined>(undefined);
 const [backHref,setBackHref]=useState('/account');
 const [passwordSaveUncertain,setPasswordSaveUncertain]=useState(false);
 const [signInChanged,setSignInChanged]=useState(false);
 const [purpose,setPurpose]=useState<"setup"|"reset">("setup"),[challenge,setChallenge]=useState(""),[setupToken,setSetupToken]=useState(""),[email,setEmail]=useState(""),[name,setName]=useState(""),[phone,setPhone]=useState(""),[code,setCode]=useState(""),[password,setPassword]=useState(""),[confirm,setConfirm]=useState(""),[termsAndPrivacyAcknowledged,setTermsAndPrivacyAcknowledged]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const [pendingPhoto,setPendingPhoto]=useState<string|null>(null),[photoLoading,setPhotoLoading]=useState(false),[photoError,setPhotoError]=useState(false),[acceptPhoto,setAcceptPhoto]=useState(false);
 const accountPolicy=useQuery(api.settings.get,purpose==="setup"&&setupToken?{}:"skip"),termsVersion=accountPolicy?legalVersionForPolicy(accountPolicy):null;
 useEffect(()=>{const p=new URLSearchParams(window.location.search),target=accountAccessTarget(window.location.search,window.location.hash);setPurpose(p.get("purpose")==="reset"?"reset":"setup");setChallenge(p.get("challenge")??"");returnRental.current=target.bookingId??null;returnSection.current=target.next;if(target.next==="verification"&&target.bookingId)setBackHref(`/account?rental=${encodeURIComponent(target.bookingId)}&next=verification`);else if(target.next)setBackHref(accountAccessDestination(target.bookingId,target.next));window.history.replaceState({},"",window.location.pathname);},[]);
 useEffect(()=>{
  if(!setupToken||purpose!=="setup")return;
  const origin=process.env.NEXT_PUBLIC_CONVEX_URL?.replace(".convex.cloud",".convex.site");
  if(!origin){setPhotoError(true);return;}
  const controller = new AbortController();
  let active = true;
  let objectUrl: string | undefined;
  setPhotoLoading(true);
  setPhotoError(false);
  setAcceptPhoto(false);
  const readPhoto = async () => {
   const response = await fetch(`${origin}/signup-avatar?preview=1`, {
    method: "POST",
    headers: { Authorization: `Bearer ${setupToken}` },
    signal: controller.signal,
   });
   if (response.status === 404) return null;
   if (!response.ok) throw Error("Photo unavailable");
   return await response.blob();
  };
  void withCheckoutReadDeadline(readPhoto(), "Photo preview timed out").then(blob => {
   if (!active || !blob) return;
   objectUrl = URL.createObjectURL(blob);
   setPendingPhoto(objectUrl);
  }).catch(() => {
   if (active) setPhotoError(true);
  }).finally(() => {
   controller.abort();
   if (active) setPhotoLoading(false);
  });
  return () => {
   active = false;
   controller.abort();
   if (objectUrl) URL.revokeObjectURL(objectUrl);
   setPendingPhoto(null);
  };
 },[setupToken,purpose]);
 const submitting = useRef(false);
 async function submit(e:React.FormEvent){e.preventDefault();if(submitting.current||passwordSaveUncertain)return;submitting.current=true;setBusy(true);setError("");try{
  if(setupToken){if(password!==confirm)throw Error("Passwords do not match.");if(photoLoading)throw Error("Your photo is still loading.");if(purpose==="setup"&&(!termsAndPrivacyAcknowledged||!termsVersion))throw Error(!termsVersion?"The current terms are still loading. Please try again.":"Please agree to the Terms and Conditions and read the Privacy Notice.");const result=await account.finishSignIn(()=>complete({setupToken,password,previousSessionToken:account.token??undefined,...(purpose==="setup"?{termsAndPrivacyAcknowledged,termsVersion:termsVersion!,privacyNoticeVersion:CURRENT_PRIVACY_NOTICE_VERSION,acceptPendingAvatar:!!pendingPhoto&&acceptPhoto}:{})}),PASSWORD_SAVE_UNCERTAIN);if(!result){setPassword("");setConfirm("");setSetupToken("");setChallenge("");setSignInChanged(true);return;}window.location.replace(result.cartKey?`/cart/quote/${result.cartKey}`:accountAccessDestination(returnRental.current??undefined,returnSection.current));}
  else if(challenge){const result=await withActionDeadline(verify({challenge,code}),"We couldn’t confirm the code. Request a new one to continue.");setSetupToken(result.setupToken);setCode("");}
  else{const result=await withActionDeadline(request({email,purpose,...(purpose==="setup"?{name,phone}:{}),...(returnSection.current?{next:returnSection.current}:{}),...(returnRental.current?{bookingId:returnRental.current as Id<"bookings">}:{})}),"We couldn’t confirm the code request. Check your inbox and spam folder before requesting another code.");returnRental.current=result.returnBookingId??null;if(!returnRental.current&&returnSection.current!=="chat"&&returnSection.current!=="invoices")returnSection.current=undefined;setChallenge(result.challenge);}
 }catch(e){const message=e instanceof Error?e.message:"Please try again.";if(message===PASSWORD_SAVE_UNCERTAIN){setPasswordSaveUncertain(true);setPassword("");setConfirm("");setSetupToken("");}else setError(message);}finally{submitting.current=false;setBusy(false);}}
 if(signInChanged)return <><SiteHeader/><main className="section-window mx-auto max-w-sm px-6 py-12"><h1 className="font-display text-3xl text-white">Your sign-in changed</h1><p role="status" className="mt-3 text-sm text-white/70">This tab kept your more recent sign-in. Open your account to continue.</p><Link className="btn-primary mt-6 inline-flex min-h-11 items-center" href="/account">Open my account</Link></main></>;
 if(passwordSaveUncertain)return <><SiteHeader/><main className="section-window mx-auto max-w-sm px-6 py-12"><h1 className="font-display text-3xl text-white">Check your sign-in</h1><p role="alert" className="mt-3 text-sm text-white/70">{PASSWORD_SAVE_UNCERTAIN}</p><Link className="btn-primary mt-6 inline-flex min-h-11 items-center" href={backHref}>Back to sign in</Link></main></>;
 return <><SiteHeader/><main className="section-window mx-auto max-w-sm px-6 py-12"><h1 className="font-display text-3xl text-white">{setupToken?"Choose your new password":purpose==="reset"?"Forgot password":"Set up your account"}</h1>
 <p className="mt-3 text-sm text-white/60">{setupToken?"Your email is verified. Set your password now to finish and sign in.":challenge?"Enter the six-digit code from your email. It expires in one hour.":purpose==="reset"?"Enter your email to request a password reset code.":"Enter your details, then verify the code sent to your email and choose a password."}</p>
 {setupToken&&purpose==="setup"&&(photoLoading?<p role="status" className="mt-3 text-xs text-white/55">Checking for your chosen photo…</p>:pendingPhoto?<label className="mt-4 flex items-center gap-3 rounded-xl border border-white/10 p-3 text-xs text-white/70"><input type="checkbox" checked={acceptPhoto} onChange={event=>setAcceptPhoto(event.target.checked)}/><img src={pendingPhoto} alt="Proposed account profile" onError={()=>{setPendingPhoto(null);setAcceptPhoto(false);setPhotoError(true);}} className="h-14 w-14 shrink-0 rounded-full object-cover"/><span>Use this photo for my account and chat. Public reviews show it only if I choose to share it.</span></label>:photoError?<p role="status" className="mt-3 text-xs text-amber-200">Your photo could not be loaded. You can add it in Account settings.</p>:null)}
 <form onSubmit={submit} className="mt-6 flex flex-col gap-3">{setupToken?<><SetupField label="New password"><input aria-label="New password" className="input" type="password" autoComplete="new-password" minLength={8} maxLength={256} placeholder="Password (8 to 256 characters)" value={password} onChange={e=>setPassword(e.target.value)} required/></SetupField><SetupField label="Confirm password"><input aria-label="Confirm password" className="input" type="password" autoComplete="new-password" minLength={8} maxLength={256} placeholder="Confirm password" value={confirm} onChange={e=>setConfirm(e.target.value)} required/></SetupField>{purpose==="setup"&&<label className="flex items-start gap-3 rounded-xl border border-white/10 bg-white/[0.025] px-3 py-3 text-xs leading-5 text-white/65"><input aria-label="Agree to Terms and Conditions and Privacy Notice" type="checkbox" checked={termsAndPrivacyAcknowledged} onChange={e=>setTermsAndPrivacyAcknowledged(e.target.checked)} disabled={!termsVersion} required className="mt-1 h-4 w-4 shrink-0 accent-[#c49a6c]"/><span>I agree to the current <Link href={termsVersion?`/legal/terms?version=${encodeURIComponent(termsVersion)}`:"/legal/terms"} target="_blank" rel="noreferrer" className="text-accent-300 underline underline-offset-2">Terms and Conditions</Link> and acknowledge the <Link href="/legal/privacy" target="_blank" rel="noreferrer" className="text-accent-300 underline underline-offset-2">Privacy Notice</Link>.</span></label>}</>:challenge?<SetupField label="One-time code"><input aria-label="One-time code" className="input" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} placeholder="Six-digit code" value={code} onChange={e=>setCode(e.target.value)} required/></SetupField>:<><SetupField label="Email"><input aria-label="Email" className="input" type="email" autoComplete="email" placeholder="Email" value={email} onChange={e=>setEmail(e.target.value)} required/></SetupField>{purpose==="setup"&&<><SetupField label="Name"><input aria-label="Name" className="input" autoComplete="name" placeholder="Full name" value={name} onChange={e=>setName(e.target.value)} required/></SetupField><SetupField label="Phone"><input aria-label="Phone" className="input" type="tel" autoComplete="tel" placeholder="Phone number" value={phone} onChange={e=>setPhone(e.target.value)} required/></SetupField></>}</>}
 {challenge&&!setupToken&&<p className="text-sm text-white/60">Check your inbox and spam folder. If a code does not arrive, an earlier send may still need checking; <Link href="/contact" className="text-accent-300 underline">contact the team</Link> for help.</p>}
 {error&&<p role="alert" className="text-sm text-red-300">{error}</p>}<button disabled={busy||photoLoading||(!!setupToken&&purpose==="setup"&&(!termsAndPrivacyAcknowledged||!termsVersion))} className="btn-primary py-3">{busy?"Please wait…":setupToken?"Save password and sign in":challenge?"Verify code":"Email my code"}</button>
 {challenge&&!setupToken&&<button type="button" className="btn-secondary py-3" disabled={busy} onClick={()=>{if(submitting.current)return;setChallenge("");setCode("");setError("");}}>Request a new code</button>}</form><Link className="mt-6 block text-sm text-accent-300" href={backHref}>Back to sign in</Link></main></>;
}
