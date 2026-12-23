"use client";

import type { ReactNode } from "react";
import { SmartImage } from "@/components/SmartImage";
import type { CartItem } from "@/components/cart/CartProvider";
import { validBasketClocks } from "../../../shared/checkoutTimeSelection";

type SummaryItem = Pick<CartItem, "title" | "heroImage" | "imageSources" | "start" | "end" | "pickupTime" | "returnTime">;

const rentalDateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" });

function rentalDate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T12:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null;
  return date;
}

export function checkoutSummaryDateRange(startValue: string, endValue: string): string | null {
  const start = rentalDate(startValue);
  const end = rentalDate(endValue);
  return start && end && start <= end ? rentalDateFormat.formatRange(start, end) : null;
}

export function CheckoutSummaryItem({ item, title, price, dailyRate, sharedDates = false }: { item: SummaryItem; title?: ReactNode; price: ReactNode; dailyRate?: string; sharedDates?: boolean }) {
  const start = rentalDate(item.start);
  const end = rentalDate(item.end);
  const dates = start && end && start <= end ? rentalDateFormat.formatRange(start, end) : null;
  const clocks = validBasketClocks(item);

  return <div data-testid="checkout-summary-item" className="flex min-w-0 items-center gap-3 rounded-xl border border-white/15 bg-white/[.025] p-3 lg:gap-2 lg:p-2">
    <SmartImage src={item.heroImage} fallbackSources={item.imageSources ?? []} alt="" className="h-14 w-16 shrink-0 rounded-lg border border-white/10 min-[400px]:h-16 min-[400px]:w-20 sm:h-20 sm:w-24 lg:h-[5.625rem] lg:w-[7.5rem]" fit="contain" />
    <div className="min-w-0 flex-1">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <span className="min-w-0 break-words text-sm font-semibold text-white/90">{title ?? item.title}</span>
        <span className="ml-auto min-w-0 max-w-full text-right text-sm text-white/75">{price}</span>
      </div>
      {dailyRate && <p data-testid="checkout-summary-daily-rate" className="mt-1 text-xs leading-5 text-[#e9c39b]">Base {dailyRate} / day</p>}
      {dates && !sharedDates && <p className="mt-1 text-xs leading-5 text-white/65">{dates}</p>}
      {dates && clocks.pickupTime && clocks.returnTime && <p data-testid="checkout-summary-times" className="flex flex-wrap gap-x-1 text-xs leading-5 text-white/65"><span className="whitespace-nowrap">{clocks.pickupTime} → {clocks.returnTime}</span>{" "}<span className="whitespace-nowrap">· London time</span></p>}
    </div>
  </div>;
}
