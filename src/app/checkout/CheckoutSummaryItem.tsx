"use client";

import type { ReactNode } from "react";
import { SmartImage } from "@/components/SmartImage";
import type { CartItem } from "@/components/cart/CartProvider";

type SummaryItem = Pick<CartItem, "title" | "heroImage" | "imageSources" | "start" | "end">;

const rentalDateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" });

function rentalDate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T12:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null;
  return date;
}

export function CheckoutSummaryItem({ item, title, price }: { item: SummaryItem; title?: ReactNode; price: ReactNode }) {
  const start = rentalDate(item.start);
  const end = rentalDate(item.end);
  const dates = start && end && start <= end ? rentalDateFormat.formatRange(start, end) : null;

  return <div data-testid="checkout-summary-item" className="flex min-w-0 items-center gap-3 rounded-xl border border-white/15 bg-white/[.025] p-3 lg:gap-2 lg:p-2">
    <SmartImage src={item.heroImage} fallbackSources={item.imageSources ?? []} alt="" className="h-16 w-20 shrink-0 rounded-lg border border-white/10 sm:h-20 sm:w-24 lg:h-[5.625rem] lg:w-[7.5rem]" fit="contain" />
    <div className="min-w-0 flex-1">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <span className="min-w-0 break-words text-sm font-semibold text-white/90">{title ?? item.title}</span>
        <span className="ml-auto min-w-0 max-w-full text-right text-sm text-white/75">{price}</span>
      </div>
      {dates && <p className="mt-1 text-xs leading-5 text-white/55">{dates}</p>}
    </div>
  </div>;
}
