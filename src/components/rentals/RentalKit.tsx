"use client";

import { SmartImage } from "@/components/SmartImage";
import { rentalClockLabel } from "../../../shared/rentalHandover";
import { rentalTitle } from "@/lib/rentalPresentation";
import { formatGbp } from "@/lib/pricing";
import { groupRentalKit, groupRentalKitPhotos, type RentalKitItem } from "@/lib/rentalKit";

/** Full image frames; quantity represents repeated items, never repeated pictures. */
export function RentalKit({ items, compact = false, prices = false, showcase = false, expanded = false, allPhotos = false, hideHeroTitle = false, schedulePending = false }: { items: RentalKitItem[]; compact?: boolean; prices?: boolean; showcase?: boolean; expanded?: boolean; allPhotos?: boolean; hideHeroTitle?: boolean; schedulePending?: boolean }) {
  const grouped = groupRentalKit(items);
  const units = grouped.reduce((n, item) => n + (item.qty ?? 1), 0);
  const photos = groupRentalKitPhotos(grouped);
  const visible = allPhotos ? photos : photos.slice(0, compact || showcase ? 1 : 3);
  return <div className="min-w-0">
    <div className={allPhotos ? "flex gap-2 overflow-x-auto pb-2" : compact ? "flex items-center gap-4" : "flex gap-2"} aria-label={allPhotos ? "Equipment in this rental" : undefined}>
      {visible.map((item, i) => <div key={i} title={rentalTitle(item.title)} className={`management-kit-image relative overflow-hidden rounded-2xl ${allPhotos ? "h-24 w-28 shrink-0" : compact ? "h-24 w-28 shrink-0" : "min-w-0 flex-1"}`}>
        <SmartImage fit="contain" src={item.heroImage} fallbackSources={item.imageSources} alt={rentalTitle(item.title)} className={compact || allPhotos ? "h-full w-full" : visible.length === 1 ? "aspect-[16/10] w-full" : "aspect-[4/5] w-full"} />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
        {(item.qty ?? 1) > 1 && <span className="absolute right-2 top-2 rounded-full bg-black/75 px-2 py-1 text-[10px] font-semibold text-white">×{item.qty}</span>}
        {!compact && !hideHeroTitle && <p title={rentalTitle(item.title)} className="absolute bottom-3 left-3 right-3 line-clamp-2 text-xs font-medium leading-5 text-white">{rentalTitle(item.title)}</p>}
      </div>)}
      {compact && !allPhotos && <div className="min-w-0"><p className="text-sm font-medium leading-6 text-white/85">{rentalTitle(grouped[0]?.title ?? "Rental kit")}</p><p className="mt-1 text-xs text-white/40">{grouped.length > 1 ? `+${grouped.length - 1} more listings` : `${units} ${units === 1 ? "unit" : "units"}`}</p></div>}
    </div>
    {showcase && photos.length > 1 && <div aria-label="More equipment in this rental" className="mt-2 grid grid-cols-3 gap-2">
      {photos.slice(1, 4).map((item, i) => <div key={i} className="min-w-0">
        <SmartImage fit="contain" src={item.heroImage} fallbackSources={item.imageSources} alt={rentalTitle(item.title)} className="aspect-[4/3] rounded-lg" />
        <p title={rentalTitle(item.title)} className="mt-1 line-clamp-2 text-[10px] leading-4 text-white/55">{rentalTitle(item.title)}{(item.qty ?? 1) > 1 ? ` ×${item.qty}` : ""}</p>
      </div>)}
    </div>}
    {schedulePending && <p className="mt-3 text-xs leading-5 text-[#e7c18a]">Selected times · booking not confirmed</p>}
    <details open={expanded || undefined} className="group mt-3">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[.035] px-3 py-2 text-xs text-white/75 transition-colors hover:border-[#e7c18a]/30 hover:bg-white/[.06] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f3d499] motion-reduce:transition-none">
        <span className="min-w-0 leading-relaxed">{units} {units === 1 ? "item" : "items"} in kit{!allPhotos && photos.length > visible.length ? ` · +${photos.length - visible.length} more` : ""}</span><span className="shrink-0 font-semibold text-[#f1d1a4] group-open:hidden">Show items <span aria-hidden="true">⌄</span></span><span className="hidden shrink-0 font-semibold text-[#f1d1a4] group-open:inline">Hide items <span aria-hidden="true">−</span></span>
      </summary>
      <ul className="mt-2 divide-y divide-white/[0.06]">
        {grouped.map((item, i) => <li key={i} className="flex items-start gap-3 py-3">
          <span className="min-w-0 flex-1 text-xs leading-5 text-white/75">{rentalTitle(item.title)}{item.start != null && item.end != null && <span className="mt-1 block text-[10px] text-white/35">{new Date(item.start).toLocaleDateString("en-GB",{timeZone:"UTC",day:"numeric",month:"short"})} – {new Date(item.end).toLocaleDateString("en-GB",{timeZone:"UTC",day:"numeric",month:"short"})}</span>}{item.start != null && item.end != null && <span className="mt-1 block text-[10px] text-white/50">Pickup {rentalClockLabel(item.pickupTime)} · Return {rentalClockLabel(item.returnTime)}</span>}</span>
          <span className="shrink-0 text-xs text-white/40">×{item.qty ?? 1}</span>
          {prices && item.lineTotal != null && <span className="shrink-0 text-xs text-white/65">{formatGbp(item.lineTotal)}</span>}
        </li>)}
      </ul>
    </details>
  </div>;
}
