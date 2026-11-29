import type { ReactNode } from "react";
import { SmartImage } from "@/components/SmartImage";

type MessageTone = "success" | "attention" | "neutral";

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

function MessageGlyph({ kind }: { kind: "confirmation" | "decision" | "refund" | "reschedule" | "reminder" }) {
  return kind === "reminder"
    ? <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2M8 2.75h8"/></svg>
    : kind === "reschedule"
    ? <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="5.5" width="18" height="15.5" rx="2.5"/><path d="M7 3v5M17 3v5M3 10h18M9 15h3v3"/><path d="M12 15 9 18"/></svg>
    : kind === "refund"
    ? <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="6" width="18" height="12" rx="2.5"/><path d="M3 10h18M7 14h2M15.5 17.5l-2-2 2-2M13.5 15.5H19"/></svg>
    : kind === "confirmation"
    ? <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m8 12 2.5 2.5L16.5 9"/></svg>
    : <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 3.75h7l4 4v12.5H7a2 2 0 0 1-2-2v-12a2.5 2.5 0 0 1 2-2.5Z"/><path d="M14 4v4h4M9 12h6M9 16h4"/></svg>;
}

export function AutomatedRentalMessageCard({
  eyebrow,
  title,
  status,
  tone,
  kind,
  detailKind,
  items,
  itemCount,
  onReply,
  children,
}: {
  eyebrow: string;
  title: string;
  status: string;
  tone: MessageTone;
  kind: "confirmation" | "decision" | "reminder";
  detailKind?: "refund" | "reschedule";
  items?: { title: string; qty: number | null; heroImage?: string | null; imageSources?: string[] }[];
  itemCount?: number;
  onReply?: () => void;
  children: ReactNode;
}) {
  const classes = toneClasses[tone];
  const visibleItems = items ?? [];
  const singleItem = visibleItems.length === 1;
  if (kind === "reminder") return <section data-testid="automated-rental-message-card" data-message-kind={kind} aria-label={`${eyebrow}: ${title}`} className="relative mt-1 w-full max-w-[min(100%,36rem)] overflow-hidden rounded-[24px] border border-white/20 bg-[radial-gradient(ellipse_at_100%_100%,rgba(186,133,76,.20),transparent_48%),linear-gradient(145deg,#292a2d,#17181b_55%,#1b1a1a)] p-4 text-white shadow-[inset_0_1px_0_rgba(255,255,255,.12),0_16px_40px_rgba(0,0,0,.25)] backdrop-blur-2xl sm:p-6">
    <header className="flex items-center gap-3">
      <span className="relative grid h-12 w-12 shrink-0 place-items-center rounded-2xl border border-[#e5bf88]/30 bg-[#dba96d]/[.09] text-[#f0c888] shadow-[0_0_22px_rgba(221,166,100,.1)]"><MessageGlyph kind="reminder"/><span aria-hidden="true" className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-[#ffdb9d] shadow-[0_0_9px_2px_rgba(255,200,112,.5)] motion-safe:animate-pulse"/></span>
      <div className="min-w-0 flex-1"><div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1"><p className="min-w-0 break-words text-[11px] font-semibold uppercase tracking-[.14em] text-[#e7c18e]/90 [overflow-wrap:anywhere]">{eyebrow}</p><span className="max-w-full rounded-full border border-[#e6c28c]/20 bg-[#e8bd80]/[.07] px-2 py-0.5 text-[10px] font-medium leading-snug text-[#f5d5a4] [overflow-wrap:anywhere]">{status}</span></div><h4 className="mt-1 break-words text-lg font-semibold leading-snug tracking-tight text-white [overflow-wrap:anywhere] sm:text-xl">{title}</h4></div>
    </header>
    <div className="mt-4 min-w-0 rounded-2xl border border-white/10 bg-gradient-to-br from-white/[.055] to-[#b9854e]/[.035] px-4 py-3.5 text-sm leading-relaxed text-white/85 shadow-[inset_0_1px_rgba(255,255,255,.05)] [overflow-wrap:anywhere] [&_div]:min-w-0 [&_p]:my-0">{children}</div>
    {onReply && <button type="button" onClick={onReply} className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#e9c493]/30 bg-gradient-to-r from-[#e3bb84]/[.14] to-[#e3bb84]/[.05] px-4 text-xs font-semibold text-[#f8dfbb] shadow-[inset_0_1px_rgba(255,255,255,.06)] transition hover:from-[#e3bb84]/[.2] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100"><svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H8l-4 2v-4.5A7.5 7.5 0 1 1 20 11.5Z"/><path d="M8.5 11.5h7"/></svg>Reply in chat</button>}
  </section>;
  return <section data-testid="automated-rental-message-card" data-message-kind={kind} aria-label={`${eyebrow}: ${title}`} className={`relative mt-1 w-full max-w-[min(100%,36rem)] overflow-hidden rounded-[24px] border p-4 text-white shadow-[inset_0_1px_0_rgba(255,255,255,.12),0_16px_40px_rgba(0,0,0,.25)] backdrop-blur-2xl sm:p-6 ${classes.card}`}>
    <header className="grid min-w-0 grid-cols-[48px_minmax(0,1fr)] gap-x-3 gap-y-2 sm:grid-cols-[48px_minmax(0,1fr)_auto] sm:items-center">
      <div className="row-span-2 sm:row-span-1"><span className={`grid h-12 w-12 place-items-center rounded-2xl border shadow-[inset_0_1px_rgba(255,255,255,.1),0_0_20px_rgba(222,177,113,.08)] ${classes.icon}`}><MessageGlyph kind={detailKind ?? kind}/></span></div>
      <div className="min-w-0">
        <p className="break-words text-[10px] font-semibold uppercase leading-normal tracking-[.15em] text-white/60">{eyebrow}</p>
        <h4 className="mt-1 break-words text-lg font-semibold leading-snug tracking-tight text-white [overflow-wrap:anywhere]">{title}</h4>
      </div>
      <span className={`col-start-2 inline-flex max-w-full min-h-6 w-fit items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-medium leading-tight sm:col-start-3 sm:row-start-1 ${classes.badge}`}>
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${classes.dot}`} aria-hidden="true"/><span className="min-w-0 break-words">{status}</span>
      </span>
    </header>
    {visibleItems.length > 0 && <div className={`${singleItem ? "grid grid-cols-1" : "grid grid-cols-1 sm:grid-cols-2"} mt-3 gap-2 border-t border-white/[.08] pt-3`}>
      {visibleItems.map((item, index) => <article key={`${item.title}-${index}`} className="flex w-full min-w-0 items-center gap-3 overflow-hidden rounded-xl border border-white/[.1] bg-white/[.035] p-2 shadow-[inset_0_1px_rgba(255,255,255,.04)]">
        <SmartImage fit="cover" src={item.heroImage ?? item.imageSources?.[0]} fallbackSources={item.imageSources} alt={`${item.title} listing photo`} className="h-16 w-20 shrink-0 rounded-lg bg-white/[.025] sm:h-20 sm:w-24" />
        <div className="flex min-w-0 flex-1 items-start justify-between gap-2 px-1"><p className="min-w-0 break-words text-xs font-medium leading-relaxed text-white/90 [overflow-wrap:anywhere]">{item.title}</p><span className="shrink-0 rounded-full border border-white/10 bg-black/20 px-2 py-0.5 text-[11px] text-white/75">{Number.isSafeInteger(item.qty) && item.qty! > 0 && item.qty! <= 100 ? `×${item.qty}` : "Qty unavailable"}</span></div>
      </article>)}
      {typeof itemCount === "number" && itemCount > (items?.length ?? 0) && <p className="col-span-full text-[10px] text-white/45">+{itemCount - (items?.length ?? 0)} more listing{itemCount - (items?.length ?? 0) === 1 ? "" : "s"}</p>}
    </div>}
    <div className={detailKind ? "mt-4 min-w-0 rounded-2xl border border-white/[.12] bg-gradient-to-br from-white/[.06] to-[#b9854e]/[.04] px-4 py-3.5 text-sm leading-relaxed text-white/85 shadow-[inset_0_1px_rgba(255,255,255,.06)] [overflow-wrap:anywhere] [&_p]:my-0 [&_div]:min-w-0 [&_a]:mt-3 [&_a]:flex [&_a]:w-fit [&_a]:max-w-full" : "mt-4 min-w-0 border-t border-white/[.08] pt-4 text-sm leading-relaxed text-white/80 [overflow-wrap:anywhere] [&_p]:my-0 [&_div]:min-w-0"}>{children}</div>
  </section>;
}
