import { handoverReceiptTotals } from "./handoverReceipts";

export type ReminderKind = "pickup_reminder" | "return_reminder";

export function reminderItemTime(itemTime: string | null | undefined, rentalTime: string | null | undefined) {
  return (itemTime === undefined ? rentalTime : itemTime) ?? null;
}

export function reminderLines(booking: any, kind: ReminderKind, day?: string, receipts: any[] = []) {
  if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day) || !Array.isArray(booking?.lineItems)) return [];
  const field = kind === "pickup_reminder" ? "start" : "end";
  const totals=receipts.length?handoverReceiptTotals(booking.lineItems,receipts,booking):null;
  return booking.lineItems.flatMap((line: any) => {
    if(day && (!Number.isSafeInteger(line[field]) || new Date(line[field]).toISOString().slice(0, 10) !== day))return [];
    const handed=totals ? totals[line.lineInstanceId] ?? 0 : null;
    const qty=handed===null?line.qty:(kind==="pickup_reminder"?line.qty-handed:handed);
    return qty>0?[{...line,qty}]:[];
  });
}

export function reminderSchedule(booking: any, kind: ReminderKind, day?: string, receipts: any[] = []) {
  return JSON.stringify([booking.fulfilment ?? null,booking.deliveryLegs ?? null,reminderLines(booking, kind, day, receipts).map((line: any) => [String(line.lineInstanceId ?? ""),String(line.listingId ?? ""), line.title ?? "", line.qty ?? 1, line.start, line.end, reminderItemTime(line.pickupTime,booking.pickupTime), reminderItemTime(line.returnTime,booking.returnTime)]).sort((left: any, right: any) => JSON.stringify(left).localeCompare(JSON.stringify(right)))]);
}
