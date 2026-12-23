"use client";

import type { ReactNode } from "react";
import { AutomatedRentalMessageCard } from "./AutomatedRentalMessageCard";
import { RENTAL_CHAT_REMINDER_GRACE_MS } from "../../../shared/rentalChatReminders";

const reminderMonths = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function scheduledReminderDetails(text: string) {
  // Only reformat the scheduler's plain-text shape. Older notes and links keep the normal chat renderer.
  if (/[\r\n\x60]|https?:\/\/|\]\(|<[^>]+>/.test(text)) return null;
  const match = /^(?:(?:Scheduled (?:pickup|delivery|return)|Return|Courier collection): |Reminder: your scheduled return is at )((?:[01]\d|2[0-3]):[0-5]\d) London time\. Items: (.+?)\.(?: Date: ((?:Mon|Tue|Wed|Thu|Fri|Sat|Sun),? (\d{1,2}) ([A-Z][a-z]{2}) (\d{4}))\. (.+))?$/.exec(text);
  if (!match) return null;
  const [, time, items, date, day, month, year, instruction] = match;
  if (!date) return items.includes(". Date: ") ? null : { time, items };
  const monthNumber = reminderMonths.indexOf(month);
  const dateTime = `${year}-${String(monthNumber + 1).padStart(2, "0")}-${day.padStart(2, "0")}`;
  const dayValue = new Date(`${dateTime}T00:00:00Z`);
  if (monthNumber < 0 || !Number.isFinite(dayValue.getTime()) || dayValue.toISOString().slice(0, 10) !== dateTime) return null;
  return { time, date, dateTime, items, instruction };
}

export function RentalChatReminderCard({ kind, text, handover: recordedHandover, dueAt, sentAt, historical: changedSinceSent = false, serverNow, onReply, checklistStorageId, children }: {
  kind: unknown;
  text: string;
  handover?: unknown;
  dueAt?: number;
  sentAt?: number;
  historical?: boolean;
  serverNow?: number | null;
  onReply?: () => void;
  checklistStorageId?: string;
  children?: ReactNode;
}) {
  if (kind !== "pickup" && kind !== "return" && kind !== "halfway") return null;
  const historical = changedSinceSent || (kind !== "halfway" && typeof dueAt === "number" && Number.isSafeInteger(dueAt) &&
    typeof serverNow === "number" && Number.isFinite(serverNow) && serverNow >= dueAt + 3_600_000);
  const isDelivery = kind === "pickup" && (recordedHandover === "delivery" ||
    (recordedHandover === undefined && /^Scheduled delivery:/i.test(text)));
  const isCollection = kind === "return" && (recordedHandover === "courier collection" ||
    (recordedHandover === undefined && /^Courier collection:/i.test(text)));
  const sentLate = typeof dueAt === "number" && Number.isSafeInteger(dueAt) &&
    typeof sentAt === "number" && Number.isSafeInteger(sentAt) && sentAt > dueAt + RENTAL_CHAT_REMINDER_GRACE_MS;
  const eyebrow = kind === "halfway" ? "Mid-rental check-in" : isCollection ? "Courier collection reminder"
    : kind === "return" ? "Return reminder" : isDelivery ? "Delivery reminder" : "Pickup reminder";
  const title = kind === "halfway" ? historical ? "Earlier rental check-in" : "How is everything going?"
    : isCollection ? historical ? "Check your collection time" : "Courier collection checklist"
    : kind === "return" ? historical ? "Check your return time" : "Return checklist"
    : isDelivery ? historical ? "Check your delivery time" : "Your delivery is coming up"
    : historical ? "Check your pickup time" : "Your pickup is coming up";
  const handover = isCollection ? "collection" : isDelivery ? "delivery" : kind;
  const status = historical ? kind === "halfway" ? "Past reminder" : "Check latest details" : kind === "halfway" ? "Halfway through"
    : sentLate ? `Scheduled ${handover}` : `1 hour before ${handover}`;
  const checklist = kind === "return" && !historical ? [
    "Pack the rented items and any included accessories.",
    "Use supplied cases and padding where provided.",
    isCollection ? "Have the kit ready for the courier at the agreed collection address." : "Return to the agreed handover point.",
  ] : undefined;
  const schedule = !historical && kind !== "halfway" ? scheduledReminderDetails(text) : null;
  const message = schedule ? <>
    {schedule.instruction && <p>{schedule.instruction}</p>}
    <p data-testid="reminder-scheduled-items" className={`${schedule.instruction ? "!mt-2 " : ""}text-xs text-white/70 sm:text-sm`}><strong className="font-semibold text-white/85">Items</strong> · {schedule.items}</p>
  </> : children ?? <p>{text}</p>;

  return <AutomatedRentalMessageCard
    eyebrow={eyebrow}
    title={title}
    status={status}
    tone="neutral"
    kind="reminder"
    reminderType={kind}
    reminderSchedule={schedule ?? undefined}
    checklist={checklist}
    checklistLabel={isCollection ? "Courier collection checklist" : undefined}
    checklistInteractive={Boolean(onReply)}
    checklistStorageId={checklistStorageId}
    onReply={onReply}
  >
    {historical ? <>
      {kind !== "halfway" && <p data-testid="reminder-history-warning" className="text-xs font-medium leading-relaxed text-amber-100 sm:text-sm">Details may have changed since this reminder. Check your booking for the latest.</p>}
      <details className="mt-2 text-xs leading-relaxed text-white/65 sm:text-sm">
        <summary className="min-h-11 cursor-pointer content-center font-semibold text-amber-100/85 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">See original reminder</summary>
        <div className="mt-1 border-t border-white/10 pt-2">{message}</div>
      </details>
    </> : message}
  </AutomatedRentalMessageCard>;
}
