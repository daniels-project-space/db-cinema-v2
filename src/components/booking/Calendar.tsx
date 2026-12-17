"use client";

import { crossesUnavailableDate } from "@/lib/dateSelection";

import { IconChevronLeft, IconChevronRight } from "@/components/icons";
import { useLondonRentalDay } from "@/components/cart/useLondonRentalDay";
import { iso, addDaysIso, daysInclusive } from "@/lib/dates";

export { iso, addDaysIso, daysInclusive };

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

type Props = {
  month: Date;
  onMonthChange: (d: Date) => void;
  start: string | null;
  end: string | null;
  unavailable: Set<string>;
  unconfirmed?: Set<string>;
  partial?:Set<string>;
  rangeAvailabilityAlreadyChecked?: boolean;
  disabled?: boolean;
  allowUnavailable?: boolean;
  showUnavailableRequestHint?: boolean;
  touchFriendly?: boolean;
  onPick: (isoDate: string) => void;
};

export function Calendar({ month, onMonthChange, start, end, unavailable, unconfirmed, onPick, disabled: checking=false,allowUnavailable=false,showUnavailableRequestHint=true,touchFriendly=false,partial=new Set<string>(),rangeAvailabilityAlreadyChecked=false }: Props) {
  const y = month.getFullYear();
  const m = month.getMonth();
  const startWeekday = (new Date(y, m, 1).getDay() + 6) % 7; // Mon=0
  const daysInMonth = new Date(y, m + 1, 0).getDate();

  const todayIso = useLondonRentalDay();

  const cells: (number | null)[] = [];
  for (let i = 0; i < startWeekday; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);

  return (
    <div className={`spot gradient-border rounded-2xl p-4 sm:p-5 ${touchFriendly ? "max-sm:px-2" : ""}`}>
      <div className="mb-3 flex items-center justify-between">
        <button
          onClick={() => onMonthChange(new Date(y, m - 1, 1))}
          className={`flex ${touchFriendly ? "h-11 w-11 sm:h-8 sm:w-8" : "h-8 w-8"} items-center justify-center rounded-full text-white/50 transition-colors hover:bg-white/5 hover:text-white`}
          aria-label="Previous month"
          data-testid={touchFriendly ? "calendar-previous-month" : undefined}
        >
          <IconChevronLeft className="h-4 w-4" />
        </button>
        <div className="font-display text-sm font-semibold text-white/85">
          {MONTHS[m]} <span className="font-mono text-white/40">{y}</span>
        </div>
        <button
          onClick={() => onMonthChange(new Date(y, m + 1, 1))}
          className={`flex ${touchFriendly ? "h-11 w-11 sm:h-8 sm:w-8" : "h-8 w-8"} items-center justify-center rounded-full text-white/50 transition-colors hover:bg-white/5 hover:text-white`}
          aria-label="Next month"
          data-testid={touchFriendly ? "calendar-next-month" : undefined}
        >
          <IconChevronRight className="h-4 w-4" />
        </button>
      </div>

      <div className={`grid grid-cols-7 text-center font-mono text-[10px] uppercase tracking-wider text-white/30 ${touchFriendly ? "sm:gap-1" : "gap-1"}`}>
        {WEEKDAYS.map((w) => (
          <div key={w} className="py-1">{w}</div>
        ))}
      </div>

      <div className={`mt-1 grid grid-cols-7 ${touchFriendly ? "sm:gap-1" : "gap-1"}`}>
        {cells.map((d, i) => {
          if (d === null) return <div key={i} />;
          const dayIso = iso(y, m, d);
          const isPast = dayIso < todayIso;
          const isBlocked = unavailable.has(dayIso);
          const needsStockCheck = unconfirmed?.has(dayIso) ?? false;
          const isToday = dayIso === todayIso;
          const isStart = dayIso === start;
          const isEnd = dayIso === end;
          const inRange = !!start && !!end && dayIso > start && dayIso < end;
          const rangeBlocked = (inRange || isStart || isEnd) && isBlocked;
          const crossesBlocked = !rangeAvailabilityAlreadyChecked && crossesUnavailableDate(start, end, dayIso, unavailable);
          const crossesUnconfirmed = !rangeAvailabilityAlreadyChecked && !needsStockCheck && !!unconfirmed?.size &&
            crossesUnavailableDate(start, end, dayIso, unconfirmed);
          const disabled = isPast || (!allowUnavailable && (checking || isBlocked || crossesBlocked || needsStockCheck || crossesUnconfirmed));

          let cls =
            `relative ${touchFriendly ? "h-11 min-w-0 sm:h-9" : "h-9"} rounded-lg text-sm transition-all duration-200 flex items-center justify-center tabular-nums `;
          if (isStart || isEnd)
            cls += `accent-glow bg-accent-500 text-white font-semibold ${touchFriendly ? "sm:scale-[1.04]" : "scale-[1.04]"} `;
          else if (rangeBlocked || (allowUnavailable && (isBlocked || crossesBlocked))) cls += "bg-rec-500/20 text-amber-200 hover:bg-rec-500/30 cursor-pointer ";
          else if (inRange) cls += "bg-accent-500/20 text-accent-200 ";
          else if (checking && !allowUnavailable) cls += "text-white/35 cursor-wait ";
          else if (disabled) cls += "text-white/15 line-through cursor-not-allowed ";
          else cls += "text-white/70 hover:bg-white/10 hover:scale-[1.06] cursor-pointer ";
          if (isToday && !isStart && !isEnd) cls += "ring-1 ring-inset ring-accent-400/40 ";
          if (allowUnavailable && (isBlocked || crossesBlocked)) cls += "ring-1 ring-inset ring-amber-400/30 ";
          if ((needsStockCheck || crossesUnconfirmed) && !isBlocked && !crossesBlocked) cls += "ring-1 ring-inset ring-amber-400/50 ";

          return (
            <button
              key={i}
              disabled={disabled}
              onClick={() => onPick(dayIso)}
              className={cls}
              data-testid={touchFriendly ? "calendar-day" : undefined}
              title={allowUnavailable && (isBlocked || crossesBlocked) ? "Unavailable at the moment — select to add this as a request" : checking ? "Checking availability" : isBlocked ? "Unavailable" : crossesBlocked ? "This range includes an unavailable day" : needsStockCheck ? "Stock needs a fresh check" : crossesUnconfirmed ? "This range includes a day that needs a fresh stock check" : partial.has(dayIso)?"Available at selected times only — choose pickup and return times":undefined}
            >
              {d}
              {partial.has(dayIso)&&!disabled&&<span aria-hidden="true" className="absolute bottom-1 h-1 w-1 rounded-full bg-amber-300"/>}
            </button>
          );
        })}
      </div>

      {partial.size>0&&<p className="mt-2 text-center text-[11px] text-amber-200/80">{allowUnavailable?"Some dates have limited stock. You can still add a request; availability is checked again in your kit.":"Marked dates have limited times. Choose an available pickup and return."}</p>}
      {allowUnavailable&&showUnavailableRequestHint&&<p className="mt-2 text-center text-[11px] text-white/40">Unavailable dates can still be added as requests; your kit and checkout will recheck stock.</p>}
      <div className="mt-3 text-center font-mono text-[11px] text-white/35">
        {!start
          ? "Tap your start date"
          : !end
            ? "Now tap your end date"
            : start === end ? `${start} · 1 day — tap another date to extend` : `${start} → ${end}`}
      </div>
    </div>
  );
}
