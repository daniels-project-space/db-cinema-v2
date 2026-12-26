"use client";

import { useId, useMemo, useState, type KeyboardEvent, type RefObject } from "react";
import { useRouter } from "next/navigation";
import { SmartImage } from "@/components/SmartImage";
import { IconSearch } from "@/components/icons";
import { formatRate } from "@/lib/pricing";
import { displayListingTitle } from "../../shared/verifiedRentalCopy";
import { buildGearSearchIndex, searchGear, type SearchableGear } from "../../shared/gearSearch";

export type LiveSearchListing = SearchableGear & {
  heroImage: string | null;
  imageSources?: string[];
  pricing: { daily: number };
  displayOnly?: boolean | null;
};

/** /gear search box with an instant, typo-tolerant suggestion list. Typing still
 * filters the grid; the dropdown jumps straight to a listing. */
export function GearLiveSearch({ value, onChange, inputRef, listings, limit = 6 }: {
  value: string;
  onChange: (value: string) => void;
  inputRef?: RefObject<HTMLInputElement | null>;
  listings: readonly LiveSearchListing[] | undefined;
  limit?: number;
}) {
  const id = useId();
  const listId = `${id}-results`;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const index = useMemo(() => buildGearSearchIndex(listings ?? []), [listings]);
  const results = useMemo(() => (value.trim() ? searchGear(index, value, limit) : []), [index, value, limit]);
  const show = open && results.length > 0;

  function go(slug: string) {
    setOpen(false);
    setActive(-1);
    router.push(`/gear/${slug}`);
  }
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      if (show) { event.preventDefault(); setOpen(false); setActive(-1); }
      return;
    }
    if (!results.length) return;
    if (event.key === "ArrowDown") { event.preventDefault(); setOpen(true); setActive(i => (i + 1) % results.length); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setOpen(true); setActive(i => (i <= 0 ? results.length - 1 : i - 1)); }
    else if (event.key === "Enter" && show && active >= 0) { event.preventDefault(); go(results[active].item.slug); }
  }

  return (
    <div className="relative min-w-0" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false); }}>
      <IconSearch className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-white/30" />
      <input
        ref={inputRef}
        value={value}
        onChange={event => { onChange(event.target.value); setOpen(true); setActive(-1); }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        placeholder="Search gear…"
        role="combobox"
        aria-label="Search gear"
        aria-autocomplete="list"
        aria-expanded={show}
        aria-controls={listId}
        aria-activedescendant={show && active >= 0 ? `${id}-option-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        className="input h-11 w-full rounded-full !border-white/15 !bg-white/[0.04] !pl-11 shadow-inner focus:!border-accent-300/50"
      />
      <ul
        id={listId}
        role="listbox"
        aria-label="Matching gear"
        data-testid="gear-live-search"
        hidden={!show}
        className="absolute inset-x-0 top-full z-40 mt-2 max-h-[min(26rem,70vh)] overflow-y-auto rounded-2xl border border-white/10 bg-[#0b0a0b]/95 p-1.5 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)] backdrop-blur-xl"
      >
        {show && results.map(({ item, matchedIn }, i) => (
          <li
            key={item._id}
            id={`${id}-option-${i}`}
            role="option"
            aria-selected={i === active}
            data-slug={item.slug}
            onMouseDown={event => event.preventDefault()}
            onMouseEnter={() => setActive(i)}
            onClick={() => go(item.slug)}
            className={`flex cursor-pointer items-center gap-3 rounded-xl p-2 transition-colors ${i === active ? "bg-accent-300/10 text-white" : "text-white/80 hover:bg-white/[0.05]"}`}
          >
            <SmartImage src={item.heroImage} fallbackSources={item.imageSources} alt="" compactFallback
              className="gear-card-frame aspect-[4/3] w-16 shrink-0 rounded-lg" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm">{displayListingTitle(item.title)}</span>
              <span className="block truncate text-[11px] text-white/45">{item.category}{matchedIn === "contents" ? " · included in this set" : ""}</span>
            </span>
            {!item.displayOnly && Number.isFinite(item.pricing?.daily) && (
              <span className="shrink-0 text-right text-sm font-semibold text-accent-200">£{formatRate(item.pricing.daily)}<span className="text-[10px] font-normal text-white/45">/day</span></span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
