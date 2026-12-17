"use client";
import { useState } from "react";
import { rentalHandoverLabel } from "../../../shared/rentalHandover";
import { deliveryAddressMatchesPostcode, formatDeliveryPostcode, postcodeFromAddress } from "../../../shared/deliveryPostcode";

type HandoverLine = {
  start: number;
  end: number;
  title?: string;
  qty?: number;
  pickupTime?: string | null;
  returnTime?: string | null;
};

export type HandoverBooking = {
  fulfilment: "pickup" | "delivery";
  deliveryLegs?: "one_way" | "round_trip";
  address?: string;
  lineItems: HandoverLine[];
  pickupTime?: string | null;
  returnTime?: string | null;
};

function addressLines(address: string) {
  return address.split(/[\n,]+/).map(line => line.trim()).filter(Boolean);
}

export function AdminHandoverSummary({ booking, pickupAddress, pickupInstructions }: { booking: HandoverBooking; pickupAddress?: string; pickupInstructions?: string }) {
  const [copyResult, setCopyResult] = useState<{ address: string; ok: boolean } | null>(null);
  const isDelivery = booking.fulfilment === "delivery";
  const outboundLabel = isDelivery ? "Delivery" : "Collection";
  const courierCollects = isDelivery && booking.deliveryLegs === "round_trip";
  const address = booking.address?.trim() ?? "";
  const postcode = isDelivery && address ? postcodeFromAddress(address) : "";
  const displayPostcode = formatDeliveryPostcode(postcode);
  const canCopyAddress = deliveryAddressMatchesPostcode(address, postcode);
  const copyStatus = copyResult?.address === address ? copyResult : null;
  const addressParts = isDelivery && address ? addressLines(address) : [];
  const lines = postcode
    ? addressParts.filter(line => line.replace(/\s/g, "").toUpperCase() !== postcode)
    : addressParts;
  const itemSchedules = booking.lineItems.map((line, index) => ({
    title: line.title?.trim() || `Item ${index + 1}`,
    quantity: Number.isSafeInteger(line.qty) && (line.qty ?? 0) > 1 ? line.qty : null,
    pickup: rentalHandoverLabel({ ...booking, lineItems: [line] }, "pickup", true),
    return: rentalHandoverLabel({ ...booking, lineItems: [line] }, "return", true),
  }));
  const isUnconfirmedTime = (time: string) => time.endsWith("Time to confirm") || time === "Dates need review";
  const pickupLabel = rentalHandoverLabel(booking, "pickup", true);
  const returnTimeLabel = rentalHandoverLabel(booking, "return", true);
  const hasDifferentSchedules = itemSchedules.length > 1 && (
    itemSchedules.some(item => isUnconfirmedTime(item.pickup) || isUnconfirmedTime(item.return)) ||
    new Set(itemSchedules.map(item => JSON.stringify([item.pickup, item.return]))).size > 1
  );
  const scheduleByLeg = (leg: "pickup" | "return") => {
    const groups = new Map<string, { time: string; items: typeof itemSchedules }>();
    for (const [index, item] of itemSchedules.entries()) {
      const time = item[leg];
      const key = isUnconfirmedTime(time) ? String(index) : time;
      const group = groups.get(key);
      if (group) group.items.push(item);
      else groups.set(key, { time, items: [item] });
    }
    return [...groups.values()];
  };
  const returnLabel = courierCollects ? "Return collection" : isDelivery && booking.deliveryLegs === "one_way" ? "In-person return" : "Return";

  async function copyDeliveryAddress() {
    try {
      await navigator.clipboard.writeText(address);
      setCopyResult({ address, ok: true });
    } catch {
      setCopyResult({ address, ok: false });
    }
  }

  return (
    <section
      aria-label="Pickup and delivery details"
      data-testid="admin-handover-summary"
      tabIndex={-1}
      className="@container mt-3 overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-br from-white/[.055] to-transparent"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[.07] px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-sky-200/15 bg-sky-200/[.06] text-sky-100/80" aria-hidden="true">
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 7h12v10H3zM15 10h3l3 3v4h-6z" />
              <circle cx="7.5" cy="18" r="1.5" />
              <circle cx="18" cy="18" r="1.5" />
              <path d="M6 10h5M6 13h3" />
            </svg>
          </span>
          <div className="min-w-0">
            <h3 className="text-xs font-semibold text-white/85">Handover plan</h3>
            <p className="mt-0.5 text-[11px] text-white/60">{isDelivery ? "Delivery" : "In-person collection"}</p>
          </div>
        </div>
        <span className={`rounded-full border px-2.5 py-1 text-[11px] font-medium ${isDelivery ? "border-sky-200/20 bg-sky-200/[.06] text-sky-100/80" : "border-amber-100/20 bg-amber-100/[.05] text-amber-100/75"}`}>
          {isDelivery
            ? booking.deliveryLegs === "one_way" ? "One-way delivery" : booking.deliveryLegs === "round_trip" ? "Delivery + return collection" : "Delivery plan not recorded"
            : "Trafalgar Square"}
        </span>
      </div>

      {isDelivery ? (
        <div className="grid gap-4 px-4 py-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <p className="text-[11px] font-medium uppercase tracking-[.12em] text-white/60">Delivery address</p>
              {canCopyAddress && <button type="button" onClick={() => void copyDeliveryAddress()} className="min-h-11 rounded-lg border border-white/10 bg-white/[.04] px-2.5 text-xs font-medium text-sky-100 transition hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-200">Copy address</button>}
            </div>
            {lines.length ? (
              <address data-testid="admin-delivery-address" className="mt-1 not-italic text-xs leading-5 text-white/80">
                {lines.map((line, index) => <span key={`${index}-${line}`} className="block break-words">{line}</span>)}
              </address>
            ) : (
              <p role="status" className="mt-1 text-xs text-amber-100/85">{postcode ? "Confirm the full street address before dispatch." : "Address not recorded · check with the renter before dispatch."}</p>
            )}
            {canCopyAddress && <p role="status" className={copyStatus ? "mt-1 text-xs text-white/70" : "sr-only"}>{copyStatus && (copyStatus.ok ? "Address copied" : "Couldn’t copy. Select the address to copy it.")}</p>}
          </div>
          <div>
            <p className="text-[11px] font-medium uppercase tracking-[.12em] text-white/60">Postcode</p>
            <p className="mt-1 font-mono text-xs font-medium tracking-wide text-white/80" data-testid="admin-delivery-postcode">
              {displayPostcode || (address ? "Check address" : "Not recorded")}
            </p>
            {lines.length > 0 && !canCopyAddress && <p role="status" className="mt-1 text-xs text-amber-100/85">{postcode ? "Confirm the full street address before dispatch." : "Confirm the postcode with the renter before dispatch."}</p>}
          </div>
          {booking.deliveryLegs === "one_way" && <div className="min-w-0"><p className="text-[11px] font-medium uppercase tracking-[.12em] text-white/60">Return address</p><p className="mt-1 break-words text-xs leading-5 text-white/80">{pickupAddress || "Address unavailable"}</p>{pickupInstructions && !pickupAddress?.toLowerCase().includes(pickupInstructions.toLowerCase()) && <p className="mt-1 text-xs leading-5 text-white/65" data-testid="admin-return-instructions">{pickupInstructions}</p>}</div>}
          {booking.deliveryLegs === "round_trip" && <div className="min-w-0" data-testid="admin-return-collection-address"><p className="text-[11px] font-medium uppercase tracking-[.12em] text-white/60">Return collection point</p><p className="mt-1 break-words text-xs leading-5 text-white/80">{canCopyAddress ? "Same as the delivery address above" : "Confirm the collection address before dispatch."}</p></div>}
          {!booking.deliveryLegs && <p className="text-xs leading-5 text-amber-100/85">Confirm whether the return is in person or by courier.</p>}
        </div>
      ) : (
        <div className="grid gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="text-[11px] font-medium uppercase tracking-[.12em] text-white/60">Collection &amp; return address</p>
            <address className="mt-1 not-italic text-xs leading-5 text-white/80" data-testid="admin-pickup-address">{pickupAddress ? addressLines(pickupAddress).map((line, index) => <span key={`${index}-${line}`} className="block break-words">{line}</span>) : "Address unavailable"}</address>
          </div>
          {pickupInstructions && !pickupAddress?.toLowerCase().includes(pickupInstructions.toLowerCase()) && <p className="text-xs leading-5 text-white/65" data-testid="admin-pickup-instructions">{pickupInstructions}</p>}
        </div>
      )}

      {!hasDifferentSchedules && <div className="grid grid-cols-1 gap-px border-t border-white/[.07] bg-white/[.06] @[290px]:grid-cols-2">
        <div className="min-w-0 bg-[#141414]/80 px-4 py-3">
          <p className="text-[11px] font-medium uppercase tracking-[.12em] text-white/60">{outboundLabel} time</p>
          <p className={`mt-1 break-words text-xs font-medium ${isUnconfirmedTime(pickupLabel) ? "text-amber-100/85" : "text-white/80"}`} data-testid="admin-handover-pickup-time">
            {pickupLabel}
          </p>
        </div>
        <div className="min-w-0 bg-[#141414]/80 px-4 py-3">
          <p className="text-[11px] font-medium uppercase tracking-[.12em] text-white/60">{returnLabel} time</p>
          <p className={`mt-1 break-words text-xs font-medium ${isUnconfirmedTime(returnTimeLabel) ? "text-amber-100/85" : "text-white/80"}`} data-testid="admin-handover-return-time">
            {returnTimeLabel}
          </p>
        </div>
      </div>}
      <p className="border-t border-white/[.07] px-4 py-2 text-[11px] text-white/55">London time</p>
      {hasDifferentSchedules && <div className="border-t border-white/[.07] px-4 py-3" data-testid="admin-item-handover-schedules">
        <h4 className="text-xs font-semibold text-white/85">Handover schedule</h4>
        <div className="mt-3 grid gap-4 @[360px]:grid-cols-2">
          {(["pickup", "return"] as const).map(leg => <div key={leg} className="min-w-0" data-testid={`admin-handover-${leg}-groups`}>
            <h5 className="text-[11px] font-medium uppercase tracking-wide text-white/65">{leg === "pickup" ? outboundLabel : returnLabel}</h5>
            <ul className="mt-1.5 grid gap-2">
              {scheduleByLeg(leg).map((group, index) => <li key={index} className="min-w-0 rounded-xl border border-white/[.07] bg-black/15 px-3 py-2 text-xs">
                <p className={`break-words font-semibold ${isUnconfirmedTime(group.time) ? "text-amber-100/85" : "text-white/85"}`}>{group.time}</p>
                <ul className="mt-1 space-y-0.5 text-white/70">
                  {group.items.map((item, itemIndex) => <li key={itemIndex} className="break-words">{item.title}{item.quantity ? ` ×${item.quantity}` : ""}</li>)}
                </ul>
              </li>)}
            </ul>
          </div>)}
        </div>
      </div>}
    </section>
  );
}
