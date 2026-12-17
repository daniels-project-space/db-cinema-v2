"use client";
import { useAction } from "convex/react";
import { useEffect, useRef, useState } from "react";
import { api } from "@cvx/_generated/api";
import { withVerificationDeadline } from "@/lib/withVerificationDeadline";

const idleRefresh = { error: false, checking: false, offline: false };
type VerificationFlight = {
  request: Promise<{ status: string }>;
  result: Promise<{ status: string }>;
};

/** Only refresh the case currently visible to its owner or the administrator. */
export function useVerificationRefresh(
  bookingId: string,
  token?: string | null,
  checkoutSessionId?: string | null,
  admin = false,
  enabled = true,
  recovery: "closed_window" | "booking_confirmation" | null = null,
) {
  const refresh = useAction(api.didit.refreshProgress);
  const currentScope = JSON.stringify([bookingId, token ?? null, checkoutSessionId ?? null, admin, recovery]);
  const [state, setState] = useState({ scope: currentScope, ...idleRefresh });
  const retryCurrent = useRef<{ scope: string; check: (interactive?: boolean) => void } | null>(null);
  const flights = useRef(new Map<string, VerificationFlight>());
  const recoveryCompleted = useRef(false);
  const recoveryScope = useRef("");
  useEffect(() => {
    function recoveryWasConfirmed(status: string) {
      return recovery === "closed_window" && status === "late_approved" ||
        recovery === "booking_confirmation" && status === "confirmation_retry_queued";
    }
    if (recoveryScope.current !== currentScope) {
      recoveryScope.current = currentScope;
      recoveryCompleted.current = false;
    }
    let active = true;
    let latestFlight: VerificationFlight | undefined;
    setState({ scope: currentScope, ...idleRefresh, offline: enabled && !navigator.onLine });
    function updateState(update: Partial<typeof idleRefresh>) {
      if (active) setState(current => current.scope === currentScope ? { ...current, ...update } : current);
    }
    async function check(interactive = false) {
      if (!enabled || document.hidden || !navigator.onLine || (recovery && recoveryCompleted.current && !interactive) || (!token && !checkoutSessionId)) return;
      let pending = flights.current.get(currentScope);
      if (!pending) {
        const request = Promise.resolve().then(() => refresh({
          bookingId: bookingId as any,
          accountToken: token ?? undefined,
          checkoutSessionId: checkoutSessionId ?? undefined,
          admin,
        }));
        pending = { request, result: withVerificationDeadline(request) };
        flights.current.set(currentScope, pending);
      }
      latestFlight = pending;
      const flight = pending;
      updateState({ checking: true });
      try {
        const result = await flight.result;
        if (active) {
          if (result.status === "stale" || result.status === "decision_uncertain") {
            updateState({ error: true });
          } else if (result.status !== "throttled") {
            updateState({ error: false });
            // A successful read can still describe a pending provider review.
            // Keep checking until the server confirms the relevant outcome.
            if (recovery && (result.status === "closed" || recoveryWasConfirmed(result.status))) {
              recoveryCompleted.current = true;
            }
          }
        }
      } catch {
        updateState({ error: true });
        void flight.request.then(result => {
          if (!active || latestFlight !== flight || !recoveryWasConfirmed(result.status)) return;
          recoveryCompleted.current = true;
          updateState({ error: false });
        }).catch(() => {});
      }
      finally {
        if (flights.current.get(currentScope) === pending) flights.current.delete(currentScope);
        updateState({ checking: false });
      }
    }
    retryCurrent.current = { scope: currentScope, check };
    const connectionChanged = () => {
      updateState({ offline: enabled && !navigator.onLine });
      if (navigator.onLine) void check();
    };
    const automaticCheck = () => { void check(); };
    automaticCheck();
    const timer = setInterval(automaticCheck, recovery ? 60000 : 15000);
    window.addEventListener("focus", automaticCheck);
    window.addEventListener("online", connectionChanged);
    window.addEventListener("offline", connectionChanged);
    document.addEventListener("visibilitychange", automaticCheck);
    return () => {
      active = false;
      retryCurrent.current = null;
      clearInterval(timer);
      window.removeEventListener("focus", automaticCheck);
      window.removeEventListener("online", connectionChanged);
      window.removeEventListener("offline", connectionChanged);
      document.removeEventListener("visibilitychange", automaticCheck);
    };
  }, [currentScope, bookingId, token, checkoutSessionId, admin, enabled, recovery, refresh]);
  const { error, checking, offline } = enabled && state.scope === currentScope ? state : idleRefresh;
  return { error, checking, offline, retry: () => {
    if (enabled && retryCurrent.current?.scope === currentScope) retryCurrent.current.check(recovery === "booking_confirmation");
  } };
}
