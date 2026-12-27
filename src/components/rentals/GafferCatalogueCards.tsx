"use client";
import { useRef, useState, type ReactNode } from "react";
import { useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import type { Id } from "@cvx/_generated/dataModel";
import { SmartImage } from "@/components/SmartImage";
import { withActionDeadline } from "@/lib/withActionDeadline";
import { approvedGearListingPath } from "../../lib/chatLinks";
import { rentalTitle } from "../../lib/rentalPresentation";
import { ChatAperture } from "./ChatAperture";
import { GafferSelectionControls } from "./GafferSelectionControls";
import { accountAccessDestination } from "../../../shared/accountAccess";
import { gafferSelectionQuantityLimit } from "../../../shared/gafferSelectionQuantity";

const rentalChangeActionClass = "inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-[#f1d0a5]/35 bg-[#eac99d]/[.07] px-3 text-xs font-semibold text-[#f6dfc1] transition hover:bg-[#eac99d]/[.13] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f4d39f]";

const timeOfDayPattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const quoteDateFormatter = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function validRate(value: unknown): value is number {
  return typeof value === "number" && value >= 0 && Number.isSafeInteger(Math.round(value * 100));
}

function displayQuotedDates(start: unknown, end: unknown, label: unknown) {
  const first = typeof start === "number" && Number.isSafeInteger(start) ? new Date(start) : null;
  const last = typeof end === "number" && Number.isSafeInteger(end) ? new Date(end) : null;
  if (first && last && first.getTime() <= last.getTime()) {
    return `${quoteDateFormatter.format(first)} – ${quoteDateFormatter.format(last)}`;
  }
  if (typeof label !== "string" || !/^\d{4}-\d{2}-\d{2} → \d{4}-\d{2}-\d{2}$/.test(label)) return null;
  const [firstLabel, lastLabel] = label.split(" → ");
  const firstDate = new Date(`${firstLabel}T00:00:00Z`);
  const lastDate = new Date(`${lastLabel}T00:00:00Z`);
  if (!(firstDate.getTime() <= lastDate.getTime())
    || firstDate.toISOString().slice(0, 10) !== firstLabel
    || lastDate.toISOString().slice(0, 10) !== lastLabel) return null;
  return `${quoteDateFormatter.format(firstDate)} – ${quoteDateFormatter.format(lastDate)}`;
}

function EquipmentAdditionEnquiry({ token, bookingId, messageId, listingId, date }: {
  token: string;
  bookingId: Id<"bookings">;
  messageId: string;
  listingId: Id<"listings">;
  date: number;
}) {
  const request = useMutation(api.rentalRequests.requestAdditionReview);
  const inFlight = useRef(false);
  const [status, setStatus] = useState<"ready" | "sending" | "sent" | "error">("ready");
  const send = async () => {
    if (inFlight.current || status === "sent") return;
    inFlight.current = true;
    setStatus("sending");
    try {
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([bookingId, messageId, listingId, date]))));
      const requestId = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
      const receipt = await withActionDeadline(request({ token, bookingId, requestId, lines: [{ listingId, start: date, end: date }] }), "Equipment enquiry timed out");
      if (!receipt?.messageId) throw Error("Missing enquiry receipt");
      setStatus("sent");
    } catch {
      setStatus("error");
    } finally {
      inFlight.current = false;
    }
  };
  return <div className="grid gap-1">
    <button type="button" className={`${rentalChangeActionClass} aria-disabled:opacity-65`} aria-disabled={status === "sending" || status === "sent"} onClick={() => void send()}>
      {status === "sending" ? "Sending request…" : status === "sent" ? "Request sent" : status === "error" ? "Retry request" : "Ask to add 1 unit"}
    </button>
    {status === "sent" && <p role="status" className="text-xs text-emerald-100">The team will review your request.</p>}
    {status === "error" && <p role="alert" className="text-xs text-amber-100">Couldn’t confirm the request was sent. You can try again.</p>}
  </div>;
}

export function GafferCatalogueCards({items,messageId,token,bookingId,intro,onRequestChange,onAskGaffer}:{items:any[];messageId:string;token?:string;bookingId?:string;intro?:ReactNode;onRequestChange?:(item:{title:string;listingId:string})=>void;onAskGaffer?:(text:string)=>void}) {
  if (!Array.isArray(items) || !items.length) return null;
  // Historical chat metadata can be incomplete. Keep the conversation and
  // any usable listings visible without creating actions for corrupt entries.
  const validItems = items.flatMap((item: unknown) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const record = item as Record<string, unknown>;
    if (typeof record.title !== "string" || !record.title.trim()) return [];
    return [{ ...record, title: record.title.trim(),
      category: typeof record.category === "string" ? record.category : "Gear",
      heroImage: typeof record.heroImage === "string" ? record.heroImage : undefined,
      imageSources: Array.isArray(record.imageSources) ? record.imageSources.filter((source): source is string => typeof source === "string") : [],
      listingId: typeof record.listingId === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(record.listingId) ? record.listingId : undefined,
      additionEnquiryDate: record.additionEnquiryDate,
    }];
  });
  const missingItems = validItems.length !== items.length;
  const additionEnquiry = validItems.length > 0 && validItems.every(item => typeof item.additionEnquiryDate === "number" && Number.isSafeInteger(item.additionEnquiryDate) && item.additionEnquiryDate > 0 && item.additionEnquiryDate % 86_400_000 === 0 && Number.isFinite(new Date(item.additionEnquiryDate).getTime()));
  return <section data-testid="gaffer-catalogue-message-card" className={`@container mt-3 w-full max-w-[min(100%,36rem)] overflow-hidden rounded-[24px] border border-white/[.16] bg-[radial-gradient(ellipse_at_100%_0%,rgba(218,174,122,.16),transparent_55%),linear-gradient(145deg,rgba(42,43,46,.94),rgba(17,18,21,.98))] p-3 shadow-[inset_0_1px_0_rgba(255,255,255,.16),0_16px_38px_rgba(0,0,0,.3)] backdrop-blur-2xl sm:p-4 ${validItems.length === 1 ? "sm:max-w-[400px]" : ""}`} aria-label="Gaffer gear suggestions">
                    <header className="flex min-w-0 items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span aria-hidden="true" className="relative grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded-xl border border-[#e5bf88]/25 bg-[#dba96d]/[.06] shadow-[inset_0_1px_rgba(255,255,255,.1),0_0_15px_rgba(221,166,100,.08)]">
                          <span className="absolute left-1/2 top-1/2 origin-center -translate-x-1/2 -translate-y-1/2 scale-[.42]"><ChatAperture compact /></span>
                        </span>
                      <span data-testid="gaffer-catalogue-label" tabIndex={-1} className="shrink-0 whitespace-nowrap rounded-sm text-[10px] font-semibold uppercase tracking-[.15em] text-[#e7c18e]/90 focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-amber-100">{additionEnquiry ? "Add to rental" : "Gear match"}</span>
                      </div>
                      {validItems.length > 0 && <span className="shrink-0 rounded-full border border-white/10 bg-white/[.035] px-2.5 py-1 text-[10px] tabular-nums text-white/60">{validItems.length} {validItems.length === 1 ? "listing" : "listings"}</span>}
                    </header>
                    {intro && (!additionEnquiry || missingItems) && <div data-testid="gaffer-catalogue-intro" className="mt-3 min-w-0 px-1 text-sm leading-relaxed text-white/85 [overflow-wrap:anywhere] [&_p]:my-0">{intro}</div>}
                    {missingItems && <p role="status" className="mt-2 px-1 text-xs leading-snug text-white/70">{validItems.length ? "Some listing details are unavailable. Ask Gaffer to check." : "Listing details are unavailable. Ask Gaffer to check."}</p>}
                    <div className={`mt-3 grid items-start gap-3 ${validItems.length > 1 ? "@lg:grid-cols-2" : ""}`}>
                    {validItems.map((item: any) => {
                      const listingPath = approvedGearListingPath(item.slug);
                      const quotedDates = displayQuotedDates(item.start, item.end, item.dates);
                      const hasTimedWindow = Number.isSafeInteger(item.start) && Number.isSafeInteger(item.end)
                        && item.start <= item.end && Number.isFinite(new Date(item.start).getTime()) && Number.isFinite(new Date(item.end).getTime())
                        && timeOfDayPattern.test(item.pickupTime ?? "") && timeOfDayPattern.test(item.returnTime ?? "")
                        && (item.start !== item.end || item.pickupTime < item.returnTime);
                      const days = Number.isSafeInteger(item.days) && item.days > 0 ? item.days : null;
                      const usesMemberRate = days !== null && validRate(item.memberTotal);
                      const datedTotal = usesMemberRate ? item.memberTotal : days !== null && validRate(item.total) ? item.total : null;
                      const dailyRate = validRate(item.daily) ? item.daily : null;
                      const quotedFee = usesMemberRate ? item.memberSameDayFee : item.sameDayFee;
                      const sameDayFee = datedTotal !== null && validRate(quotedFee) && quotedFee > 0 ? quotedFee : null;
                      const memberSaving = usesMemberRate && validRate(item.memberSaving) && item.memberSaving > 0 ? item.memberSaving : null;
                      const stockVerified = gafferSelectionQuantityLimit(item) > 0;
                      const availabilityLabel = !listingPath ? "Listing unavailable" : item.availability === "minimum_check_required" ? "Period needs checking" : item.availability === "minimum_required" && Number.isSafeInteger(item.minimumRentalDays) ? `${item.minimumRentalDays}-day minimum` : stockVerified ? `${item.availableUnits} available` : item.availability === "unavailable" ? "No extra stock" : item.availability === "times_required" ? "Times needed" : item.availability === "dates_required" ? "Dates needed" : "Stock not confirmed";
                      const availabilityClass = !listingPath ? "border-white/15 bg-white/[0.06] text-white/75" : stockVerified ? "border-emerald-300/30 bg-emerald-300/10 text-emerald-100" : item.availability === "unavailable" ? "border-amber-300/30 bg-amber-300/10 text-amber-100" : "border-[#e6c397]/25 bg-[#e6c397]/[0.08] text-[#f6dfc1]";
                      return <article key={`${messageId}-${item.slug ?? item.title}`} data-testid="gaffer-catalogue-card" data-listing-id={item.listingId} tabIndex={-1} className="min-w-0 overflow-hidden rounded-[22px] border border-white/[.16] bg-[radial-gradient(ellipse_at_100%_0%,rgba(218,174,122,.16),transparent_55%),linear-gradient(145deg,rgba(50,51,54,.88),rgba(20,21,24,.96))] p-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,.16),0_14px_32px_rgba(0,0,0,.26)] backdrop-blur-2xl transition-[border-color,box-shadow,transform] duration-300 hover:-translate-y-0.5 hover:border-[#f1d0a5]/35 hover:shadow-[inset_0_1px_0_rgba(255,255,255,.18),0_18px_38px_rgba(0,0,0,.32),0_0_22px_rgba(226,177,116,.08)] motion-reduce:transform-none motion-reduce:transition-none">
                      <div className="grid min-w-0 grid-cols-[72px_minmax(0,1fr)] items-start gap-2.5 sm:grid-cols-[96px_minmax(0,1fr)] sm:gap-3">
                      <div className="relative overflow-hidden rounded-[14px] border border-white/[.12] bg-[radial-gradient(ellipse_at_center,rgba(216,177,125,.12),transparent_75%),#18191b] shadow-[inset_0_1px_rgba(255,255,255,.08)]">
                        <SmartImage fit="contain" src={item.heroImage ?? item.imageSources?.[0]} fallbackSources={item.imageSources} alt={`${rentalTitle(item.title)} listing photo`} className="aspect-square w-full" />
                      </div>
                      <div className="min-w-0 py-0.5">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span className="min-w-0 max-w-full break-words text-[10px] font-semibold uppercase tracking-[0.1em] text-[#f2d7b4]">{item.category}</span>
                        {item.optionType === "requested" && <span data-testid="gaffer-catalogue-option-type" className="rounded-full border border-emerald-200/25 bg-emerald-200/[.08] px-2.5 py-1 text-[10px] font-medium text-emerald-100">Requested item</span>}
                        {item.optionType === "alternative" && <span data-testid="gaffer-catalogue-option-type" className="rounded-full border border-[#f1d0a5]/25 bg-[#f1d0a5]/[.08] px-2.5 py-1 text-[10px] font-medium text-[#f6dfc1]">Alternative</span>}
                        {(!additionEnquiry || !listingPath) && <span data-testid="gaffer-catalogue-availability" className={`inline-flex max-w-full items-center gap-1.5 break-words rounded-full border px-2 py-0.5 text-[10px] font-medium leading-snug ${availabilityClass}`}>
                          <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current opacity-75" />
                          {availabilityLabel}
                        </span>}
                      </div>
                      <h4 className="mt-1.5 break-words text-sm font-semibold leading-snug tracking-tight text-white/95 sm:text-base">
                        {additionEnquiry && listingPath
                          ? <a href={listingPath} className="underline decoration-white/35 underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#f4d39f]">{rentalTitle(item.title)} <span aria-hidden="true">↗</span></a>
                          : rentalTitle(item.title)}
                      </h4>
                      {Number.isSafeInteger(item.minimumRentalDays) && item.minimumRentalDays > 1 && item.availability !== "minimum_required" && <p className="mt-1 text-[11px] text-white/55">{item.minimumRentalDays}-day minimum</p>}
                      </div>
                      </div>
                      {listingPath && <div className="mt-2">
                        {additionEnquiry ? <p className="min-w-0 text-xs leading-snug text-white/65">{quoteDateFormatter.format(item.additionEnquiryDate)}</p> : <p className="min-w-0 text-xs leading-snug text-white/65">
                          {datedTotal !== null ? <>
                            {usesMemberRate && <span className="block text-[10px] uppercase tracking-[0.1em] text-emerald-100/65">Member price</span>}
                            <strong className="text-base font-semibold text-white/95">£{datedTotal.toFixed(2)}</strong>{" "}
                            <span>for {days} day{days === 1 ? "" : "s"}</span>
                            {memberSaving !== null && <> <span className="text-emerald-100/75">· saves £{memberSaving.toFixed(2)}</span></>}
                          </> : dailyRate !== null ? <>From <strong className="text-base font-semibold text-white/95">£{dailyRate.toFixed(2)}</strong> / day</> : quotedDates ? "Price unavailable" : "Choose dates for a quote"}
                        </p>}
                        {(quotedDates || sameDayFee !== null) && <p className="mt-1 text-[10px] leading-snug text-white/55">
                          {quotedDates && <>Dates: {quotedDates}</>}
                          {sameDayFee !== null && <span>{quotedDates ? " · " : ""}Same-day charge £{sameDayFee.toFixed(2)}</span>}
                        </p>}
                      {hasTimedWindow && <p data-testid="gaffer-catalogue-time-scope" className="mt-1 text-[10px] leading-snug text-white/65">Pickup {item.pickupTime} · Return {item.returnTime} (London)</p>}
                      <div className="mt-2.5 grid gap-1.5">
                      {!additionEnquiry && <a data-testid="gaffer-catalogue-card-link" href={listingPath} aria-label={`View ${rentalTitle(item.title)}`} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-[#f1d0a5]/40 bg-gradient-to-r from-[#f4d39f] to-[#c99868] px-3 text-xs font-semibold text-[#21170e] shadow-[inset_0_1px_0_rgba(255,255,255,.4),0_6px_20px_rgba(201,151,105,.12)] transition hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f4d39f]">View listing <span aria-hidden="true">↗</span></a>}
                      {onAskGaffer && hasTimedWindow && !stockVerified && item.availability === "unchecked" && (
                        <button type="button" data-testid="gaffer-catalogue-recheck" className={rentalChangeActionClass} onClick={() => {
                          const start = new Date(item.start).toISOString().slice(0, 10);
                          const end = new Date(item.end).toISOString().slice(0, 10);
                          onAskGaffer(`Could you check availability for ${rentalTitle(item.title)} from ${start} at ${item.pickupTime} until ${end} at ${item.returnTime} London time?`);
                        }}>Ask Gaffer to check</button>
                      )}
                      {additionEnquiry && token && bookingId && item.listingId && <EquipmentAdditionEnquiry token={token}
                        bookingId={bookingId as Id<"bookings">} messageId={messageId} listingId={item.listingId} date={item.additionEnquiryDate} />}
                      {!additionEnquiry && token && bookingId && item.listingId && item.optionType !== "requested" && (onRequestChange
                        ? <button type="button" data-testid="gaffer-catalogue-request-change" className={rentalChangeActionClass} onClick={() => onRequestChange({ title: rentalTitle(item.title), listingId: item.listingId })}>Ask to change item</button>
                        : <a data-testid="gaffer-catalogue-request-change" href={/^[a-zA-Z0-9_-]{1,128}$/.test(messageId) ? `/account?rental=${encodeURIComponent(bookingId)}&gearMessage=${encodeURIComponent(messageId)}&gearListing=${encodeURIComponent(item.listingId)}#chat` : accountAccessDestination(bookingId, "chat")} className={rentalChangeActionClass}>Review in rental chat</a>)}
                      {!additionEnquiry && token && item.listingId && hasTimedWindow && <GafferSelectionControls token={token} bookingId={bookingId} messageId={messageId} item={item} />}
                      </div>
                      </div>}
                    </article>;
                    })}
                    </div>
                    {validItems.length > 0 && <p className="mt-2 px-1 text-xs leading-snug text-white/60">{additionEnquiry ? "For review · the team will check stock and price." : "Not reserved · final price confirmed at checkout."}</p>}
                  </section>;
}
