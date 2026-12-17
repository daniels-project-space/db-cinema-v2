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
import type { CheckoutRecoveryGuestOperation } from "../../../shared/checkoutRecoveryIngress";
import { recoveryBasketFingerprint } from "../../../shared/recoveryBasketVersion";

export function BasketRecoveryConsent({ showError = true }: { showError?: boolean }) {
  const account = useAccount();
  const cart = useCart();
  const [guestSessionId, setGuestSessionId] = useState("");
  const [guestEmail, setGuestEmail] = useState("");
  const [guestBusy, setGuestBusy] = useState(false);
  const [guestError, setGuestError] = useState("");
  const [guestRequest, setGuestRequest] = useState<"enable" | "disable" | null>(null);
  const lastGuestSync = useRef("");
  const canReadGuestRecovery = RENTAL_DRAFT_RELEASE_READY && !account.loading && !account.token && !account.me && !!guestSessionId && cart.items.length > 0;
  const guestRecoveryQueries = useMemo((): RequestForQueries => {
    if (!canReadGuestRecovery) return {};
    return { guestRecovery: { query: api.checkoutRecovery.mineGuest, args: { sessionId: guestSessionId } } };
  }, [canReadGuestRecovery, guestSessionId]);
  const { guestRecovery } = useQueries(guestRecoveryQueries);
  const guestRecoveryFailed = guestRecovery instanceof Error;
  const guestRecoveryReady = !guestRecoveryFailed && guestRecovery !== undefined;
  const recovery = guestRecoveryReady ? guestRecovery : null;
  const guestConsent = recovery?.state === "active" || recovery?.state === "pending_confirmation";
  const consentVersion: string = recovery?.consentVersion ?? "none";
  const basketVersion: string = recovery?.basketVersion ?? "none";
  const basketFingerprint: string | undefined = recovery?.basketFingerprint;
  const acceptedCart = useRef<{ consentVersion: string; basketVersion: string; lines: string; pendingSave?: string } | null>(null);
  const guestLinesPayload = JSON.stringify(cart.items.map((item) => ({
    listingId: item.listingId,
    qty: 1,
    start: dayMs(item.start),
    end: dayMs(item.end),
    ...(item.pickupTime ? { pickupTime: item.pickupTime } : {}),
    ...(item.returnTime ? { returnTime: item.returnTime } : {}),
    ...(item.offerType === "checkout-accessory-v1" ? { offerType: item.offerType as "checkout-accessory-v1" } : {}),
  })));

  useEffect(() => {
    if (guestRequest !== "enable" || guestConsent) return;
    const timer = window.setTimeout(() => setGuestRequest(null), 6_000);
    return () => window.clearTimeout(timer);
  }, [guestConsent, guestRequest]);

  useEffect(() => { setGuestSessionId(getCheckoutRecoverySessionId()); }, []);
  useEffect(() => {
    if (!guestRecoveryReady) return;
    if (!guestConsent) {
      acceptedCart.current = null;
      return;
    }
    let active = true;
    void recoveryBasketFingerprint(JSON.parse(guestLinesPayload)).then(local => {
      if (!active) return;
      const previous = acceptedCart.current;
      const savedLocally = previous?.pendingSave && previous.pendingSave === basketFingerprint ? previous.lines : undefined;
      if (local === basketFingerprint || savedLocally) {
        acceptedCart.current = { consentVersion, basketVersion, lines:savedLocally??guestLinesPayload };
        setGuestError(error => error.startsWith("Your saved basket changed") ? "" : error);
      } else if (previous?.basketVersion !== basketVersion) {
        setGuestError("Your saved basket changed in another tab. Turn reminders off and back on to save this basket.");
      }
    }).catch(() => undefined);
    return () => { active = false; };
  }, [basketFingerprint, basketVersion, consentVersion, guestConsent, guestLinesPayload, guestRecoveryReady]);

  const syncGuest = useCallback(async (operation: CheckoutRecoveryGuestOperation, expectedBasketVersion: string = basketVersion) => {
    const email = operation === "enable" ? guestEmail.trim().toLowerCase() : "";
    const lines = operation === "disable" ? [] : JSON.parse(guestLinesPayload);
    const syncKey = JSON.stringify([operation, email, consentVersion, expectedBasketVersion, lines]);
    if (operation === "refresh" && lastGuestSync.current === syncKey) return;
    const response = await fetch("/api/checkout-recovery/guest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      body: JSON.stringify({ email, sessionId: guestSessionId, emailFollowupConsent: operation !== "disable", operation, consentVersion, basketVersion:expectedBasketVersion, lines }),
    });
    if (response.status === 409) throw new Error("Basket reminder settings changed. Please select the option again.");
    if (!response.ok) throw new Error("Basket reminders are temporarily unavailable. Please try again later.");
    if (operation === "refresh") lastGuestSync.current = syncKey;
  }, [basketVersion, consentVersion, guestEmail, guestLinesPayload, guestSessionId]);

  useEffect(() => {
    const previous = acceptedCart.current;
    if (!canReadGuestRecovery || !guestRecoveryReady || !guestConsent || guestBusy ||
        !previous || previous.consentVersion !== consentVersion || previous.lines === guestLinesPayload) return;
    if (previous.basketVersion !== basketVersion) {
      setGuestError("Your saved basket changed in another tab. Turn reminders off and back on to save this basket.");
      return;
    }
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const pendingSave = await recoveryBasketFingerprint(JSON.parse(guestLinesPayload));
        if (!active || acceptedCart.current !== previous) return;
        acceptedCart.current = { ...previous, lines: guestLinesPayload, pendingSave };
        await syncGuest("refresh", previous.basketVersion);
      } catch (error) {
        acceptedCart.current = previous;
        setGuestError(error instanceof Error && error.message.startsWith("Basket reminder settings changed")
          ? "Your saved basket changed in another tab. Turn reminders off and back on to save this basket."
          : "Could not update the saved basket. Reminders may use the previous basket.");
      }
    }, 500);
    return () => { active = false; window.clearTimeout(timer); };
  }, [basketVersion, canReadGuestRecovery, consentVersion, guestBusy, guestConsent, guestLinesPayload, guestRecoveryReady, syncGuest]);

  async function changeGuestConsent(enabled: boolean) {
    if (!canReadGuestRecovery || !guestRecoveryReady) return;
    if (enabled && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guestEmail.trim())) {
      setGuestError("Enter a valid email address first.");
      return;
    }
    setGuestBusy(true); setGuestError(""); setGuestRequest(null);
    try {
      await syncGuest(enabled ? "enable" : "disable");
      setGuestRequest(enabled ? "enable" : "disable");
    } catch (error) {
      setGuestError(error instanceof Error ? error.message : "Could not update basket reminders.");
    } finally { setGuestBusy(false); }
  }

  if (!cart.items.length) return null;

  if (!account.me || !account.token) {
    if (!canReadGuestRecovery || !guestRecoveryReady) return null;
    return (
      <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.025] px-3 py-2.5 text-xs text-white/65" data-testid="guest-basket-reminder-consent">
        {!guestConsent && <label className="block">
          <span className="mb-1.5 block font-medium text-white/80">Email for saved-kit reminders</span>
          <input type="email" autoComplete="email" value={guestEmail} disabled={guestBusy} onChange={(event) => { setGuestEmail(event.currentTarget.value); setGuestError(""); }} placeholder="you@example.com" className="w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-sm text-white placeholder:text-white/35 disabled:opacity-60" />
        </label>}
        <label className="mt-2.5 flex cursor-pointer items-start gap-2.5">
          <input type="checkbox" data-testid="guest-basket-reminder-consent" checked={guestConsent} disabled={guestBusy || !guestSessionId} onChange={(event) => void changeGuestConsent(event.currentTarget.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-amber-300" />
          <span><span className="block font-medium text-white/80">Email me two basket reminders</span><span className="mt-0.5 block text-white/45">After 1 day and 1 week. No newsletter. Confirm by email; items are not reserved.</span></span>
        </label>
        {!guestConsent && <p className="mt-2 text-white/45"><Link href="/account" className="text-accent-300 underline underline-offset-2">Sign in</Link> to use account-linked reminders instead.</p>}
        {(guestRequest || recovery?.state === "pending_confirmation") && <p role="status" className="mt-2 text-emerald-200">
          {guestRequest === "disable" ? (guestConsent ? "Stopping reminders…" : "Reminders turned off.") :
            recovery?.state === "active" ? "Basket reminders are on." :
              recovery?.state === "pending_confirmation" ? "Check your email to confirm reminders." : "Reminder request received."}
        </p>}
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
