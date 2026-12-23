"use client";

import { useRef, useState } from "react";
import { useAction, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import { formatGbp } from "@/lib/pricing";
import { PICKUP_SLOTS } from "@/lib/site";
import { SmartImage } from "@/components/SmartImage";
import { validAdminGafferLateOfferDraft } from "../../../shared/adminGafferLateOfferDraft";
import { createClientRequestId } from "@/lib/clientRequestId";

type Item = { index: number; title: string; qty: number; imageSources?: string[] };

function validFee(value: string) {
  const text = value.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return false;
  const pence = Math.round(Number(text) * 100);
  return Number.isSafeInteger(pence) && pence >= 1 && pence <= 100000000;
}

type LateOfferProps = { token: string; bookingId: string; items: Item[]; bookingSnapshot?: string };

export function AdminLateExtensionPreview(props: LateOfferProps) {
  const snapshot = props.bookingSnapshot ?? JSON.stringify(props.items);
  return <LateOfferForm key={JSON.stringify([props.token, props.bookingId, snapshot])} {...props} />;
}

function LateOfferForm({ token, bookingId, items, bookingSnapshot }: LateOfferProps) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<number[] | null>(null);
  const [lateDays, setLateDays] = useState(1);
  const [description, setDescription] = useState("");
  const [fee, setFee] = useState("");
  const [returnDate, setReturnDate] = useState("");
  const [returnTime, setReturnTime] = useState("");
  const [manualRates, setManualRates] = useState<Record<number, string>>({});
  const [confirmedRates, setConfirmedRates] = useState<Record<number, boolean>>({});
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const [sentFingerprint, setSentFingerprint] = useState("");
  const request = useRef<{ fingerprint: string; key: string } | null>(null);
  const sendOffer = useAction((api as any).rentalExtensionPayments.sendLateOffer);
  const indexes = selected ?? items.map(item => item.index);
  const preview = useQuery((api as any).rentalExtensions.adminLatePreview, open && indexes.length ? { token, bookingId: bookingId as any, lineItemIndexes: indexes, ...(bookingSnapshot ? {draftSnapshot:bookingSnapshot} : {}) } : "skip");
  const rates = preview?.oneDayRates ?? [];
  const manualRequired = rates.filter((rate: any) => rate.requiresManualRate);
  const manualReady = manualRequired.every((rate: any) => validFee(manualRates[rate.lineIndex] ?? "") && confirmedRates[rate.lineIndex]);
  const suggestedOneDayPence = rates.reduce((sum: number, rate: any) => sum + (rate.requiresManualRate ? Math.round(Number(manualRates[rate.lineIndex] || 0) * 100) : rate.amountPence ?? 0), 0);
  const hasCustom = !!description.trim() || !!fee.trim();
  const validCustom = !hasCustom || description.trim().length >= 3 && validFee(fee);
  const targetEnd = returnDate ? Date.parse(`${returnDate}T00:00:00Z`) : NaN;
  const quote = useQuery((api as any).rentalExtensions.adminLateQuote, open && indexes.length && preview && manualReady && Number.isSafeInteger(targetEnd) && returnTime && validCustom ? { token, bookingId: bookingId as any, lineItemIndexes: indexes, lateDays, targetEnd, requestedReturnTime: returnTime, ...(bookingSnapshot ? {draftSnapshot:bookingSnapshot} : {}), ...(manualRequired.length ? {manualRates:manualRequired.map((rate: any) => ({lineIndex:rate.lineIndex,dailyPence:Math.round(Number(manualRates[rate.lineIndex])*100),confirmed:true}))} : {}), ...(hasCustom ? {customFee:{description:description.trim(),amountPence:Math.round(Number(fee)*100)}} : {}) } : "skip");

  async function sendQuote() {
    if (sending || !quote?.available || quote.offerSendAvailable !== true || typeof quote.quoteFingerprint !== "string" || !quote.quoteFingerprint || sentFingerprint === quote.quoteFingerprint) return;
    const fingerprint = quote.quoteFingerprint;
    if (request.current?.fingerprint !== fingerprint) request.current = { fingerprint, key: createClientRequestId().replaceAll("_", "-") };
    const requestKey = request.current?.key;
    if (!requestKey) return;
    setSending(true);
    setSendError("");
    try {
      await sendOffer({ token, bookingId, lineItemIndexes: indexes, lateDays, targetEnd, requestedReturnTime: returnTime, ...(manualRequired.length ? { manualRates: manualRequired.map((rate: any) => ({ lineIndex: rate.lineIndex, dailyPence: Math.round(Number(manualRates[rate.lineIndex]) * 100), confirmed: true })) } : {}), ...(hasCustom ? { customFee: { description: description.trim(), amountPence: Math.round(Number(fee) * 100) } } : {}), expectedFingerprint: fingerprint, requestKey });
      setSentFingerprint(fingerprint);
    } catch {
      setSendError("Couldn't confirm the offer was sent. Check the chat before retrying.");
    } finally {
      setSending(false);
    }
  }

  return <div className="@container mt-3 w-full max-w-[52rem]">
  <section data-testid="admin-late-offer" aria-label="Late return offer" className="relative isolate w-full overflow-hidden rounded-[24px] border border-white/[.16] bg-[radial-gradient(ellipse_at_100%_0%,rgba(225,183,124,.13),transparent_42%),radial-gradient(ellipse_at_0%_100%,rgba(124,135,150,.08),transparent_42%),linear-gradient(145deg,rgba(42,43,46,.96),rgba(17,18,21,.98)_60%,rgba(35,30,25,.96))] p-2 text-white shadow-[inset_0_1px_0_rgba(255,255,255,.13),0_18px_42px_rgba(0,0,0,.32)] backdrop-blur-2xl @md:p-4">
    <div aria-hidden="true" className="pointer-events-none absolute -right-10 -top-14 h-36 w-36 rounded-full bg-amber-100/[.035] blur-3xl" />
    <button type="button" data-testid="admin-late-extension-open" onClick={event => {
      let draft: unknown;
      try { draft = JSON.parse(event.currentTarget.dataset.lateOfferDraft ?? "null"); } catch { draft = null; }
      if (!open && validAdminGafferLateOfferDraft(draft)) {
        setLateDays(draft.days); setReturnDate(draft.returnDate); setReturnTime(draft.returnTime);
      }
      setOpen(value => !value);
    }} aria-expanded={open} className="relative flex min-h-12 w-full items-center gap-1.5 rounded-[16px] border border-white/[.08] bg-white/[.035] px-2 py-2 text-left transition-colors hover:border-amber-100/20 hover:bg-white/[.055] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-200 @md:min-h-14 @md:gap-3 @md:rounded-[18px] @md:px-4 @md:py-2.5">
      <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-lg border border-amber-100/20 bg-amber-100/[.07] text-amber-100 shadow-[inset_0_1px_rgba(255,255,255,.12)] @md:size-10 @md:rounded-[14px]">
        <svg viewBox="0 0 24 24" fill="none" className="h-4 w-4 @md:h-5 @md:w-5" aria-hidden="true"><circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="1.4"/><path d="M12 7v5l3 2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/><path d="M5.2 4.8 3.8 6.2M18.8 4.8l1.4 1.4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/></svg>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-semibold leading-snug text-white/95 @md:text-sm">Late return offer</span>
        <span className="mt-0.5 block text-[10px] leading-snug text-white/55 @md:text-xs">Choose items, days and time</span>
      </span>
      <span className="grid size-6 shrink-0 place-items-center rounded-full border border-white/10 bg-black/20 text-base text-amber-100 @md:size-9 @md:text-lg" aria-hidden="true">{open ? "−" : "+"}</span>
    </button>
    {open && <div data-testid="admin-late-layout" className="relative mt-3 grid min-w-0 gap-3 @lg:grid-cols-[minmax(0,1.08fr)_minmax(17rem,.92fr)] @lg:items-start">
      <div data-testid="admin-late-controls" className="min-w-0 space-y-3">
        <div className="flex items-center justify-between gap-3 px-1">
          <div><h5 className="text-sm font-semibold text-white/90">Charge for</h5><p className="mt-0.5 text-xs text-white/50">Choose the overdue items</p></div>
          <span className="shrink-0 rounded-full border border-white/10 bg-white/[.035] px-2.5 py-1 text-[11px] text-white/55">{indexes.length} {indexes.length === 1 ? "item" : "items"}</span>
        </div>
        <div className="space-y-2">{items.map(item => <div key={item.index} className="overflow-hidden rounded-[18px] border border-white/[.1] bg-white/[.035] shadow-[inset_0_1px_rgba(255,255,255,.045)] transition-colors hover:border-white/[.16]">
          <label className="flex min-h-[68px] cursor-pointer items-center gap-3 p-2.5 sm:p-3">
            <input type="checkbox" checked={indexes.includes(item.index)} onChange={event => {setSelected(event.target.checked ? [...new Set([...indexes, item.index])].sort((left,right) => left-right) : indexes.filter(index => index !== item.index));setConfirmedRates(current => ({...current,[item.index]:false}));}} className="h-5 w-5 shrink-0 accent-amber-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-200" />
            <SmartImage src={item.imageSources?.[0]} fallbackSources={item.imageSources?.slice(1)} alt="" className="h-12 w-12 shrink-0 rounded-xl border border-white/10 object-cover" />
            <span className="min-w-0 flex-1 break-words text-sm font-medium leading-snug text-white/90">{item.qty}× {item.title}</span>
            <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border text-xs ${indexes.includes(item.index) ? "border-amber-100/25 bg-amber-100/[.1] text-amber-100" : "border-white/10 text-white/35"}`} aria-hidden="true">{indexes.includes(item.index) ? "✓" : ""}</span>
          </label>
          {rates.some((rate: any) => rate.lineIndex === item.index && rate.needsHandover) && <p className="px-3 pb-3 text-xs text-amber-100/80">Handover incomplete</p>}
          {indexes.includes(item.index) && rates.some((rate: any) => rate.lineIndex === item.index && rate.requiresManualRate) && <div className="border-t border-white/[.08] bg-black/[.12] p-3 sm:p-4">
            <label className="block text-xs font-medium text-white/70">Manual late amount for this entire line, per day · £<input inputMode="decimal" value={manualRates[item.index] ?? ""} onChange={event => {setManualRates(current => ({...current,[item.index]:event.target.value}));setConfirmedRates(current => ({...current,[item.index]:false}));}} className="mt-1.5 block min-h-11 w-full rounded-xl border border-white/10 bg-black/25 px-3 py-2 text-sm text-white outline-none focus:border-amber-100/35 focus:ring-2 focus:ring-amber-100/10" /></label>
            <label className="mt-3 flex min-h-11 cursor-pointer items-center gap-2.5 text-xs leading-snug text-white/65"><input type="checkbox" checked={!!confirmedRates[item.index]} onChange={event => setConfirmedRates(current => ({...current,[item.index]:event.target.checked}))} className="h-5 w-5 shrink-0 accent-amber-300" /><span>I confirm this amount for the whole line.</span></label>
          </div>}
        </div>)}</div>
        <div className="rounded-[18px] border border-amber-100/15 bg-[linear-gradient(125deg,rgba(220,173,111,.09),rgba(255,255,255,.025)_70%)] p-3 sm:p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0"><p className="text-xs font-medium text-white/60">Late fee · {lateDays} {lateDays === 1 ? "day" : "days"}</p><p className="mt-1 text-xl font-semibold tracking-tight text-amber-100">{preview && manualReady && !rates.some((rate: any) => rate.missingReturnTime) ? formatGbp(suggestedOneDayPence * lateDays / 100) : "Review rates"}</p><p className="mt-0.5 text-[11px] text-white/45">{preview && manualReady ? `${formatGbp(suggestedOneDayPence / 100)} per day` : "Daily total after item review"}</p></div>
            <div className="flex items-center gap-2 rounded-full border border-white/[.1] bg-black/20 p-1">
              <button type="button" aria-label="Remove one late day" disabled={lateDays <= 1} onClick={() => setLateDays(days => days - 1)} className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-white/10 bg-white/[.04] text-lg text-white/85 transition hover:bg-white/[.1] focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-200 disabled:cursor-not-allowed disabled:opacity-30">−</button>
              <span className="min-w-[4rem] px-1 text-center text-xs font-medium text-white/80">{lateDays} {lateDays === 1 ? "day" : "days"}</span>
              <button type="button" aria-label="Add one late day" disabled={lateDays >= 30} onClick={() => setLateDays(days => days + 1)} className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-white/10 bg-white/[.04] text-lg text-white/85 transition hover:bg-white/[.1] focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-200 disabled:cursor-not-allowed disabled:opacity-30">+</button>
            </div>
          </div>
        </div>
        {preview === null && <p role="status" className="rounded-xl border border-amber-100/15 bg-amber-100/[.05] p-3 text-xs text-amber-100">Rental details changed. Refreshing this offer…</p>}
        {preview?.needsReconciliation && <p role="alert" className="rounded-xl border border-amber-100/20 bg-amber-100/[.06] p-3 text-xs text-amber-100">An existing late charge needs checking before another payment can be requested.</p>}
        {preview && !preview.overdue && <p className="rounded-xl border border-white/10 bg-white/[.03] p-3 text-xs text-white/60">{preview.offerUnavailableReason || "The selected items are not currently overdue."}</p>}
        <div className="grid gap-2 @md:grid-cols-2">
          <label className="block text-xs font-medium text-white/65">New return · date<input type="date" value={returnDate} onChange={event => setReturnDate(event.target.value)} className="mt-1.5 block min-h-12 w-full min-w-0 rounded-xl border border-white/10 bg-black/25 px-3 py-2 text-sm text-white outline-none focus:border-amber-100/35 focus:ring-2 focus:ring-amber-100/10" /></label>
          <label className="block text-xs font-medium text-white/65">New return · time<select value={returnTime} onChange={event => setReturnTime(event.target.value)} className="mt-1.5 block min-h-12 w-full min-w-0 rounded-xl border border-white/10 bg-black/25 px-3 py-2 text-sm text-white outline-none focus:border-amber-100/35 focus:ring-2 focus:ring-amber-100/10"><option value="">Choose a time</option>{PICKUP_SLOTS.map(slot => <option key={slot} value={slot}>{slot}</option>)}</select></label>
        </div>
        <div className="grid gap-2 @md:grid-cols-[minmax(0,1fr)_8rem]">
          <label className="block text-xs font-medium text-white/65">Extra charge · description<input aria-label="Additional fee description" value={description} onChange={event => setDescription(event.target.value)} maxLength={120} className="mt-1.5 block min-h-12 w-full min-w-0 rounded-xl border border-white/10 bg-black/25 px-3 py-2 text-sm text-white outline-none focus:border-amber-100/35 focus:ring-2 focus:ring-amber-100/10" /></label>
          <label className="block text-xs font-medium text-white/65">Amount · £<input aria-label="Extra charge amount" inputMode="decimal" value={fee} onChange={event => setFee(event.target.value)} className="mt-1.5 block min-h-12 w-full min-w-0 rounded-xl border border-white/10 bg-black/25 px-3 py-2 text-sm text-white outline-none focus:border-amber-100/35 focus:ring-2 focus:ring-amber-100/10" /></label>
        </div>
        {hasCustom && !validCustom && <p role="status" className="rounded-xl border border-amber-100/15 bg-amber-100/[.05] p-3 text-xs text-amber-100">Enter a description and an amount from £0.01 to £1,000,000.</p>}
        {manualRequired.some((rate: any) => !!manualRates[rate.lineIndex]?.trim() && !validFee(manualRates[rate.lineIndex])) && <p role="status" className="rounded-xl border border-amber-100/15 bg-amber-100/[.05] p-3 text-xs text-amber-100">Manual daily amounts must be between £0.01 and £1,000,000.</p>}
      </div>
      <div data-testid="admin-late-summary" className="min-w-0 space-y-3 @lg:sticky @lg:top-3">
        <div className="rounded-[20px] border border-white/[.12] bg-[radial-gradient(ellipse_at_100%_0%,rgba(225,183,124,.11),transparent_50%),linear-gradient(145deg,rgba(255,255,255,.055),rgba(255,255,255,.02))] p-3.5 shadow-[inset_0_1px_rgba(255,255,255,.07)] sm:p-4">
          <div className="flex items-start justify-between gap-3"><div><p className="text-[10px] font-semibold uppercase tracking-[.16em] text-amber-100/55">Payment request</p><h5 className="mt-1 text-base font-semibold text-white/95">Quote</h5></div><span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-amber-100/20 bg-amber-100/[.07] text-amber-100" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" className="h-5 w-5"><path d="M5 7.5h14M5 12h14M5 16.5h8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/><circle cx="18" cy="17" r="3" stroke="currentColor" strokeWidth="1.4"/><path d="M18 15.7v1.5l.9.6" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/></svg></span></div>
          {quote?.available ? <div className="mt-3 space-y-2.5">
            <div className="space-y-2">{quote.entries.map((item: any) => <div key={item.lineIndex} className="rounded-[15px] border border-white/[.08] bg-black/[.18] p-3">
              <p className="break-words text-sm font-medium leading-snug text-white/90">{item.title}</p>
              <div className="mt-2.5 space-y-1.5 border-t border-white/[.07] pt-2.5 text-xs">
                <div className="flex items-start justify-between gap-3 text-white/65"><span>Late fee · {lateDays} {lateDays === 1 ? "day" : "days"}{item.lateRateSource === "manual" ? " · manual rate" : ""}</span><span className="shrink-0 font-medium tabular-nums text-white/90">{formatGbp(item.latePence / 100)}</span></div>
                <div className="flex items-start justify-between gap-3 text-white/65"><span>Extension</span><span className="shrink-0 font-medium tabular-nums text-white/90">{formatGbp(item.extensionPence / 100)}</span></div>
              </div>
              <p className="mt-2 text-[11px] text-white/45">Extension from {dateLabel(item.coveredEnd)} · {item.coveredTime}</p>
            </div>)}</div>
            {quote.discountPence > 0 && <div className="flex justify-between gap-3 text-xs text-emerald-200/80"><span>Extension saving</span><span className="shrink-0 tabular-nums">−{formatGbp(quote.discountPence / 100)}</span></div>}
            {quote.customFee && <div className="flex items-start justify-between gap-3 text-xs text-white/65"><span className="min-w-0 break-words">{quote.customFee.description}</span><span className="shrink-0 tabular-nums">{formatGbp(quote.customFee.amountPence / 100)}</span></div>}
            <div className="flex items-center justify-between gap-3 border-t border-white/[.12] pt-3"><span className="text-sm font-medium text-white/75">Total </span><span className="text-xl font-semibold tracking-tight tabular-nums text-amber-100">{formatGbp(quote.totalPence / 100)}</span></div>
          </div> : quote && <p role="status" className="mt-3 rounded-xl border border-amber-100/15 bg-amber-100/[.05] p-3 text-xs leading-relaxed text-amber-100">{quote.reason}</p>}
          {!quote && <p className="mt-3 rounded-xl border border-white/[.08] bg-black/[.16] p-3 text-xs leading-relaxed text-white/50">Choose items and a new return time to see the full late fee and extension.</p>}
        </div>
        <button type="button" onClick={() => void sendQuote()} disabled={sending || !quote?.available || quote.offerSendAvailable !== true || typeof quote.quoteFingerprint !== "string" || !quote.quoteFingerprint || sentFingerprint === quote.quoteFingerprint} className="min-h-12 w-full rounded-2xl border border-amber-100/25 bg-[linear-gradient(130deg,rgba(238,199,147,.95),rgba(194,145,91,.98))] px-4 py-3 text-sm font-semibold text-[#20170f] shadow-[0_8px_24px_rgba(193,143,84,.18),inset_0_1px_rgba(255,255,255,.55)] transition hover:brightness-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:cursor-not-allowed disabled:opacity-40">{sending ? "Sending…" : sentFingerprint && sentFingerprint === quote?.quoteFingerprint ? "Offer sent" : "Send offer in chat"}</button>
        {quote?.available && quote.offerSendAvailable !== true && <p role="status" className="rounded-xl border border-white/10 bg-white/[.03] p-3 text-xs leading-relaxed text-white/55">{quote.offerUnavailableReason || "Sending late-extension offers is not enabled yet."}</p>}
        {sendError && <p role="alert" className="rounded-xl border border-amber-100/20 bg-amber-100/[.06] p-3 text-xs text-amber-100">{sendError}</p>}
        <p className="rounded-xl border border-white/[.08] bg-black/[.14] p-3 text-[11px] leading-relaxed text-white/50">The renter accepts before payment. Existing return times remain in place until the extension is confirmed and applied.</p>
      </div>
    </div>}
  </section></div>;
}

function dateLabel(at: number) {
  return new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}
