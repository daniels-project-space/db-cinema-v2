"use client";

import { useId, useState } from "react";
import { IconPlus } from "@/components/icons";
import { HolidayHoursNote } from "@/components/HolidayHours";

/** Animated FAQ accordion — grid-template-rows height transition. */
export function Accordion({ items }: { items: { q: string; a: string }[] }) {
  const [open, setOpen] = useState<number | null>(0);
  const accordionId = useId();

  return (
    <div className="flex flex-col gap-3">
      {items.map((f, i) => {
        const isOpen = open === i;
        return (
          <div
            key={f.q}
            className={`spot rounded-2xl transition-colors ${isOpen ? "border-accent-400/25" : ""}`}
          >
            <h2>
              <button
                type="button"
                onClick={() => setOpen(isOpen ? null : i)}
                aria-expanded={isOpen}
                aria-controls={`${accordionId}-panel-${i}`}
                className="flex min-h-11 w-full items-center justify-between gap-3 rounded-2xl px-4 py-3.5 text-left sm:gap-4 sm:px-5 sm:py-4"
              >
                <span className={`font-display font-semibold transition-colors ${isOpen ? "text-white" : "text-white/80"}`}>
                  {f.q}
                </span>
                <span
                  aria-hidden="true"
                  className={`acc-icon flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition-colors ${
                    isOpen ? "open bg-accent-500/20 text-accent-300" : "bg-white/5 text-white/40"
                  }`}
                >
                  <IconPlus className="h-3.5 w-3.5" />
                </span>
              </button>
            </h2>
            <div id={`${accordionId}-panel-${i}`} aria-hidden={!isOpen} inert={!isOpen} className={`acc-body motion-reduce:transition-none ${isOpen ? "open" : ""}`}>
              <div>
                <p className="px-4 pb-4 text-sm leading-relaxed text-white/65 sm:px-5 sm:pb-5">{f.a}</p>
                {f.q === "What are your opening hours?" && <HolidayHoursNote className="-mt-2 px-4 pb-4 sm:-mt-3 sm:px-5 sm:pb-5" />}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
