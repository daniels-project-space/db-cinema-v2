import { requestDate } from "@/lib/rentalPresentation";

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" });

export function RentalDateStockStatus({ status, start, end, handover, busy, receiptState, onCheck }: {
  status: "pending" | "needs_review";
  start: number;
  end: number;
  handover?: { kind: "pickup" | "return"; time: string };
  busy: boolean;
  receiptState?: "prepared" | "committed" | "aborted";
  onCheck?: () => void;
}) {
  const startDate = requestDate(start);
  const endDate = requestDate(end);
  const needsReview = status === "needs_review";
  const schedule = handover ? `${handover.kind} time` : "dates";
  const reviewDetail = receiptState === "committed"
    ? `Rental Manager accepted the new ${schedule}. The website still needs to reconcile the change.`
    : receiptState === "aborted"
      ? `Rental Manager kept the original ${schedule}. The provisional stock needs checking.`
      : `Compare the saved request with Rental Manager before confirming the ${schedule}.`;

  return <section data-testid="rental-date-stock-status" className="relative mb-3 min-w-0 overflow-hidden rounded-2xl border border-[#edbb7829] bg-[radial-gradient(ellipse_at_94%_0%,#bf8a4125,transparent_72%),linear-gradient(145deg,#282522,#191a1c)] p-3.5 text-xs shadow-[inset_0_1px_#ffffff0d,0_12px_28px_#00000026]">
    <div role="status" className="flex items-start gap-3">
      <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-amber-200/20 bg-amber-200/10 text-amber-100">
        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-[19px]" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M8 3v4m8-4v4M3.5 9.5h17M8 21H6a2.5 2.5 0 0 1-2.5-2.5v-11A2.5 2.5 0 0 1 6 5h12a2.5 2.5 0 0 1 2.5 2.5V10" />
          <path d="M21 15a5 5 0 1 0-5.8 6M21 12v3h-3m-1 2h2m-1 0v2" />
        </svg>
      </span>
      <div className="min-w-0">
        <p className="font-semibold leading-5 text-amber-50">{needsReview ? handover ? "Time change needs attention" : "Date change needs attention" : `Confirming stock for new ${schedule}`}</p>
        {handover ? <p className="mt-0.5 leading-5 text-white/70">{handover.time} London time</p> : startDate && endDate && <p className="mt-0.5 break-words leading-5 text-white/70">{dateFormat.formatRange(startDate, endDate)}</p>}
        <p className="mt-1 leading-5 text-white/60">{needsReview ? reviewDetail : "Waiting for Rental Manager. We’ll confirm when the stock move is complete."}</p>
      </div>
    </div>
    {onCheck && <button type="button" data-testid="rental-date-stock-check" disabled={busy} onClick={onCheck} className="mt-3 min-h-11 w-full rounded-xl border border-amber-200/20 bg-amber-200/10 px-3 text-left font-semibold text-amber-100 hover:bg-amber-200/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-200 disabled:opacity-50">
      {busy ? "Checking…" : handover ? "Check saved time change" : "Check saved date change"}
    </button>}
  </section>;
}
