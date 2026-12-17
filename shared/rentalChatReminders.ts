import { bookingStockLines, londonRentalInstant } from "./rentalWindow";
import { returnHandoverDescription } from "./rentalHandover";

export type RentalChatReminderKind = "pickup" | "halfway" | "return";
type TimedReminderKind = Exclude<RentalChatReminderKind, "halfway">;
type ReminderHandover = "pickup" | "delivery" | "return" | "courier collection";

export function rentalReminderHandover(kind: TimedReminderKind, booking: { fulfilment?: unknown; deliveryLegs?: unknown }): ReminderHandover {
  if (kind === "pickup") return booking.fulfilment === "delivery" ? "delivery" : "pickup";
  return returnHandoverDescription(booking.fulfilment, booking.deliveryLegs);
}

export function timedReminderMatchesHandover(
  kind: TimedReminderKind,
  message: { meta?: { reminderHandover?: unknown }; text?: unknown },
  booking: { fulfilment?: unknown; deliveryLegs?: unknown },
): boolean {
  const expected = rentalReminderHandover(kind, booking);
  if (message.meta?.reminderHandover !== undefined) return message.meta.reminderHandover === expected;
  // Older reminders only recorded the handover in their original system text.
  const prefix = kind === "pickup" ? `scheduled ${expected}:` : `${expected}:`;
  return typeof message.text === "string" && message.text.toLowerCase().startsWith(prefix);
}
export const RENTAL_CHAT_REMINDER_GRACE_MS = 5 * 60000;
export async function rentalChatReminderKey(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,"0")).join("");
}
export type RentalChatReminder = { kind: RentalChatReminderKind; dueAt: number; eventAt: number; lines: string[]; lineInstances: Array<{line: string; lineInstanceId?: string}>; key: string };

export function unsentReminderLines(kind: "pickup" | "return", lines: string[], sentLines: string[]): string[] {
  const identity = (line: unknown) => {
    try {
      const parsed = JSON.parse(String(line));
      if (!Array.isArray(parsed) || typeof parsed[0] !== "string" || !parsed[0] || !Number.isSafeInteger(parsed[2]) || parsed[2] <= 0 || !Number.isSafeInteger(parsed[kind === "pickup" ? 3 : 4])) return null;
      return { parsed, key: JSON.stringify([parsed[0], parsed[kind === "pickup" ? 3 : 4]]) };
    } catch { return null; }
  };
  const sent = new Map<string, number>();
  for (const line of sentLines) {
    const item = identity(line);
    if (item) sent.set(item.key, (sent.get(item.key) ?? 0) + item.parsed[2]);
  }
  return lines.flatMap(line => {
    const item = identity(line);
    if (!item) return [line];
    const covered = Math.min(item.parsed[2], sent.get(item.key) ?? 0);
    sent.set(item.key, (sent.get(item.key) ?? 0) - covered);
    const remaining = item.parsed[2] - covered;
    return remaining > 0 ? [JSON.stringify([item.parsed[0], item.parsed[1], remaining, item.parsed[3], item.parsed[4]])] : [];
  });
}

export function rentalChatReminderPlan(booking: any): RentalChatReminder[] {
  if (!Array.isArray(booking?.lineItems) || !booking.lineItems.length) return [];
  const groups = new Map<string, RentalChatReminder>();
  const windows: Array<{ pickup: number; returned: number; line: string }> = [];
  const add = (kind: RentalChatReminderKind, dueAt: number, eventAt: number, line: string, lineInstanceId?: string) => {
    const groupKey = `${kind}:${dueAt}:${eventAt}`;
    const group = groups.get(groupKey) ?? {kind, dueAt, eventAt, lines: [], lineInstances: [], key: ""};
    group.lines.push(line);
    group.lineInstances.push({line,lineInstanceId});
    groups.set(groupKey, group);
  };
  for (const item of bookingStockLines<any>(booking)) {
    const qty = item.qty ?? 1;
    if (typeof item.listingId !== "string" || !item.listingId || !Number.isSafeInteger(qty) || qty < 1) continue;
    if (!item.pickupTime || !Number.isSafeInteger(item.start)) continue;
    let pickup: number;
    try { pickup = londonRentalInstant(item.start,item.pickupTime); }
    catch { continue; }
    let returned: number | null = null;
    if (item.returnTime && Number.isSafeInteger(item.end)) {
      try { returned = londonRentalInstant(item.end,item.returnTime); }
      catch { /* An unresolved return does not change the pickup time. */ }
    }
    if (returned !== null && returned <= pickup) continue;
    const line = JSON.stringify([item.listingId,String(item.title ?? ""),qty,pickup,returned]);
    add("pickup",pickup-3600000,pickup,line,item.lineInstanceId);
    if (returned !== null) {
      windows.push({pickup,returned,line});
      add("return",returned-3600000,returned,line,item.lineInstanceId);
    }
  }
  if (windows.length === booking.lineItems.length) {
    const start=Math.min(...windows.map(window=>window.pickup)),end=Math.max(...windows.map(window=>window.returned));
    const halfway=start+Math.floor((end-start)/2);
    for(const window of windows)add("halfway",halfway,halfway,window.line);
  }
  return [...groups.values()].map(group => ({...group,lines:group.lines.sort(),key:JSON.stringify([group.kind,group.dueAt,group.eventAt,group.lines.sort()])})).sort((left,right)=>left.dueAt-right.dueAt);
}
