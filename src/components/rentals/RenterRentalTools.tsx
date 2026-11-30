"use client";
import { useEffect, useId, useRef, useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import styles from "./RentalConversation.module.css";
import { RentalRequestHistory } from "./RentalRequestHistory";
import { SmartImage } from "@/components/SmartImage";
import { dayMs, londonDateIso } from "@/lib/dates";
import { cancellationTimingBasis, isNoRefundWithin48HoursCancellationVersion } from "@/lib/cancellationPolicy";
import { RENTAL_TIME_SLOTS } from "../../../shared/rentalWindow";
import { renterFacingError } from "@/lib/renterFacingError";
import { rentalTitle } from "@/lib/rentalPresentation";
import { normalizeDeliveryPostcode, postcodeFromAddress } from "../../../shared/deliveryPostcode";

type RequestMode = "dates" | "items" | "extension" | "cancel" | "handover" | "refund" | "delivery" | null;

export function RenterRentalTools({ token, bookingId }: { token: string; bookingId: string }) {
  return <RenterRentalToolsContent key={JSON.stringify([token, bookingId])} token={token} bookingId={bookingId} />;
}

function RenterRentalToolsContent({ token, bookingId }: { token: string; bookingId: string }) {
  const requestFormId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const focusedCreditReview = useRef(0);
  const [creditReviewFocus, setCreditReviewFocus] = useState(0);
  const [refreshKey, setRefreshKey] = useState(0);
  useEffect(() => { const timer = setInterval(() => setRefreshKey(Date.now()), 60000); return () => clearInterval(timer); }, []);
  const context = useQuery(api.rentalRequests.context, { token, bookingId: bookingId as any, refreshKey });
  const extensionState = useQuery(api.rentalExtensions.state, { token, bookingId: bookingId as any, admin: false });
  const hasCurrentExtension = extensionState?.requests.some(request => ["pending", "approved", "awaiting_payment", "refund_pending"].includes(request.status)) ?? false;
  const extensionActionLabel = hasCurrentExtension ? "View extension request" : "Choose extension dates";
  const currentCancellationTerms = isNoRefundWithin48HoursCancellationVersion(context?.cancellationTermsVersion);
  const cancellationTiming = cancellationTimingBasis(context?.cancellationKind ?? undefined, context?.cancellationTermsVersion)
    ?.replace(/London calendar days before the earliest equipment start/g, "calendar days before first item starts")
    .replace(/scheduled pickup/g, "pickup")
    .replace(/^Seven or more/, "7 or more")
    .replace(/^More than seven/, "More than 7")
    .replace(/fewer than seven/g, "under 7")
    .replace(/seven or fewer/g, "7 or fewer")
    .replace(/More than 48 hours/g, "Over 48 hours");
  const cancellation = useQuery(api.cancellationRecovery.renterStatus, { token, bookingId: bookingId as any });
  const request = useMutation(api.rentalRequests.submit);
  const prepareVerification = useMutation(api.rentalOperations.renterPrepareProposedVerification);
  const cancelUnpaid = useAction(api.checkout.cancelUnpaidByCustomer);
  const [mode, setMode] = useState<RequestMode>(null);
  const [detail, setDetail] = useState("");
  const [rescheduleDate, setRescheduleDate] = useState("");
  const [itemChangeLineIndexes, setItemChangeLineIndexes] = useState<number[]>([]);
  const [requestedAlternative, setRequestedAlternative] = useState<{ listingId: string; messageId: string; title: string } | null>(null);
  const [selectedItemSnapshot, setSelectedItemSnapshot] = useState<string[]>([]);
  const [creditOfferId, setCreditOfferId] = useState<string | null>(null);
  const [handoverKind, setHandoverKind] = useState<"pickup" | "return">("pickup");
  const [handoverTime, setHandoverTime] = useState("");
  const [handoverLineIndexes, setHandoverLineIndexes] = useState<number[]>([]);
  const [deliveryLegs, setDeliveryLegs] = useState<"one_way" | "round_trip">("round_trip");
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [deliveryPostcode, setDeliveryPostcode] = useState("");
  const [cancellationChoice, setCancellationChoice] = useState<"refund" | "credit" | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const [requestConflict, setRequestConflict] = useState(false);
  const requestId = useRef<string | null>(null);
  const actionPending = useRef(false);
  useEffect(() => {
    if (!context) return;
    setCancellationChoice(null);
    requestId.current = null;
  }, [context?.cancellationKind, context?.cancellationTermsVersion]);
  const rentalItems = context?.items ?? [];
  const canCancel = context?.direct && context.status === "pending_payment";
  const canRequestPendingCancellation = context?.canRequestPaidPendingCancellation === true;
  const canRequestChanges = context?.actionReady === true;
  const canRequestActiveReturnTime = context?.canRequestActiveReturnTime === true && context?.status === "active";
  const canRequestKitChange = context?.canRequestKitChange === true;
  const canRequestCollection = context?.canRequestCollection === true;
  const canRequestDelivery = context?.canRequestDelivery === true || canRequestCollection;
  const canPrepareKitQuote = context?.canPrepareKitQuote !== false;
  const actions = canRequestPendingCancellation
    ? [["cancel", "Review cancellation options"]]
    : canRequestChanges
      ? context?.status === "active"
      ? [["handover", "Ask to change return time"], ...(canRequestCollection ? [["delivery", "Ask about return collection"]] : [])]
      : context?.status === "confirmed"
        ? [["dates", "Ask to move all rental dates"], ...(canRequestKitChange ? [["items", "Ask to change booked items"]] : []), ...(canRequestDelivery ? [["delivery", canRequestCollection ? "Ask about return collection" : "Ask for a delivery quote"]] : []), ["handover", "Ask to change pickup or return time"], ["cancel", "Review cancellation options"]]
        : []
    : canRequestActiveReturnTime ? [["handover", "Ask to change return time"]] : canCancel ? [["cancel", "Review checkout cancellation"]] : [];
  if (context?.canRequestRefund) actions.push(["refund", "Ask the team about a refund"]);
  const modeAvailable = !!mode && !context?.locked && actions.some(([kind]) => kind === mode);
  useEffect(() => {
    if (!context || !mode || modeAvailable) return;
    setMode(null);
    setRequestConflict(false);
    setError("");
    setResult("Your rental changed. Available request options have been updated.");
    requestId.current = null;
  }, [context, mode, modeAvailable]);
  useEffect(() => {
    if (!context || !mode || !["items", "handover"].includes(mode)) return;
    if (JSON.stringify(context.items.map(item => item.selectionKey)) === JSON.stringify(selectedItemSnapshot)) return;
    setMode(null);
    setRequestConflict(false);
    setError("");
    setResult("Your booked items changed. Open the request again to review them.");
    requestId.current = null;
  }, [context, mode, selectedItemSnapshot]);
  const rescheduleStart = mode === "dates" && rescheduleDate ? dayMs(rescheduleDate) : 0;
  const preview = useQuery(api.rentalOperations.renterReschedulePreview,
    canRequestChanges && context?.status === "confirmed" && rescheduleStart > 0 && detail.trim().length >= 5
      ? { token, bookingId: bookingId as any, start: rescheduleStart, reason: detail.trim() }
      : "skip");
  const handoverReason = detail.trim();
  const handoverPreview = useQuery(api.rentalOperations.renterHandoverPreview,
    (canRequestChanges || canRequestActiveReturnTime) && mode === "handover" && handoverTime && handoverLineIndexes.length && handoverReason.length >= 5
      ? { token, bookingId: bookingId as any, lineIndexes: handoverLineIndexes, kind: handoverKind, time: handoverTime, reason: handoverReason }
      : "skip");
  function open(next: typeof mode) {
    if (actionPending.current) return;
    if (next === mode) { setMode(null); setError(""); setRequestConflict(false); return; }
    if (mode) { setRequestConflict(true); return; }
    setRequestConflict(false);
    setMode(next); setDetail(""); setRequestedAlternative(null); setRescheduleDate(""); setCancellationChoice(null); setConsent(false); setError(""); setResult(""); requestId.current = null;
    setCreditOfferId(null);
    setHandoverKind(context?.status === "active" ? "return" : "pickup"); setHandoverTime(""); setHandoverLineIndexes(next === "handover" ? context?.items?.map(item => item.index) ?? [] : []);
    setItemChangeLineIndexes(next === "items" ? context?.items?.map(item => item.index) ?? [] : []);
    setSelectedItemSnapshot(context?.items?.map(item => item.selectionKey) ?? []);
    setDeliveryLegs("round_trip");
    setDeliveryAddress(""); setDeliveryPostcode("");
  }
  function closeForm() {
    if (mode) rootRef.current?.querySelector<HTMLButtonElement>(`[data-testid="renter-request-${mode}"]`)?.focus();
    setRequestConflict(false);
    setMode(null);
  }
  useEffect(() => {
    const openFromChat = (event: Event) => {
      const choice = (event as CustomEvent<{ bookingId?: string; kind?: string; handoverKind?: string }>).detail;
      if (choice?.bookingId !== bookingId || !["handover", "dates", "delivery", "items", "cancel", "refund"].includes(choice.kind ?? "")) return;
      const controls = rootRef.current?.closest<HTMLDetailsElement>('[data-testid="renter-chat-controls"]');
      if (controls) controls.open = true;
      if (!context || context.locked || !actions.some(([kind]) => kind === choice.kind) || (choice.kind === "handover" && choice.handoverKind === "pickup" && context.status === "active")) {
        setResult("This request is not available for your rental right now. Message us here for help.");
      } else if (mode || actionPending.current) {
        setRequestConflict(true);
      } else {
        open(choice.kind as RequestMode);
        if (choice.kind === "handover" && (choice.handoverKind === "pickup" || choice.handoverKind === "return")) setHandoverKind(choice.handoverKind);
      }
      requestAnimationFrame(() => rootRef.current?.scrollIntoView({ block: "nearest", behavior: "auto" }));
    };
    window.addEventListener("dbc:open-renter-request", openFromChat);
    return () => window.removeEventListener("dbc:open-renter-request", openFromChat);
  }, [bookingId, context, mode, canRequestChanges, canRequestKitChange, canRequestDelivery, canRequestActiveReturnTime, canCancel, canRequestPendingCancellation]);
  useEffect(() => {
    const requestAlternative = (event: Event) => {
      const choice = (event as CustomEvent<{ bookingId?: string; title?: string; listingId?: string; messageId?: string }>).detail;
      if (choice?.bookingId !== bookingId || typeof choice.title !== "string" || !choice.title.trim() || typeof choice.listingId !== "string" || typeof choice.messageId !== "string" || actionPending.current) return;
      if (mode && mode !== "items") {
        setRequestConflict(true);
        return;
      }
      const text = `I'd like to discuss using ${choice.title.trim().slice(0, 200)} for this rental. Please confirm availability and any price difference.`;
      if (!context || context.locked || context.status !== "confirmed" || !canRequestChanges || !canRequestKitChange) {
        window.dispatchEvent(new CustomEvent("dbc:prefill-rental-message", { detail: { bookingId, text } }));
        return;
      }
      const controls = rootRef.current?.closest<HTMLDetailsElement>('[data-testid="renter-chat-controls"]');
      if (controls) controls.open = true;
      setMode("items"); setError(""); setResult(""); requestId.current = null;
      setRequestedAlternative({ listingId: choice.listingId, messageId: choice.messageId, title: choice.title.trim().slice(0, 200) });
      setItemChangeLineIndexes([]);
      setSelectedItemSnapshot(context.items.map(item => item.selectionKey));
      setDetail(previous => mode === "items" && previous.trim() ? `${previous.trimEnd()}\n${text}`.slice(0, 500) : text);
      requestAnimationFrame(() => {
        const field = rootRef.current?.querySelector<HTMLTextAreaElement>('[data-testid="renter-item-change-request"]');
        const form = field?.closest("form");
        const scroller = form?.closest<HTMLElement>('[aria-label="Rental conversation"]');
        if (form && window.matchMedia("(min-width: 1024px)").matches) {
          form.scrollIntoView({ block: "start", behavior: "auto" });
        } else if (scroller && form) {
          if (scroller.parentElement) scroller.parentElement.scrollTop = 0;
          scroller.scrollTop += form.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 8;
        }
        field?.focus({ preventScroll: true });
      });
    };
    window.addEventListener("dbc:request-rental-alternative", requestAlternative);
    return () => window.removeEventListener("dbc:request-rental-alternative", requestAlternative);
  }, [bookingId, context, canRequestChanges, canRequestKitChange, mode]);
  useEffect(() => {
    const openCreditReview = (event: Event) => {
      if (actionPending.current) return;
      const offer = (event as CustomEvent<{ bookingId?: string; offerId?: string; proposedCreditPence?: number }>).detail;
      if (offer?.bookingId !== bookingId || !offer.offerId) return;
      if (mode === "cancel" && creditOfferId === offer.offerId) {
        const controls = rootRef.current?.closest<HTMLDetailsElement>('[data-testid="renter-chat-controls"]');
        if (controls) controls.open = true;
        setCreditReviewFocus(value => value + 1);
        return;
      }
      if (mode) {
        setRequestConflict(true);
        return;
      }
      setMode("cancel"); setCancellationChoice(null); setConsent(false); setError(""); setResult(""); requestId.current = null;
      setCreditOfferId(offer.offerId);
      setHandoverKind("pickup"); setHandoverTime(""); setHandoverLineIndexes([]); setItemChangeLineIndexes([]);
      const controls = rootRef.current?.closest<HTMLDetailsElement>('[data-testid="renter-chat-controls"]');
      if (controls) controls.open = true;
      setCreditReviewFocus(value => value + 1);
      if (Number.isSafeInteger(offer.proposedCreditPence) && (offer.proposedCreditPence ?? 0) > 0) {
        setDetail(`Please review the proposed ${new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format((offer.proposedCreditPence ?? 0) / 100)} account-credit option shown in this chat.`);
      } else setDetail("");
    };
    window.addEventListener("dbc:open-rental-cancellation", openCreditReview);
    return () => window.removeEventListener("dbc:open-rental-cancellation", openCreditReview);
  }, [bookingId, mode, creditOfferId]);
  useEffect(() => {
    if (!creditReviewFocus || focusedCreditReview.current === creditReviewFocus || mode !== "cancel") return;
    const target = rootRef.current?.querySelector<HTMLElement>('[data-testid="renter-cancellation-summary"]');
    if (!target) return;
    target.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    target.focus({ preventScroll: true });
    focusedCreditReview.current = creditReviewFocus;
  }, [creditReviewFocus, mode, context]);
  if (!context) return null;
  if (!["pending_payment", "pending_verification", "confirmed", "active", "returned"].includes(context.status)) return <RentalRequestHistory token={token} bookingId={bookingId} />;
  async function submit() {
    if (busy || actionPending.current || !mode || !modeAvailable) return;
    if ((mode === "refund" || mode === "items" || mode === "dates" || (mode === "cancel" && !canCancel)) && detail.trim().length < 5) {
      setError("Please add at least 5 characters explaining your request.");
      return;
    }
    if (mode === "delivery" && (deliveryAddress.trim().length < 5 || deliveryPostcode.trim().length < 3)) {
      setError("Enter the delivery address and postcode so the team can prepare a quote.");
      return;
    }
    const normalizedPostcode = normalizeDeliveryPostcode(deliveryPostcode);
    const addressPostcode = postcodeFromAddress(deliveryAddress);
    if (mode === "delivery" && (!normalizedPostcode || (addressPostcode && addressPostcode !== normalizedPostcode))) {
      setError("Enter a valid UK postcode that matches the delivery address.");
      return;
    }
    if ((mode === "items" || mode === "handover") && JSON.stringify(context?.items.map(item => item.selectionKey)) !== JSON.stringify(selectedItemSnapshot)) {
      setError("Your booked items changed. Open the request again to review them.");
      return;
    }
    if (mode === "cancel" && context?.status !== "pending_payment" && !context?.cancellationKind) {
      setError("Please message the team to check your saved terms and pickup details before requesting cancellation.");
      return;
    }
    actionPending.current = true; setBusy(true); setError("");
    try {
      if (mode === "cancel" && canCancel) {
        if (!consent) throw Error("Please confirm that you have read the cancellation terms.");
        if (context!.status === "pending_payment") await cancelUnpaid({ token, bookingId: bookingId as any });
        setResult("Unpaid checkout cancelled.");
      } else {
        requestId.current ??= crypto.randomUUID();
        if (mode === "dates" && (!preview?.ok || !rescheduleStart)) throw Error("Choose a new start date and wait for the live availability check.");
        if (mode === "items" && !itemChangeLineIndexes.length) throw Error("Choose at least one booked item to change.");
        const requestDetail = mode === "delivery"
          ? `Delivery address: ${deliveryAddress.trim()}\nPostcode: ${deliveryPostcode.trim().toUpperCase()}`
          : mode === "dates"
          ? `Reschedule all items together to ${rescheduleDate}. Reason: ${detail.trim()}`
          : mode === "items"
            ? detail.trim()
          : detail.trim();
        if (mode === "handover" && !handoverPreview?.ok) throw Error(handoverPreview?.reason ?? "Choose the affected items and time, then wait for the live availability check.");
        await request({ token, bookingId: bookingId as any, requestId: requestId.current, kind: mode, detail: requestDetail, ...(mode === "dates" ? { proposedStart: rescheduleStart } : {}), ...(mode === "items" ? { itemLineIndexes: [...itemChangeLineIndexes].sort((left, right) => left - right), expectedItemKeys: [...itemChangeLineIndexes].sort((left, right) => left - right).map(index => selectedItemSnapshot[index]), ...(requestedAlternative ? { requestedAlternativeListingId: requestedAlternative.listingId as any, requestedAlternativeMessageId: requestedAlternative.messageId as any } : {}) } : {}), ...(mode === "handover" ? { handoverKind, handoverTime, handoverLineIndexes, expectedItemKeys: [...handoverLineIndexes].sort((left, right) => left - right).map(index => selectedItemSnapshot[index]) } : {}), ...(mode === "delivery" ? { deliveryLegs: canRequestCollection ? "collection_only" : deliveryLegs } : {}), ...(mode === "cancel" && context?.cancellationKind ? { displayedCancellationKind: context.cancellationKind, displayedCancellationVersion: context.cancellationTermsVersion } : {}), ...(mode === "cancel" && cancellationChoice ? { cancellationChoice } : {}), ...(mode === "cancel" && creditOfferId ? { creditOfferId: creditOfferId as any } : {}) });
        setResult(mode === "delivery" ? "Request sent with your delivery details. The team will prepare a quote; nothing is booked or charged yet." : mode === "handover" ? "Time request sent for team approval. Your booking stays unchanged until the team approves and applies it." : mode === "items" && !canPrepareKitQuote ? "Request sent for team review. Your kit, dates and payment stay unchanged while shared stock coordination is offline." : mode === "items" ? "Request sent. The team will check availability and price, then send a proposal. Nothing changes until you accept it." : mode === "refund" ? "Refund review request sent. Your booking and payment are unchanged; approval does not send money." : "Request sent for team approval. Your rental and any payment stay unchanged until the team approves and applies it.");
      }
      setMode(null); setRequestConflict(false);
    } catch (e: any) { const message=String(e?.message ?? "");const staleCancellation = mode === "cancel" && /Cancellation options changed or need a refresh/i.test(message); const uncertain=/failed to fetch|networkerror|network request failed|timed? ?out|connection (?:was )?lost/i.test(message);setError(staleCancellation ? "Cancellation options changed. Review the refreshed terms and outcome before requesting cancellation." : uncertain ? "We couldn’t confirm the result. Check this conversation or ask the team before trying again." : renterFacingError(e, "We couldn’t confirm the result. Check this conversation or ask the team before trying again.")); if (mode === "cancel") { setRefreshKey(Date.now()); if (staleCancellation) { setCancellationChoice(null); requestId.current = null; } } }
    finally { actionPending.current = false; setBusy(false); }
  }
  return <div ref={rootRef} className={`mt-3 ${styles.renterToolInputs}`} data-testid="renter-rental-tools">
    <RentalRequestHistory token={token} bookingId={bookingId} />
    {cancellation && cancellation.status !== "succeeded" && <p role="status" className="mb-3 rounded-xl border border-amber-400/20 bg-amber-400/5 p-3 text-xs text-amber-100">{cancellation.status === "attention" ? "The team is reviewing your cancellation. Please message us if you need help." : "Your cancellation is processing. We will confirm when it is complete."}</p>}
    {actions.length > 0 ? <div className={styles.requestActions} data-testid="renter-action-buttons" aria-label="Rental requests">
      <div className={styles.requestActionList} id="renter-request-action-list">
      {actions.map(([kind, label]) => <button key={kind} type="button" data-testid={`renter-request-${kind}`} aria-label={label} aria-expanded={mode === kind && modeAvailable} aria-controls={mode === kind && modeAvailable ? requestFormId : undefined} disabled={busy || context.locked} onClick={() => open(kind as typeof mode)} className={`${styles.requestAction} ${mode === kind ? styles.requestActionActive : ""} disabled:opacity-35`}>
        <svg className={styles.requestActionIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">{kind === "dates" ? <><rect x="3.5" y="5" width="17" height="16" rx="2.5"/><path d="M8 3.5v3M16 3.5v3M3.5 9.5h17M8 13h3m-3 3h6"/></> : kind === "items" ? <><path d="m12 3 8.5 4.5v9L12 21l-8.5-4.5v-9L12 3Z"/><path d="m3.8 7.8 8.2 4.5 8.2-4.5M12 12.3V21"/></> : kind === "delivery" ? <><path d="M2.5 6.5h12v10h-12zM14.5 10h4l3 3v3.5h-7z"/><circle cx="7" cy="18.5" r="1.5"/><circle cx="18.5" cy="18.5" r="1.5"/></> : kind === "handover" ? <><circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/></> : <><circle cx="12" cy="12" r="8.5"/><path d="m6 6 12 12"/></>}</svg>
        <span className={styles.requestActionDesktopLabel}>{label}</span>
        <span className={styles.requestActionMobileLabel}>{label}</span>
      </button>)}
      {canRequestChanges && (context.status === "confirmed" || context.status === "active") && <button type="button" data-testid="renter-request-extension" aria-label={extensionActionLabel} disabled={busy || context.locked || !extensionState} className={`${styles.requestAction} ${styles.mobileOnlyAction} disabled:opacity-35`} onClick={() => { window.dispatchEvent(new CustomEvent("dbc:open-rental-extension", { detail: { bookingId } })); }}>
        <svg className={styles.requestActionIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><rect x="3.5" y="5" width="17" height="16" rx="2.5"/><path d="M8 3.5v3M16 3.5v3M3.5 9.5h17M12 12v6m-3-3h6"/></svg>
        <span className={styles.requestActionDesktopLabel}>{extensionActionLabel}</span><span className={styles.requestActionMobileLabel}>{extensionActionLabel}</span>
      </button>}
      </div>
    </div> : <p data-testid="renter-actions-locked" className="rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2 text-xs text-white/45">No rental requests are available right now. Message the team for help.</p>}
    {requestConflict && <p role="alert" className="mt-2 rounded-xl border border-amber-200/25 bg-amber-200/[0.07] px-3 py-2 text-xs leading-5 text-amber-100">Finish or close your current request before opening another. Your details are unchanged.</p>}
    {actions.length > 0 && context.locked && <p role="status" data-testid="renter-actions-temporarily-locked" className="mt-2 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2 text-xs text-white/55">Rental requests are temporarily unavailable. Check this conversation or message the team.</p>}
    {canRequestChanges && !canRequestKitChange && !context.locked && context.status === "active" && <p data-testid="renter-kit-change-chat-route" className="mt-2 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2 text-xs leading-5 text-white/55">For an in-rental replacement, message the team here so it can be reviewed as a rental case.</p>}
    {mode && modeAvailable && <form id={requestFormId} aria-busy={busy} onSubmit={e => { e.preventDefault(); void submit(); }} className="mt-3 min-w-0 rounded-2xl border border-white/10 bg-[radial-gradient(ellipse_at_bottom_right,rgba(202,153,94,.12),transparent_55%),linear-gradient(145deg,rgba(42,43,46,.96),rgba(23,24,27,.98))] p-3 shadow-[inset_0_1px_rgba(255,255,255,.09),0_16px_36px_rgba(0,0,0,.2)] backdrop-blur-2xl sm:p-4">
      <fieldset disabled={busy} className="contents">
      <div className="flex min-w-0 items-center justify-between gap-3"><div className="flex min-w-0 items-center gap-2.5">{(mode === "cancel" || mode === "refund") && <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-[#e6be87]/25 bg-[#e6be87]/[.07] text-[#f1c991]"><svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><rect x="3.5" y="5.5" width="17" height="15" rx="2.5"/><path d="M8 3.5v4M16 3.5v4M3.5 10h17M9 14l6 4M15 14l-6 4"/></svg></span>}<h3 className="min-w-0 text-sm font-semibold leading-snug text-white">{mode === "cancel" ? "Cancellation options" : mode === "refund" ? "Ask for a refund review" : mode === "dates" ? "Ask to change rental dates" : mode === "handover" ? context.status === "active" ? "Ask to change return time" : "Ask to change a pickup or return time" : mode === "items" ? "Ask to change rented items" : mode === "delivery" ? "Ask for a delivery quote" : "Ask the team"}</h3></div><button type="button" disabled={busy} onClick={closeForm} className="min-h-10 min-w-12 shrink-0 rounded-full px-2 text-xs text-white/65 hover:bg-white/[0.06] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 lg:min-h-0 lg:min-w-0">Close form</button></div>
      {mode === "cancel" ? <div className="mt-2 space-y-2 text-xs leading-relaxed text-white/70">
        <section tabIndex={-1} aria-label="Cancellation terms" data-testid="renter-cancellation-summary" className="rounded-2xl border border-white/10 bg-black/15 p-3 shadow-[inset_0_1px_0_rgba(255,255,255,.04)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] font-semibold uppercase tracking-[.12em] text-white/45">Cancellation window</span>
            <a href={`/legal/cancellation?version=${encodeURIComponent(context.cancellationTermsVersion)}`} target="_blank" rel="noopener noreferrer" className="text-xs text-accent-200 underline decoration-white/25 underline-offset-2">Read your cancellation terms ↗</a>
          </div>
          <p className="mt-1 text-[10px] leading-4 text-accent-200/80">{context.status === "pending_payment" ? "Unpaid checkout" : cancellationTiming}</p>
          <p data-testid="renter-cancellation-policy-line" className="mt-2 text-sm font-medium leading-5 text-white/90">{context.status === "pending_payment" ? "Abandoning this checkout cancels the unpaid booking. Any captured payment is checked first." : !context.cancellationKind ? "We need to check your saved terms and pickup details before confirming your options. Please message the team." : currentCancellationTerms ? context.cancellationKind === "no_refund" ? "No rental refund or account credit." : context.cancellationKind === "store_credit" ? "100% account credit only · no cash refund." : "Full refund or 100% account credit." : context.cancellationKind === "full_refund" ? "Full refund under your accepted terms." : "Account credit only under your accepted terms."}</p>
          {context.status !== "pending_payment" && currentCancellationTerms && context.cancellationKind === "full_refund" && <fieldset className="mt-3 space-y-1.5">
            <legend className="mb-1 text-xs font-medium text-white/75">Choose how to receive the rental value</legend>
            <label className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 text-[11px] transition focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-amber-100 ${cancellationChoice === "refund" ? "border-[#e6be87]/55 bg-[#e6be87]/[.12] text-white" : "border-white/10 bg-white/[.035] text-white/75 hover:bg-white/[.06]"}`}><input type="radio" required name={`cancel-choice-${bookingId}`} checked={cancellationChoice === "refund"} onChange={() => { setCancellationChoice("refund"); requestId.current = null; }} className="shrink-0 accent-[#e4b77b]" /><span className="min-w-0">Refund to original payment method; used account credit is restored</span></label>
            <label className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 text-[11px] transition focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-amber-100 ${cancellationChoice === "credit" ? "border-[#e6be87]/55 bg-[#e6be87]/[.12] text-white" : "border-white/10 bg-white/[.035] text-white/75 hover:bg-white/[.06]"}`}><input type="radio" required name={`cancel-choice-${bookingId}`} checked={cancellationChoice === "credit"} onChange={() => { setCancellationChoice("credit"); requestId.current = null; }} className="shrink-0 accent-[#e4b77b]" /><span className="min-w-0">100% account credit · valid 365 days</span></label>
          </fieldset>}
        </section>
        <div className="text-[10px]">
          <details className="rounded-lg border border-white/[0.07] bg-black/10 px-2.5 py-1.5 text-white/55">
            <summary className="min-h-11 cursor-pointer py-3 text-xs text-white/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">What happens next</summary>
            <p className="mt-1.5 leading-4">{canCancel ? "Your checkout will be cancelled after the payment check. No team approval is needed." : "The team reviews your request. Your booking stays unchanged until the team processes the cancellation."}</p>
          </details>
        </div>
        {canCancel && <label className="flex items-start gap-2 rounded-lg border border-white/[0.07] bg-black/10 px-2.5 py-2 text-[11px] leading-4 text-white/70"><input required type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} className="mt-0.5" />I have read the terms and want to cancel this rental.</label>}
      </div> : mode === "dates" ? <div className="mt-3 space-y-3">
        <section aria-label="Items moving together" data-testid="renter-reschedule-items" className="rounded-2xl border border-white/10 bg-black/20 p-3">
          <div className="mb-2 flex items-center justify-between gap-2"><strong className="text-xs font-medium text-white/75">Items moving to the new dates</strong><span className="text-[10px] text-white/40">{context.items.length} {context.items.length === 1 ? "listing" : "listings"}</span></div>
          <div className="grid gap-2 sm:grid-cols-2">
            {context.items.map(item => <article key={item.index} className="flex min-w-0 items-center gap-3 rounded-xl border border-white/[0.08] bg-white/[0.025] p-2">
              <SmartImage fit="contain" src={item.heroImage ?? item.imageSources?.[0]} fallbackSources={item.imageSources} alt={`${rentalTitle(item.title)} listing photo`} className="h-16 w-20 shrink-0 rounded-lg bg-black/20" />
              <div className="min-w-0"><p className="truncate text-xs text-white/75">{rentalTitle(item.title)}</p><p className="mt-1 text-[10px] text-white/40">Qty {item.qty}</p></div>
            </article>)}
          </div>
        </section>
        <label className="block text-xs text-white/65">New rental start date · all items move together<input aria-label="New rental start date" type="date" required min={londonDateIso()} value={rescheduleDate} onChange={e => { setRescheduleDate(e.target.value); requestId.current = null; }} className="mt-1.5 block w-full rounded-xl border border-white/10 bg-[#151515] px-3 py-2.5 text-sm text-white" /></label>
        <label className="block text-xs text-white/65">Reason<textarea aria-label="Reschedule reason" required minLength={5} maxLength={500} value={detail} onChange={e => { setDetail(e.target.value); requestId.current = null; }} placeholder="Why do you need to move the rental?" className="mt-1.5 w-full rounded-xl bg-[#151515] p-3 text-sm text-white" /></label>
        {rescheduleDate && (detail.trim().length < 5 ? <p role="status" className="text-xs text-white/45">Add a short reason to check availability.</p> : preview === undefined ? <p role="status" className="text-xs text-white/45">Checking availability…</p> : preview.ok ? <p role="status" className="text-xs text-emerald-200">Available now, but not reserved. Your dates change only when the team approves and confirms your request.</p> : <p role="status" className="text-xs text-amber-200">{preview.reason ?? "These dates are not currently available."}</p>)}
        {preview && !preview.ok && preview.needsReverification && <button type="button" disabled={busy} onClick={async()=>{setBusy(true);setError("");try{await prepareVerification({token,bookingId:bookingId as any,start:rescheduleStart});window.location.assign(`/account/verification/${encodeURIComponent(bookingId)}`);}catch(error){setError(renterFacingError(error,"Could not prepare verification. Please try again."));}finally{setBusy(false);}}} className="min-h-11 rounded-xl border border-amber-200/30 bg-amber-200/10 px-4 py-2 text-xs font-semibold text-amber-100 disabled:opacity-40">{busy ? "Preparing…" : "Verify for these dates"}</button>}
      </div> : mode === "handover" ? <div className="mt-3 space-y-3">
        <label className="block text-xs text-white/65">Change<select data-testid="renter-handover-kind" aria-label="Time to change" value={handoverKind} onChange={e => { setHandoverKind(e.target.value as "pickup" | "return"); requestId.current = null; }} className="mt-1.5 block w-full rounded-xl border border-white/10 bg-[#151515] px-3 py-2.5 text-sm text-white">
          {context.status === "confirmed" && <option value="pickup">Pickup time</option>}<option value="return">Return time</option>
        </select></label>
        <fieldset data-testid="renter-handover-items" className="grid gap-2 rounded-2xl border border-white/10 bg-black/20 p-3">
          <legend className="px-1 text-xs font-medium text-white/75">Items affected</legend>
          <label className="flex min-h-10 items-center gap-2 text-xs text-white/75"><input data-testid="renter-handover-all" type="checkbox" checked={handoverLineIndexes.length === context.items.length} onChange={e => { setHandoverLineIndexes(e.target.checked ? context.items.map(item => item.index) : []); requestId.current = null; }} />All items</label>
          {context.items.map(item => <label key={item.index} className="flex min-w-0 items-center gap-3 rounded-xl border border-white/[.08] bg-white/[.025] p-2 text-xs text-white/70">
            <input data-testid={`renter-handover-item-${item.index}`} type="checkbox" checked={handoverLineIndexes.includes(item.index)} onChange={e => { setHandoverLineIndexes(current => e.target.checked ? [...current, item.index].sort((a,b) => a-b) : current.filter(index => index !== item.index)); requestId.current = null; }} />
            <SmartImage fit="contain" src={item.heroImage ?? item.imageSources?.[0]} fallbackSources={item.imageSources} alt={`${rentalTitle(item.title)} listing photo`} className="h-12 w-16 shrink-0 rounded-lg bg-black/20" />
            <span className="min-w-0 flex-1"><span className="block truncate">{item.qty}× {rentalTitle(item.title)}</span><span className="mt-1 block text-[10px] text-white/40">Current {handoverKind}: {handoverKind === "pickup" ? item.pickupTime ?? "not set" : item.returnTime ?? "not set"}</span></span>
          </label>)}
        </fieldset>
        <label className="block text-xs text-white/65">New {handoverKind} time<select data-testid="renter-handover-time" aria-label={`New ${handoverKind} time`} required value={handoverTime} onChange={e => { setHandoverTime(e.target.value); requestId.current = null; }} className="mt-1.5 block w-full rounded-xl border border-white/10 bg-[#151515] px-3 py-2.5 text-sm text-white"><option value="">Choose a time</option>{RENTAL_TIME_SLOTS.map(time => <option key={time} value={time}>{time}</option>)}</select></label>
        <label className="block text-xs text-white/65">Why do you need to change the time?<textarea data-testid="renter-handover-reason" aria-label="Time change reason" required minLength={5} maxLength={500} value={detail} onChange={e => { setDetail(e.target.value); requestId.current = null; }} placeholder="Tell us what needs to change" className="mt-1.5 w-full rounded-xl bg-[#151515] p-3 text-sm text-white" /></label>
        {!handoverTime || !handoverLineIndexes.length || handoverReason.length < 5 ? <p className="text-xs text-white/45">Choose a time and affected items, then tell us why.</p> : handoverPreview === undefined ? <p role="status" className="text-xs text-white/45">Checking availability…</p> : handoverPreview.ok ? <p role="status" className="text-xs text-emerald-200">Available now, but not reserved. Your time changes only when the team approves and confirms your request.</p> : <p role="status" className="text-xs text-amber-200">{handoverPreview.reason ?? "That time is not currently available."}</p>}
      </div> : mode === "delivery" ? <div className="mt-3 space-y-3" data-testid="renter-delivery-request">
        {canRequestCollection ? <p className="text-xs text-white/70">Ask the team about collecting your equipment. Your existing return arrangements stay unchanged until confirmed.</p> : <fieldset className="grid gap-2 text-xs text-white/75">
          <legend className="mb-1 font-medium">What should we quote?</legend>
          <label className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 transition ${deliveryLegs === "round_trip" ? "border-accent-300/35 bg-accent-300/[0.06]" : "border-white/[0.08] bg-black/10"}`}><input type="radio" name={`renter-delivery-legs-${bookingId}`} value="round_trip" checked={deliveryLegs === "round_trip"} onChange={() => { setDeliveryLegs("round_trip"); requestId.current = null; }} /><span><strong className="block font-medium text-white/85">Delivery + collection</strong><span className="text-[10px] text-white/45">Courier delivers and collects the kit.</span></span></label>
          <label className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 transition ${deliveryLegs === "one_way" ? "border-accent-300/35 bg-accent-300/[0.06]" : "border-white/[0.08] bg-black/10"}`}><input type="radio" name={`renter-delivery-legs-${bookingId}`} value="one_way" checked={deliveryLegs === "one_way"} onChange={() => { setDeliveryLegs("one_way"); requestId.current = null; }} /><span><strong className="block font-medium text-white/85">One-way delivery</strong><span className="text-[10px] text-white/45">You return the kit at the agreed Trafalgar Square point.</span></span></label>
        </fieldset>}
        <label className="block text-xs text-white/75">Delivery address<textarea data-testid="renter-delivery-address" required minLength={5} maxLength={250} rows={2} autoComplete="street-address" value={deliveryAddress} onChange={event => { setDeliveryAddress(event.target.value); requestId.current = null; }} placeholder="Building and street" className="mt-1.5 w-full rounded-xl border border-white/10 bg-black/20 p-3 text-sm text-white placeholder:text-white/35" /></label>
        <label className="block text-xs text-white/75">Postcode<input data-testid="renter-delivery-postcode" required minLength={3} maxLength={12} autoComplete="postal-code" value={deliveryPostcode} onChange={event => { setDeliveryPostcode(event.target.value); requestId.current = null; }} placeholder="e.g. SW1A 1AA" className="mt-1.5 w-full rounded-xl border border-white/10 bg-black/20 p-3 text-sm uppercase text-white placeholder:normal-case placeholder:text-white/35" /></label>
        <p className="rounded-xl border border-white/[0.08] bg-black/15 px-3 py-2.5 text-[11px] leading-4 text-white/55">{canRequestCollection ? "The team will follow up in this chat. No collection or payment is arranged by this request." : "Your details are sent privately in this chat. Nothing is booked or charged yet; you’ll review the terms before paying."}</p>
      </div> : <p className="mt-2 text-xs text-white/50">{mode === "items" ? "Tell us which items and quantities to add or remove." : "Your request is checked before any rental or payment changes."}</p>}
      {mode === "items" && <section aria-label="Select items for a kit change" data-testid="renter-item-change-items" className="mt-4 min-w-0">
        <div className="mb-2 grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2"><div className="min-w-0"><h4 className="text-xs font-semibold text-white/90">Select items</h4><p className="mt-0.5 text-[11px] leading-4 text-white/55">Choose what to change.</p></div><label className="flex min-h-11 cursor-pointer items-center gap-2 whitespace-nowrap text-xs text-white/75"><input data-testid="renter-item-change-all" type="checkbox" className="h-4 w-4 accent-[#e7bd85]" checked={itemChangeLineIndexes.length === context.items.length} onChange={event => { setItemChangeLineIndexes(event.target.checked ? context.items.map(item => item.index) : []); requestId.current = null; }} />All items</label></div>
        <div className="grid gap-2 sm:grid-cols-2">{context.items.map(item => {
          const originalReturnDate = item.end ? new Date(item.end).toLocaleDateString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short" }) : "Scheduled return";
          return <label key={item.index} data-testid={`renter-item-change-${item.index}`} className={`flex min-w-0 cursor-pointer items-center gap-2.5 rounded-xl border p-2.5 transition ${itemChangeLineIndexes.includes(item.index) ? "border-[#d8ae7a]/40 bg-[#d8ae7a]/[0.08]" : "border-white/[0.1] bg-black/15 hover:border-white/20"}`}>
            <input type="checkbox" className="h-4 w-4 shrink-0 accent-[#e7bd85]" checked={itemChangeLineIndexes.includes(item.index)} onChange={event => { setItemChangeLineIndexes(current => event.target.checked ? [...current, item.index].sort((a, b) => a - b) : current.filter(index => index !== item.index)); requestId.current = null; }} />
            <SmartImage fit="contain" src={item.heroImage ?? item.imageSources?.[0]} fallbackSources={item.imageSources} alt={`${rentalTitle(item.title)} listing photo`} className="h-12 w-12 shrink-0 rounded-lg bg-black/25 sm:h-14 sm:w-16" />
            <span className="min-w-0 flex-1"><span className="block text-xs font-medium leading-4 text-white/90 [overflow-wrap:anywhere]">{item.qty}× {rentalTitle(item.title)}</span><span className="mt-1 block text-[11px] leading-4 text-white/60">Original return · {originalReturnDate}{item.returnTime ? ` · ${item.returnTime}` : ""}</span></span>
          </label>;
        })}</div>
        {requestedAlternative && <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e7bd85]/25 bg-[#e7bd85]/[.06] px-3 py-2 text-xs text-[#f6dfc1]"><span>Suggested replacement: {requestedAlternative.title}</span><button type="button" onClick={() => { setRequestedAlternative(null); requestId.current = null; }} className="min-h-10 underline underline-offset-2">Remove suggestion</button></div>}
        <label className="mt-3 block text-[11px] text-white/70">What would you like changed?<textarea data-testid="renter-item-change-request" aria-label="Requested kit changes" required minLength={5} maxLength={500} value={detail} onChange={e => { setDetail(e.target.value); requestId.current = null; }} placeholder="Name the item or alternative you need, and the quantity." className="mt-1.5 w-full rounded-xl border border-white/10 bg-[#151515] p-3 text-sm text-white placeholder:text-white/35" /></label>
        <p role="note" className="mt-2 rounded-xl border border-[#d8ae7a]/15 bg-[#d8ae7a]/[0.04] px-3 py-2 text-[10px] leading-4 text-white/60">{canPrepareKitQuote ? "The team will check availability and price, then send a proposal." : "Your request reaches the team for review. Live stock checks and quotes are temporarily unavailable."} Your kit stays the same until you accept a proposal. Return the current items at the original booked time unless the team confirms a new time.</p>
      </section>}
      {(mode === "cancel" && !canCancel) && <label className="mt-2 block text-xs text-white/70">Why do you need to cancel?<textarea aria-label="Cancellation request details" required minLength={5} maxLength={500} rows={2} value={detail} onChange={e => { setDetail(e.target.value); requestId.current = null; }} placeholder="Tell us briefly why you need to cancel." className="mt-1.5 h-14 w-full resize-y rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-xs text-white placeholder:text-white/40" /></label>}
      {mode === "refund" && <div className="mt-3 space-y-2"><p className="rounded-xl border border-white/[0.08] bg-white/[0.025] px-3 py-2 text-[11px] leading-4 text-white/60">Ask the team to review a possible rental-charge refund. This does not cancel the rental or send money; any amount and settlement are confirmed separately under your accepted terms.</p><label className="block text-xs text-white/65">Why should we review this?<textarea aria-label="Refund review reason" required minLength={5} maxLength={500} rows={3} value={detail} onChange={e => { setDetail(e.target.value); requestId.current = null; }} placeholder="Tell us briefly what happened." className="mt-1.5 w-full rounded-xl border border-white/10 bg-black/20 p-3 text-sm text-white placeholder:text-white/40" /></label></div>}
      <button disabled={busy || (mode === "items" && (!itemChangeLineIndexes.length || detail.trim().length < 5)) || (mode === "refund" && detail.trim().length < 5) || (mode === "cancel" && canCancel && !consent) || (mode === "cancel" && !canCancel && currentCancellationTerms && context.cancellationKind === "full_refund" && !cancellationChoice) || (mode === "dates" && (!preview?.ok || detail.trim().length < 5)) || (mode === "handover" && (!handoverTime || !handoverLineIndexes.length || handoverReason.length < 5 || !handoverPreview?.ok)) || (mode === "delivery" && !canRequestDelivery)} className={`mt-3 min-h-11 max-w-full rounded-xl border px-4 py-2 text-xs font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:cursor-not-allowed ${mode === "cancel" ? "border-rose-300/35 bg-rose-600 text-white hover:bg-rose-500 disabled:border-rose-300/25 disabled:bg-rose-950/80 disabled:text-rose-100/90 disabled:opacity-100" : "border-amber-100/20 bg-gradient-to-r from-[#ffda90] to-[#c99452] text-[#21170e] hover:brightness-110 disabled:opacity-40"}`}>{busy ? mode === "cancel" && canCancel ? "Cancelling checkout…" : "Sending…" : mode === "cancel" && canCancel ? "Cancel unpaid checkout" : mode === "cancel" ? "Request cancellation" : mode === "dates" ? "Send date change request" : mode === "handover" ? "Request time change" : mode === "items" ? "Send kit change request" : mode === "refund" ? "Send refund request" : mode === "delivery" ? "Request delivery quote" : "Send request"}</button>
      </fieldset>
    </form>}
    {error && <p role="alert" className="mt-2 text-xs text-rose-300">{error}</p>}
    {result && <p role="status" className="mt-2 text-xs text-emerald-300">{result}</p>}
  </div>;
}
