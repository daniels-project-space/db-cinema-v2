"use client";

import { useMemo } from "react";
import { api } from "@cvx/_generated/api";
import { useAccount } from "@/components/account/AccountProvider";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { bookingCalendarEvents, bookingIcs, googleCalendarUrl, whatHappensNextSteps, type ConfirmationBooking } from "../../../shared/bookingCalendar";

/** Post-payment: three clear steps plus calendar export for pickup and return. */
export function WhatHappensNext({ bookingId, checkoutSessionId }: { bookingId: string; checkoutSessionId?: string | null }) {
  const account = useAccount();
  const { data } = useOptionalConvexQuery(
    api.bookings.verificationProgress,
    account.token || checkoutSessionId
      ? { bookingId: bookingId as any, token: account.token ?? undefined, checkoutSessionId: checkoutSessionId ?? undefined }
      : "skip",
  );
  const booking = data ? (data as unknown as ConfirmationBooking) : null;
  const steps = useMemo(() => (booking ? whatHappensNextSteps(booking) : []), [booking]);
  const events = useMemo(() => (booking ? bookingCalendarEvents(booking) : []), [booking]);
  if (!booking || booking.status === "cancelled" || booking.status === "no_handover_closed") return null;

  function downloadIcs() {
    const blob = new Blob([bookingIcs(events)], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "db-cinema-rental.ics";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <section data-testid="what-happens-next" aria-labelledby="what-happens-next-heading" className="mx-auto mt-6 max-w-xl rounded-2xl border border-white/10 bg-white/[0.03] p-5 text-left sm:p-6">
      <h2 id="what-happens-next-heading" className="font-display text-lg font-semibold text-white">What happens next</h2>
      <ol className="mt-4 space-y-4">
        {steps.map((step, i) => (
          <li key={step.key} data-step={step.key} data-state={step.state} className="flex gap-3">
            <span aria-hidden="true" className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-bold ${step.state === "done" ? "bg-emerald-400/90 text-black" : step.state === "current" ? "bg-accent-400 text-black" : "border border-white/20 text-white/55"}`}>
              {step.state === "done" ? "✓" : i + 1}
            </span>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-white/90">{step.title}<span className="sr-only"> ({step.state === "done" ? "done" : step.state === "current" ? "in progress" : "next"})</span></p>
              <p className="mt-0.5 text-xs leading-5 text-white/60">{step.detail}</p>
            </div>
          </li>
        ))}
      </ol>
      {events.length > 0 && (
        <div className="mt-5 flex flex-wrap gap-2">
          <button type="button" onClick={downloadIcs} className="btn-primary inline-flex min-h-11 items-center gap-2 px-5 text-sm">Add to Calendar</button>
          {events.map(event => (
            <a key={event.uid} href={googleCalendarUrl(event)} target="_blank" rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center rounded-full border border-white/15 px-4 text-xs text-white/75 transition hover:border-accent-300/40 hover:text-white">
              Google Calendar: {event.uid.includes("-return@") ? "return" : "pickup"}
            </a>
          ))}
        </div>
      )}
    </section>
  );
}
