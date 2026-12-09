"use client";
import { SmartImage } from "@/components/SmartImage";
import { approvedGearListingPath } from "../../lib/chatLinks";
import { rentalTitle } from "../../lib/rentalPresentation";
import { GafferSelectionControls } from "./GafferSelectionControls";

function displayQuotedDates(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2} → \d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const dates = value.split(" → ").map((part) => {
    const date = new Date(`${part}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === part ? date : null;
  });
  if (!dates[0] || !dates[1]) return null;
  const formatter = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return `${formatter.format(dates[0])} – ${formatter.format(dates[1])}`;
}

export function GafferCatalogueCards({items,messageId,token,bookingId}:{items:any[];messageId:string;token?:string;bookingId?:string}) {
  if (!Array.isArray(items) || !items.length) return null;
  return <div className={`mt-3 grid items-start gap-3 ${items.length > 1 ? "sm:grid-cols-2" : "sm:max-w-[400px]"}`} aria-label="Gaffer gear suggestions">
                    {items.slice(0, 4).map((item: any) => {
                      const listingPath = approvedGearListingPath(item.slug);
                      const quotedDates = displayQuotedDates(item.dates);
                      const availabilityLabel = !listingPath ? "Listing unavailable" : item.availability === "minimum_check_required" ? "Period needs checking" : item.availability === "minimum_required" && Number.isSafeInteger(item.minimumRentalDays) ? `${item.minimumRentalDays}-day minimum` : item.availability === "available" ? (Number.isSafeInteger(item.availableUnits) && item.availableUnits > 0 ? `${item.availableUnits} available` : "Open for dates") : item.availability === "unavailable" ? "No extra stock" : item.availability === "times_required" ? "Times needed" : item.availability === "dates_required" ? "Dates needed" : "Check dates";
                      const availabilityClass = !listingPath ? "border-white/15 bg-white/[0.06] text-white/75" : item.availability === "available" ? "border-emerald-300/30 bg-emerald-300/10 text-emerald-100" : item.availability === "unavailable" ? "border-amber-300/30 bg-amber-300/10 text-amber-100" : "border-[#e6c397]/25 bg-[#e6c397]/[0.08] text-[#f6dfc1]";
                      return <article key={`${messageId}-${item.slug ?? item.title}`} data-testid="gaffer-catalogue-card" className="min-w-0 overflow-hidden rounded-[24px] border border-white/[.16] bg-[radial-gradient(ellipse_at_100%_0%,rgba(218,174,122,.18),transparent_55%),linear-gradient(145deg,rgba(50,51,54,.88),rgba(20,21,24,.96))] shadow-[inset_0_1px_0_rgba(255,255,255,.16),0_16px_36px_rgba(0,0,0,.28)] backdrop-blur-2xl">
                      <div className="relative m-2.5 overflow-hidden rounded-[16px] border border-white/[.12] bg-[radial-gradient(ellipse_at_center,rgba(216,177,125,.12),transparent_75%),#18191b] shadow-[inset_0_1px_rgba(255,255,255,.08)]">
                        <SmartImage fit="contain" src={item.heroImage ?? item.imageSources?.[0]} fallbackSources={item.imageSources} alt={rentalTitle(item.title)} className="aspect-[3/2] w-full" />
                      </div>
                      <div className="px-4 pb-4 pt-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="min-w-[min(100%,6rem)] flex-1 break-words text-xs font-semibold uppercase tracking-[0.1em] text-[#f2d7b4]">{item.category}</span>
                        {item.optionType === "requested" && <span data-testid="gaffer-catalogue-option-type" className="rounded-full border border-emerald-200/25 bg-emerald-200/[.08] px-2.5 py-1 text-[10px] font-medium text-emerald-100">Requested item</span>}
                        {item.optionType === "alternative" && <span data-testid="gaffer-catalogue-option-type" className="rounded-full border border-[#f1d0a5]/25 bg-[#f1d0a5]/[.08] px-2.5 py-1 text-[10px] font-medium text-[#f6dfc1]">Alternative</span>}
                        <span data-testid="gaffer-catalogue-availability" className={`inline-flex max-w-full items-center gap-1.5 break-words rounded-full border px-2.5 py-1 text-xs font-medium leading-snug ${availabilityClass}`}>
                          <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current opacity-75" />
                          {availabilityLabel}
                        </span>
                      </div>
                      <h4 className="mt-2 break-words text-base font-semibold leading-snug tracking-tight text-white/95">{rentalTitle(item.title)}</h4>
                      {Number.isSafeInteger(item.minimumRentalDays) && item.minimumRentalDays > 1 && item.availability !== "minimum_required" && <p className="mt-2 text-xs text-white/55">{item.minimumRentalDays}-day minimum</p>}
                      {listingPath && <div className="mt-3 grid gap-2 border-t border-white/[.09] pt-3">
                        <p className="min-w-0 text-xs leading-relaxed text-white/65">{item.memberTotal != null ? <><span className="block text-[10px] uppercase tracking-[0.12em] text-emerald-100/65">Member price</span><strong className="text-lg font-semibold text-white/95">£{Number(item.memberTotal).toFixed(2)}</strong>{" "}<span>for {item.days} day{item.days === 1 ? "" : "s"}</span><span className="text-white/55"> · per item</span><span className="block text-[10px] text-white/55">Standard £{Number(item.total).toFixed(2)} · saves £{Number(item.memberSaving).toFixed(2)}</span></> : item.total != null ? <><strong className="text-lg font-semibold text-white/95">£{Number(item.total).toFixed(2)}</strong>{" "}<span>for {item.days} day{item.days === 1 ? "" : "s"}</span><span className="text-white/55"> · per item</span></> : item.daily != null ? <>From <strong className="text-lg font-semibold text-white/95">£{Number(item.daily).toFixed(2)}</strong> / day <span className="text-white/55">· per item</span></> : "Choose dates for a quote"}</p>
                      {(quotedDates || Number.isFinite(item.memberTotal != null ? item.memberSameDayFee : item.sameDayFee) && (item.memberTotal != null ? item.memberSameDayFee : item.sameDayFee) > 0) && <p className="text-xs leading-relaxed text-white/60">{quotedDates && <>Quoted dates: {quotedDates}</>}{Number.isFinite(item.memberTotal != null ? item.memberSameDayFee : item.sameDayFee) && (item.memberTotal != null ? item.memberSameDayFee : item.sameDayFee) > 0 && <span className="block">Includes £{Number(item.memberTotal != null ? item.memberSameDayFee : item.sameDayFee).toFixed(2)} same-day booking fee.</span>}</p>}
                      <a data-testid="gaffer-catalogue-card-link" href={listingPath} aria-label={`View ${rentalTitle(item.title)}`} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-[#f1d0a5]/40 bg-gradient-to-r from-[#f4d39f] to-[#c99868] px-4 text-xs font-semibold text-[#21170e] shadow-[inset_0_1px_0_rgba(255,255,255,.4),0_6px_20px_rgba(201,151,105,.12)] transition hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f4d39f]">View item details <span aria-hidden="true">↗</span></a>
                      {token && bookingId && item.listingId && item.optionType !== "requested" && <button type="button" data-testid="gaffer-catalogue-request-change" className="inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-[#f1d0a5]/35 bg-[#eac99d]/[.07] px-4 text-xs font-semibold text-[#f6dfc1] transition hover:bg-[#eac99d]/[.13] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f4d39f]" onClick={() => window.dispatchEvent(new CustomEvent("dbc:request-rental-alternative", { detail: { bookingId, title: rentalTitle(item.title), listingId: item.listingId, messageId } }))}>Ask to change this rental</button>}
                      {token && item.listingId && Number.isSafeInteger(item.start) && Number.isSafeInteger(item.end) && item.pickupTime && item.returnTime && <GafferSelectionControls token={token} bookingId={bookingId} messageId={messageId} item={item} />}
                      </div>}
                      </div>
                    </article>;
                    })}
                    <div className={`${items.length > 1 ? "sm:col-span-2 " : ""}px-1 text-xs leading-relaxed text-white/65`}><p>Availability can change and is not reserved.</p><details className="group"><summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg text-[#eac99d] transition-colors hover:text-[#ffe0b6] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f4d39f] [&::-webkit-details-marker]:hidden">Pricing details <svg aria-hidden="true" viewBox="0 0 16 16" className="h-4 w-4 transition-transform group-open:rotate-180 motion-reduce:transition-none" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="m4 6 4 4 4-4" /></svg></summary><p>Member savings are shown when eligible; delivery and other checkout adjustments are separate.</p></details></div>
                  </div>;
}
