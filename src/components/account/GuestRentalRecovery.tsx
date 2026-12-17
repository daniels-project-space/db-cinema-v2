"use client";

import { useEffect, useRef, useState } from "react";
import { useAction } from "convex/react";
import { api } from "@cvx/_generated/api";
import type { Id } from "@cvx/_generated/dataModel";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { withActionDeadline } from "@/lib/withActionDeadline";
import { CHECKOUT_READ_TIMEOUT_MS } from "@/lib/withCheckoutReadDeadline";

export function GuestRentalRecovery({ token }: { token: string }) {
  return <GuestRentalRecoveryForAccount key={token} token={token} />;
}

const panelStyle = "mt-5 min-w-0 rounded-2xl border border-amber-100/20 bg-gradient-to-br from-amber-100/[.09] to-white/[.025] p-4";
const buttonStyle = "min-h-11 max-w-full rounded-xl border border-amber-100/25 bg-amber-100/[.06] px-3 py-2 text-sm font-medium text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:opacity-50 aria-disabled:opacity-50";
const rentalDate = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "Europe/London" });
const uncertainEmailMessage = "We couldn’t confirm whether the email was sent. Check your inbox before requesting another link.";

function GuestRentalRecoveryForAccount({ token }: { token: string }) {
  const [readAttempt, setReadAttempt] = useState(0);
  const { data: pending, failed } = useOptionalConvexQuery(api.accountClaims.pendingGuestRecoveries, {
    token,
    ...(readAttempt > 0 ? { readAttempt } : {}),
  });
  const [timedOutAttempt, setTimedOutAttempt] = useState<number | null>(null);
  useEffect(() => {
    if (failed || pending !== undefined) return;
    setTimedOutAttempt(null);
    const timer = setTimeout(() => setTimedOutAttempt(readAttempt), CHECKOUT_READ_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [failed, pending, readAttempt]);
  const request = useAction(api.accountAccess.requestGuestRecovery);
  const [offline, setOffline] = useState(false);
  const sending = useRef(false);
  const [busy, setBusy] = useState<Id<"bookings"> | null>(null);
  const [statuses, setStatuses] = useState<Record<string, string>>({});

  useEffect(() => {
    const updateConnection = () => setOffline(!navigator.onLine);
    updateConnection();
    window.addEventListener("offline", updateConnection);
    window.addEventListener("online", updateConnection);
    return () => {
      window.removeEventListener("offline", updateConnection);
      window.removeEventListener("online", updateConnection);
    };
  }, []);

  async function sendLink(bookingId: Id<"bookings">) {
    if (sending.current || !navigator.onLine) return;
    sending.current = true;
    setBusy(bookingId);
    setStatuses(current => ({ ...current, [bookingId]: "" }));
    let message: string;
    try {
      const result = await withActionDeadline(request({ token, bookingId }), "Rental access email request timed out");
      if (result?.uncertain === true) message = uncertainEmailMessage;
      else if (result?.sent === true) message = "Check your email for this rental’s confirmation link.";
      else if (result?.sent === false) message = "A link could not be requested. Please try again later.";
      else throw Error("Rental access email acknowledgement is missing");
    } catch {
      message = uncertainEmailMessage;
    } finally {
      sending.current = false;
      setBusy(null);
    }
    setStatuses(current => ({ ...current, [bookingId]: message }));
  }

  const readUnavailable = failed || (pending === undefined && timedOutAttempt === readAttempt);
  const retrying = readAttempt > 0 && !readUnavailable && pending === undefined;
  if (readUnavailable || retrying) {
    return <section className={panelStyle} aria-label="Restore rental access">
      <p role="status" className="text-sm text-white/85">
        {readUnavailable ? "Couldn’t check access to previous rentals." : "Checking rental access…"}
      </p>
      <button type="button" className={`mt-3 ${buttonStyle}`} aria-disabled={retrying} onClick={() => {
        if (readUnavailable) setReadAttempt(attempt => attempt + 1);
      }}>{retrying ? "Checking…" : "Retry rental access"}</button>
    </section>;
  }

  if (!pending?.length) return null;
  return <section className={panelStyle} aria-label="Restore rental access">
    <h2 className="text-sm font-semibold text-amber-50">Confirm rental access</h2>
    <p className="mt-1 text-sm leading-5 text-white/70">Get a private email link to open {pending.length === 1 ? "your rental" : "one of these rentals"}.</p>
    {offline && <p role="status" className="mt-2 text-sm text-amber-100/85">You’re offline. Reconnect to request a link.</p>}
    <ul className="mt-3 grid gap-2">
      {pending.map(rental => {
        const reference = `DBC-${rental._id.slice(-8).toUpperCase()}`;
        const startDate = typeof rental.start === "number" ? new Date(rental.start) : null;
        const start = startDate && Number.isFinite(startDate.getTime()) ? rentalDate.format(startDate) : null;
        return <li key={rental._id} className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 text-sm">
            <p className="font-medium text-white/90">{reference}</p>
            {start && <p className="text-xs text-white/60">{start}</p>}
          </div>
          <button type="button" aria-disabled={busy !== null || offline} className={`${buttonStyle} ${pending.length > 1 ? "ml-auto" : ""}`}
            aria-label={pending.length > 1 ? `Email confirmation link for ${reference}` : undefined}
            aria-describedby={statuses[rental._id] ? `guest-recovery-status-${rental._id}` : undefined}
            onClick={() => void sendLink(rental._id)}>
            {busy === rental._id ? "Sending…" : pending.length === 1 ? "Email confirmation link" : "Email link"}
          </button>
          <p role="status" id={`guest-recovery-status-${rental._id}`}
            className={statuses[rental._id] ? "basis-full text-sm text-amber-100/85" : "sr-only"}>
            {statuses[rental._id]}
          </p>
        </li>;
      })}
    </ul>
  </section>;
}
