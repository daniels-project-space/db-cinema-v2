"use client";

import { isValidElement, useEffect, useRef, type ReactNode } from "react";
import { SmartImage } from "@/components/SmartImage";
import { ChatAperture } from "./ChatAperture";
import reminderStyles from "./AutomatedRentalReminder.module.css";

type MessageTone = "success" | "attention" | "neutral";

export function BookingConfirmationMessageCard({ stage, historical, renter = true, items, itemCount, invoiceAction, children }: {
  stage: "confirmed" | "active";
  historical?: boolean;
  renter?: boolean;
  items?: { title: string; qty: number | null; heroImage?: string | null; imageSources?: string[] }[];
  itemCount?: number;
  invoiceAction?: ReactNode;
  children: ReactNode;
}) {
  if (historical) return <section data-testid="confirmation-history-card" aria-label="Past booking update" className="mt-1 rounded-2xl border border-white/10 bg-white/[.04] p-4 text-xs leading-relaxed text-white/65">
    <p className="font-semibold text-white/85">Past booking update</p>
    <p className="mt-1">Your rental status may have changed. Check your current booking for the latest details.</p>
    {invoiceAction && <div className="mt-2">{invoiceAction}</div>}
    <details className="mt-2"><summary className="cursor-pointer text-white/75">Read previous update</summary><div className="mt-2">{children}</div></details>
  </section>;
  const active = stage === "active";
  return <AutomatedRentalMessageCard eyebrow={renter && !active ? "Booking confirmed" : "Rental update"}
    title={active ? "Your rental is on hire" : renter ? "Booking confirmed" : "Your booking is confirmed"}
    status={active ? "On hire" : "Confirmed"} tone="success" kind="confirmation" items={items} itemCount={itemCount} footer={invoiceAction}>
    {children}
  </AutomatedRentalMessageCard>;
}

function normalizedCopy(value: string) {
  return value
    .replace(/[*_`~]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .toLocaleLowerCase("en-GB");
}

function containsOnlyCardLabel(children: ReactNode, labels: string[]) {
  let text: string | null = typeof children === "string" ? children : null;
  if (isValidElement(children) && typeof (children.props as { text?: unknown }).text === "string") {
    text = (children.props as { text: string }).text;
  }
  if (text === null) return false;
  const copy = normalizedCopy(text);
  return copy.length > 0 && labels.some((label) => copy === normalizedCopy(label));
}

const toneClasses: Record<MessageTone, { card: string; icon: string; badge: string; dot: string }> = {
  success: {
    card: "border-white/20 bg-[radial-gradient(ellipse_at_bottom_right,rgba(202,153,94,.18),transparent_48%),linear-gradient(145deg,#292a2d,#17181b_58%,#1b1a1a)]",
    icon: "border-emerald-200/20 bg-emerald-200/[.08] text-emerald-100",
    badge: "border-emerald-200/20 bg-emerald-200/[.07] text-emerald-100/90",
    dot: "bg-emerald-300",
  },
  attention: {
    card: "border-white/20 bg-[radial-gradient(ellipse_at_bottom_right,rgba(202,153,94,.18),transparent_48%),linear-gradient(145deg,#292a2d,#17181b_58%,#1b1a1a)]",
    icon: "border-amber-200/20 bg-amber-200/[.08] text-amber-100",
    badge: "border-amber-200/20 bg-amber-200/[.07] text-amber-100/90",
    dot: "bg-amber-300",
  },
  neutral: {
    card: "border-white/20 bg-[radial-gradient(ellipse_at_bottom_right,rgba(202,153,94,.18),transparent_48%),linear-gradient(145deg,#292a2d,#17181b_58%,#1b1a1a)]",
    icon: "border-sky-200/20 bg-sky-200/[.08] text-sky-100",
    badge: "border-sky-200/20 bg-sky-200/[.07] text-sky-100/90",
    dot: "bg-sky-300",
  },
};

function MessageGlyph({ kind }: { kind: "confirmation" | "decision" | "refund" | "reschedule" | "reminder" | "returnChecklist" }) {
  return kind === "returnChecklist"
    ? <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="5" y="4.5" width="14" height="17" rx="2.5"/><path d="M9 3v3M15 3v3M8 11h2M13 11h3M8 15h2M13 15h3M8 19h2M13 19h3"/></svg>
    : kind === "reminder"
    ? <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2M8 2.75h8"/></svg>
    : kind === "reschedule"
    ? <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="5.5" width="18" height="15.5" rx="2.5"/><path d="M7 3v5M17 3v5M3 10h18M9 15h3v3"/><path d="M12 15 9 18"/></svg>
    : kind === "refund"
    ? <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="6" width="18" height="12" rx="2.5"/><path d="M3 10h18M7 14h2M15.5 17.5l-2-2 2-2M13.5 15.5H19"/></svg>
    : kind === "confirmation"
    ? <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m8 12 2.5 2.5L16.5 9"/></svg>
    : <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 3.75h7l4 4v12.5H7a2 2 0 0 1-2-2v-12a2.5 2.5 0 0 1 2-2.5Z"/><path d="M14 4v4h4M9 12h6M9 16h4"/></svg>;
}

function BrandedMessageMark({ kind, className = "", pulse = false, large = false }: { kind: "confirmation" | "decision" | "refund" | "reschedule" | "reminder" | "returnChecklist"; className?: string; pulse?: boolean; large?: boolean }) {
  return <span data-testid="automated-message-aperture" aria-hidden="true" className={`relative grid ${large ? "h-14 w-14 rounded-[18px]" : "h-12 w-12 rounded-2xl"} shrink-0 place-items-center border border-white/10 bg-white/[.035] text-[#f0c888] shadow-[inset_0_1px_rgba(255,255,255,.09),0_8px_20px_rgba(0,0,0,.2)] ${className}`}>
    <ChatAperture compact={large} small={!large} />
    <span className={`absolute ${large ? "bottom-1 right-1 h-6 w-6" : "bottom-0 right-0 h-5 w-5"} grid place-items-center rounded-full border border-[#efd09b]/35 bg-[#211b16]/95 text-[#ffdb9d] shadow-[0_0_10px_rgba(255,205,119,.18)]`}><MessageGlyph kind={kind}/></span>
    {pulse && <span className="absolute right-2 top-1 h-1.5 w-1.5 rounded-full bg-[#ffdb9d] shadow-[0_0_9px_2px_rgba(255,200,112,.5)] motion-safe:animate-pulse"/>}
  </span>;
}

function ChecklistGlyph({ interactive }: { interactive: boolean }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5 shrink-0 rounded-[5px] text-[#f4d396] transition-colors peer-checked:bg-[#f4d396]/15 peer-checked:[&>path]:opacity-100 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-amber-100" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3.5" y="3.5" width="17" height="17" rx="4" />
    <path d="m8 12 2.7 2.7L16 9.5" className={interactive ? "opacity-0 transition-opacity" : undefined} />
  </svg>;
}

function ReminderChecklistItem({ item, storageKey, rowClasses }: { item: string; storageKey?: string; rowClasses: string }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!input.current || !storageKey) return;
    try { input.current.checked = window.sessionStorage.getItem(storageKey) === "1"; } catch { /* Storage may be unavailable. */ }
  }, [storageKey]);
  return <label className={`${rowClasses} cursor-pointer transition-colors hover:bg-white/[.045] has-[:checked]:bg-[#e6c28c]/[.07]`}>
    <input ref={input} type="checkbox" className="peer sr-only" onChange={event => {
      if (!storageKey) return;
      try { window.sessionStorage.setItem(storageKey, event.currentTarget.checked ? "1" : "0"); } catch { /* Keep the current interaction usable. */ }
    }} />
    <ChecklistGlyph interactive />
    <span className="min-w-0 [overflow-wrap:anywhere]">{item}</span>
  </label>;
}

function ReminderArtwork() {
  return <div data-testid="reminder-artwork" className={reminderStyles.artwork}>
    <div className={reminderStyles.lens}><ChatAperture compact /></div>
    <span>Gaffer</span>
  </div>;
}

function ReminderStageGlyph({ type }: { type?: "pickup" | "return" | "halfway" }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {type === "halfway" ? <path d="M2 12.5h5l2.4-7.5 4.2 14 2.4-6.5H22" />
      : type === "return" ? <><rect x="3.5" y="5.5" width="17" height="15" rx="3"/><path d="M8 3v5m8-5v5M3.5 10h17m-12 5 2.4 2.4 4.1-4.1"/></>
      : <><circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/></>}
  </svg>;
}

export function AutomatedRentalMessageCard({
  eyebrow,
  title,
  status,
  tone,
  kind,
  detailKind,
  reminderType,
  reminderSchedule,
  checklist,
  checklistLabel = "Return checklist",
  checklistInteractive = false,
  checklistStorageId,
  items,
  itemCount,
  onReply,
  footer,
  children,
}: {
  eyebrow: string;
  title: string;
  status: string;
  tone: MessageTone;
  kind: "confirmation" | "decision" | "reminder";
  detailKind?: "refund" | "reschedule";
  reminderType?: "pickup" | "return" | "halfway";
  reminderSchedule?: { time: string; date?: string; dateTime?: string };
  checklist?: string[];
  checklistLabel?: string;
  checklistInteractive?: boolean;
  checklistStorageId?: string;
  items?: { title: string; qty: number | null; heroImage?: string | null; imageSources?: string[] }[];
  itemCount?: number;
  onReply?: () => void;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const classes = toneClasses[tone];
  const visibleItems = items ?? [];
  const singleItem = visibleItems.length === 1;
  const showDetails = !containsOnlyCardLabel(children, [title, status]);
  const refundUpdate = kind === "decision" && detailKind === "refund";
  const reminderText = typeof children === "string" ? children : isValidElement(children) ? (children.props as { text?: unknown; children?: unknown }) : null;
  const plainReminderText = typeof reminderText === "string" ? reminderText : reminderText?.text ?? reminderText?.children;
  const scheduledTime = reminderSchedule?.time ?? (status === "Check latest details" || typeof plainReminderText !== "string"
    ? undefined
    : /^(?:Scheduled (?:pickup|delivery|return)|Return|Courier collection): ((?:[01]\d|2[0-3]):[0-5]\d) London time\./i.exec(plainReminderText)?.[1]);
  const showTiming = Boolean(scheduledTime) || !(reminderType === "pickup" && status.toLocaleLowerCase("en-GB").startsWith("1 hour before"));
  const isReturnChecklist = reminderType === "return" && !!checklist?.length;
  const confirmation = kind === "confirmation";
  if (kind === "reminder") return <section data-testid="automated-rental-message-card" data-message-kind={kind} data-reminder-type={reminderType} aria-label={`${eyebrow}: ${title}`} className={reminderStyles.card}>
      <div className={reminderStyles.layout}>
        <ReminderArtwork />
        <header className={reminderStyles.header}>
          <p data-testid="reminder-eyebrow" className={reminderStyles.eyebrow}>{eyebrow}</p>
          <h4 className={reminderStyles.title}>{title}</h4>
          {reminderType !== "halfway" && status.toLocaleLowerCase("en-GB").startsWith("1 hour before") &&
            <span className={reminderStyles.timeBadge}>In 1 hour</span>}
        </header>
        <div className={reminderStyles.details}>
          <span className={reminderStyles.stageGlyph}><ReminderStageGlyph type={reminderType} /></span>
          <div className={reminderStyles.detailsBody}>
            {showTiming && reminderType !== "halfway" && <div data-testid="reminder-timing" className={reminderStyles.timing}>
              <span>{scheduledTime ? <><time dateTime={scheduledTime} className="tabular-nums">{scheduledTime}</time> London time</> : status}</span>
            </div>}
            {reminderSchedule?.date && <time className={reminderStyles.date} data-testid="reminder-scheduled-date" dateTime={reminderSchedule.dateTime}>{reminderSchedule.date}</time>}
            <div data-testid="reminder-message-copy" className={reminderStyles.message}>{children}</div>
          </div>
        </div>
        {isReturnChecklist && <ul key={typeof plainReminderText === "string" ? plainReminderText : checklistLabel} aria-label={checklistLabel} data-testid="rental-return-checklist" className={reminderStyles.checklist}>
          {checklist.map((item, index) => {
            const rowClasses = "flex min-h-11 min-w-0 items-center gap-3 rounded-xl px-3 py-2.5 text-sm leading-snug text-white/90 sm:gap-4 sm:px-4 sm:py-3 sm:text-base";
            return <li key={item} data-testid="rental-return-checklist-item">
              {checklistInteractive
                ? <ReminderChecklistItem key={`${checklistStorageId ?? ""}:${item}`} item={item} rowClasses={rowClasses}
                    storageKey={checklistStorageId ? `dbc:return-checklist:${checklistStorageId}:${index}` : undefined} />
                : <div className={rowClasses}><ChecklistGlyph interactive={false} /><span className="min-w-0 [overflow-wrap:anywhere]">{item}</span></div>}
            </li>;
          })}
        </ul>}
        {onReply && <div className={reminderStyles.actions}><button type="button" onClick={onReply} data-testid="reminder-reply-button" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#e9c493]/30 bg-gradient-to-r from-[#e3bb84]/[.14] to-[#e3bb84]/[.05] px-4 text-xs font-semibold text-[#f8dfbb] shadow-[inset_0_1px_rgba(255,255,255,.06)] transition hover:from-[#e3bb84]/[.2] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100"><svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H8l-4 2v-4.5A7.5 7.5 0 1 1 20 11.5Z"/><path d="M8.5 11.5h7"/></svg>Reply in chat</button></div>}
      </div>
  </section>;
  return <section data-testid="automated-rental-message-card" data-message-kind={kind} aria-label={eyebrow === title ? title : `${eyebrow}: ${title}`} className={`relative mt-1 w-full max-w-[min(100%,60rem)] overflow-hidden rounded-[20px] border p-3 text-white shadow-[inset_0_1px_0_rgba(255,255,255,.13),0_16px_34px_rgba(0,0,0,.25)] backdrop-blur-2xl sm:rounded-[24px] sm:p-5 ${confirmation ? "border-[#e6c28c]/70 bg-[radial-gradient(ellipse_at_30%_0%,rgba(255,225,182,.15),transparent_52%),radial-gradient(ellipse_at_80%_100%,rgba(202,153,94,.16),transparent_50%),linear-gradient(145deg,#2c2d30,#19191c_58%,#211d19)] !shadow-[inset_0_1px_4px_rgba(255,233,200,.25),0_0_18px_rgba(214,157,86,.12),0_16px_34px_rgba(0,0,0,.25)]" : classes.card}`}>
    {confirmation && <span aria-hidden="true" className="pointer-events-none absolute inset-x-7 bottom-0 h-px bg-gradient-to-r from-transparent via-[#e6bd85]/75 to-transparent shadow-[0_0_10px_#e6bd85]" />}
    <header className={refundUpdate ? "flex min-w-0 flex-col items-center gap-1 text-center" : kind === "confirmation" ? "min-w-0" : "grid min-w-0 grid-cols-[minmax(0,1fr)_48px] items-center gap-3"}>
      {refundUpdate && <BrandedMessageMark kind={detailKind ?? kind} className={classes.icon} pulse large/>}
      <div className={`min-w-0 ${refundUpdate ? "w-full" : ""}`}>
        {!refundUpdate && <p aria-hidden={eyebrow === title || undefined} className={`break-words text-[10px] font-semibold uppercase leading-normal ${confirmation ? "tracking-[.2em] text-[#f5d5a4] sm:text-xs" : "tracking-[.15em] text-white/60"}`}>{eyebrow}</p>}
        <h4 className={`mt-1 break-words font-semibold leading-snug tracking-tight text-white [overflow-wrap:anywhere] ${confirmation ? "text-[1.375rem] sm:text-[1.75rem]" : refundUpdate ? "text-lg sm:text-xl" : "text-base sm:text-lg"}`}>{title}</h4>
        {kind !== "confirmation" && <span className={`mt-2 inline-flex max-w-full min-h-6 w-fit items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-medium leading-tight ${classes.badge}`}>
          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${classes.dot}`} aria-hidden="true"/><span className="min-w-0 break-words">{status}</span>
        </span>}
      </div>
      {kind === "decision" && !refundUpdate && <BrandedMessageMark kind={detailKind ?? kind} className={classes.icon}/>}
    </header>
    {confirmation && showDetails && <div data-testid="automated-rental-message-detail" className="mt-2 min-w-0 text-sm leading-relaxed text-white/85 [overflow-wrap:anywhere] sm:mt-3 sm:text-base [&_p]:my-0 [&_div]:min-w-0">{children}</div>}
    {visibleItems.length > 0 && <div className="mt-3 border-t border-white/[.08] pt-3 @container/confirmation-items">
      <div className={`grid grid-cols-1 gap-2 ${singleItem ? "" : confirmation ? "@min-[14rem]/confirmation-items:grid-cols-2" : "sm:grid-cols-2"}`}>
        {visibleItems.map((item, index) => {
          const hasPhoto = Boolean(item.heroImage?.trim() || item.imageSources?.some(source => source.trim()));
          const photoTile = confirmation && !singleItem && hasPhoto;
          return <article key={`${item.title}-${index}`} className={`flex w-full min-w-0 flex-col gap-2 overflow-hidden rounded-xl border shadow-[inset_0_1px_rgba(255,255,255,.07)] ${hasPhoto ? "" : "col-span-full"} ${confirmation ? "border-[#e6c28c]/35 bg-[#171719] p-1.5 @min-[25rem]/confirmation-items:p-2.5" : "border-white/[.14] bg-gradient-to-br from-white/[.065] to-[#e6c28c]/[.055] p-2 sm:p-2.5"}`}>
            {hasPhoto && <SmartImage fit="contain" src={item.heroImage ?? item.imageSources?.[0]} fallbackSources={item.imageSources} alt={`${item.title} listing photo`} className={`w-full shrink-0 rounded-lg bg-black/20 ${photoTile ? "h-auto aspect-[4/3]" : "h-32 sm:h-40"}`} />}
            <div className={`flex min-w-0 flex-1 justify-between px-1 ${hasPhoto ? "items-start" : "items-center py-0.5"} ${photoTile ? "flex-wrap gap-x-1.5 gap-y-1" : "gap-2"}`}>
              <p className={`min-w-0 break-words font-semibold leading-snug text-white/90 [overflow-wrap:anywhere] ${photoTile ? "text-xs @min-[25rem]/confirmation-items:text-base" : "text-sm sm:text-base"}`}>{item.title}</p>
              <span className={`shrink-0 rounded-full border border-[#e6c28c]/25 bg-[#e6c28c]/[.08] font-medium text-[#f4d396] ${photoTile ? "px-1.5 py-0.5 text-[10px] @min-[25rem]/confirmation-items:px-2.5 @min-[25rem]/confirmation-items:text-xs" : "px-2.5 py-1 text-xs"}`}>{Number.isSafeInteger(item.qty) && item.qty! > 0 && item.qty! <= 100 ? `×${item.qty}` : "Qty unavailable"}</span>
            </div>
          </article>;
        })}
        {typeof itemCount === "number" && itemCount > (items?.length ?? 0) && <p className="col-span-full text-xs text-white/55">+{itemCount - (items?.length ?? 0)} more listing{itemCount - (items?.length ?? 0) === 1 ? "" : "s"}</p>}
      </div>
    </div>}
    {!confirmation && showDetails && <div data-testid="automated-rental-message-detail" className={detailKind ? "mt-3 min-w-0 rounded-xl border border-white/[.12] bg-gradient-to-br from-white/[.045] to-[#b9854e]/[.035] px-3 py-2.5 text-[13px] leading-relaxed text-white/85 shadow-[inset_0_1px_rgba(255,255,255,.06)] [overflow-wrap:anywhere] [&_p]:my-0 [&_div]:min-w-0 [&_a]:mt-3 [&_a]:flex [&_a]:w-fit [&_a]:max-w-full" : "mt-3 min-w-0 border-t border-white/[.08] pt-3 text-[13px] leading-relaxed text-white/80 [overflow-wrap:anywhere] [&_p]:my-0 [&_div]:min-w-0"}>{children}</div>}
    {footer && <footer className="mt-3 min-w-0 border-t border-white/[.08] pt-2">{footer}</footer>}
  </section>;
}

export function ReturnCareGuidanceCard({ onReply }: { onReply?: () => void }) {
  return <section data-testid="return-care-guidance-card" aria-label="Return care guidance" className="@container/care relative isolate mt-1 w-full max-w-[min(100%,52rem)] overflow-hidden rounded-[22px] border border-[#dfcbb1]/30 bg-[radial-gradient(ellipse_at_100%_100%,rgba(186,133,76,.17),transparent_52%),linear-gradient(145deg,rgba(44,45,49,.97),rgba(22,23,26,.98)_54%,rgba(28,27,27,.98))] p-3 text-white shadow-[inset_0_1px_0_rgba(255,255,255,.12),0_12px_30px_rgba(0,0,0,.22)] backdrop-blur-2xl @min-[28rem]/care:p-5">
    <header className="grid min-w-0 grid-cols-[44px_minmax(0,1fr)] items-center gap-3 @min-[28rem]/care:grid-cols-[56px_minmax(0,1fr)] @min-[28rem]/care:gap-4">
      <span className="relative grid size-11 shrink-0 place-items-center overflow-hidden rounded-2xl border border-[#dbb179]/30 bg-[#dbb179]/[.07] shadow-[inset_0_1px_rgba(255,255,255,.13),0_0_18px_#ddaa6820] @min-[28rem]/care:size-14"><ChatAperture small /></span>
      <div className="min-w-0">
        <p className="mb-1 text-[10px] font-semibold uppercase tracking-[.19em] text-[#edc58b]">Return care</p>
        <h4 className="min-w-0 break-words text-lg font-semibold leading-tight tracking-tight text-white @min-[28rem]/care:text-2xl">No routine cleaning needed</h4>
      </div>
    </header>
    <div className="mt-3 grid gap-2 @min-[36rem]/care:grid-cols-2">
      <p className="flex min-w-0 items-start gap-2.5 rounded-xl border border-white/[.12] bg-white/[.035] p-3 text-[13px] leading-relaxed text-white/90">
        <svg aria-hidden="true" viewBox="0 0 24 24" className="mt-0.5 size-5 shrink-0 text-[#ffd596]" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M4 8.5h16v11H4zM8 8.5V6h8v2.5M4 13h16M10 12v2h4v-2"/></svg>
        <span><strong className="block text-[#f4d5a5]">Packing</strong>Pack each item securely in its supplied case.</span>
      </p>
      <p className="flex min-w-0 items-start gap-2.5 rounded-xl border border-white/[.12] bg-white/[.035] p-3 text-[13px] leading-relaxed text-white/80">
        <svg aria-hidden="true" viewBox="0 0 24 24" className="mt-0.5 size-5 shrink-0 text-[#ffd596]" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3.5 19 6v5c0 4.4-2.8 7.6-7 9.5C7.8 18.6 5 15.4 5 11V6zM9 12l2 2 4-4"/></svg>
        <span><strong className="block text-[#f4d5a5]">Damage claims</strong>Routine dirt and minor removable marks are excluded from damage claims under your rental terms.</span>
      </p>
    </div>
    {onReply && <footer className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3">
      <span className="text-xs text-white/70">Something missing or damaged?</span>
      <button type="button" data-testid="return-care-team-reply" onClick={onReply} className="ml-auto flex min-h-11 max-w-full items-center gap-2.5 rounded-xl border border-[#e4bf87]/45 bg-gradient-to-r from-[#efc785]/[.2] to-[#efc785]/[.07] px-3 text-left text-sm font-semibold text-[#ffe0ac] shadow-[inset_0_1px_rgba(255,255,255,.1)] transition-colors hover:border-[#e4bf87]/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 motion-reduce:transition-none">
      <svg aria-hidden="true" viewBox="0 0 24 24" className="size-[18px] shrink-0" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H8l-4 2v-4.5A7.5 7.5 0 1 1 20 11.5Z"/><path d="M8.5 11.5h7"/></svg>
      <span className="min-w-0 flex-1">Talk to the team</span>
      <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="m6 3.5 4.5 4.5L6 12.5"/></svg>
      </button>
    </footer>}
  </section>;
}
