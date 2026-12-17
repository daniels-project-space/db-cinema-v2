import { formatGbp } from "@/lib/pricing";
import { AuthenticatedBookingDownload } from "@/components/account/AuthenticatedBookingDownload";

function validPence(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function RentalDeliveryOutcomeCard({ outcome, bookingId, token }: { outcome: unknown; bookingId?: string; token?: string }) {
  const update = outcome && typeof outcome === "object" ? outcome as Record<string, unknown> : null;
  const service = update?.legs === "one_way" ? "One-way delivery" :
    update?.legs === "collection_only" ? "Return collection" :
    update?.legs === "round_trip" ? "Delivery and collection" : null;
  const hasReceipt = validPence(update?.amountPence) && validPence(update?.cardPaidPence) &&
    validPence(update?.creditAppliedPence) && update.cardPaidPence + update.creditAppliedPence === update.amountPence;
  if (!update || (update.status !== "declined" &&
      (!service || (update.status !== "confirmed" && (update.status !== "historical_receipt" || !hasReceipt))))) {
    return <p role="status" className="renter-chat-glass rounded-xl px-3 py-2.5 text-xs text-white/70">Past delivery update</p>;
  }

  const confirmed = update.status === "confirmed";
  const historical = update.status === "historical_receipt";
  const amount = validPence(update.amountPence) ? formatGbp(update.amountPence / 100) : null;
  const credit = validPence(update.creditAppliedPence) && update.creditAppliedPence > 0 ? formatGbp(update.creditAppliedPence / 100) : null;
  const cardPaid = validPence(update.cardPaidPence) && update.cardPaidPence > 0 ? formatGbp(update.cardPaidPence / 100) : null;
  const receiptId = hasReceipt && typeof update.receiptId === "string" && /^[a-z0-9_-]{1,128}$/i.test(update.receiptId) ? update.receiptId : null;

  const heading = historical ? `${service} receipt` : confirmed ? `${service} confirmed` : "Delivery quote declined";
  return <section aria-label={heading} data-testid="rental-delivery-outcome" className="renter-chat-glass rounded-[22px] p-4 text-white">
    <div className="flex items-start gap-3">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-amber-100/20 bg-amber-100/[.07] text-amber-100"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="size-5"><path d="M3 6h11v10H3zM14 9h4l3 3v4h-7zM7 15.3a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4ZM18 15.3a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4Z"/></svg></span>
      <div className="min-w-0">
        <h4 className="text-sm font-semibold">{heading}</h4>
        <p className="mt-1 text-xs leading-relaxed text-white/70">{historical ? "Earlier payment. Check your rental for current delivery details." : confirmed
          ? update.legs === "one_way" ? "Return the equipment at the agreed time in Trafalgar Square." : "Check your rental for the current courier arrangements."
          : "This quote made no changes to your rental."}</p>
      </div>
    </div>
    {(confirmed || historical) && amount && <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2 rounded-xl border border-white/10 bg-white/[.04] px-3 py-2 text-xs">
      <span className="text-white/70">{hasReceipt ? "Delivery total" : "Quote total"}</span><strong className="tabular-nums text-amber-100">{amount}</strong>
      {hasReceipt && <div className="basis-full flex flex-wrap gap-x-3 gap-y-1 text-white/70">
        {credit && <span>Account credit used {credit}</span>}
        {cardPaid && <span>Paid by card {cardPaid}</span>}
        {!cardPaid && !credit && <span>No additional payment</span>}
      </div>}
    </div>}
    {(confirmed || historical) && receiptId && bookingId && token && token !== "preview" && <div className="mt-3">
      <AuthenticatedBookingDownload bookingId={bookingId} token={token} kind="delivery-receipt" receiptId={receiptId}
        label="Download receipt" ariaLabel={`Download ${service?.toLowerCase()} receipt PDF`}
        className="min-h-11 max-w-full rounded-xl border border-amber-100/25 bg-amber-100/[.07] px-3 text-xs font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100" />
    </div>}
  </section>;
}
