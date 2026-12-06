"use client";

import { useEffect, useState } from "react";
import { HOLIDAY_HOURS_TEXT, isHolidayHoursNoticeVisible } from "@/lib/holidayHours";

const DISMISS_KEY = "dbc-holiday-hours-dismissed";

/**
 * The notice is decided in the browser, after paint, so a static build cannot
 * freeze it on. An open tab rechecks each minute and whenever it is focused.
 */
function useHolidayHoursVisible() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const read = () => setVisible(isHolidayHoursNoticeVisible(new Date()));
    read();
    const id = window.setInterval(read, 60_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") read();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  return visible;
}

export function HolidayHoursBanner() {
  const visible = useHolidayHoursVisible();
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
          {HOLIDAY_HOURS_TEXT}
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
  const visible = useHolidayHoursVisible();
  if (!visible) return null;
  return (
    <p data-testid="holiday-hours-note" className={`max-w-full text-pretty text-[11px] leading-snug text-accent-300 ${className}`}>
      {HOLIDAY_HOURS_TEXT}
    </p>
  );
}
