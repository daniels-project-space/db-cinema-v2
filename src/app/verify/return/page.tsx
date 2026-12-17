"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useAction } from "convex/react";
import { api } from "@cvx/_generated/api";
import type { Id } from "@cvx/_generated/dataModel";
import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";
import { useAccount } from "@/components/account/AccountProvider";
import { IconCheck, IconShield } from "@/components/icons";
import { withVerificationDeadline } from "@/lib/withVerificationDeadline";

function Inner() {
  const params = useSearchParams();
  const bookingId = params.get("booking");
  const isAccount = !!params.get("account");
  const account = useAccount();
  const token = account.token;
  const refresh = useAction(api.identity.refresh);
  const refreshAccount = useAction(api.identity.refreshAccount);
  const [attempt, setAttempt] = useState(0);
  const scope = JSON.stringify([token, isAccount, bookingId, attempt]);
  const [result, setResult] = useState<{ scope: string; status: string } | null>(null);
  const status = result?.scope === scope ? result.status : null;

  useEffect(() => {
    if (!token || !isAccount && !bookingId) return;
    let active = true;
    const request = isAccount
      ? refreshAccount({ token })
      : refresh({ bookingId: bookingId as Id<"bookings">, token });
    void withVerificationDeadline(request)
      .then(({ status }) => { if (active) setResult({ scope, status }); })
      .catch(() => { if (active) setResult({ scope, status: "error" }); });
    return () => { active = false; };
  }, [bookingId, isAccount, scope, token, refresh, refreshAccount]);

  const hasTarget = isAccount || !!bookingId;
  const verified = status === "verified";
  const needsSignIn = hasTarget && !account.loading && !token;
  const pending = hasTarget && !needsSignIn && (status === "processing" || status === null);
  const bookingVerificationHref = bookingId && !isAccount ? `/account/verification/${encodeURIComponent(bookingId)}` : null;
  const nextHref = bookingId && bookingVerificationHref && needsSignIn
    ? `/account?rental=${encodeURIComponent(bookingId)}&next=verification`
    : bookingVerificationHref ?? "/account";

  return (
    <div className="page-in mx-auto max-w-md px-6 py-20 text-center">
      <div
        className={`mx-auto flex h-14 w-14 items-center justify-center rounded-full ${
          verified
            ? "bg-emerald-500/15 text-emerald-400 shadow-[0_0_36px_-8px_rgba(52,211,153,0.6)]"
            : pending
              ? "bg-accent-500/15 text-accent-400"
              : "bg-amber-500/15 text-amber-400"
        }`}
      >
        {verified ? (
          <IconCheck className="h-7 w-7" />
        ) : pending ? (
          <span className="h-6 w-6 animate-spin rounded-full border-2 border-accent-400/20 border-t-accent-400" />
        ) : (
          <IconShield className="h-7 w-7" />
        )}
      </div>
      <h1 className="mt-5 font-display text-2xl font-bold text-white/90">
        {verified
          ? "Identity verified"
          : pending
            ? "Checking your verification…"
            : !hasTarget ? "Verification link incomplete" : "Verification not complete"}
      </h1>
      <p className="mt-2 text-sm text-white/40">
        {verified
          ? isAccount ? "Your verification is recorded on your account." : "Open your rental to see the next steps."
          : pending
            ? "Stripe is processing your documents. This can take a moment."
            : !hasTarget ? "Open your account to find your verification."
              : needsSignIn ? "Sign in to your account to check your verification."
                : status === "error" ? "We couldn’t check your verification status." : "Open your account for the next step."}
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        {(status === "error" || status === "processing") && <button type="button" className="btn-ghost min-h-11 px-4 text-sm" onClick={() => setAttempt(value => value + 1)}>
          Check status again
        </button>}
        <Link href={nextHref} className="btn-primary min-h-11 px-6 py-2.5 text-sm">
          {needsSignIn ? "Sign in" : bookingVerificationHref ? "Open rental verification" : "Go to my account"}
        </Link>
      </div>
    </div>
  );
}

export default function VerifyReturnPage() {
  return (
    <>
      <SiteHeader />
      <main className="section-window min-h-[60vh]">
        <Suspense fallback={null}>
          <Inner />
        </Suspense>
      </main>
    </>
  );
}
