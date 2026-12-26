"use client";
import { useState } from "react";
import { londonDateIso } from "@/lib/dates";
import { normalizeShootDates, type ShootDates } from "@/lib/shootDates";

export function ShootDatesBar({ dates, onChange, availableOnly, onAvailableOnlyChange, availableCount, checkedCount }: {
  dates: ShootDates | null;
  onChange: (dates: ShootDates | null) => void;
  availableOnly: boolean;
  onAvailableOnlyChange: (enabled: boolean) => void;
  availableCount: number;
  checkedCount: number;
}) {
  const [error, setError] = useState<string | null>(null);
  const today = londonDateIso();

  function choose(start: string, end: string) {
    if (!start) {
      setError(null);
      onChange(null);
      return;
    }
    const next = normalizeShootDates({ start, end: !end || end < start ? start : end }, today);
    setError(next ? null : "Choose upcoming dates within the hire limit.");
    if (next) onChange(next);
  }

  return (
    <section
      aria-label="Shoot dates"
      data-testid="shoot-dates-bar"
      className="sticky top-16 z-30 -mx-1 mt-4 rounded-2xl border border-accent-400/20 bg-[#0b0b0d]/90 px-3 py-2.5 shadow-[0_12px_32px_rgba(0,0,0,.35)] backdrop-blur-xl sm:mt-6 sm:px-4"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3">
        <span className="hud-label !text-accent-300/90">Shoot dates</span>
        <label className="flex min-w-0 items-center gap-1.5 text-[11px] text-white/50">
          <span className="sr-only sm:not-sr-only">From</span>
          <input
            type="date"
            aria-label="Shoot start date"
            min={today}
            value={dates?.start ?? ""}
            onChange={(event) => choose(event.target.value, dates?.end ?? "")}
            className="input h-10 min-w-0 rounded-full !bg-white/[0.04] px-3 text-xs text-white/85"
          />
        </label>
        <label className="flex min-w-0 items-center gap-1.5 text-[11px] text-white/50">
          <span className="sr-only sm:not-sr-only">To</span>
          <input
            type="date"
            aria-label="Shoot end date"
            min={dates?.start ?? today}
            value={dates?.end ?? ""}
            disabled={!dates}
            onChange={(event) => choose(dates?.start ?? "", event.target.value)}
            className="input h-10 min-w-0 rounded-full !bg-white/[0.04] px-3 text-xs text-white/85 disabled:opacity-40"
          />
        </label>
        <button
          type="button"
          aria-pressed={availableOnly}
          disabled={!dates}
          onClick={() => onAvailableOnlyChange(!availableOnly)}
          className={`min-h-10 rounded-full border px-3.5 text-xs font-semibold transition disabled:opacity-40 ${availableOnly && dates
            ? "border-accent-400/60 bg-accent-500/20 text-accent-100"
            : "border-white/10 bg-white/[0.04] text-white/70 hover:border-accent-400/40 hover:text-white"}`}
        >
          Available only
        </button>
        {dates && (
          <button type="button" onClick={() => { setError(null); onChange(null); onAvailableOnlyChange(false); }} className="min-h-10 rounded-full px-3 text-xs text-white/55 transition hover:text-white">
            Clear dates
          </button>
        )}
        <p role="status" aria-live="polite" className="ml-auto min-w-0 text-[11px] text-white/50">
          {error ?? (dates ? `${availableCount} of ${checkedCount} available · prices for your dates` : "Pick dates to see live availability and your total")}
        </p>
      </div>
    </section>
  );
}
