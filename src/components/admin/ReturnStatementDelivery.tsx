import { AuthenticatedBookingDownload } from "../account/AuthenticatedBookingDownload";
import { returnEmailDeliveryStatus } from "./returnOutcomeSummary";

export function ReturnStatementDelivery({ bookingId, token, expectedAccountId, statementReady, statementStored, status, ambiguous }: {
  bookingId: string;
  token: string;
  expectedAccountId?: string;
  statementReady: boolean;
  statementStored?: boolean;
  status?: string | null;
  ambiguous?: boolean;
}) {
  const delivery = returnEmailDeliveryStatus(statementReady ? { status: status ?? "pending", ambiguous } : null);
  const invalidStatement = statementStored && !statementReady;
  const tone = delivery?.state === "sent" ? "text-emerald-200"
    : invalidStatement || (delivery && ["failed", "ambiguous", "delivery_unknown"].includes(delivery.state)) ? "text-amber-200"
    : "text-white/65";

  return <section aria-label="Return statement delivery" data-testid="return-statement-delivery" className="my-3 flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-xl border border-white/10 bg-white/[.025] px-3 py-2 text-xs">
    <div className="min-w-0">
      <h4 className="font-semibold text-white/85">Return statement</h4>
      <p role="status" className={`mt-1 ${tone}`}>{delivery?.label ?? (invalidStatement ? "Check the saved issue date" : "Preparing return statement")}</p>
    </div>
    {statementReady && <AuthenticatedBookingDownload
      bookingId={bookingId} token={token} expectedAccountId={expectedAccountId}
      kind="return" label="Download PDF" ariaLabel="Download return statement PDF"
      className="min-h-11 rounded-lg border border-white/15 bg-white/[.04] px-3 font-medium text-accent-200 hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-200"
    />}
  </section>;
}
