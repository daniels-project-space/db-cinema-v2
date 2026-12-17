"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useAction } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useAccount } from "@/components/account/AccountProvider";
import { withVerificationDeadline } from "@/lib/withVerificationDeadline";

export default function VerificationClaimPage() {
  const { token, loading } = useAccount();
  return <VerificationClaim key={JSON.stringify([token, loading])} token={loading ? null : token} loading={loading} />;
}

function VerificationClaim({ token, loading }: { token: string | null; loading: boolean }) {
  const redeem = useAction(api.verificationReuseClaims.redeem);
  const redeemAction = useRef(redeem);
  useEffect(() => { redeemAction.current = redeem; }, [redeem]);
  const pending = useRef<ReturnType<typeof redeem> | null>(null);
  const [message, setMessage] = useState("Checking your confirmation…");
  useEffect(() => {
    if (loading) return;
    if (!token) {
      setMessage("Sign in to the same account, then open the link in your email again.");
      return;
    }

    let active = true;
    const accountToken = token;
    function checkLink() {
      const secret = window.location.hash.slice(1);
      if (secret) {
        window.history.replaceState(null, "", "/account/verification-claim");
        setMessage("Checking your confirmation…");
        pending.current = withVerificationDeadline(redeemAction.current({ token: accountToken, secret }));
      }
      const request = pending.current;
      if (!request) {
        setMessage("Open the confirmation link from your email. If you need a new link, return to your rental.");
        return;
      }
      const update = (next: string) => {
        if (active && pending.current === request) setMessage(next);
      };
      void request
        .then(receipt => {
          if (receipt?.ok !== true) throw new Error("Missing verification confirmation");
          update("Your approved verification is linked to your account for eligible rentals.");
        })
        .catch(() => update("We couldn’t confirm the result. Open the link in your email again to check, or contact the team if the link has expired."));
    }
    window.addEventListener("hashchange", checkLink);
    checkLink();
    return () => {
      active = false;
      window.removeEventListener("hashchange", checkLink);
    };
  }, [loading, token]);
  return <main className="mx-auto max-w-xl px-6 py-24"><h1 className="font-display text-3xl">Verification confirmation</h1><p role="status" className="mt-5 text-sm text-white/60">{message}</p><Link href="/account" className="mt-5 inline-block text-accent-300">Go to my account →</Link></main>;
}
