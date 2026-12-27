"use client";

import { useEffect, useState } from "react";
import { useHolidayHours } from "@/lib/useHolidayHours";
import {
  closedDayNoticeText,
  closedDaysInRange,
} from "@/lib/holidayHours";

const DISMISS_KEY = "dbc-holiday-hours-dismissed";

export function HolidayHoursBanner() {
  const { visible, bannerText } = useHolidayHours();
  const [dismissed, setDismissed] = useState<boolean | null>(null);

  useEffect(() => {
    try {
      setDismissed(window.sessionStorage.getItem(DISMISS_KEY) === "1");
    } catch {
      setDismissed(false);
    }
  }, []);

  if (!visible || dismissed !== false) return null;

  function dismiss() {
    try {
      window.sessionStorage.setItem(DISMISS_KEY, "1");
    } catch {}
    setDismissed(true);
  }

  return (
    <div
      role="region"
      aria-label="Holiday hours"
      data-testid="holiday-hours-banner"
      className="border-b border-accent-500/35 bg-charcoal-800"
    >
      <div className="mx-auto flex max-w-7xl items-center gap-1 px-2 sm:gap-2 sm:px-6">
        <p className="min-w-0 flex-1 py-2 text-xs leading-5 text-pretty text-accent-300 sm:py-2.5 sm:text-sm sm:leading-6">
          {bannerText}
        </p>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss holiday hours"
          data-testid="holiday-hours-dismiss"
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-xl leading-none text-accent-300 transition-colors hover:bg-white/10 hover:text-white"
        >
          <span aria-hidden="true">×</span>
        </button>
      </div>
    </div>
  );
}

export function HolidayHoursNote({ className = "" }: { className?: string }) {
  const { visible, bannerText } = useHolidayHours();
  if (!visible) return null;
  return (
    <p data-testid="holiday-hours-note" className={`max-w-full text-pretty text-[11px] leading-snug text-accent-300 ${className}`}>
      {bannerText}
    </p>
  );
}

type Range = { start?: string | null; end?: string | null };

/**
 * Inline notice when chosen rental dates include a closed shop day.
 * Informational only: it never disables date selection, add to basket, or checkout.
 */
export function ClosedDayNotice({ ranges, className = "" }: { ranges: Range[]; className?: string }) {
  const { closedDates, checkoutNotice } = useHolidayHours();
  const hits = [...new Set(ranges.flatMap((r) => closedDaysInRange(r.start, r.end ?? r.start, closedDates)))].sort();
  if (!hits.length) return null;
  return (
    <p
      role="status"
      data-testid="closed-day-notice"
      className={`rounded-xl border border-amber-300/25 bg-amber-300/[.06] p-3 text-xs leading-5 text-amber-100/90 ${className}`}
    >
      {closedDayNoticeText(hits, checkoutNotice)}
    </p>
  );
}
