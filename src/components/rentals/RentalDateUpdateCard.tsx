import { SmartImage } from "@/components/SmartImage";
import { rentalTitle } from "@/lib/rentalPresentation";
import { rentalClockLabel } from "../../../shared/rentalHandover";

export type RentalDateUpdate = { current: false } | {
  current: true;
  pending: boolean;
  count: number;
  delivery?: boolean;
  courierCollection?: boolean;
  items: { title: string; qty: number; start: number; end: number; pickupTime?: string | null; returnTime?: string | null; imageSources: string[] }[];
};

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const handoverDayFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export function RentalDateUpdateCard({ update, rentalHref }: { update: RentalDateUpdate; rentalHref?: string }) {
  if (!update.current) return <p role="status" data-testid="past-rental-dates" className="renter-chat-glass rounded-xl px-3 py-2.5 text-xs text-white/70">Past rental date update</p>;

  return <section aria-label="Rental dates updated" data-testid="rental-date-update-card" className="renter-chat-glass relative min-w-0 overflow-hidden rounded-[24px] p-4 text-white">
    <div className="flex items-center gap-3">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-amber-100/20 bg-amber-100/[.07] text-amber-100"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="size-5"><rect x="4" y="6" width="16" height="14" rx="3"/><path d="M8 3.5v5m8-5v5M4 10h16m-11 5.5 2 2 4-4"/></svg></span>
      <div className="min-w-0">
        <h4 tabIndex={-1} className="text-sm font-semibold">Rental dates updated</h4>
        <p className="mt-1 text-xs text-white/70">{update.pending ? "The dates have changed. Booking confirmation is still pending." : "These are your current rental dates."}</p>
      </div>
    </div>
    <ul className="mt-3 grid gap-2" aria-label="Updated rental items">
      {update.items.map((item, index) => {
        const validDates = Number.isFinite(new Date(item.start).getTime()) && Number.isFinite(new Date(item.end).getTime()) && item.start <= item.end;
        const dates = validDates ? dateFormat.formatRange(item.start, item.end) : "Check dates in your rental";
        return <li key={index} className="flex min-w-0 items-center gap-3 rounded-xl border border-white/10 bg-white/[.04] p-2.5">
          {item.imageSources[0] && <SmartImage fit="contain" src={item.imageSources[0]} fallbackSources={item.imageSources.slice(1)} alt={`${rentalTitle(item.title)} listing photo`} className="h-14 w-[70px] shrink-0 rounded-lg bg-black/20" />}
          <div className="min-w-0">
            <strong className="block text-xs text-white/90 [overflow-wrap:anywhere]">{item.qty} × {rentalTitle(item.title)}</strong>
            <p className="mt-1 text-xs leading-snug text-white/70">{dates}</p>
            {validDates && (
              <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-2 text-[11px] leading-snug text-white/75" aria-label="Current handover times in London">
                <div>
                  <dt className="text-white/60">{update.delivery ? "Delivery" : "Pickup"}</dt>
                  <dd className="mt-0.5 font-medium tabular-nums">{handoverDayFormat.format(item.start)} · {rentalClockLabel(item.pickupTime)}</dd>
                </div>
                <div>
                  <dt className="text-white/60">{update.courierCollection ? "Courier collection" : "Return"}</dt>
                  <dd className="mt-0.5 font-medium tabular-nums">{handoverDayFormat.format(item.end)} · {rentalClockLabel(item.returnTime)}</dd>
                </div>
              </dl>
            )}
          </div>
        </li>;
      })}
    </ul>
    {update.count > update.items.length && <p className="mt-2 text-xs text-white/65">Showing {update.items.length} of {update.count} listings.</p>}
    {rentalHref && <a href={rentalHref} className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl border border-amber-100/25 bg-amber-100/[.07] px-3 text-xs font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">View rental details <span aria-hidden="true">→</span></a>}
  </section>;
}
