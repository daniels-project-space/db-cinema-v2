import type { ReactNode } from "react";
import { SmartImage } from "@/components/SmartImage";
import { rentalTitle } from "@/lib/rentalPresentation";
import { formatGbp } from "@/lib/pricing";
import { ChatAperture } from "./ChatAperture";

export type RentalExtensionConfirmation = {
  items: { title: string; qty: number; end: number; imageSources: string[] }[];
  count: number;
  returnTime: string | null;
  cardPaidPence: number;
  creditAppliedPence: number;
};
export type RentalAdditionConfirmation = RentalExtensionConfirmation["items"][number] & {
  start: number;
  cardPaidPence: number;
  creditAppliedPence: number;
  securityChargePence: number;
};

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function RentalChangeReceiptCard({ receipt, detail }: { receipt: RentalExtensionConfirmation | RentalAdditionConfirmation; detail: ReactNode }) {
  const extension = "items" in receipt;
  const items = extension ? receipt.items : [receipt];
  const title = extension ? "Extension confirmed" : "Equipment added";
  return <section aria-label={title} data-testid={extension ? "rental-extension-confirmed" : "rental-addition-confirmed"} className="renter-chat-glass min-w-0 overflow-hidden rounded-[24px] p-4 text-white sm:p-5">
    <header className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="text-[10px] font-semibold uppercase tracking-widest text-amber-100/80">{extension ? "Rental extension" : "Rental change"}</p>
        <h4 className="mt-1 text-lg font-semibold">{title}</h4>
        {extension && <p className="mt-1 text-xs text-white/70">{receipt.returnTime ? "Return times agreed for this extension" : "Check your rental for current return details"}</p>}
      </div>
      <div aria-hidden="true" className="size-12 shrink-0"><ChatAperture small /></div>
    </header>
    <ul className="mt-4 grid gap-2" aria-label={extension ? "Extended rental items" : "Added rental item"}>
      {items.map((item, index) => <li key={index} className="flex min-w-0 items-center gap-3 rounded-xl border border-white/10 bg-white/[.04] p-2.5">
        {item.imageSources[0] && <SmartImage fit="contain" src={item.imageSources[0]} fallbackSources={item.imageSources.slice(1)} alt={`${rentalTitle(item.title)} listing photo`} className="h-12 w-16 shrink-0 rounded-lg bg-black/20" />}
        <div className="min-w-0">
          <strong className="block text-xs [overflow-wrap:anywhere]">{item.qty} × {rentalTitle(item.title)}</strong>
          <p className="mt-1 text-xs text-white/75">{extension ? `${dateFormat.format(item.end)}${receipt.returnTime ? ` · ${receipt.returnTime} London time` : ""}` : dateFormat.formatRange(receipt.start, receipt.end)}</p>
        </div>
      </li>)}
    </ul>
    {extension && receipt.count > items.length && <p className="mt-2 text-xs text-white/65">Showing {items.length} of {receipt.count} listings.</p>}
    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-emerald-100" aria-label="Payment receipt">
      {receipt.cardPaidPence > 0 && <span>Paid by card <strong>{formatGbp(receipt.cardPaidPence / 100)}</strong></span>}
      {receipt.creditAppliedPence > 0 && <span>Account credit used <strong>{formatGbp(receipt.creditAppliedPence / 100)}</strong></span>}
      {receipt.cardPaidPence === 0 && receipt.creditAppliedPence === 0 && <strong>No additional payment</strong>}
      {!extension && receipt.securityChargePence > 0 && <span>Includes refundable security <strong>{formatGbp(receipt.securityChargePence / 100)}</strong></span>}
    </div>
    <details className="mt-2 text-xs text-white/75"><summary className="min-h-11 cursor-pointer content-center font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Read full update</summary>{detail}</details>
  </section>;
}
