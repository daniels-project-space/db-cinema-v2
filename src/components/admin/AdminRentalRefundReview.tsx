import { formatGbp } from "@/lib/pricing";
import type { AdminRentalRefundReview as Review } from "@/lib/adminRentalRefundReview";

export function AdminRentalRefundReview({
  review,
  busy,
  onEdit,
}: {
  review: Review;
  busy: boolean;
  onEdit: () => void;
}) {
  const action = review.cardRefundPence && review.accountCreditPence
    ? "Issue credit and request refund"
    : review.accountCreditPence
      ? "Issue account credit"
      : "Request card refund";

  return (
    <section
      data-testid="admin-rental-refund-review"
      aria-label="Review refund or credit"
      className="mt-3 overflow-hidden rounded-2xl border border-amber-100/20 bg-[radial-gradient(ellipse_at_100%_0%,rgba(217,170,108,.12),transparent_52%),linear-gradient(145deg,rgba(38,39,42,.92),rgba(17,18,20,.96))] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,.07)]"
    >
      <div className="flex items-start gap-3">
        <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-amber-100/20 bg-amber-100/[.07] text-lg text-amber-100">£</span>
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-semibold uppercase tracking-[.15em] text-amber-100/65">Check before sending</p>
          <h5 className="mt-0.5 text-sm font-semibold text-white">Refund summary</h5>
        </div>
      </div>

      <dl className="mt-3 divide-y divide-white/[.08] rounded-xl border border-white/10 bg-black/15 px-3">
        <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2.5 text-xs">
          <dt className="text-white/55">Applies to</dt>
          <dd className="min-w-0 text-right font-medium text-white/90 [overflow-wrap:anywhere]">{review.itemTitle ? `${review.quantity}× ${review.itemTitle}` : "All rental items"}</dd>
        </div>
        {review.cardRefundPence > 0 && <div className="flex justify-between gap-4 py-2.5 text-xs"><dt className="text-white/55">Refund to card</dt><dd className="font-semibold text-white">{formatGbp(review.cardRefundPence / 100)}</dd></div>}
        {review.accountCreditPence > 0 && <div className="flex justify-between gap-4 py-2.5 text-xs"><dt className="text-white/55">New account credit</dt><dd className="font-semibold text-white">{formatGbp(review.accountCreditPence / 100)}</dd></div>}
        <div className="flex justify-between gap-4 py-2.5 text-xs"><dt className="font-medium text-white/75">Total adjustment</dt><dd className="font-semibold text-amber-100">{formatGbp(review.totalPence / 100)}</dd></div>
      </dl>

      <div className="mt-3 rounded-xl border border-white/10 bg-white/[.025] px-3 py-2.5">
        <p className="text-[10px] font-medium uppercase tracking-wide text-white/45">{review.cardRefundPence > 0 ? "Reason sent with the card refund" : "Account credit note"}</p>
        <p className="mt-1 break-words text-xs leading-5 text-white/85">{review.reason}</p>
      </div>

      <p className="mt-3 text-[11px] leading-4 text-white/55">
        {review.accountCreditPence > 0 && review.cardRefundPence > 0
          ? "Credit is added immediately. The card refund may need Stripe approval."
          : review.accountCreditPence > 0
            ? "Account credit is added immediately; it is not a cash refund."
            : "Stripe may require approval. The refund is complete only after Stripe confirms it."}
        {" "}This changes the payment settlement only; the booked items and dates stay the same.
      </p>

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="submit"
          data-testid="confirm-rental-refund"
          disabled={busy}
          className="inline-flex min-h-11 max-w-full items-center justify-center rounded-xl border border-amber-100/20 bg-gradient-to-br from-[#f0cd96] to-[#be8d5c] px-4 py-2 text-sm font-semibold text-[#21170e] transition hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {busy ? "Submitting…" : action}
        </button>
        <button
          type="button"
          data-testid="edit-rental-refund"
          disabled={busy}
          onClick={onEdit}
          className="inline-flex min-h-11 items-center justify-center rounded-xl border border-white/12 px-4 py-2 text-sm font-medium text-white/75 transition hover:bg-white/[.05] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:opacity-45"
        >
          Edit details
        </button>
      </div>
    </section>
  );
}
