import { AuthenticatedBookingDownload } from "@/components/account/AuthenticatedBookingDownload";
import { formatGbp } from "@/lib/pricing";

export type SecurityRefundReceipt = { source: "deposit" | "captured_hold"; amountPence: number };

export function RentalReturnStatementCard({ bookingId, token, ready = false, testId, refund, showDownload = true }: {
  bookingId: string; token: string; ready?: boolean; testId?: string; refund?: SecurityRefundReceipt | null; showDownload?: boolean;
}) {
  const isRefund = refund !== undefined;
  const title = isRefund ? (refund ? "Security refund confirmed" : "Past security refund update")
    : ready ? "Your return statement is ready" : "Past return statement update";
  return <section aria-label={isRefund ? title : "Rental return statement"} data-testid={testId ?? (isRefund ? "rental-security-refund" : "rental-return-statement")} className="renter-chat-glass rounded-[22px] p-4 text-white">
    <div className="flex items-center gap-3">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-amber-100/20 bg-amber-100/[.07] text-amber-100">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="size-5"><path d="M7 3.5h7l4 4v13H7a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2Z"/><path d="M14 3.5v4h4m-9 7 2 2 4-4"/></svg>
      </span>
      <h4 className="text-sm font-semibold">{title}</h4>
    </div>
    {refund && <div className="mt-3 rounded-xl border border-emerald-100/15 bg-emerald-100/[.04] p-3 text-xs leading-relaxed">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-emerald-100"><span>{refund.source === "deposit" ? "Refundable deposit" : "Captured security"}</span><strong className="text-lg tabular-nums">{formatGbp(refund.amountPence / 100)}</strong></div>
      <p className="mt-1 text-white/75">Refunded to your original payment method. Your bank may take 5–10 business days to show it.</p>
    </div>}
    {showDownload && (ready || refund) && <div className="mt-3">
      <AuthenticatedBookingDownload bookingId={bookingId} token={token} kind="return" label="Download statement" ariaLabel="Download return statement"
        className="min-h-11 rounded-xl border border-amber-100/25 bg-amber-100/[.07] px-3 text-xs font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100" />
    </div>}
  </section>;
}
