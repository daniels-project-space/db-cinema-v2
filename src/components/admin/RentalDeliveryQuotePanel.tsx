"use client";

import { useEffect, useRef, useState } from "react";
import { useAction, useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import { formatGbp } from "@/lib/pricing";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import { useConservativeServerClock } from "@/lib/useConservativeServerClock";
import { withActionDeadline } from "@/lib/withActionDeadline";
import { collectionQuoteStatusEligible } from "../../../shared/collectionQuoteEligibility";
import { hasUnconfirmedDeliveryHandover, rentalDeliveryBookingFingerprint } from "../../../shared/rentalDeliveryQuote";
import { deliveryAddressMatchesPostcode, formatDeliveryPostcode, postcodeFromAddress } from "../../../shared/deliveryPostcode";

function uncertainTransportError(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  return !message || /failed to fetch|network\s*(?:error|request failed)|connection (?:was )?lost|timed?\s*out|load failed/i.test(message);
}

export function RentalDeliveryQuotePanel({ token, booking }: { token: string; booking: any }) {
  return <DeliveryQuoteForBooking key={`${token}:${booking._id}`} token={token} booking={booking} />;
}

function DeliveryQuoteForBooking({ token, booking }: { token: string; booking: any }) {
  const [quoteReadAttempt, setQuoteReadAttempt] = useState(0);
  const [invoiceReadAttempt, setInvoiceReadAttempt] = useState(0);
  const {data:state, failed:quoteReadFailed} = useOptionalConvexQuery(api.rentalDeliveryState.adminQuote, {
    token, bookingId: booking._id, ...(quoteReadAttempt ? {readAttempt:quoteReadAttempt} : {}),
  });
  const {data:invoiceReviews, failed:invoiceReadFailed} = useOptionalConvexQuery(api.deliveryInvoice.adminReceiptReview, {
    token, bookingId: booking._id, ...(invoiceReadAttempt ? {readAttempt:invoiceReadAttempt} : {}),
  });
  const quoteTimedOut = useChatReadTimeout(state === undefined && !quoteReadFailed ? String(quoteReadAttempt) : null);
  const invoiceTimedOut = useChatReadTimeout(invoiceReviews === undefined && !invoiceReadFailed ? String(invoiceReadAttempt) : null);
  const retryInvoice = useMutation((api as any).deliveryInvoice.retryReceiptEmail);
  const createQuote = useAction(api.rentalDelivery.createQuote);
  const cancelQuote = useAction(api.rentalDelivery.cancelQuote);
  const recoverQuotePayment = useAction(api.rentalDelivery.recoverQuotePayment);
  const [open, setOpen] = useState(false);
  const [addressDraft, setAddressDraft] = useState<{ bookingId: string; sourceAddress: string; requestId?: string; value: string } | null>(null);
  const approvedDeliveryRequest = state?.authorized && state.deliveryRequest?.status === "approved" ? state.deliveryRequest : null;
  const requestedAddress = approvedDeliveryRequest?.requestedAddress;
  const deliveryAddress = addressDraft !== null && addressDraft.bookingId === booking._id && addressDraft.sourceAddress === (booking.address ?? "") && addressDraft.requestId === approvedDeliveryRequest?._id
    ? addressDraft.value : requestedAddress ?? booking.address ?? "";
  const deliveryPostcode = postcodeFromAddress(deliveryAddress);
  const addressReady = deliveryAddressMatchesPostcode(deliveryAddress, deliveryPostcode);
  const addressHintId = `delivery-quote-address-status-${booking._id}`;
  const setDeliveryAddress = (value: string) => setAddressDraft({ bookingId: booking._id, sourceAddress: booking.address ?? "", requestId: approvedDeliveryRequest?._id, value });
  const [deliveryLegs, setDeliveryLegs] = useState<"one_way" | "round_trip" | "collection_only">("round_trip");
  const requestRef = useRef<{ key: string; id: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  // This panel can remain mounted while the admin changes the selected rental.
  // Never carry a previous renter's delivery address into the next quote.
  useEffect(() => { setAddressDraft(null); }, [booking._id, booking.address]);
  useEffect(() => {
    setDeliveryLegs("round_trip");
    setOpen(false);
    setError("");
    setNotice("");
  }, [booking._id]);
  useEffect(() => {
    if (state?.deliveryRequest?.status === "approved" && state.deliveryRequest.requestedDeliveryLegs)
      setDeliveryLegs(state.deliveryRequest.requestedDeliveryLegs);
  }, [state?.deliveryRequest?.status, state?.deliveryRequest?.requestedDeliveryLegs]);
  const serverNow = useConservativeServerClock(state?.authorized ? state.serverNow : undefined, String(booking._id));
  const awaitingAcceptanceExpired = (quote: { status: string; expiresAt: number; acceptedAt?: number }) =>
    quote.status === "awaiting_acceptance" && quote.acceptedAt == null &&
    serverNow !== null && Number.isFinite(quote.expiresAt) && quote.expiresAt <= serverNow;
  const current = state?.authorized ? state.quotes.find(quote =>
    quote.status === "creating_checkout" || quote.status === "checkout_open" ||
    (quote.status === "awaiting_acceptance" && !awaitingAcceptanceExpired(quote)),
  ) : null;
  const paymentDeadlinePassed = !!current && current.status !== "awaiting_acceptance" &&
    typeof current.checkoutExpiresAt === "number" && serverNow !== null && current.checkoutExpiresAt <= serverNow;
  const showPaymentCheck = !!current && (current.recoveryNeeded || paymentDeadlinePassed && current.paymentCheckAvailable);
  const lastClosedStatus = state?.authorized && (state.lastClosedStatus ?? (state.quotes.some(awaitingAcceptanceExpired) ? "expired" : undefined));
  const closedQuoteLabel = lastClosedStatus === "failed" ? "Previous delivery payment failed."
    : lastClosedStatus === "expired" ? "Previous delivery quote expired."
    : lastClosedStatus === "declined" ? "Previous delivery quote was declined." : null;
  const latestDeliveryRequest = state?.deliveryRequest;
  const requestAllowsQuote = !latestDeliveryRequest || latestDeliveryRequest.status === "approved" && latestDeliveryRequest.requestedDeliveryLegs === deliveryLegs;
  const eligibleFulfilment = deliveryLegs === "collection_only" ? state?.collectionQuotesEnabled && booking.fulfilment === "delivery" && booking.deliveryLegs === "one_way" : booking.fulfilment === "pickup" && !booking.deliveryLegs;
  const eligible = !!state?.authorized && !current && requestAllowsQuote && (deliveryLegs === "collection_only" ? collectionQuoteStatusEligible(booking) : booking.status === "confirmed") && booking.idVerifyStatus === "verified" && eligibleFulfilment && !booking.cancellationDecision && !booking.returnDecision && !booking.activeAdditionId && !booking.activeDeliveryQuoteId && !booking.activeExtensionId && !booking.activePriceAdjustmentId && !booking.activeItemSwapId;
  const handoverNeedsConfirmation = eligible && hasUnconfirmedDeliveryHandover(booking, deliveryLegs);
  useEffect(() => { if (!eligible) setOpen(false); }, [eligible]);
  async function submit() {
    if (busy || !eligible || !addressReady || handoverNeedsConfirmation) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const requestKey = JSON.stringify({ bookingId: String(booking._id), deliveryLegs, deliveryAddress: deliveryAddress.trim() });
      const requestId = requestRef.current?.key === requestKey ? requestRef.current.id : crypto.randomUUID();
      requestRef.current = { key: requestKey, id: requestId };
      const result = await withActionDeadline(createQuote({ token, expectedAccountId: booking.accountId, bookingId: booking._id, expectedSourceAddress: booking.address ?? "", expectedBookingFingerprint: rentalDeliveryBookingFingerprint(booking), requestId, deliveryLegs, deliveryAddress }), "Delivery quote timed out");
      const label = deliveryLegs === "one_way" ? "One-way delivery" : deliveryLegs === "collection_only" ? "Return collection" : "Delivery and collection";
      const amount = formatGbp(result.amountPence / 100);
      if (!["paid", "checkout_open", "creating_checkout", "awaiting_acceptance", "declined", "expired", "failed"].includes(result.status)) {
        setError("The delivery quote status could not be confirmed. Check this rental before retrying.");
        return;
      }
      requestRef.current = null;
      setNotice(result.status === "paid" ? `${label} is already paid and active: ${amount}.` : result.status === "checkout_open" ? `${label} quote is awaiting payment: ${amount}.` : result.status === "creating_checkout" ? `${label} payment link is being prepared: ${amount}.` : result.status === "declined" ? "The renter declined this delivery quote. No delivery was added." : result.status === "expired" ? "This delivery quote expired. No delivery was added." : result.status === "failed" ? "This delivery payment failed. No delivery was added." : `${label} quote sent in the rental conversation: ${amount}.`);
      setOpen(false);
    } catch (e: any) {
      setError(uncertainTransportError(e) ? "We couldn’t confirm whether the delivery quote was sent. Check this rental and its chat before retrying; keep the same quote details." : e.message);
    } finally { setBusy(false); }
  }
  async function cancelActiveQuote(id: string) {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await withActionDeadline(cancelQuote({ token, id: id as any }), "Delivery cancellation timed out");
      if (result?.ok !== true) throw Error("Delivery cancellation response timed out or was missing");
      setNotice("Delivery quote cancelled. Any unpaid payment link is closed.");
    }
    catch (e: any) { setError(uncertainTransportError(e) ? "We couldn’t confirm whether the delivery quote was cancelled. Check its latest payment and quote status before retrying." : e.message); }
    finally { setBusy(false); }
  }
  async function recoverPayment(id: string) {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await withActionDeadline(recoverQuotePayment({ token, id: id as any }), "Delivery payment check timed out");
      setNotice(result.status === "paid" ? "Payment confirmed. Delivery is active." : result.status === "open" ? "Payment link restored in the rental chat." : result.status === "expired" ? "Unpaid link closed. Check the account credit balance." : result.status === "failed" ? "Payment failed. Delivery was not added and any reserved account credit was released." : result.status === "processing" ? "Delivery payment status is not settled yet. Check again before taking another action." : "Delivery payment needs review. Check this rental and Stripe.");
    } catch { setError("Could not confirm the delivery payment status. Check this rental and Stripe before retrying."); }
    finally { setBusy(false); }
  }
  async function retryInvoiceEmail(id: string) {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    const unconfirmed = "We couldn’t confirm the delivery invoice email was queued. Check the email record before retrying.";
    try {
      const result = await withActionDeadline(retryInvoice({ token, receiptId: id }), "Delivery invoice email retry timed out");
      if (result?.queued === true) setNotice("Delivery invoice email queued.");
      else setError(unconfirmed);
    } catch (error) {
      setError(uncertainTransportError(error) ? unconfirmed : "Invoice email could not be queued. Check the rental and email record.");
    }
    finally { setBusy(false); }
  }
  return (
    <section className="mt-3 min-w-0 rounded-2xl border border-white/15 bg-[radial-gradient(ellipse_at_bottom_right,rgba(202,153,94,.12),transparent_55%),linear-gradient(145deg,rgba(42,43,46,.96),rgba(23,24,27,.98))] p-3 shadow-[inset_0_1px_rgba(255,255,255,.09),0_16px_36px_rgba(0,0,0,.2)] backdrop-blur-xl" aria-label="Delivery quote" data-testid="admin-delivery-panel" tabIndex={-1}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5"><span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-amber-100/20 bg-amber-100/[.07] text-amber-100"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><path d="M3 6h11v10H3zM14 9h4l3 3v4h-7z"/><circle cx="7" cy="17" r="1.7"/><circle cx="18" cy="17" r="1.7"/></svg></span><div><p className="text-sm font-semibold text-white">Delivery</p><p className="mt-1 text-[11px] text-white/55">Send a quote in chat</p></div></div>
        {eligible && <button type="button" disabled={busy} aria-expanded={open} aria-controls={`delivery-quote-form-${booking._id}`} onClick={() => { setOpen(value => !value); setError(""); }} className="min-h-11 rounded-xl border border-amber-100/20 bg-amber-100/[.06] px-3 py-2 text-xs font-medium text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:opacity-40">{open ? "Close delivery quote" : "Quote delivery"}</button>}
      </div>
      {(quoteReadFailed || quoteTimedOut) && <div role="status" className="mt-3 flex flex-wrap items-center gap-2 text-xs text-amber-100">
        <p>Couldn’t load the delivery quote status.</p>
        <button type="button" className="min-h-11 rounded-xl border border-amber-100/25 px-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100" onClick={() => setQuoteReadAttempt(attempt => attempt + 1)}>Retry quote status</button>
      </div>}
      {(invoiceReadFailed || invoiceTimedOut) && <div role="status" className="mt-3 flex flex-wrap items-center gap-2 text-xs text-amber-100">
        <p>Couldn’t load delivery invoice status.</p>
        <button type="button" className="min-h-11 rounded-xl border border-amber-100/25 px-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100" onClick={() => setInvoiceReadAttempt(attempt => attempt + 1)}>Retry invoice status</button>
      </div>}
      {current && <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-amber-100/15 bg-black/15 p-2.5 text-xs text-amber-100/80">
        <span className="min-w-0 flex-1 basis-36">{current.deliveryLegs === "one_way" ? "One-way" : current.deliveryLegs === "collection_only" ? "Return collection" : "Round trip"} · {formatGbp(current.amountPence / 100)} · {current.recoveryNeeded || paymentDeadlinePassed ? "Payment needs checking" : current.status === "awaiting_acceptance" ? "Awaiting renter acceptance" : current.status === "creating_checkout" ? "Preparing payment link" : "Awaiting payment"}</span>
        {showPaymentCheck ? <button type="button" disabled={busy} onClick={() => void recoverPayment(current._id)} className="min-h-11 rounded-xl border border-amber-200/30 px-3 py-1.5 text-left font-medium text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100 disabled:opacity-40">Check and update delivery payment</button> : <button type="button" disabled={busy} onClick={() => void cancelActiveQuote(current._id)} className="min-h-11 rounded-xl px-3 underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100 disabled:opacity-40">Cancel delivery quote</button>}
        <span className="w-full text-white/50">{showPaymentCheck ? "Checks Stripe and updates this quote: a paid delivery may activate, or an unpaid link may be restored or closed." : "Checks payment first. An unpaid link closes; an already-paid delivery may be recorded instead."}</span>
      </div>}
      {eligible && !notice && closedQuoteLabel && <p className="mt-3 text-xs text-white/60">{closedQuoteLabel}</p>}
      {handoverNeedsConfirmation && <p role="status" className="mt-3 text-xs text-amber-100/85">Confirm the item handover times before sending a delivery quote.</p>}
      {latestDeliveryRequest?.status === "pending" && <p role="status" className="mt-3 text-[11px] text-amber-100/70">Review or decline the renter’s delivery request before preparing a quote.</p>}
      {latestDeliveryRequest?.status === "declined" && <p role="status" className="mt-3 text-[11px] text-white/45">The latest renter request was declined. Ask for a new request before quoting.</p>}
      {invoiceReviews?.map((invoice: any) => <div key={invoice.id} className="mt-3 rounded-xl border border-amber-200/20 bg-amber-100/[.05] p-3 text-xs text-amber-100"><p className="font-semibold">Delivery invoice · {formatGbp(invoice.amountPence / 100)}</p><p className="mt-1 text-white/60">{invoice.emailStatus === "uncertain" || invoice.emailStatus === "processing" ? "Email delivery needs checking before another send." : invoice.canRetry ? "Email could not be sent." : "Check the rental and recipient before retrying."}</p>{invoice.canRetry && <button type="button" disabled={busy} onClick={() => void retryInvoiceEmail(invoice.id)} className="mt-2 min-h-11 rounded-xl border border-amber-100/25 px-3 font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100 disabled:opacity-40">Retry invoice email</button>}</div>)}
      {notice && <p role="status" className={`mt-3 text-xs ${notice.includes("needs review") ? "text-amber-100" : "text-emerald-200"}`}>{notice}</p>}
      {open && eligible && <fieldset id={`delivery-quote-form-${booking._id}`} disabled={busy} aria-busy={busy} className="mt-3 min-w-0 space-y-3">
        <label className="block text-xs text-white/70">Full delivery address, including postcode<textarea value={deliveryAddress} onChange={e => setDeliveryAddress(e.target.value)} rows={3} maxLength={300} className="mt-1 w-full rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100" autoComplete="street-address" aria-describedby={addressHintId} readOnly={deliveryLegs === "collection_only"} /></label>
        <p id={addressHintId} className="text-xs text-white/65">{addressReady ? <>Pricing postcode <strong className="ml-1 font-semibold text-amber-100">{formatDeliveryPostcode(deliveryPostcode)}</strong></> : "Enter the street address and one UK postcode."}</p>
        <fieldset className="space-y-2 text-xs text-white/75"><legend className="mb-1 font-medium">Delivery type</legend>
          {deliveryLegs === "collection_only" && <p>Courier collection at the existing delivery address.</p>}
          {deliveryLegs !== "collection_only" && <label className="flex min-h-11 items-center gap-2.5 rounded-xl border border-white/10 bg-white/[.035] px-3 py-2 focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-amber-100"><input type="radio" name={`delivery-leg-${booking._id}`} value="round_trip" checked={deliveryLegs === "round_trip"} disabled={latestDeliveryRequest?.status === "approved"} onChange={() => setDeliveryLegs("round_trip")} className="shrink-0 accent-[#d5a474]"/><span>Round trip · deliver and collect</span></label>}
          {deliveryLegs !== "collection_only" && <label className="flex min-h-11 items-center gap-2.5 rounded-xl border border-white/10 bg-white/[.035] px-3 py-2 focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-amber-100"><input type="radio" name={`delivery-leg-${booking._id}`} value="one_way" checked={deliveryLegs === "one_way"} disabled={latestDeliveryRequest?.status === "approved"} onChange={() => setDeliveryLegs("one_way")} className="shrink-0 accent-[#d5a474]"/><span>One way · renter returns in Trafalgar Square</span></label>}
        </fieldset>
        <p className="text-[11px] leading-5 text-white/55">Added after the renter accepts the terms and pays any balance. Member savings included.</p>
        <button type="button" disabled={busy || !eligible || !addressReady || handoverNeedsConfirmation} onClick={() => void submit()} className="min-h-11 w-full rounded-xl border border-amber-100/20 bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 py-2 text-xs font-semibold text-[#21170e] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:cursor-not-allowed disabled:opacity-40">{busy ? "Calculating and sending…" : "Calculate and send quote to chat"}</button>
      </fieldset>}
      {state?.authorized && !eligible && !current && !["pending", "declined"].includes(latestDeliveryRequest?.status) && booking.status === "confirmed" && booking.fulfilment === "pickup" && <p className="mt-3 text-[11px] text-white/35">Quote unavailable while verification, settlement, or another change is pending.</p>}
      {error && <p role="alert" className="mt-3 text-xs text-rose-200">{error}</p>}
    </section>
  );
}
