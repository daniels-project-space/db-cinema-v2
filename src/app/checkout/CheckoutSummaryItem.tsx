"use client";

import type { ReactNode } from "react";
import { SmartImage } from "@/components/SmartImage";
import type { CartItem } from "@/components/cart/CartProvider";

type SummaryItem = Pick<CartItem, "title" | "heroImage" | "imageSources" | "start" | "end">;

function rentalDate(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T12:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null;
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" }).format(date);
}

export function CheckoutSummaryItem({ item, title, price }: { item: SummaryItem; title?: ReactNode; price: ReactNode }) {
  const start = rentalDate(item.start);
  const end = rentalDate(item.end);
  const dates = start && end ? (item.start === item.end ? start : `${start} – ${end}`) : null;

  return <div data-testid="checkout-summary-item" className="flex min-w-0 items-center gap-3 rounded-xl border border-white/15 bg-white/[.025] p-3">
    <SmartImage src={item.heroImage} fallbackSources={item.imageSources ?? []} alt="" className="h-16 w-20 shrink-0 rounded-lg border border-white/10 sm:h-20 sm:w-24 lg:h-24 lg:w-32" fit="contain" />
    <div className="min-w-0 flex-1">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <span className="min-w-0 break-words text-sm font-semibold text-white/90">{title ?? item.title}</span>
        <span className="shrink-0 text-sm text-white/75">{price}</span>
      </div>
      {dates && <p className="mt-1 text-xs leading-5 text-white/55">{dates}</p>}
    </div>
  </div>;
}
