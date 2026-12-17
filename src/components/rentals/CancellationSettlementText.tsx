import { formatGbp } from "@/lib/pricing";
import { ChatAperture } from "./ChatAperture";

type SettlementAmounts = {
  refundPence: number;
  refundBreakdown?: { rentalRefundPence: number; securityRefundPence: number };
  creditPence: number | null;
  creditOffsetPence?: number;
  creditNeedsChecking?: boolean;
};

type CancellationProgress = {
  status: string;
  settlement?: SettlementAmounts & { unpaid: boolean };
  settledBooking?: SettlementAmounts & {
    refundState: "none" | "sent" | "approval" | "review" | "processing";
    holdState: "released" | "review" | "processing";
  };
};

const refundDescriptions = {
  none: "",
  sent: "refunded to your original payment method.",
  approval: "card refund awaiting approval.",
  review: "card refund needs review.",
  processing: "card refund processing.",
};

export function CancellationSettlementText({ progress }: { progress: CancellationProgress }) {
  const settlement = progress.settlement ?? progress.settledBooking;
  if (!settlement) return progress.status === "attention"
    ? "The team is reviewing your cancellation."
    : "Your cancellation is processing. We’ll confirm when it’s complete.";
  if (progress.settlement?.unpaid) return "Unpaid checkout cancelled.";
  const pending = progress.settledBooking;
  const breakdown = settlement.refundBreakdown;
  return <>
    <span className="relative flex min-w-0 items-center gap-2 font-semibold text-amber-50">
      <span className="block size-10 shrink-0" aria-hidden="true"><ChatAperture small /></span>{pending ? "Rental cancelled." : "Cancellation complete."}
    </span>
    <span className="mt-1 grid min-w-0 gap-1 leading-relaxed" data-testid="cancellation-receipt-breakdown">
      {settlement.refundPence > 0 && <span><strong className="tabular-nums">{formatGbp(settlement.refundPence / 100)}</strong> {refundDescriptions[pending?.refundState ?? "sent"]}</span>}
      {breakdown && <span className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-amber-100/80">
        <span>Rental refund <strong className="tabular-nums">{formatGbp(breakdown.rentalRefundPence / 100)}</strong></span>
        <span>Refundable security <strong className="tabular-nums">{formatGbp(breakdown.securityRefundPence / 100)}</strong></span>
      </span>}
      {!!settlement.creditPence && <span><strong className="tabular-nums">{formatGbp(settlement.creditPence / 100)}</strong> account credit issued.</span>}
      {!!settlement.creditOffsetPence && <span><strong className="tabular-nums">{formatGbp(settlement.creditOffsetPence / 100)}</strong> applied to a previous membership credit reversal.</span>}
      {(settlement.creditPence === null || settlement.creditNeedsChecking) && <span>Some account credit details need checking.</span>}
      {!settlement.refundPence && settlement.creditPence === 0 && !settlement.creditOffsetPence && <span>No refund or account credit was issued.</span>}
      {pending?.holdState === "processing" && <span>Card hold release is processing.</span>}
      {pending?.holdState === "review" && <span>Card hold release needs review.</span>}
    </span>
  </>;
}
