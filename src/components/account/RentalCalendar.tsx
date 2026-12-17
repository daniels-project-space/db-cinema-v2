"use client";

import { useMemo, useState } from "react";
import {
  groupOf,
  londonStartOfDay,
  fmtDate,
  statusMeta,
} from "@/lib/bookingDisplay";

import { calendarLineTime, calendarMonth, groupCalendarLinesByListing, type CalendarRental } from "@/lib/rentalCalendar";
import { rentalTitle } from "@/lib/rentalPresentation";
import { SmartImage } from "@/components/SmartImage";
import { hasValidPaidCheckoutTimestamp } from "../../../shared/renterRentalActionGate";
import { TRAFALGAR_PICKUP_AREA } from "../../../shared/pickupLocation";

const WD = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const groupTint: Record<string, string> = {
  pending: "bg-amber-500/25 text-amber-100 ring-1 ring-amber-400/30",
  active: "bg-sky-500/30 text-sky-50 ring-1 ring-sky-400/40",
  upcoming: "bg-emerald-500/25 text-emerald-50 ring-1 ring-emerald-400/30",
  past: "bg-white/[0.05] text-white/40",
};
const groupRank: Record<string, number> = { active: 3, upcoming: 2, pending: 1, past: 0 };

function calendarStockReview(rental: CalendarRental, now: number): boolean {
  return (rental.status === "pending_verification" || rental.status === "pending_payment") && rental.stockReviewPending === true && hasValidPaidCheckoutTimestamp(rental, now);
}

function calendarGroup(rental: CalendarRental, now: number) {
  if (rental.status === "pending_verification" || calendarStockReview(rental, now)) return "pending";
  return groupOf(rental);
}

function Lg({ c, t }: { c: string; t: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className={`h-2 w-2 rounded-full ${c}`} />
      {t}
    </span>
  );
}

export function RentalCalendar({ bookings, loading = false, onOpenRental, openRentalLabel = "Open rental conversation", initialMonth }: { bookings: CalendarRental[] | null | undefined; loading?: boolean; onOpenRental?: (bookingId: string) => void; openRentalLabel?: string; initialMonth?: number }) {
  const list = bookings ?? [];
  const now = Date.now();

  const [ym, setYm] = useState(() => {
    const date = new Date(initialMonth ?? londonStartOfDay(now));
    return { y: date.getUTCFullYear(), m: date.getUTCMonth() };
  });
  const [sel, setSel] = useState<number | null>(null);

  const cover = useMemo(() => calendarMonth(list, ym.y, ym.m), [bookings, ym.y, ym.m]);

  const firstOfMonth = Date.UTC(ym.y, ym.m, 1);
  const daysInMonth = new Date(Date.UTC(ym.y, ym.m + 1, 0)).getUTCDate();
  const jsDow = new Date(firstOfMonth).getUTCDay(); // 0=Sun
  const lead = (jsDow + 6) % 7; // Mon-first
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];

  const cellDate = (day: number) => Date.UTC(ym.y, ym.m, day);
  const prev = () => { setSel(null); setYm((p) => (p.m === 0 ? { y: p.y - 1, m: 11 } : { y: p.y, m: p.m - 1 })); };
  const next = () => { setSel(null); setYm((p) => (p.m === 11 ? { y: p.y + 1, m: 0 } : { y: p.y, m: p.m + 1 })); };

  const selBookings = sel != null ? (cover.get(cellDate(sel)) ?? []) : [];
  const todayCivil = londonStartOfDay(now);

  return (
    <section className="spot gradient-border rounded-2xl p-5">
      <div data-calendar-heading className="flex items-center justify-between">
        <h2 className="font-display font-semibold text-white/80">Rental calendar</h2>
        <div className="flex items-center gap-1">
          <button onClick={prev} aria-label="Previous month" className="rounded-lg px-2 py-1 text-white/50 hover:bg-white/5 hover:text-white">‹</button>
          <span className="min-w-[8.5rem] text-center text-sm font-medium text-white/70">{MONTHS[ym.m]} {ym.y}</span>
          <button onClick={next} aria-label="Next month" className="rounded-lg px-2 py-1 text-white/50 hover:bg-white/5 hover:text-white">›</button>
        </div>
      </div>

      <div data-calendar-grid className="mt-4 grid grid-cols-7 gap-1 text-center">
        {WD.map((d) => (
          <div key={d} className="pb-1 text-[10px] font-medium uppercase tracking-wide text-white/30">{d}</div>
        ))}
        {cells.map((day, i) => {
          if (day == null) return <div key={i} />;
          const cd = cellDate(day);
          const bs = cover.get(cd) ?? [];
          const top = [...bs].sort((a, b) => groupRank[calendarGroup(b.rental, now)] - groupRank[calendarGroup(a.rental, now)])[0];
          const tint = top ? groupTint[calendarGroup(top.rental, now)] : "";
          const isToday = cd === todayCivil;
          const selected = sel === day;
          return (
            <button
              key={i}
              aria-pressed={selected}
              aria-current={isToday ? "date" : undefined}
              aria-label={`${day} ${MONTHS[ym.m]} ${ym.y} · ${bs.length} rentals${bs.some(entry => calendarStockReview(entry.rental, now)) ? " · stock review" : ""}${bs.some(entry => entry.returnRecorded) ? " · return recorded" : ""}${loading ? " · history loading" : ""}`}
              onClick={() => setSel(selected ? null : day)}
              className={`relative flex aspect-square items-center justify-center rounded-lg text-xs transition ${tint || "text-white/45 hover:bg-white/5"} ${selected ? "outline outline-2 outline-accent-400" : ""}`}
            >
              <span className={isToday ? "font-bold text-white underline underline-offset-2" : ""}>{day}</span>
            </button>
          );
        })}
      </div>

      <div data-calendar-legend className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-white/40">
        <Lg c="bg-emerald-400" t="Upcoming" />
        <Lg c="bg-sky-400" t="Out now" />
        <Lg c="bg-amber-400" t="Pending" />
        <Lg c="bg-white/40" t="Past" />
      </div>

      {sel != null && selBookings.length > 0 && (
        <div className="mt-3 rounded-xl border border-white/5 bg-white/[0.02] p-3 text-xs">
          <div className="mb-1 font-medium text-white/70">{fmtDate(cellDate(sel))}</div>
          {selBookings.map(({rental:b,lines,pickups,returns,returnRecorded,recordedReturnLines}) => {
            const displayedLines = recordedReturnLines ?? lines;
            const photos = groupCalendarLinesByListing(displayedLines).filter(line => !!line.heroImage || !!line.imageSources?.length);
            const stockReview = calendarStockReview(b, now);
            const requested = calendarGroup(b, now) === "pending";
            const closedWithoutHandover = b.status === "cancelled" || b.status === "no_handover_closed";
            const handoverLabel = b.fulfilment === "delivery" ? "Delivery" : b.fulfilment === "pickup" ? "Collection" : "Start";
            const returnLabel = b.fulfilment === "delivery"
              ? b.deliveryLegs === "round_trip" ? "Courier collection"
                : b.deliveryLegs === "one_way" ? `Return in ${TRAFALGAR_PICKUP_AREA}` : "Return method to confirm"
              : "Return";
            return <div key={b._id} className="mt-2 min-w-0 border-t border-white/5 pt-2 text-white/55 [overflow-wrap:anywhere]">
              <div className="text-white/70">DBC-{b._id.slice(-8).toUpperCase()} · {stockReview ? "Equipment reservation under review" : b.status === "confirmed" ? "Confirmed" : statusMeta(b.status).label}</div>
              {photos.length > 0 && <div aria-label="Booked listing photos" className="mt-2 flex flex-wrap gap-2">
                {photos.map(line => <div key={line.listingId ?? line.title} title={`${line.qty} × ${rentalTitle(line.title)}`} className="relative w-[92px] overflow-hidden rounded-lg border border-white/10 bg-white/[0.03]">
                  <SmartImage fit="contain" src={line.heroImage} fallbackSources={line.imageSources ?? []} alt={line.title} className="h-14 w-full" />
                  {line.qty > 1 && <span className="absolute right-1 top-1 rounded-full border border-white/20 bg-black/75 px-1.5 py-0.5 text-[9px] font-semibold text-white" aria-label={`Quantity ${line.qty}`}>×{line.qty}</span>}
                  <span className="block truncate px-1.5 py-1 text-[9px] text-white/75">{rentalTitle(line.title)}</span>
                </div>)}
              </div>}
              {displayedLines.map((line,i)=><div key={i}>{line.qty} × {rentalTitle(line.title)}</div>)}
              {!closedWithoutHandover && pickups.map((line,i)=><div key={i}>{requested ? `Requested ${handoverLabel.toLowerCase()}` : handoverLabel} · {(b.status === "active" || b.status === "returned") && line.handedOver !== undefined ? `${line.qty} × ` : ""}{rentalTitle(line.title)} · {calendarLineTime(line.pickupTime,b.pickupTime,cellDate(sel))}</div>)}
              {!closedWithoutHandover && returns.map((line,i)=><div key={i}>{requested ? `Requested ${returnLabel[0].toLowerCase()}${returnLabel.slice(1)}` : b.status === "returned" ? "Scheduled return" : returnLabel} · {(b.status === "active" || b.status === "returned") && line.handedOver !== undefined ? `${line.qty} × ` : ""}{rentalTitle(line.title)} · {calendarLineTime(line.returnTime,b.returnTime,cellDate(sel))}</div>)}
              {returnRecorded && b.returnRecord && <div className="mt-1 text-white/80">
                {b.returnRecord.estimated ? "Return recorded at estimated time" : "Actual return recorded"} · {new Intl.DateTimeFormat("en-GB", { timeZone:"Europe/London", hour:"2-digit", minute:"2-digit" }).format(b.returnRecord.at)} London time
              </div>}
              {onOpenRental && <button type="button" onClick={()=>onOpenRental(b._id)} className="mt-2 min-h-11 text-left text-xs text-accent-300 underline underline-offset-4">{openRentalLabel} →</button>}
            </div>;
          })}
        </div>
      )}
      {sel != null && selBookings.length === 0 && (
        <div className="mt-3 text-xs text-white/30">{loading ? "Still checking rental history for this date…" : `No rentals on ${fmtDate(cellDate(sel))}.`}</div>
      )}
    </section>
  );
}
