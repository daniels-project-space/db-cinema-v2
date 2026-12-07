"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAccount } from "@/components/account/AccountProvider";
import { useCart } from "./CartProvider";
import { useQueries, type RequestForQueries } from "convex/react";
import { api } from "@cvx/_generated/api";
import { getCheckoutRecoverySessionId } from "@/lib/session";
import { dayMs } from "@/lib/dates";
import { RENTAL_DRAFT_RELEASE_READY } from "../../../shared/rentalAgreementRelease";

export function BasketRecoveryConsent({ showError = true }: { showError?: boolean }) {
  const account = useAccount();
  const cart = useCart();
  const [guestSessionId, setGuestSessionId] = useState("");
  const [guestEmail, setGuestEmail] = useState("");
  const [guestConsent, setGuestConsent] = useState(false);
  const [guestBusy, setGuestBusy] = useState(false);
  const [guestError, setGuestError] = useState("");
  const [guestStatus, setGuestStatus] = useState("");
  const lastGuestSync = useRef("");
  const canReadGuestRecovery = RENTAL_DRAFT_RELEASE_READY && !account.loading && !account.token && !account.me && !!guestSessionId && cart.items.length > 0;
  const guestRecoveryQueries = useMemo((): RequestForQueries => {
    if (!canReadGuestRecovery) return {};
    return { guestRecovery: { query: api.checkoutRecovery.mineGuest, args: { sessionId: guestSessionId } } };
  }, [canReadGuestRecovery, guestSessionId]);
  const { guestRecovery } = useQueries(guestRecoveryQueries);
  const guestRecoveryFailed = guestRecovery instanceof Error;
  const savedGuestEmail: string | undefined = !guestRecoveryFailed && typeof guestRecovery?.guestEmail === "string" ? guestRecovery.guestEmail : undefined;
  const guestLinesPayload = JSON.stringify(cart.items.map((item) => ({
    listingId: item.listingId,
    qty: 1,
    start: dayMs(item.start),
    end: dayMs(item.end),
    ...(item.pickupTime ? { pickupTime: item.pickupTime } : {}),
    ...(item.returnTime ? { returnTime: item.returnTime } : {}),
    ...(item.offerType === "checkout-accessory-v1" ? { offerType: item.offerType as "checkout-accessory-v1" } : {}),
  })));

  useEffect(() => { setGuestSessionId(getCheckoutRecoverySessionId()); }, []);
  useEffect(() => {
    if (savedGuestEmail) {
      setGuestEmail(savedGuestEmail);
      setGuestConsent(true);
    }
  }, [savedGuestEmail]);

  const syncGuest = useCallback(async (email: string, consent: boolean) => {
    const lines = consent ? JSON.parse(guestLinesPayload) : [];
    const syncKey = JSON.stringify([email, consent, lines]);
    if (lastGuestSync.current === syncKey) return;
    const response = await fetch("/api/checkout-recovery/guest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      body: JSON.stringify({ email, sessionId: guestSessionId, emailFollowupConsent: consent, lines }),
    });
    if (!response.ok) throw new Error("Basket reminders are temporarily unavailable. Please try again later.");
    lastGuestSync.current = syncKey;
  }, [guestLinesPayload, guestSessionId]);

  useEffect(() => {
    if (!canReadGuestRecovery || guestRecoveryFailed || !guestConsent || !guestEmail) return;
    const timer = window.setTimeout(() => {
      void syncGuest(guestEmail, true).catch(() => setGuestError("Could not update the saved basket. Reminders may use the previous basket."));
    }, 500);
    return () => window.clearTimeout(timer);
  }, [canReadGuestRecovery, guestRecoveryFailed, guestConsent, guestEmail, syncGuest]);

  async function changeGuestConsent(enabled: boolean) {
    if (!canReadGuestRecovery || (guestRecoveryFailed && enabled)) return;
    if (enabled && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guestEmail.trim())) {
      setGuestError("Enter a valid email address first.");
      return;
    }
    setGuestBusy(true); setGuestError(""); setGuestStatus("");
    try {
      await syncGuest(guestEmail.trim().toLowerCase(), enabled);
      setGuestConsent(enabled);
      setGuestStatus(enabled ? "Check your email to confirm reminders." : "Reminders turned off.");
    } catch (error) {
      setGuestError(error instanceof Error ? error.message : "Could not update basket reminders.");
    } finally { setGuestBusy(false); }
  }

  if (!cart.items.length) return null;

  if (!account.me || !account.token) {
    if (!canReadGuestRecovery || (guestRecoveryFailed && !guestConsent)) return null;
    return (
      <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.025] px-3 py-2.5 text-xs text-white/65" data-testid="guest-basket-reminder-consent">
        <label className="block">
          <span className="mb-1.5 block font-medium text-white/80">Email for saved-kit reminders</span>
          <input type="email" autoComplete="email" value={guestEmail} disabled={guestConsent || guestBusy} onChange={(event) => { setGuestEmail(event.currentTarget.value); setGuestError(""); }} placeholder="you@example.com" className="w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-sm text-white placeholder:text-white/35 disabled:opacity-60" />
        </label>
        <label className="mt-2.5 flex cursor-pointer items-start gap-2.5">
          <input type="checkbox" data-testid="guest-basket-reminder-consent" checked={guestConsent} disabled={guestBusy || !guestSessionId} onChange={(event) => void changeGuestConsent(event.currentTarget.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-amber-300" />
          <span><span className="block font-medium text-white/80">Email me two basket reminders</span><span className="mt-0.5 block text-white/45">After 1 day and 1 week. No newsletter. Confirm by email; items are not reserved.</span></span>
        </label>
        {!guestConsent && <p className="mt-2 text-white/45"><Link href="/account" className="text-accent-300 underline underline-offset-2">Sign in</Link> to use account-linked reminders instead.</p>}
        {guestStatus && <p role="status" className="mt-2 text-emerald-200">{guestStatus}</p>}
        {guestError && <p role="alert" className="mt-2 text-rose-300">{guestError}</p>}
      </div>
    );
  }

  if (!cart.recoveryFollowupConsentReady) return null;

  return (
    <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.025] px-3 py-2.5 text-xs text-white/65"><label className="flex cursor-pointer items-start gap-2.5">
      <input
        type="checkbox"
        data-testid="basket-reminder-consent"
        checked={cart.recoveryFollowupConsent}
        disabled={cart.recoveryStopPending}
        onChange={(event) => cart.setRecoveryFollowupConsent(event.currentTarget.checked)}
        className="mt-0.5 h-4 w-4 shrink-0 accent-amber-300"
      />
      <span>
        <span className="block font-medium text-white/80">Email two basket reminders</span>
        <span className="mt-0.5 block text-white/45">After 1 day and 1 week. No newsletter.</span>
        {cart.recoveryNeedsConsent && <span className="mt-1 block text-amber-200">Your basket changed. Turn reminders on again for this basket.</span>}
        {showError && cart.recoveryError && <span role="alert" className="mt-1 block text-rose-300">{cart.recoveryError}</span>}
      </span>
    </label>{cart.recoveryStopFailed && <button type="button" onClick={cart.retryRecoveryStop} className="mt-2 rounded-lg border border-amber-300/40 px-3 py-2 text-amber-100">Retry stopping reminders</button>}{cart.recoveryConflict && !cart.recoveryStopPending && <button type="button" onClick={cart.resolveRecoveryConflict} className="mt-2 rounded-lg border border-amber-300/40 px-3 py-2 text-amber-100">Save this basket and enable reminders</button>}</div>
  );
}
