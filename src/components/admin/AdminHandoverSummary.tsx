"use client";
import { rentalHandoverLabel } from "../../../shared/rentalHandover";
import { postcodeFromAddress } from "../../../shared/deliveryPostcode";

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
  const isDelivery = booking.fulfilment === "delivery";
  const outboundLabel = isDelivery ? "Delivery" : "Collection";
  const courierCollects = isDelivery && booking.deliveryLegs === "round_trip";
  const address = booking.address?.trim() ?? "";
  const postcode = isDelivery && address ? postcodeFromAddress(address) : "";
  const displayPostcode = postcode ? `${postcode.slice(0, -3)} ${postcode.slice(-3)}` : "";
  const addressParts = isDelivery && address ? addressLines(address) : [];
  const lines = addressParts.length > 1 && postcode
    ? addressParts.filter(line => line.replace(/\s/g, "").toUpperCase() !== postcode)
    : addressParts;
  const itemSchedules = booking.lineItems.map((line, index) => ({
    title: line.title?.trim() || `Item ${index + 1}`,
    quantity: Number.isSafeInteger(line.qty) && (line.qty ?? 0) > 1 ? line.qty : null,
    pickup: rentalHandoverLabel({ ...booking, lineItems: [line] }, "pickup", true),
    return: rentalHandoverLabel({ ...booking, lineItems: [line] }, "return", true),
  }));
  const hasDifferentSchedules = new Set(itemSchedules.map(item => JSON.stringify([item.pickup, item.return]))).size > 1;

  return (
    <section
      aria-label="Pickup and delivery details"
      data-testid="admin-handover-summary"
      tabIndex={-1}
      className="mt-3 overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-br from-white/[.055] to-transparent"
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
            <p className="text-[11px] font-medium uppercase tracking-[.12em] text-white/60">Delivery address</p>
            {lines.length ? (
              <address data-testid="admin-delivery-address" className="mt-1 not-italic text-xs leading-5 text-white/80">
                {lines.map((line, index) => <span key={`${index}-${line}`} className="block break-words">{line}</span>)}
              </address>
            ) : (
              <p role="status" className="mt-1 text-xs text-amber-100/70">Address not recorded · check with the renter before dispatch.</p>
            )}
          </div>
          <div>
            <p className="text-[11px] font-medium uppercase tracking-[.12em] text-white/60">Postcode</p>
            <p className="mt-1 font-mono text-xs font-medium tracking-wide text-white/80" data-testid="admin-delivery-postcode">
              {displayPostcode || (address ? "Check address" : "Not recorded")}
            </p>
            {address && !postcode && <p role="status" className="mt-1 text-xs text-amber-100/70">Confirm the postcode with the renter before dispatch.</p>}
          </div>
          {booking.deliveryLegs === "one_way" && <div className="min-w-0"><p className="text-[11px] font-medium uppercase tracking-[.12em] text-white/60">Return address</p><p className="mt-1 break-words text-xs leading-5 text-white/80">{pickupAddress || "Address unavailable"}</p>{pickupInstructions && !pickupAddress?.toLowerCase().includes(pickupInstructions.toLowerCase()) && <p className="mt-1 text-xs leading-5 text-white/65" data-testid="admin-return-instructions">{pickupInstructions}</p>}</div>}
        </div>
      ) : (
        <div className="grid gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="text-[11px] font-medium uppercase tracking-[.12em] text-white/60">Collection address</p>
            <address className="mt-1 not-italic text-xs leading-5 text-white/80" data-testid="admin-pickup-address">{pickupAddress ? addressLines(pickupAddress).map((line, index) => <span key={`${index}-${line}`} className="block break-words">{line}</span>) : "Address unavailable"}</address>
          </div>
          {pickupInstructions && !pickupAddress?.toLowerCase().includes(pickupInstructions.toLowerCase()) && <p className="text-xs leading-5 text-white/65" data-testid="admin-pickup-instructions">{pickupInstructions}</p>}
        </div>
      )}

      <div className="grid grid-cols-2 gap-px border-t border-white/[.07] bg-white/[.06]">
        <div className="min-w-0 bg-[#141414]/80 px-4 py-3">
          <p className="text-[11px] font-medium uppercase tracking-[.12em] text-white/60">{outboundLabel} time</p>
          <p className="mt-1 break-words text-xs font-medium text-white/80" data-testid="admin-handover-pickup-time">
            {hasDifferentSchedules ? "See times by item" : rentalHandoverLabel(booking, "pickup", true)}
          </p>
        </div>
        <div className="min-w-0 bg-[#141414]/80 px-4 py-3">
          <p className="text-[11px] font-medium uppercase tracking-[.12em] text-white/60">{courierCollects ? "Return collection" : "Return time"}</p>
          <p className="mt-1 break-words text-xs font-medium text-white/80" data-testid="admin-handover-return-time">
            {hasDifferentSchedules ? "See times by item" : rentalHandoverLabel(booking, "return", true)}
          </p>
        </div>
      </div>
      {hasDifferentSchedules && <div className="border-t border-white/[.07] px-4 py-3" data-testid="admin-item-handover-schedules">
        <h4 className="text-xs font-semibold text-white/85">Times by item</h4>
        <ul className="mt-2 grid gap-2">
          {itemSchedules.map((item, index) => <li key={index} className="min-w-0 rounded-xl border border-white/[.07] bg-black/15 px-3 py-2 text-xs">
            <p className="break-words font-medium text-white/85">{item.title}{item.quantity ? ` ×${item.quantity}` : ""}</p>
            <dl className="mt-1 grid gap-1 text-white/65"><div><dt className="inline">{outboundLabel}: </dt><dd className="inline break-words">{item.pickup}</dd></div><div><dt className="inline">{courierCollects ? "Return collection: " : "Return: "}</dt><dd className="inline break-words">{item.return}</dd></div></dl>
          </li>)}
        </ul>
      </div>}
    </section>
  );
}
