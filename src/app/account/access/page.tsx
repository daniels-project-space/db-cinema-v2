"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useAction } from "convex/react";
import { api } from "@cvx/_generated/api";
import { accountAccessDestination, accountAccessError } from "../../../../shared/accountAccess";
import { useAccount } from "@/components/account/AccountProvider";

function safeRentalId(value: unknown): string | undefined {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value) ? value : undefined;
}

export default function AccountAccess() {
  const exchange = useAction(api.accountAccess.exchange), account = useAccount();
  const handled = useRef<string | null>(null), mounted = useRef(false);
  const attempt = useRef(0);
  const finishSignIn = account.finishSignIn;
  const [error, setError] = useState("");
  const [signInChanged, setSignInChanged] = useState(false);
  const [retryHref, setRetryHref] = useState("/account");
  const [recoveringVerification, setRecoveringVerification] = useState(false);
  const [guestRecovery, setGuestRecovery] = useState(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    const openLink = () => {
      const fragment = window.location.hash.slice(1);
      if ((!fragment && handled.current !== null) || fragment === handled.current) return;
      handled.current = fragment;
      const currentAttempt = ++attempt.current;
      const isCurrent = () => mounted.current && attempt.current === currentAttempt;
      const params = new URLSearchParams(window.location.search);
      const previousRecovery = !fragment && !window.location.search ? window.history.state?.accountAccessRecovery : undefined;
      const requestedNext = previousRecovery?.next ?? params.get("next");
      const next = ["verification", "chat", "review", "invoices"].includes(requestedNext) ? requestedNext : undefined;
      const rental = safeRentalId(previousRecovery?.rental ?? params.get("rental"));
      const isGuestRecovery = previousRecovery?.guest === true || params.get("purpose") === "guest-recovery";
      const saveRecovery = (bookingId?: string) => {
        window.history.replaceState({ accountAccessRecovery: { next, rental: bookingId, guest: isGuestRecovery } }, "", "/account/access");
      };
      setGuestRecovery(isGuestRecovery);
      setRecoveringVerification(!isGuestRecovery && next === "verification");
      setRetryHref(isGuestRecovery ? "/account#rentals" : next === "verification"
        ? rental ? `/account?rental=${encodeURIComponent(rental)}&next=verification` : "/account#rentals"
        : accountAccessDestination(rental ?? undefined, next));
      saveRecovery(rental);
      setError("");
      setSignInChanged(false);
      let secret: string;
      try { secret = decodeURIComponent(fragment); }
      catch { setError(accountAccessError({ data: { code: "ACCESS_LINK_INVALID" } })); return; }
      if (!/^[A-Za-z0-9_-]{43}$/.test(secret)) {
        setError(accountAccessError({ data: { code: "ACCESS_LINK_INVALID" } }));
        return;
      }
      void finishSignIn(async () => {
        const result = await exchange({ secret });
        if (typeof result?.token !== "string" || !/^[a-f0-9]{64}$/.test(result.token) ||
            (isGuestRecovery && !safeRentalId(result.bookingId))) throw new InvalidAccountAccessReceipt();
        return result;
      }, "Account access request timed out", isCurrent).then(result => {
        if (!isCurrent()) return;
        if (!result) {
          setSignInChanged(true);
          return;
        }
        const destinationBooking = result.bookingId ??
          (next === "chat" || next === "review" || next === "verification" ? rental ?? undefined : undefined);
        window.location.replace(accountAccessDestination(destinationBooking, isGuestRecovery ? "chat" : next));
      }).catch(error => {
        if (isCurrent()) {
          if (error instanceof InvalidAccountAccessReceipt) {
            setError(isGuestRecovery
              ? "We couldn’t confirm access to this rental. Go to My rentals to check or request a new link."
              : accountAccessError(null));
            return;
          }
          const recoveryBookingId = safeRentalId(error?.data?.recoveryBookingId);
          if (!isGuestRecovery && next === "verification" && error?.data?.code === "ACCESS_LINK_EXPIRED" &&
              recoveryBookingId) {
            setRetryHref(`/account?rental=${encodeURIComponent(recoveryBookingId)}&next=verification`);
            saveRecovery(recoveryBookingId);
          }
          setError(isGuestRecovery && error?.data?.code === "ACCESS_LINK_EXPIRED"
            ? "This rental link has expired or has already been used. Check My rentals to open your rental or request a new confirmation link."
            : accountAccessError(error));
        }
      });
    };
    openLink();
    window.addEventListener("hashchange", openLink);
    return () => window.removeEventListener("hashchange", openLink);
  }, [exchange, finishSignIn]);
  return <main className="mx-auto max-w-xl px-6 py-24">
    <h1 className="font-display text-3xl text-white">Your rental workspace</h1>
    <p role="status" className="mt-5 text-sm text-white/60">{signInChanged ? "This tab kept your more recent sign-in. Open your account to continue." : error || "Opening your private account…"}</p>
    {signInChanged ? <Link href="/account" className="btn-primary mt-5 inline-flex min-h-11 items-center">Open my account</Link> : error && <div className="mt-5 flex flex-wrap items-center gap-3">
      <Link href={retryHref} className="btn-primary inline-flex min-h-11 items-center px-4 text-sm">{guestRecovery ? "Go to My rentals" : "Request a new sign-in link"}</Link>
      {recoveringVerification && retryHref !== "/account#rentals" &&
        <Link href="/account#rentals" className="inline-flex min-h-11 items-center px-2 text-sm text-white/75 underline underline-offset-4">Go to My rentals</Link>}
      <Link href="/contact" className="inline-flex min-h-11 items-center px-2 text-sm text-white/75 underline underline-offset-4">Contact support</Link>
    </div>}
  </main>;
}

class InvalidAccountAccessReceipt extends Error {}
