import { rentalPricingDays } from "./rentalDuration";

type Schedule = { title: string; start: number; end: number; pickupTime?: string; returnTime?: string };

/** Explain changed billable periods only after the new schedule has been priced. */
export function checkoutTimeDurationNotice(before: readonly Schedule[], after: readonly Schedule[]): string | null {
  const changes: string[] = [];
  after.forEach((line, index) => {
    if (!line.pickupTime || !line.returnTime) return;
    const previous = before[index];
    let days: number, oldDays: number | undefined;
    try {
      days = rentalPricingDays(line.start, line.end, line.pickupTime, line.returnTime);
      if (previous?.pickupTime && previous.returnTime)
        oldDays = rentalPricingDays(previous.start, previous.end, previous.pickupTime, previous.returnTime);
    } catch { return; }
    if (oldDays === days || (oldDays === undefined && days <= 1)) return;
    changes.push(`${line.title} · ${days} rental day${days === 1 ? "" : "s"}`);
  });
  if (!changes.length) return null;
  const shown = changes.slice(0, 3).join("; ");
  return `${shown}${changes.length > 3 ? ` and ${changes.length - 3} more` : ""}. Price updated. Each started 24 hours counts as a rental day.`;
}
