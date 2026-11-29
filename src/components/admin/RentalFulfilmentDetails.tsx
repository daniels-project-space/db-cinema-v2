"use client";

import { postcodeFromAddress } from "../../../shared/deliveryPostcode";
import { rentalTitle } from "@/lib/rentalPresentation";

type RentalLine = { title: string; start: number; end: number; pickupTime?: string | null; returnTime?: string | null };
type RentalFulfilment = { fulfilment: "pickup" | "delivery"; deliveryLegs?: "one_way" | "round_trip"; address?: string; pickupTime?: string; returnTime?: string; lineItems: RentalLine[] };

function scheduledTime(date: number, time?: string | null) {
  if (!Number.isFinite(date) || !Number.isFinite(new Date(date).getTime())) return "Date unavailable";
  const day = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric" }).format(date);
  return `${day} · ${time?.trim() || "Time not set"}`;
}

export function RentalFulfilmentDetails({ booking }: { booking: RentalFulfilment }) {
  const delivery = booking.fulfilment === "delivery";
  const postcode = delivery && booking.address ? postcodeFromAddress(booking.address) : "";
  const type = !delivery ? "In-person collection and return" : booking.deliveryLegs === "one_way" ? "Delivery · return in person" : booking.deliveryLegs === "round_trip" ? "Delivery and collection" : "Delivery · route needs checking";
  return <section aria-label="Fulfilment details" className="mt-5 min-w-0 rounded-2xl border border-amber-100/20 bg-gradient-to-br from-[#302820]/80 via-[#1c1b1a]/95 to-[#141517]/95 p-4 text-sm shadow-[inset_0_1px_0_rgba(255,255,255,.06)] backdrop-blur-xl">
    <div className="flex items-center gap-3">
      <span aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-200/20 bg-amber-100/[.07] text-amber-200"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h11v10H3zM14 9h3.5l3 3v4H14z"/><circle cx="7" cy="17" r="1.5"/><circle cx="18" cy="17" r="1.5"/></svg></span>
      <div className="min-w-0"><p className="text-[10px] font-semibold uppercase tracking-[.16em] text-amber-200/70">Fulfilment</p><h3 className="mt-1 break-words font-semibold text-white">{type}</h3></div>
    </div>
    {delivery && <dl className="mt-4 grid min-w-0 gap-3 rounded-xl border border-white/[.07] bg-black/20 p-3 text-xs sm:grid-cols-[1fr_auto]"><div className="min-w-0"><dt className="text-white/50">Delivery address</dt><dd className="mt-1 whitespace-pre-wrap break-words leading-relaxed text-white/90">{booking.address?.trim() || "Address not recorded"}</dd></div><div><dt className="text-white/50">Postcode</dt><dd className="mt-1 font-medium text-amber-100">{postcode ? `${postcode.slice(0, -3)} ${postcode.slice(-3)}` : "Check address"}</dd></div></dl>}
    <div className="mt-4 space-y-2">{booking.lineItems.map((item, index) => <div key={index} className="min-w-0 rounded-xl border border-white/[.07] bg-white/[.035] p-3 text-xs"><p className="break-words font-semibold text-white/90">{rentalTitle(item.title)}</p><dl className="mt-3 grid grid-cols-2 gap-3 border-t border-white/[.08] pt-3"><div className="min-w-0"><dt className="text-white/50">{delivery ? "Delivery" : "Pickup"}</dt><dd className="mt-1 break-words leading-relaxed text-white/85">{scheduledTime(item.start, item.pickupTime ?? booking.pickupTime)}</dd></div><div className="min-w-0"><dt className="text-white/50">{delivery && booking.deliveryLegs === "round_trip" ? "Collection" : "Return"}</dt><dd className="mt-1 break-words leading-relaxed text-white/85">{scheduledTime(item.end, item.returnTime ?? booking.returnTime)}</dd></div></dl></div>)}</div>
  </section>;
}
