"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, usePaginatedQuery } from "convex/react";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import { withActionDeadline } from "@/lib/withActionDeadline";
import type { Id } from "@cvx/_generated/dataModel";
import { api } from "@cvx/_generated/api";
import { formatGbp } from "@/lib/pricing";
import { SmartImage } from "@/components/SmartImage";
import { londonRentalInstant } from "../../../shared/rentalWindow";
import { equipmentChangeLineLabels, equipmentChangeLinesKey, type EquipmentChangeLine } from "./equipmentChangeLine";

function ExchangeEvidence({token,id,quantity,evidence}:{token:string;id:string;quantity:number;evidence:{requestId:string;kind:string;quantity:number;occurredAt:number;description:string}[]}) {
  const record=useMutation(api.rentalSwapState.recordActiveExchangeEvidence);
  const [kind,setKind]=useState<"old_return"|"replacement_pickup">("old_return");
  const [count,setCount]=useState("1"),[date,setDate]=useState(""),[time,setTime]=useState(""),[description,setDescription]=useState(""),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false);
  const request=useRef<{key:string;id:string}|null>(null);
  return <details className="mt-2 rounded-lg border border-white/10 p-2"><summary className="cursor-pointer text-xs text-[#f3d0a2]">Record verified exchange evidence</summary>
    <p role="alert" className="mt-2 text-[11px] text-white/60">Only record an event that already happened. This does not confirm the change, update custody or stock, charge or refund.</p>
    {evidence.map(event=><p key={event.requestId} className="mt-2 text-[11px] text-white/70">{event.kind==='old_return'?'Original returned':'Replacement collected'} · {event.quantity} · {new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/London'}).format(new Date(event.occurredAt))} London · {event.description}</p>)}
    <label className="mt-2 block text-xs">Event<select value={kind} onChange={event=>setKind(event.target.value as typeof kind)} className="mt-1 w-full rounded-lg bg-[#171719] p-2"><option value="old_return">Original returned</option><option value="replacement_pickup">Replacement collected</option></select></label>
    <label className="mt-2 block text-xs">Quantity<input type="number" min="1" max={quantity} value={count} onChange={event=>setCount(event.target.value)} className="mt-1 w-full rounded-lg bg-[#171719] p-2"/></label>
    <label className="mt-2 block text-xs">Actual date and time · London<span className="mt-1 flex gap-2"><input aria-label="Event date" type="date" value={date} onChange={event=>setDate(event.target.value)} className="w-full rounded-lg bg-[#171719] p-2"/><input aria-label="Event time in London" type="time" value={time} onChange={event=>setTime(event.target.value)} className="w-full rounded-lg bg-[#171719] p-2"/></span></label>
    <label className="mt-2 block text-xs">Evidence checked<input aria-label="Evidence checked" value={description} onChange={event=>setDescription(event.target.value)} maxLength={500} className="mt-1 w-full rounded-lg bg-[#171719] p-2"/></label>
    <button type="button" disabled={busy||!date||!time||description.trim().length<10} onClick={async()=>{let occurredAt:number;try{const day=Date.parse(`${date}T00:00:00Z`);if(!Number.isSafeInteger(day)||new Date(day).toISOString().slice(0,10)!==date)throw Error();occurredAt=londonRentalInstant(day,time);}catch{setNotice("That London time is ambiguous or invalid. Choose another exact time.");return;}const number=Number(count),key=JSON.stringify([kind,number,occurredAt,description.trim()]);if(!Number.isSafeInteger(number))return;if(request.current?.key!==key)request.current={key,id:crypto.randomUUID()};setBusy(true);setNotice("");try{await record({token,id:id as never,requestId:request.current.id,kind,quantity:number,occurredAt,description,confirmed:true});setNotice("Evidence recorded. The rental and payment are unchanged.");}catch{setNotice("Could not record evidence. Check the rental, handover and event details.");}finally{setBusy(false);}}} className="mt-2 rounded-lg border border-[#d8ae7a]/35 px-3 py-2 text-xs disabled:opacity-50">{busy?'Recording…':'Record event'}</button>{notice&&<p role="status" className="mt-2 text-xs">{notice}</p>}
  </details>;
}

function ActiveReplacementResolution({ token, bookingId, messageId }: { token: string; bookingId: Id<"bookings">; messageId: Id<"messages"> }) {
  const resolve = useMutation(api.rentalRequests.resolveActiveReplacement);
  const [decision, setDecision] = useState<"closed" | "declined">("declined");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [status, setStatus] = useState("");
  return <details className="mt-3 border-t border-white/10 pt-2">
    <summary className="min-h-8 cursor-pointer text-[#f3d0a2]">Close or decline request</summary>
    <form className="grid gap-2" onSubmit={async event => {
      event.preventDefault();
      if (pending.current || note.trim().length < 5) return;
      pending.current = true;
      setBusy(true);
      try {
        await resolve({ token, bookingId, messageId, decision, note });
        setStatus("Reply sent in the rental chat.");
      } catch {
        setStatus("Couldn’t confirm the reply. Try again with the same note.");
      } finally {
        pending.current = false;
        setBusy(false);
      }
    }}>
      <label>Outcome
        <select value={decision} disabled={busy} onChange={event => setDecision(event.target.value === "closed" ? "closed" : "declined")}
          className="mt-1 block w-full rounded-lg bg-[#171719] p-2.5">
          <option value="declined">Decline replacement</option>
          <option value="closed">Handled separately</option>
        </select>
      </label>
      <label>Reply to renter
        <textarea value={note} disabled={busy} maxLength={500} rows={2} onChange={event => setNote(event.target.value)}
          className="mt-1 block w-full rounded-lg bg-[#171719] p-2.5" />
      </label>
      <button type="submit" disabled={busy || note.trim().length < 5 || status === "Reply sent in the rental chat."}
        className="min-h-11 justify-self-start rounded-lg border border-[#d8ae7a]/35 px-3 text-[#f3d0a2] disabled:opacity-45">
        {busy ? "Sending…" : decision === "declined" ? "Decline and reply" : "Close and reply"}
      </button>
      {status && <p role="status">{status}</p>}
    </form>
  </details>;
}

export function ActiveExchangeQuote({ token, bookingId, items, enquiry }: { token: string; bookingId: string; items: EquipmentChangeLine[]; enquiry?: { messageId: string; sequence: number } }) {
  const [open, setOpen] = useState(false);
  const [lineIndex, setLineIndex] = useState("");
  const [search, setSearch] = useState("");
  const [replacement, setReplacement] = useState<{ id: string; title: string } | null>(null);
  const [exchangeDate, setExchangeDate] = useState("");
  const [exchangeClock, setExchangeClock] = useState("");
  const exchangeDay = Date.parse(`${exchangeDate}T00:00:00Z`);
  const exchangeTime = {day:exchangeDay,time:exchangeClock};
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState<string | null>(null);
  const [sendNotice, setSendNotice] = useState("");
  const [notice, setNotice] = useState<{ snapshot: string; text: string } | null>(null);
  const [enquiryAttempt, refreshEnquiry] = useState(0);
  const pending = useRef(false);
  const pendingSend = useRef(false);
  const alive = useRef(true);
  const sendAttempt = useRef(0);
  const saveAttempt = useRef(0);
  const request = useRef<{ snapshot: string; requestId: string } | null>(null);
  const itemsKey = equipmentChangeLinesKey(items);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; sendAttempt.current++; saveAttempt.current++; };
  }, []);
  const itemLabels = equipmentChangeLineLabels(items);
  const previousItemsKey = useRef(itemsKey);
  useEffect(() => {
    if (previousItemsKey.current === itemsKey) return;
    previousItemsKey.current = itemsKey;
    setLineIndex(""); setReplacement(null); setSearch("");
  }, [itemsKey]);
  const { data: review, failed: reviewFailed } = useOptionalConvexQuery(api.rentalRequests.activeReplacementReview, enquiry ? {
    token, bookingId: bookingId as Id<"bookings">, messageId: enquiry.messageId as Id<"messages">,
    ...(enquiryAttempt ? { readAttempt: enquiryAttempt } : {}),
  } : "skip");
  const reviewTimedOut = useChatReadTimeout(enquiry && review === undefined && !reviewFailed
    ? JSON.stringify([token, bookingId, enquiry.messageId, enquiryAttempt]) : null);
  useEffect(() => { if (enquiry) setOpen(true); }, [enquiry]);
  const catalog = usePaginatedQuery(api.catalog.adminListListings, open && search.trim().length >= 2 ? { token, search: search.trim() } : "skip", { initialNumItems: 20 });
  const [quoteAttempt, refreshQuote] = useState(0);
  const [draftsAttempt, refreshDrafts] = useState(0);
  const quoteArgs = open && lineIndex !== "" && replacement && Number.isFinite(exchangeDay) && exchangeClock
    ? { token, bookingId: bookingId as Id<"bookings">, lineIndex: Number(lineIndex), newListingId: replacement.id as Id<"listings">, exchangeTime, ...(quoteAttempt ? { readAttempt: quoteAttempt } : {}) }
    : "skip";
  const { data: quote, failed: quoteFailed } = useOptionalConvexQuery(api.rentalSwapState.previewActiveForAdmin, quoteArgs);
  const quoteTimedOut = useChatReadTimeout(quoteArgs !== "skip" && quote === undefined && !quoteFailed ? JSON.stringify(quoteArgs) : null);
  const saveDraft = useMutation(api.rentalSwapState.saveActiveExchangeDraft);
  const sendDraft = useMutation(api.rentalSwapState.sendActiveExchangeDraft);
  const { data: drafts, failed: draftsFailed } = useOptionalConvexQuery(api.rentalSwapState.listActiveExchangeDrafts,
    open ? { token, bookingId: bookingId as Id<"bookings">, ...(draftsAttempt ? { readAttempt: draftsAttempt } : {}) } : "skip");
  const draftsTimedOut = useChatReadTimeout(open && drafts === undefined && !draftsFailed ? JSON.stringify([token, bookingId, draftsAttempt]) : null);
  const liveQuoteSnapshot = useRef<string | null>(null);
  liveQuoteSnapshot.current = quote?.ok ? quote.quoteSnapshot : null;

  async function sendEstimate(id: Id<"active_exchange_proposals">) {
    if (pendingSend.current) return;
    pendingSend.current = true;
    const attempt = ++sendAttempt.current;
    const isCurrent = () => alive.current && sendAttempt.current === attempt;
    function showReceipt(receipt: { sent?: boolean } | undefined) {
      if (receipt?.sent !== true || !isCurrent()) return false;
      setSendNotice("Estimate sent to the rental chat. Nothing has changed yet.");
      return true;
    }
    setSending(id); setSendNotice("");
    try {
      const request = sendDraft({ token, id });
      try {
        const receipt = await withActionDeadline(request, "Exchange estimate send timed out");
        if (isCurrent() && !showReceipt(receipt)) throw Error("No saved exchange receipt");
      } catch (failure) {
        void request.then(showReceipt, () => {});
        throw failure;
      }
    } catch {
      if (isCurrent()) setSendNotice("Couldn’t confirm the estimate was sent. Check the rental chat or retry this saved estimate.");
    } finally {
      pendingSend.current = false;
      if (isCurrent()) setSending(null);
    }
  }

  return <details data-testid="active-exchange-quote" open={open} onToggle={event => setOpen(event.currentTarget.open)} className="group mt-3 overflow-hidden rounded-[20px] border border-white/[0.12] bg-[linear-gradient(145deg,rgba(66,53,40,.48),rgba(27,28,30,.96)_55%,rgba(19,20,22,.98))] text-sm text-white shadow-[0_18px_45px_rgba(0,0,0,.25)] backdrop-blur-xl">
    <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3.5 marker:hidden"><span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-[#d8ae7a]/25 bg-[#d8ae7a]/10 text-lg text-[#eac796]">↔</span><span className="min-w-0 flex-1"><span className="block text-sm font-semibold">Estimate an equipment change</span><span className="mt-0.5 block text-[11px] text-white/50">Active rental · preview only</span></span><span aria-hidden="true" className="text-lg text-[#dfb98b] group-open:rotate-45">+</span></summary>
    <div className="space-y-3 border-t border-white/[0.08] p-4">
      {enquiry && <div data-testid="active-replacement-review" className="rounded-xl border border-[#d8ae7a]/25 bg-[#d8ae7a]/10 p-3 text-xs">
        <p className="font-semibold text-[#f3d0a2]">Renter’s replacement request</p>
        <p role="status" className="mt-1 whitespace-pre-wrap text-white/80 [overflow-wrap:anywhere]">{reviewFailed || reviewTimedOut
          ? "Couldn’t load the renter’s request."
          : review === null ? "This request can’t be matched to equipment still out on this rental."
          : review === undefined ? "Checking the requested item…" : review.state === "open" ? review.detail : review.state === "declined" ? "Request declined. Reply sent in the rental chat." : "Request closed. Reply sent in the rental chat."}</p>
        {(reviewFailed || reviewTimedOut) && <button type="button" className="min-h-11 text-amber-100 underline" onClick={() => refreshEnquiry(attempt => attempt + 1)}>Reload renter request</button>}
        {review?.state === "open" && items[review.lineIndex] && <button type="button" className="mt-2 min-h-11 rounded-lg border border-[#d8ae7a]/35 px-3 text-xs text-[#f3d0a2]"
          onClick={() => {
            if (lineIndex !== String(review.lineIndex)) {
              setReplacement(null);
              setSearch("");
            }
            setLineIndex(String(review.lineIndex));
          }}>Select {itemLabels[review.lineIndex]}</button>}
        {review?.state === "open" && <ActiveReplacementResolution key={enquiry.messageId} token={token} bookingId={bookingId as Id<"bookings">} messageId={enquiry.messageId as Id<"messages">} />}
      </div>}
      <p className="rounded-xl border border-[#d8ae7a]/15 bg-[#d8ae7a]/[0.055] px-3 py-2.5 text-xs leading-5 text-white/70">Based on the original rental period. Saving a draft does not send it or charge, refund or reserve anything.</p>
      <fieldset className="min-w-0 text-xs text-white/75">
        <legend>Proposed exchange date and time · London</legend>
        <span className="mt-1 grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-2">
          <input aria-label="Proposed exchange date" data-testid="exchange-date" type="date" value={exchangeDate} onChange={event=>setExchangeDate(event.target.value)} className="min-w-0 w-full rounded-xl border border-white/15 bg-[#171719] px-3 py-2.5 text-sm text-white"/>
          <input aria-label="Proposed exchange time in London" data-testid="exchange-time" type="time" value={exchangeClock} onChange={event=>setExchangeClock(event.target.value)} className="min-w-0 w-full rounded-xl border border-white/15 bg-[#171719] px-3 py-2.5 text-sm text-white"/>
        </span>
      </fieldset>
      {(draftsFailed || draftsTimedOut) && <div className="rounded-xl border border-amber-200/20 p-3 text-xs">
        <p role="status">Couldn’t load the saved exchange drafts.</p>
        <button type="button" className="min-h-11 text-amber-100 underline" onClick={() => refreshDrafts(attempt => attempt + 1)}>Reload saved drafts</button>
      </div>}
      {drafts === null && <p role="status" className="text-xs text-white/60">Saved exchange drafts are unavailable.</p>}
      {!!drafts?.length && <div className="rounded-xl border border-white/10 bg-black/20 p-3"><p className="text-xs font-semibold text-white/80">Saved team drafts</p><p className="mt-1 text-[11px] text-white/50">Estimates may be outdated. Sending rechecks the rental; nothing is charged or reserved.</p>{drafts.map(draft => <div key={draft.id} className="mt-2 rounded-lg border border-white/10 p-2"><p className="break-words text-xs text-white/70">{draft.oldTitle} → {draft.newTitle} · {draft.deltaPence < 0 ? "potential refund " : draft.deltaPence > 0 ? "additional " : "difference "}{formatGbp(Math.abs(draft.deltaPence) / 100)}</p>{draft.exchangeTime ? <p className="mt-1 text-[11px] text-white/60">Proposed exchange: {new Intl.DateTimeFormat("en-GB",{dateStyle:"medium",timeZone:"UTC"}).format(new Date(draft.exchangeTime.day))} at {draft.exchangeTime.time} London time</p> : <p className="mt-1 text-[11px] text-amber-100">No exchange time recorded. Create a new estimate.</p>}<p className="mt-1 text-[11px] leading-4 text-white/65">{draft.settlementStatus}</p>{draft.status === "draft" ? <button type="button" disabled={sending !== null || !draft.exchangeTime} onClick={() => void sendEstimate(draft.id)} className="mt-2 rounded-lg border border-[#d8ae7a]/35 px-3 py-2 text-xs text-[#f3d0a2] disabled:opacity-50">{sending===draft.id?"Sending…":"Send estimate to chat"}</button> : <p className="mt-1 text-[11px] text-white/55">{draft.status === "accepted" ? "Renter responded" : "Sent · no response recorded"}</p>}{draft.status === "accepted" && <ExchangeEvidence token={token} id={draft.id} quantity={draft.quantity} evidence={draft.evidence} />}</div>)}{sendNotice&&<p role="status" className="mt-2 text-xs text-white/70">{sendNotice}</p>}</div>}
      <label className="block text-xs text-white/75">Current item
        <select data-testid="exchange-current-item" value={lineIndex} onChange={event => { setLineIndex(event.target.value); setReplacement(null); setSearch(""); }} className="mt-1 min-w-0 w-full rounded-xl border border-white/15 bg-[#171719] px-3 py-2.5 text-sm text-white">
          <option value="">Choose an item</option>{items.map((item,index) => <option key={item.lineInstanceId ?? `${item.listingId}:${index}`} value={index}>{itemLabels[index]}</option>)}
        </select>
        {lineIndex !== "" && <span className="mt-1 block text-[11px] leading-4 text-white/65 [overflow-wrap:anywhere]">{itemLabels[Number(lineIndex)]}</span>}
      </label>
      <label className="block text-xs text-white/75">Find a replacement
        <input value={search} onChange={event => { setSearch(event.target.value); setReplacement(null); }} placeholder="Type at least 2 letters" className="mt-1 w-full rounded-xl border border-white/15 bg-[#171719] px-3 py-2.5 text-sm text-white" />
      </label>
      {search.trim().length >= 2 && <div className="max-h-48 space-y-1 overflow-y-auto">{catalog.results.filter(item => !item.displayOnly).map(item => <button key={item._id} type="button" aria-pressed={replacement?.id === item._id} onClick={() => setReplacement({id:item._id,title:item.title})} className="flex w-full items-center gap-3 rounded-xl border border-white/10 px-3 py-2 text-left text-xs text-white/85 aria-pressed:border-[#d8ae7a]">{(item.heroImage || item.imageSources?.length) && <SmartImage src={item.heroImage || item.imageSources?.[0]} fallbackSources={item.imageSources ?? []} alt="" fit="contain" className="h-10 w-12 shrink-0 rounded-lg object-contain" />}<span>{item.title}</span></button>)}{catalog.status === "CanLoadMore" && <button type="button" onClick={() => catalog.loadMore(20)} className="w-full px-3 py-2 text-xs text-white/65">Load more</button>}</div>}
      {quoteArgs !== "skip" && (quoteFailed || quoteTimedOut
        ? <div className="rounded-xl border border-amber-200/20 p-3 text-xs"><p role="status">Couldn’t load the exchange estimate.</p><button type="button" className="min-h-11 text-amber-100 underline" onClick={() => refreshQuote(attempt => attempt + 1)}>Retry estimate</button></div>
        : quote === undefined ? <p role="status" className="text-xs text-white/60">Calculating estimate…</p> : !quote?.ok ? <p role="alert" className="text-xs text-amber-100">{quote?.error ?? "Estimate unavailable."}</p> : <div className="rounded-2xl border border-[#d8ae7a]/25 bg-[linear-gradient(135deg,rgba(216,174,122,.13),rgba(255,255,255,.025))] p-3.5 shadow-[inset_0_1px_rgba(255,255,255,.06)]" data-testid="active-exchange-estimate">
        <p className="text-xs font-medium">{items[Number(lineIndex)]?.title} → {replacement?.title}</p>
        <p className="mt-1 text-xs text-white/65">Original rental period · after applicable benefits</p>
        {quote.handover && <p className="mt-2 text-xs text-white/65">{quote.handover.status === "recorded" ? `Pickup recorded: ${quote.handover.quantity} of ${quote.oldLine.qty}` : quote.handover.status === "partial" ? `Partial pickup recorded: ${quote.handover.quantity} of ${quote.oldLine.qty}` : quote.handover.status === "unrecorded" ? "No item pickup recorded; check the handover history." : "Pickup history needs review."}</p>}
        <p className="mt-2 font-semibold text-[#f3d0a2]">{quote.quote.deltaPence > 0 ? "Additional amount" : quote.quote.deltaPence < 0 ? "Potential refund" : "No card difference"}: {formatGbp(Math.abs(quote.quote.deltaPence) / 100)}</p>
        {quote.quote.restore.reduce((sum: number, item: { amountPence: number }) => sum + item.amountPence, 0) > 0 && <p className="mt-1 text-xs text-white/75">Potential credit restored: {formatGbp(quote.quote.restore.reduce((sum: number, item: { amountPence: number }) => sum + item.amountPence, 0) / 100)}</p>}
        <p className="mt-2 text-xs leading-5 text-white/55">You can save and send this estimate. Handover, payment and settlement still require separate confirmation.</p>
        <button type="button" disabled={saving || notice?.snapshot === quote.quoteSnapshot && notice.text.startsWith("Draft saved")} onClick={async () => {
          if (pending.current || !replacement) return;
          pending.current = true; setSaving(true);
          const snapshot = quote.quoteSnapshot;
          const attempt = ++saveAttempt.current;
          const isCurrent = () => alive.current && saveAttempt.current === attempt && liveQuoteSnapshot.current === snapshot;
          function showReceipt(id: unknown) {
            if (!isCurrent() || typeof id !== "string" || !id) return false;
            setNotice({snapshot,text:"Draft saved for the team; it may become outdated. Recheck before use. Nothing was sent, charged, refunded or reserved."});
            return true;
          }
          if (request.current?.snapshot !== snapshot) request.current = { snapshot, requestId: crypto.randomUUID() };
          try {
            const savingDraft = saveDraft({token,bookingId:bookingId as never,lineIndex:Number(lineIndex),newListingId:replacement.id as never,exchangeTime,quoteSnapshot:snapshot,requestId:request.current.requestId});
            try {
              const id = await withActionDeadline(savingDraft, "Exchange draft save timed out");
              if (isCurrent() && !showReceipt(id)) throw Error("No saved draft receipt");
            } catch (failure) {
              void savingDraft.then(showReceipt, () => {});
              throw failure;
            }
          } catch {
            if (isCurrent()) setNotice({snapshot,text:"Could not confirm the draft was saved. Retry to check using the same request."});
          } finally { pending.current = false; if (alive.current) setSaving(false); }
        }} className="mt-3 rounded-xl border border-[#d8ae7a]/35 bg-[#d8ae7a]/10 px-3 py-2 text-xs font-semibold text-[#f3d0a2] disabled:opacity-50">{saving ? "Saving…" : "Save team draft"}</button>
        {notice?.snapshot === quote.quoteSnapshot && <p role="status" className="mt-2 text-xs leading-5 text-white/70">{notice.text}</p>}
      </div>)}
    </div>
  </details>;
}
