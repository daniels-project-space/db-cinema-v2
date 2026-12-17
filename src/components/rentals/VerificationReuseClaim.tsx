"use client";
import { useRef, useState } from "react";
import { useAction, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useAccount } from "@/components/account/AccountProvider";
import { withVerificationDeadline } from "@/lib/withVerificationDeadline";

export function VerificationReuseClaim({bookingId}:{bookingId:string}) {
  const account=useAccount();
  return <VerificationReuseClaimForm key={JSON.stringify([account.token,bookingId])} bookingId={bookingId} token={account.token}/>;
}

function VerificationReuseClaimForm({bookingId,token}:{bookingId:string;token:string|null|undefined}) {
  const request=useAction(api.verificationReuseClaims.request);
  const available=useQuery(api.verificationReuseClaimState.available,token?{token,bookingId:bookingId as any}:"skip");
  const [busy,setBusy]=useState(false),[message,setMessage]=useState("");
  const sending=useRef(false);
  async function sendConfirmation() {
    if (!token || sending.current) return;
    sending.current = true;
    setBusy(true);
    setMessage("");
    try {
      const receipt = await withVerificationDeadline(request({ token, bookingId: bookingId as any }));
      if (receipt?.ok !== true) throw new Error("Missing verification email confirmation");
      setMessage("Check your email for a one-time confirmation link.");
    } catch {
      setMessage("We couldn't confirm whether the email was sent. Check your inbox before retrying, or ask the team.");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  if(!available)return null;
  const cardClass="mt-4 min-w-0 rounded-[20px] border border-[#e8c895]/25 bg-[linear-gradient(145deg,rgba(48,44,39,.94),rgba(23,25,27,.97))] p-4 shadow-[inset_0_1px_rgba(255,255,255,.08),0_16px_36px_rgba(0,0,0,.2)] backdrop-blur-xl sm:p-5";
  const actionClass="mt-4 inline-flex min-h-12 max-w-full items-center justify-center gap-2 rounded-xl border border-[#e7c18a]/40 bg-[#d5a66d]/15 px-4 py-2 text-sm font-semibold text-[#f7d8a9] transition-colors hover:bg-[#d5a66d]/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f3d499] disabled:opacity-50 motion-reduce:transition-none";
  if(available==="profile")return <section className={cardClass} aria-label="Link verification to account"><h3 className="text-base font-semibold text-white">Link this approved verification</h3><p className="mt-2 text-sm leading-relaxed text-white/70">To link this approval, update your account profile so your name and address match the rental verification. Contact the team if your details have changed.</p><a className={actionClass} href="/account#profile">Update your profile <span aria-hidden="true">↗</span></a></section>;
  return <section className={cardClass} aria-label="Link verification to account">
    <h3 className="text-base font-semibold text-white">Link this approved verification</h3>
    <p className="mt-2 text-sm leading-relaxed text-white/70">Confirm your email to use this approval for eligible future rentals. Sign in to this same account and open the link within one hour. The original expiry and document checks still apply.</p>
    <button type="button" className={actionClass} disabled={busy} onClick={() => void sendConfirmation()}>{busy ? "Sending email…" : "Email me a confirmation link"}</button>
    {message&&<p role="status" className="mt-2 text-sm">{message}</p>}
  </section>;
}
