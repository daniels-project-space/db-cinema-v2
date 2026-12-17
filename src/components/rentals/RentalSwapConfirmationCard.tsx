import { SmartImage } from "@/components/SmartImage";
import { rentalTitle } from "@/lib/rentalPresentation";

export type RentalSwapConfirmation = { current: false } | {
  current: true;
  refundPending: boolean;
  count: number;
  items: { oldTitle: string; title: string; qty: number | null; removed: boolean; imageSources: string[] }[];
};

export function RentalSwapConfirmationCard({ confirmation }: { confirmation: RentalSwapConfirmation }) {
  if (!confirmation.current) return <p role="status" data-testid="past-rental-swap-confirmation" className="renter-chat-glass rounded-xl px-3 py-2.5 text-xs text-white/70">Past equipment update</p>;

  return <section aria-label="Equipment change confirmed" data-testid="rental-swap-confirmation-card" className="renter-chat-glass relative min-w-0 overflow-hidden rounded-[24px] p-4 text-white">
    <div className="flex items-center gap-3">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-emerald-100/20 bg-emerald-100/[.07] text-emerald-100"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="size-5"><path d="M4 8h13m-4-4 4 4-4 4m7 4H7m4-4-4 4 4 4"/></svg></span>
      <div className="min-w-0">
        <h4 className="text-sm font-semibold">Equipment change confirmed</h4>
        <p className="mt-1 text-xs text-white/70">{confirmation.refundPending ? "Your kit has changed. Your refund is still processing." : "Your rental now reflects these changes."}</p>
      </div>
    </div>
    <ul className="mt-3 grid gap-2" aria-label="Confirmed equipment changes">
      {confirmation.items.map((item, index) => <li key={index} className="flex min-w-0 items-center gap-3 rounded-xl border border-white/10 bg-white/[.04] p-2.5">
        {item.imageSources[0] && <SmartImage fit="contain" src={item.imageSources[0]} fallbackSources={item.imageSources.slice(1)} alt={`${rentalTitle(item.title)} listing photo`} className="h-14 w-[70px] shrink-0 rounded-lg bg-black/20" />}
        <div className="min-w-0">
          <strong className="block break-words text-xs text-white/90">{item.qty !== null && `${item.qty} × `}{rentalTitle(item.title)}</strong>
          <p className="mt-1 break-words text-xs leading-snug text-white/70">{item.removed ? "Removed from this rental" : `Replaces ${rentalTitle(item.oldTitle)}`}</p>
        </div>
      </li>)}
    </ul>
    {confirmation.count > confirmation.items.length && <p className="mt-2 text-xs text-white/65">Showing {confirmation.items.length} of {confirmation.count} equipment changes.</p>}
  </section>;
}
