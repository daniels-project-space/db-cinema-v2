"use client";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useAction, useConvex, useMutation } from "convex/react";
import type { FunctionArgs } from "convex/server";
import { api } from "@cvx/_generated/api";
import styles from "./RentalConversation.module.css";
import { RentalRequestHistory } from "./RentalRequestHistory";
import { RenterCancellationOptions } from "./RenterCancellationOptions";
import { SmartImage } from "@/components/SmartImage";
import { dayMs, londonDateIso } from "@/lib/dates";
import { isNoRefundWithin48HoursCancellationVersion } from "@/lib/cancellationPolicy";
import { RENTAL_TIME_SLOTS } from "../../../shared/rentalWindow";
import { rentalClockLabel } from "../../../shared/rentalHandover";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { useConservativeServerClock } from "@/lib/useConservativeServerClock";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import { renterFacingError } from "@/lib/renterFacingError";
import { withActionDeadline } from "@/lib/withActionDeadline";
import { assertUnpaidCancellationReceipt } from "@/lib/unpaidCancellationReceipt";
import { formatGbp } from "@/lib/pricing";
import { rentalTitle } from "@/lib/rentalPresentation";
import { normalizeDeliveryPostcode, postcodeFromAddress } from "../../../shared/deliveryPostcode";
import { checkoutActionOutcomeUnknown } from "../../../shared/checkoutQuoteError";
import { availableRenterRequestActions, normalizeRenterChatAction, renterRequestActionAvailable, type RenterChatAction } from "../../../shared/renterChatAction";
import { ClosedDayNotice } from "@/components/HolidayHours";

type RequestMode = "dates" | "items" | "extension" | "cancel" | "handover" | "refund" | "delivery" | null;
type ReplacementRequest = FunctionArgs<typeof api.rentalRequests.requestActiveReplacement>;
type RentalRequestPayload = FunctionArgs<typeof api.rentalRequests.submit>;
type RequestedAlternative = { listingId: string; messageId: string; title: string };
type KitChangeDraft = { detail: string; alternative: RequestedAlternative | null; selectedIndexes: number[]; itemKeys: string[] };
class IncompleteRentalRequestReceipt extends Error {}
const handoverDateLabel = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function RenterRentalTools({ token, bookingId, embeddedInDialog = false }: { token: string; bookingId: string; embeddedInDialog?: boolean }) {
  return <RenterRentalToolsContent key={JSON.stringify([token, bookingId])} token={token} bookingId={bookingId} embeddedInDialog={embeddedInDialog} />;
}

function RenterRentalToolsContent({ token, bookingId, embeddedInDialog }: { token: string; bookingId: string; embeddedInDialog: boolean }) {
  const requestFormId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const focusedCreditReview = useRef(0);
  const [creditReviewFocus, setCreditReviewFocus] = useState(0);
  const [refreshKey, setRefreshKey] = useState(0);
  useEffect(() => {
    const refresh = () => { if (!document.hidden) setRefreshKey(Date.now()); };
    const timer = setInterval(refresh, 60000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  const [previewReadAttempt, setPreviewReadAttempt] = useState(0);
  const previewRetryFocus = useRef<"dates" | "handover" | null>(null);
  const previewRetryArgs = previewReadAttempt ? { readAttempt: previewReadAttempt } : {};
  const { data: currentContext, failed: contextFailed } = useOptionalConvexQuery(api.rentalRequests.context,
    { token, bookingId: bookingId as any, refreshKey });
  const lastContext = useRef<typeof currentContext>(undefined);
  useLayoutEffect(() => {
    if (currentContext !== undefined) lastContext.current = currentContext;
  }, [currentContext]);
  const context = currentContext === undefined ? lastContext.current : currentContext;
  const contextNeedsRefresh = currentContext === undefined;
  const contextTimedOut = useChatReadTimeout(contextNeedsRefresh && !contextFailed
    ? JSON.stringify([token, bookingId, refreshKey]) : null);
  const contextCanRetry = contextFailed || contextTimedOut;
  const [recoveringContext, setRecoveringContext] = useState(false);
  const restoreContextFocus = useRef(false);
  useEffect(() => {
    if (!recoveringContext || currentContext === undefined) return;
    setRecoveringContext(false);
    if (restoreContextFocus.current && document.activeElement === document.body) rootRef.current?.focus();
    restoreContextFocus.current = false;
  }, [currentContext, recoveringContext]);
  const currentCancellationTerms = isNoRefundWithin48HoursCancellationVersion(context?.cancellationTermsVersion);
  const request = useMutation(api.rentalRequests.submit);
  const convex = useConvex();
  const prepareVerification = useMutation(api.rentalOperations.renterPrepareProposedVerification);
  const cancelUnpaid = useAction(api.checkout.cancelUnpaidByCustomer);
  const [mode, setMode] = useState<RequestMode>(null);
  const [showReplacement, setShowReplacement] = useState(false);
  const [chatChoice, setChatChoice] = useState<RenterChatAction | null>(null);
  const [detail, setDetail] = useState("");
  const [rescheduleDate, setRescheduleDate] = useState("");
  const [itemChangeLineIndexes, setItemChangeLineIndexes] = useState<number[]>([]);
  const [requestedAlternative, setRequestedAlternative] = useState<RequestedAlternative | null>(null);
  const kitChangeDraft = useRef<KitChangeDraft | null>(null);
  const [selectedItemSnapshot, setSelectedItemSnapshot] = useState<string[]>([]);
  const [bookedItemsChanged, setBookedItemsChanged] = useState(false);
  const [creditOffer, setCreditOffer] = useState<{ id: string; amountPence: number } | null>(null);
  const creditOfferId = creditOffer?.id;
  const { data: currentCreditOffer, failed: creditOfferQueryFailed } = useOptionalConvexQuery(api.rentalCreditOffers.get,
    mode === "cancel" && creditOfferId ? { token, offerId: creditOfferId as any } : "skip");
  const creditOfferReadTimedOut = useChatReadTimeout(mode === "cancel" && creditOfferId && currentCreditOffer === undefined && !creditOfferQueryFailed
    ? JSON.stringify([token, bookingId, creditOfferId]) : null);
  const creditOfferCheckFailed = creditOfferQueryFailed || creditOfferReadTimedOut;
  const readCreditOfferClock = useRef<(() => number | null) | null>(null);
  const creditOfferStatus = useRef<HTMLParagraphElement>(null);
  const creditOfferSubmitFocused = useRef(false);
  const creditOfferNow = useConservativeServerClock(currentCreditOffer?.serverNow, JSON.stringify([token, bookingId, creditOfferId]), readCreditOfferClock);
  const creditOfferMatches = !!creditOffer && !!currentCreditOffer &&
    currentCreditOffer.bookingId === bookingId && currentCreditOffer.amountPence === creditOffer.amountPence &&
    currentCreditOffer.status === "offered" && currentCreditOffer.eligible &&
    currentCreditOffer.enabled && !currentCreditOffer.processing && Number.isFinite(currentCreditOffer.expiresAt);
  const creditOfferChecking = !creditOfferCheckFailed && (currentCreditOffer === undefined || creditOfferMatches && creditOfferNow === null);
  const creditOfferDeadline = creditOfferMatches ? currentCreditOffer?.expiresAt ?? null : null;
  const creditOfferReady = creditOfferDeadline !== null && creditOfferNow !== null && creditOfferNow < creditOfferDeadline;
  useLayoutEffect(() => {
    if (mode !== "cancel" || creditOfferReady || !creditOfferSubmitFocused.current) return;
    creditOfferSubmitFocused.current = false;
    if (document.activeElement === document.body) creditOfferStatus.current?.focus();
  }, [mode, creditOfferReady]);
  const [handoverKind, setHandoverKind] = useState<"pickup" | "return">("pickup");
  const [handoverTime, setHandoverTime] = useState("");
  const [handoverChangedToReturn, setHandoverChangedToReturn] = useState(false);
  const [handoverLineIndexes, setHandoverLineIndexes] = useState<number[]>([]);
  const [deliveryLegs, setDeliveryLegs] = useState<"one_way" | "round_trip">("round_trip");
  const [deliveryDraftForCollection, setDeliveryDraftForCollection] = useState(false);
  const [deliveryOptionsChanged, setDeliveryOptionsChanged] = useState(false);
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [deliveryPostcode, setDeliveryPostcode] = useState("");
  const [cancellationChoice, setCancellationChoice] = useState<"refund" | "credit" | null>(null);
  const [consent, setConsent] = useState(false);
  const [unconfirmedUnpaidCancellation, setUnconfirmedUnpaidCancellation] = useState(false);
  const [unpaidReceiptMissing, setUnpaidReceiptMissing] = useState(false);
  const unpaidReceiptButton = useRef<HTMLButtonElement>(null);
  const unpaidCancellationAttempt = useRef(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const resultNotice = useRef<HTMLParagraphElement>(null);
  const focusConfirmedResult = useRef(false);
  const focusUnconfirmedRetry = useRef(false);
  useEffect(() => {
    if (!result || !resultNotice.current || !focusConfirmedResult.current) return;
    focusConfirmedResult.current = false;
    const active = document.activeElement;
    if (active === document.body || active === unpaidReceiptButton.current || (active instanceof HTMLElement && active.dataset.testid === "send-renter-rental-request" &&
        rootRef.current?.contains(active))) resultNotice.current.focus({ preventScroll: true });
  }, [result]);
  const resultStatus = result && <p ref={resultNotice} data-testid="renter-request-result" tabIndex={-1} role="status" className="mt-2 rounded text-xs text-emerald-300 focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-amber-100">{result}</p>;
  const [requestConflict, setRequestConflict] = useState(false);
  const [unconfirmedRequests, setUnconfirmedRequests] = useState<Partial<Record<RentalRequestPayload["kind"], RentalRequestPayload>>>({});
  const [unconfirmedRequestItems, setUnconfirmedRequestItems] = useState<Partial<Record<"handover" | "items", { index: number; title: string; qty: number }[]>>>({});
  const unconfirmedDateRequest = unconfirmedRequests.dates;
  const unconfirmedCancellation = unconfirmedRequests.cancel;
  const requestId = useRef<string | null>(null);
  const submittedRequest = useRef<{ signature: string; id: string } | null>(null);
  const pendingRequestReceipts = useRef(new Map<RentalRequestPayload["kind"], symbol>());
  const currentMode = useRef(mode);
  currentMode.current = mode;
  const uncertainMode = useRef<RequestMode>(null);
  const actionPending = useRef(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const lastCancellationWindow = useRef<string | null>(null);
  const [cancellationWindowChanged, setCancellationWindowChanged] = useState(false);
  useEffect(() => {
    if (mode !== "cancel") {
      lastCancellationWindow.current = null;
      setCancellationWindowChanged(false);
      return;
    }
    if (!context || unconfirmedCancellation) return;
    const window = JSON.stringify([context.status, context.cancellationKind, context.cancellationTermsVersion]);
    const previousWindow = lastCancellationWindow.current;
    lastCancellationWindow.current = window;
    if (previousWindow === null || previousWindow === window) return;
    setCancellationWindowChanged(true);
    setCancellationChoice(null);
    setConsent(false);
    requestId.current = null;
  }, [mode, context, unconfirmedCancellation]);
  const rentalItems = context?.items ?? [];
  const canCancel = context?.status === "pending_payment" && (context.canCancelUnpaidCheckout ?? context.direct);
  const canRequestPendingCancellation = context?.canRequestPaidPendingCancellation === true;
  const canRequestChanges = context?.actionReady === true || context?.canRequestPendingDateChange === true;
  const canRequestActiveReturnTime = context?.canRequestActiveReturnTime === true && context?.status === "active";
  const canRequestKitChange = context?.canRequestKitChange === true;
  const canRequestCollection = context?.canRequestCollection === true;
  const canRequestDelivery = context?.canRequestDelivery === true || canRequestCollection;
  const canPrepareKitQuote = context?.canPrepareKitQuote !== false;
  const actions = availableRenterRequestActions(context && { ...context, locked: false });
  const modeSupported = !!mode && actions.some(action => action.kind === mode);
  const modeAvailable = modeSupported && !context?.locked && !contextNeedsRefresh;
  const retryingDates = mode === "dates" && !!unconfirmedDateRequest;
  const retryingCancellation = mode === "cancel" && !!unconfirmedCancellation;
  const originalRequest = mode ? unconfirmedRequests[mode] : undefined;
  const checkingOnly = !!originalRequest && !modeAvailable;
  useLayoutEffect(() => {
    if (busy || !focusUnconfirmedRetry.current) return;
    focusUnconfirmedRetry.current = false;
    if (document.activeElement === document.body) {
      rootRef.current?.querySelector<HTMLButtonElement>('[data-testid="send-renter-rental-request"]:enabled')?.focus();
    }
  }, [busy]);
  const originalRequestItems = mode === "items" || mode === "handover" ? unconfirmedRequestItems[mode] : undefined;
  const deliveryDraftStale = mode === "delivery" && deliveryDraftForCollection !== canRequestCollection;
  useEffect(() => {
    if (!deliveryDraftStale || !modeAvailable || originalRequest || busy) return;
    setDeliveryDraftForCollection(canRequestCollection);
    setDeliveryOptionsChanged(true);
    setDeliveryLegs("round_trip");
    setDeliveryAddress("");
    setDeliveryPostcode("");
    setError("");
    requestId.current = null;
  }, [deliveryDraftStale, modeAvailable, originalRequest, busy, canRequestCollection]);
  const pickupRequestEnded = mode === "handover" && handoverKind === "pickup" && context?.status === "active";
  useEffect(() => {
    if (!pickupRequestEnded || !modeAvailable || originalRequest || busy) return;
    setHandoverKind("return");
    setHandoverTime("");
    setHandoverChangedToReturn(true);
    setError("");
    requestId.current = null;
  }, [pickupRequestEnded, modeAvailable, originalRequest, busy]);
  useEffect(() => {
    if (!context || contextNeedsRefresh || context.locked || !mode || modeSupported || originalRequest || unconfirmedUnpaidCancellation || busy) return;
    setMode(null);
    setRequestConflict(false);
    setError("");
    setResult("Your rental changed. Available request options have been updated.");
    requestId.current = null;
  }, [context, contextNeedsRefresh, mode, modeSupported, originalRequest, unconfirmedUnpaidCancellation, busy]);
  useLayoutEffect(() => {
    if (!unconfirmedUnpaidCancellation || busy || document.activeElement !== document.body) return;
    unpaidReceiptButton.current?.focus();
  }, [unconfirmedUnpaidCancellation, busy]);
  const itemSelectionStale = !!context && (mode === "items" || mode === "handover") &&
    JSON.stringify(context.items.map(item => item.selectionKey)) !== JSON.stringify(selectedItemSnapshot);
  useEffect(() => {
    if (!context || !itemSelectionStale || !modeAvailable || originalRequest || busy) return;
    setSelectedItemSnapshot(context.items.map(item => item.selectionKey));
    setHandoverLineIndexes([]);
    setItemChangeLineIndexes([]);
    setBookedItemsChanged(true);
    setRequestConflict(false);
    setError("");
    requestId.current = null;
  }, [context, itemSelectionStale, modeAvailable, originalRequest, busy]);
  const rescheduleStart = mode === "dates" && rescheduleDate ? dayMs(rescheduleDate) : 0;
  const { data: preview, failed: datePreviewFailed } = useOptionalConvexQuery(api.rentalOperations.renterReschedulePreview,
    modeAvailable && canRequestChanges && (context?.status === "confirmed" || context?.status === "pending_verification" && context?.canRequestPendingDateChange === true) && rescheduleStart > 0 && detail.trim().length >= 5
      ? { token, bookingId: bookingId as any, start: rescheduleStart, reason: detail.trim(), ...previewRetryArgs }
      : "skip");
  const reviewedDates = preview?.ok && preview.start === rescheduleStart &&
    typeof preview.end === "number" && Number.isSafeInteger(preview.end) && typeof preview.controlsSnapshot === "string"
    ? { returnDay: preview.end, snapshot: preview.controlsSnapshot } : null;
  const handoverReason = detail.trim();
  const { data: handoverPreview, failed: handoverPreviewFailed } = useOptionalConvexQuery(api.rentalOperations.renterHandoverPreview,
    modeAvailable && (canRequestChanges || canRequestActiveReturnTime) && mode === "handover" && !pickupRequestEnded && !itemSelectionStale && handoverTime && handoverLineIndexes.length && handoverReason.length >= 5
      ? { token, bookingId: bookingId as any, lineIndexes: handoverLineIndexes, kind: handoverKind, time: handoverTime, reason: handoverReason, ...previewRetryArgs }
      : "skip");
  const reviewedHandover = handoverPreview?.ok && handoverPreview.kind === handoverKind &&
    handoverPreview.time === handoverTime && handoverPreview.controlsSnapshot &&
    handoverPreview.lineIndexes?.length === handoverLineIndexes.length &&
    handoverPreview.lineIndexes.every((index, position) => index === handoverLineIndexes[position])
    ? handoverPreview.controlsSnapshot : null;
  const activePreview = mode === "dates" ? preview : handoverPreview;
  const activePreviewFailed = mode === "dates" ? datePreviewFailed : handoverPreviewFailed;
  useLayoutEffect(() => {
    if (!previewRetryFocus.current) return;
    if (previewRetryFocus.current !== mode) {
      previewRetryFocus.current = null;
      return;
    }
    if (activePreview === undefined && !activePreviewFailed) return;
    previewRetryFocus.current = null;
    if (document.activeElement !== document.body) return;
    rootRef.current?.querySelector<HTMLElement>(
      activePreviewFailed ? '[data-testid="renter-request-preview-error"] button' :
        (mode === "handover" ? reviewedHandover : reviewedDates) ? '[data-testid="send-renter-rental-request"]:enabled' : '[data-renter-request-availability]',
    )?.focus();
  }, [mode, activePreview, activePreviewFailed, reviewedHandover, reviewedDates]);
  useLayoutEffect(() => {
    if (mode !== "items" || originalRequest || itemSelectionStale) return;
    kitChangeDraft.current = detail.trim() || requestedAlternative ? {
      detail, alternative: requestedAlternative, selectedIndexes: itemChangeLineIndexes, itemKeys: selectedItemSnapshot,
    } : null;
  }, [mode, originalRequest, itemSelectionStale, detail, requestedAlternative, itemChangeLineIndexes, selectedItemSnapshot]);
  function restoreKitChangeDraft() {
    const saved = kitChangeDraft.current;
    const itemKeys = context?.items.map(item => item.selectionKey) ?? [];
    const itemsChanged = !!saved && JSON.stringify(saved.itemKeys) !== JSON.stringify(itemKeys);
    setDetail(saved?.detail ?? "");
    setRequestedAlternative(saved?.alternative ?? null);
    setItemChangeLineIndexes(itemsChanged ? [] : saved?.selectedIndexes ?? (context?.items.map(item => item.index) ?? []));
    setSelectedItemSnapshot(itemKeys);
    setBookedItemsChanged(itemsChanged);
  }
  function resetKitChangeDraft() {
    kitChangeDraft.current = null;
    setDetail("");
    setRequestedAlternative(null);
    setItemChangeLineIndexes([]);
    setBookedItemsChanged(false);
    setError("");
    setResult("Kit change draft cleared.");
    requestId.current = null;
    rootRef.current?.querySelector<HTMLTextAreaElement>('[data-testid="renter-item-change-request"]')?.focus();
  }
  function open(next: typeof mode) {
    if (actionPending.current) return;
    if (next === mode) { setMode(null); setError(""); setRequestConflict(false); return; }
    if (mode) { setRequestConflict(true); return; }
    if (next && unconfirmedRequests[next]) {
      setMode(next); setRequestConflict(false); return;
    }
    if (next && uncertainMode.current === next) { setMode(next); setRequestConflict(false); return; }
    setRequestConflict(false);
    setMode(next); setDetail(""); setRequestedAlternative(null); setRescheduleDate(""); setCancellationChoice(null); setConsent(false); setError(""); setResult(""); requestId.current = null;
    setCreditOffer(null);
    setHandoverKind(context?.status === "active" ? "return" : "pickup"); setHandoverTime(""); setHandoverLineIndexes(next === "handover" ? context?.items?.map(item => item.index) ?? [] : []);
    setHandoverChangedToReturn(false);
    setItemChangeLineIndexes(next === "items" ? context?.items?.map(item => item.index) ?? [] : []);
    setSelectedItemSnapshot(context?.items?.map(item => item.selectionKey) ?? []);
    setBookedItemsChanged(false);
    setDeliveryLegs("round_trip");
    setDeliveryDraftForCollection(canRequestCollection);
    setDeliveryOptionsChanged(false);
    setDeliveryAddress(""); setDeliveryPostcode("");
    if (next === "items") restoreKitChangeDraft();
  }
  function closeForm() {
    window.dispatchEvent(new CustomEvent("dbc:close-renter-request", { cancelable: true, detail: { bookingId } }));
  }
  useLayoutEffect(() => {
    const openFromChat = (event: Event) => {
      const detail = (event as CustomEvent<{ bookingId?: string }>).detail;
      if (detail?.bookingId !== bookingId) return;
      const choice = normalizeRenterChatAction(detail);
      if (choice && choice.kind !== "extension") setChatChoice(choice);
    };
    const closeFromChat = (event: Event) => {
      const request = (event as CustomEvent<{ bookingId?: string }>).detail;
      if (request?.bookingId !== bookingId) return;
      if (actionPending.current) { event.preventDefault(); setError("Please wait for your request to finish."); return; }
      setChatChoice(null);
      setShowReplacement(false);
      setMode(null);
      setRequestConflict(false);
      setResult("");
    };
    window.addEventListener("dbc:open-renter-request", openFromChat);
    window.addEventListener("dbc:close-renter-request", closeFromChat);
    return () => {
      window.removeEventListener("dbc:open-renter-request", openFromChat);
      window.removeEventListener("dbc:close-renter-request", closeFromChat);
    };
  }, [bookingId]);
  useEffect(() => {
    if (chatChoice?.kind === "cancel" && unconfirmedUnpaidCancellation) {
      setChatChoice(null);
      if (mode && mode !== "cancel") setRequestConflict(true);
      else setMode("cancel");
      return;
    }
    if (!chatChoice || contextNeedsRefresh) return;
    setChatChoice(null);
    if (!context || context.locked || !renterRequestActionAvailable(actions, chatChoice)) {
      setResult("This request is not available for your rental right now. Message us here for help.");
    } else if (mode || showReplacement || actionPending.current) {
      setRequestConflict(true);
    } else if (chatChoice.kind === "replacement") {
      setResult("");
      setShowReplacement(true);
    } else {
      open(chatChoice.kind);
      if (chatChoice.kind === "items" && chatChoice.suggestedItemRequest && !kitChangeDraft.current && !unconfirmedRequests.items && uncertainMode.current !== "items") {
        setDetail(chatChoice.suggestedItemRequest);
        setItemChangeLineIndexes([]);
      }
      if (chatChoice.handoverKind && !unconfirmedRequests.handover && uncertainMode.current !== "handover") {
        setHandoverKind(chatChoice.handoverKind);
        if (chatChoice.suggestedTime) setHandoverTime(chatChoice.suggestedTime);
      }
      if (chatChoice.kind === "delivery" && chatChoice.suggestedDeliveryLegs && canRequestDelivery && !canRequestCollection && !unconfirmedRequests.delivery && uncertainMode.current !== "delivery") {
        setDeliveryLegs(chatChoice.suggestedDeliveryLegs);
      }
      if (chatChoice.kind === "dates" && chatChoice.suggestedStartDate && chatChoice.suggestedStartDate >= londonDateIso() && !unconfirmedRequests.dates && uncertainMode.current !== "dates") {
        setRescheduleDate(chatChoice.suggestedStartDate);
      }
    }
  }, [chatChoice, context, contextNeedsRefresh, mode, showReplacement, canRequestChanges, canRequestKitChange, canRequestDelivery, canRequestActiveReturnTime, canCancel, canRequestPendingCancellation, unconfirmedUnpaidCancellation]);
  useEffect(() => {
    const requestAlternative = (event: Event) => {
      const choice = (event as CustomEvent<{ bookingId?: string; title?: string; listingId?: string; messageId?: string }>).detail;
      if (choice?.bookingId !== bookingId || typeof choice.title !== "string" || !choice.title.trim() || typeof choice.listingId !== "string" || typeof choice.messageId !== "string" || actionPending.current) return;
      if (mode && mode !== "items") {
        setRequestConflict(true);
        return;
      }
      const text = `I'd like to discuss using ${choice.title.trim().slice(0, 200)} for this rental. Please confirm availability and any price difference.`;
      if (!context || contextNeedsRefresh || context.locked || context.status !== "confirmed" || !canRequestChanges || !canRequestKitChange) {
        window.dispatchEvent(new CustomEvent("dbc:prefill-rental-message", { detail: { bookingId, text } }));
        return;
      }
      window.dispatchEvent(new CustomEvent("dbc:show-renter-request", { detail: { bookingId } }));
      if (unconfirmedRequests.items) {
        setMode("items");
        return;
      }
      setMode("items"); setError(""); setResult(""); requestId.current = null;
      setRequestedAlternative({ listingId: choice.listingId, messageId: choice.messageId, title: choice.title.trim().slice(0, 200) });
      if (itemSelectionStale) setItemChangeLineIndexes([]);
      if (mode !== "items") {
        const saved = kitChangeDraft.current;
        const itemsUnchanged = !!saved && JSON.stringify(saved.itemKeys) === JSON.stringify(context.items.map(item => item.selectionKey));
        setItemChangeLineIndexes(itemsUnchanged ? saved?.selectedIndexes ?? [] : []);
        setDetail(saved?.detail ?? "");
      }
      setSelectedItemSnapshot(context.items.map(item => item.selectionKey));
      setBookedItemsChanged(false);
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
  }, [bookingId, context, contextNeedsRefresh, canRequestChanges, canRequestKitChange, mode, itemSelectionStale, unconfirmedRequests.items]);
  useEffect(() => {
    const openCreditReview = (event: Event) => {
      if (actionPending.current) return;
      const offer = (event as CustomEvent<{ bookingId?: string; offerId?: string; proposedCreditPence?: number }>).detail;
      if (offer?.bookingId !== bookingId || !offer.offerId || typeof offer.proposedCreditPence !== "number" || !Number.isSafeInteger(offer.proposedCreditPence) || offer.proposedCreditPence <= 0) return;
      event.preventDefault();
      window.dispatchEvent(new CustomEvent("dbc:show-renter-request", { detail: { bookingId } }));
      if (mode === "cancel" && creditOfferId === offer.offerId) {
        setCreditReviewFocus(value => value + 1);
        return;
      }
      if (mode) {
        setRequestConflict(true);
        return;
      }
      setMode("cancel"); setCancellationChoice(null); setConsent(false); setError(""); setResult(""); requestId.current = null;
      setCreditOffer({ id: offer.offerId, amountPence: offer.proposedCreditPence });
      setHandoverKind("pickup"); setHandoverTime(""); setHandoverLineIndexes([]); setItemChangeLineIndexes([]);
      setCreditReviewFocus(value => value + 1);
      setDetail(`Please review the proposed ${formatGbp(offer.proposedCreditPence / 100)} account-credit option shown in this chat.`);
    };
    window.addEventListener("dbc:open-rental-cancellation", openCreditReview);
    return () => window.removeEventListener("dbc:open-rental-cancellation", openCreditReview);
  }, [bookingId, mode, creditOfferId]);
  useEffect(() => {
    const close = (event: Event) => {
      const detail = (event as CustomEvent<{ bookingId?: string }>).detail;
      if (detail?.bookingId !== bookingId) return;
      if (actionPending.current || event.defaultPrevented) return;
      setMode(null); setRequestConflict(false); if (!uncertainMode.current) setError("");
    };
    window.addEventListener("dbc:close-renter-request", close);
    return () => window.removeEventListener("dbc:close-renter-request", close);
  }, [bookingId]);
  useEffect(() => {
    if (!creditReviewFocus || focusedCreditReview.current === creditReviewFocus || mode !== "cancel") return;
    const target = rootRef.current?.querySelector<HTMLElement>('[data-testid="renter-cancellation-summary"]');
    if (!target) return;
    target.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    target.focus({ preventScroll: true });
    focusedCreditReview.current = creditReviewFocus;
  }, [creditReviewFocus, mode, context]);
  const contextRetry = (contextCanRetry || (recoveringContext && contextNeedsRefresh)) && <div data-testid="renter-request-read-error" className="rounded-xl border border-amber-200/20 bg-amber-100/[.05] p-3 text-xs text-amber-100">
    <p role="status">{contextCanRetry ? modeSupported ? "Couldn't refresh rental options. Your draft is still here." : "We couldn’t load your rental options." : "Checking your rental options…"}</p>
    <button type="button" aria-disabled={!contextCanRetry} onClick={event => {
      if (!contextCanRetry) return;
      restoreContextFocus.current = document.activeElement === event.currentTarget;
      setRecoveringContext(true);
      setRefreshKey(key => Math.max(Date.now(), key + 1));
    }} className="mt-1 min-h-11 rounded-lg border border-amber-200/30 px-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100 aria-disabled:opacity-65">{contextCanRetry ? "Retry rental options" : "Checking rental options…"}</button>
  </div>;
  async function checkUnpaidCancellationReceipt() {
    if (actionPending.current) return;
    actionPending.current = true;
    setBusy(true);
    setError("");
    setUnpaidReceiptMissing(false);
    try {
      const receipt = await withActionDeadline(
        convex.query(api.bookings.renterUnpaidCheckoutCancellationReceipt, { token, bookingId: bookingId as any }),
        "Checkout cancellation check timed out",
      );
      if (!active.current) return;
      if (!receipt) {
        setUnpaidReceiptMissing(true);
        setError("There’s no confirmed receipt for your cancellation yet.");
        return;
      }
      assertUnpaidCancellationReceipt(receipt);
      unpaidCancellationAttempt.current++;
      focusConfirmedResult.current = document.activeElement === unpaidReceiptButton.current;
      setUnconfirmedUnpaidCancellation(false);
      setMode(null);
      setResult("Unpaid checkout cancelled.");
    } catch {
      if (active.current) setError("We couldn’t check your cancellation. Try checking again or message the team.");
    } finally {
      actionPending.current = false;
      if (active.current) setBusy(false);
    }
  }
  if (mode === "cancel" && unconfirmedUnpaidCancellation) return (
    <section aria-label="Checkout cancellation status" className="rounded-2xl border border-amber-200/20 bg-amber-100/[.05] p-3 text-xs leading-relaxed text-amber-50">
      <h3 id={embeddedInDialog ? "renter-request-dialog-title" : undefined} className="font-semibold">Check your checkout cancellation</h3>
      {error && <p role="status" className="mt-1 text-white/70">{error}</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        <button ref={unpaidReceiptButton} type="button" data-testid="unpaid-cancellation-receipt-check" aria-disabled={busy} onClick={() => void checkUnpaidCancellationReceipt()} className="min-h-11 rounded-xl border border-amber-200/30 px-3 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100 aria-disabled:opacity-65">{busy ? "Checking cancellation…" : "Check cancellation status"}</button>
        {unpaidReceiptMissing && canCancel && modeAvailable && <button type="button" onClick={() => {
          setUnconfirmedUnpaidCancellation(false);
          setUnpaidReceiptMissing(false);
          setConsent(false);
          setError("");
          requestAnimationFrame(() => rootRef.current?.querySelector<HTMLInputElement>("form input[type=checkbox]")?.focus());
        }} className="min-h-11 rounded-xl px-3 font-semibold underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">Review cancellation again</button>}
      </div>
    </section>
  );
  if (checkingOnly && originalRequest && mode) {
    const checkReceipt = async () => {
      if (actionPending.current) return;
      actionPending.current = true;
      setBusy(true);
      setError("");
      try {
        const receipt = await withActionDeadline(
          convex.query(api.rentalRequests.customerReceipt, { token, bookingId: bookingId as any, requestId: originalRequest.requestId }),
          "Rental request check timed out",
        );
        if (!active.current) return;
        if (!receipt?.messageId) {
          setError("We couldn’t find the original request. Message the team before sending another one.");
          return;
        }
        pendingRequestReceipts.current.delete(mode);
        focusConfirmedResult.current = document.activeElement?.getAttribute("data-testid") === "renter-request-receipt-check";
        setUnconfirmedRequests(previous => ({ ...previous, [mode]: undefined }));
        if (mode === "items" || mode === "handover") setUnconfirmedRequestItems(previous => ({ ...previous, [mode]: undefined }));
        if (mode === "items") kitChangeDraft.current = null;
        uncertainMode.current = null;
        submittedRequest.current = null;
        setMode(null);
        setRequestConflict(false);
        setResult("The team received your request. Check the conversation for its latest status.");
      } catch {
        if (active.current) setError("We couldn’t check your original request. Try checking again or message the team.");
      } finally {
        actionPending.current = false;
        if (active.current) setBusy(false);
      }
    };
    return <section aria-label="Original rental request" className="rounded-2xl border border-amber-200/20 bg-amber-100/[.05] p-3 text-xs leading-relaxed text-amber-50">
      <h3 id={embeddedInDialog ? "renter-request-dialog-title" : undefined} className="font-semibold">Check your original request</h3>
      <p className="mt-1 text-white/70">Your rental options changed. Check whether the team received the request you sent.</p>
      <button type="button" data-testid="renter-request-receipt-check" aria-disabled={busy} onClick={() => void checkReceipt()} className="mt-2 min-h-11 rounded-xl border border-amber-200/30 px-3 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100 aria-disabled:opacity-65">{busy ? "Checking request…" : "Check request status"}</button>
      {error && <p role="status" className="mt-2 text-amber-100">{error}</p>}
      {contextRetry}
    </section>;
  }
  if ((!context || !modeSupported) && contextRetry) return <>{resultStatus}{contextRetry}</>;
  if (!context) return embeddedInDialog
    ? resultStatus || <p role="status" className="p-3 text-xs text-white/65">{context === undefined ? "Loading rental options…" : "Rental options are unavailable. Message us here for help."}</p>
    : null;
  if (!["pending_payment", "pending_verification", "confirmed", "active", "returned"].includes(context.status)) return <>
    {resultStatus}
    {error && <p role="alert" className="mt-2 text-xs text-rose-300">{error}</p>}
    <RentalRequestHistory token={token} bookingId={bookingId} />
  </>;
  async function submit(form: HTMLFormElement) {
    if (busy || actionPending.current || !context || !mode || !modeAvailable) return;
    if (mode === "cancel" && creditOfferId && !originalRequest) {
      const currentTime = readCreditOfferClock.current?.();
      if (creditOfferDeadline === null || currentTime == null || currentTime >= creditOfferDeadline) {
        setError("This credit offer is no longer available. Review your cancellation options again.");
        return;
      }
    }
    if ((pickupRequestEnded || deliveryDraftStale) && !originalRequest) return;
    if (!originalRequest && (mode === "refund" || mode === "items" && !requestedAlternative || mode === "dates" || mode === "cancel" && !canCancel) && detail.trim().length < 5) {
      setError("Please add at least 5 characters explaining your request.");
      return;
    }
    if (!originalRequest && mode === "delivery" && (deliveryAddress.trim().length < 5 || deliveryPostcode.trim().length < 3)) {
      setError(`Enter the ${canRequestCollection ? "collection" : "delivery"} address and postcode so the team can prepare a quote.`);
      return;
    }
    const normalizedPostcode = normalizeDeliveryPostcode(deliveryPostcode);
    const addressPostcode = postcodeFromAddress(deliveryAddress);
    if (!originalRequest && mode === "delivery" && (!normalizedPostcode || (addressPostcode && addressPostcode !== normalizedPostcode))) {
      setError("Enter a valid UK postcode that matches the delivery address.");
      return;
    }
    if (!originalRequest && itemSelectionStale) {
      setError("Your booked items changed. Review the current items before submitting.");
      return;
    }
    if (mode === "cancel" && !retryingCancellation && context.status !== "pending_payment" && !context.cancellationKind) {
      setError("Please message the team to check your saved terms and pickup details before requesting cancellation.");
      return;
    }
    const submittedFromFocus = form.contains(document.activeElement);
    actionPending.current = true; setBusy(true); setError("");
    let attemptedRequest: RentalRequestPayload | undefined;
    let attemptedUnpaidCancellation = false;
    let requestWaitElapsed = false;
    const successMessage = (payload: RentalRequestPayload) => payload.kind === "delivery"
      ? `Request sent with your ${payload.deliveryLegs === "collection_only" ? "collection" : "delivery"} details. The team will prepare a quote; nothing is booked or charged yet.`
      : payload.kind === "handover" ? "Time request sent for team approval. Your booking stays unchanged until the team approves and applies it."
      : payload.kind === "items" ? canPrepareKitQuote
        ? "Request sent. The team will check availability and price, then send a proposal. Nothing changes until you accept it."
        : "Request sent for team review. Your kit, dates and payment stay unchanged while shared stock coordination is offline."
      : payload.kind === "refund" ? "Refund review request sent. Your booking and payment are unchanged; approval does not send money."
      : "Request sent for team approval. Your rental and any payment stay unchanged until the team approves and applies it.";
    async function sendRequest(payload: RentalRequestPayload) {
      if (payload.kind === "cancel") {
        const receipt = await withActionDeadline(request(payload), "Rental request timed out");
        if (receipt?.ok !== true || !receipt.messageId) throw new IncompleteRentalRequestReceipt();
        return;
      }
      const attempt = Symbol();
      pendingRequestReceipts.current.set(payload.kind, attempt);
      const response = request(payload).then(receipt => {
        if (receipt?.ok !== true || !receipt.messageId) throw new IncompleteRentalRequestReceipt();
        if (!requestWaitElapsed || !active.current || pendingRequestReceipts.current.get(payload.kind) !== attempt || actionPending.current) return;
        pendingRequestReceipts.current.delete(payload.kind);
        setUnconfirmedRequests(previous => previous[payload.kind]?.requestId === payload.requestId ? { ...previous, [payload.kind]: undefined } : previous);
        const kind = payload.kind;
        if (kind === "items" || kind === "handover") setUnconfirmedRequestItems(previous => ({ ...previous, [kind]: undefined }));
        if (kind === "items") kitChangeDraft.current = null;
        if (uncertainMode.current === kind) uncertainMode.current = null;
        if (submittedRequest.current?.id === payload.requestId) submittedRequest.current = null;
        if (currentMode.current && currentMode.current !== kind) return;
        const focusedControl = (document.activeElement as HTMLElement | null)?.dataset.testid;
        focusConfirmedResult.current = submittedFromFocus || focusedControl === "renter-request-receipt-check";
        setRequestConflict(false);
        setError("");
        setMode(null);
        setResult(successMessage(payload));
      });
      await withActionDeadline(response, "Rental request timed out");
    }
    const submittedItemIndexes = mode === "handover" ? handoverLineIndexes : mode === "items" ? itemChangeLineIndexes : [];
    const submittedItems = context.items.filter(item => submittedItemIndexes.includes(item.index)).map(({ index, title, qty }) => ({ index, title, qty }));
    try {
      if (originalRequest) {
        attemptedRequest = originalRequest;
        await sendRequest(attemptedRequest);
      } else if (mode === "cancel" && canCancel) {
        if (!consent) throw Error("Please confirm that you have read the cancellation terms.");
        attemptedUnpaidCancellation = true;
        const attempt = ++unpaidCancellationAttempt.current;
        const cancellation = cancelUnpaid({ token, bookingId: bookingId as any }).then(receipt => {
          try { assertUnpaidCancellationReceipt(receipt); }
          catch { throw new IncompleteRentalRequestReceipt(); }
          if (!active.current || unpaidCancellationAttempt.current !== attempt) return;
          const currentStatus = lastContext.current?.status;
          if (currentStatus !== "pending_payment" && currentStatus !== "cancelled") return;
          focusConfirmedResult.current = submittedFromFocus || document.activeElement === unpaidReceiptButton.current;
          setUnconfirmedUnpaidCancellation(false);
          setUnpaidReceiptMissing(false);
          setError("");
          setMode(null);
          setResult("Unpaid checkout cancelled.");
        });
        await withActionDeadline(cancellation, "Unpaid cancellation timed out");
      } else {
        if (mode === "dates" && !reviewedDates) throw Error("Choose a new start date and wait for the live availability check.");
        if (mode === "items" && !itemChangeLineIndexes.length) throw Error("Choose at least one booked item to change.");
        const requestDetail = mode === "delivery"
          ? `Delivery address: ${deliveryAddress.trim()}\nPostcode: ${deliveryPostcode.trim().toUpperCase()}`
          : mode === "dates"
          ? `Reschedule all items together to ${rescheduleDate}. Reason: ${detail.trim()}`
          : mode === "items" && requestedAlternative
            ? [detail.trim(), `Requested replacement: ${requestedAlternative.title}. Please confirm availability and any price difference.`].filter(Boolean).join("\n")
          : detail.trim();
        if (mode === "handover" && !reviewedHandover) throw Error(handoverPreview?.reason ?? "Choose the affected items and time, then wait for the live availability check.");
        const payload = { token, bookingId: bookingId as any, kind: mode, detail: requestDetail, ...(mode === "dates" && reviewedDates ? { proposedStart: rescheduleStart, displayedDatePreview: { end: reviewedDates.returnDay, snapshot: reviewedDates.snapshot } } : {}), ...(mode === "items" ? { itemLineIndexes: [...itemChangeLineIndexes].sort((left, right) => left - right), expectedItemKeys: [...itemChangeLineIndexes].sort((left, right) => left - right).map(index => selectedItemSnapshot[index]), ...(requestedAlternative ? { requestedAlternativeListingId: requestedAlternative.listingId as any, requestedAlternativeMessageId: requestedAlternative.messageId as any } : {}) } : {}), ...(mode === "handover" && reviewedHandover ? { handoverKind, handoverTime, handoverLineIndexes, displayedHandoverSnapshot: reviewedHandover, expectedItemKeys: [...handoverLineIndexes].sort((left, right) => left - right).map(index => selectedItemSnapshot[index]) } : {}), ...(mode === "delivery" ? { deliveryLegs: canRequestCollection ? "collection_only" as const : deliveryLegs } : {}), ...(mode === "cancel" && context?.cancellationKind ? { displayedCancellationKind: context.cancellationKind, displayedCancellationVersion: context.cancellationTermsVersion } : {}), ...(mode === "cancel" && cancellationChoice ? { cancellationChoice } : {}), ...(mode === "cancel" && creditOfferId ? { creditOfferId: creditOfferId as any } : {}) };
        const signature = JSON.stringify(payload);
        const id = submittedRequest.current?.signature === signature ? submittedRequest.current.id : crypto.randomUUID();
        requestId.current = id;
        submittedRequest.current = { signature, id };
        attemptedRequest = { ...payload, requestId: id };
        await sendRequest(attemptedRequest);
      }
      if (attemptedRequest) setResult(successMessage(attemptedRequest));
      setUnconfirmedRequests(previous => ({ ...previous, [mode]: undefined }));
      pendingRequestReceipts.current.delete(mode);
      if (mode === "items" || mode === "handover") setUnconfirmedRequestItems(previous => ({ ...previous, [mode]: undefined }));
      focusConfirmedResult.current = submittedFromFocus;
      if (mode === "items") kitChangeDraft.current = null;
      uncertainMode.current = null; submittedRequest.current = null; setError("");
      setMode(null); setRequestConflict(false);
    } catch (e: any) {
      const message = String(e?.message ?? "");
      // Cancellation keeps its explicit recovery flow and original terms.
      requestWaitElapsed = mode !== "cancel" && !!attemptedRequest && message === "Rental request timed out";
      if (!requestWaitElapsed) pendingRequestReceipts.current.delete(mode);
      const staleDates = mode === "dates" && e?.data?.code === "DATE_PREVIEW_CHANGED";
      const staleHandover = mode === "handover" && e?.data?.code === "HANDOVER_PREVIEW_CHANGED";
      const staleAlternative = mode === "items" && e?.data?.code === "KIT_ALTERNATIVE_UNAVAILABLE";
      const staleCancellation = mode === "cancel" && (e?.data?.code === "CANCELLATION_OPTIONS_CHANGED" || /Cancellation options changed or need a refresh/i.test(message));
      const uncertain = !staleCancellation && !staleAlternative && !staleHandover &&
        (e instanceof IncompleteRentalRequestReceipt || checkoutActionOutcomeUnknown(e) ||
          /failed to fetch|networkerror|network request failed|timed? ?out|connection (?:was )?lost/i.test(message));
      if (attemptedUnpaidCancellation && uncertain) {
        setUnconfirmedUnpaidCancellation(true);
        setUnpaidReceiptMissing(false);
        setError("We couldn’t confirm whether checkout was cancelled.");
        setRefreshKey(Date.now());
        return;
      }
      focusUnconfirmedRetry.current = submittedFromFocus && uncertain && !!attemptedRequest;
      uncertainMode.current = uncertain ? mode : null;
      setUnconfirmedRequests(previous => ({ ...previous, [mode]: uncertain ? attemptedRequest : undefined }));
      if ((mode === "items" || mode === "handover") && (!uncertain || !originalRequest)) {
        setUnconfirmedRequestItems(previous => ({ ...previous, [mode]: uncertain ? submittedItems : undefined }));
      }
      if (staleAlternative) {
        setRequestedAlternative(null);
        setError("The suggested replacement is no longer available. Describe what you need and send a kit change request, or ask Gaffer for another option.");
        requestId.current = null;
      } else if (staleDates) {
        setRescheduleDate("");
        setError("The rental dates changed. Choose a start date and review the new return date.");
      } else if (staleHandover) {
        setError("The time or availability changed. Review the refreshed check before sending again.");
        setPreviewReadAttempt(value => value + 1);
        requestId.current = null;
        submittedRequest.current = null;
      } else {
        const unknownResult = "We couldn’t confirm the result. Check this conversation or ask the team before trying again.";
        setError(staleCancellation ? "Cancellation options changed. Review the refreshed terms and outcome before requesting cancellation."
          : uncertain && attemptedRequest ? "We couldn’t confirm whether your request was sent. Retry the same request to check without sending a duplicate."
          : uncertain ? unknownResult : renterFacingError(e, unknownResult));
      }
      if (mode === "cancel") {
        setRefreshKey(Date.now());
        if (staleCancellation) { setCancellationChoice(null); setConsent(false); requestId.current = null; }
      }
    }
    finally { actionPending.current = false; setBusy(false); }
  }
  async function startProposedVerification() {
    if (busy || actionPending.current || !preview || preview.ok || !preview.needsReverification) return;
    actionPending.current = true; setBusy(true); setError("");
    const unconfirmed = "Couldn’t confirm verification for these dates. Try again to continue.";
    try {
      const receipt = await withActionDeadline(prepareVerification({ token, bookingId: bookingId as any, start: rescheduleStart }), "Verification preparation timed out");
      if (receipt?.prepared !== true) {
        if (active.current) setError(unconfirmed);
        return;
      }
      if (active.current) window.location.assign(`/account/verification/${encodeURIComponent(bookingId)}`);
    } catch (failure) {
      if (active.current) setError(failure instanceof Error && failure.message === "Verification preparation timed out"
        ? unconfirmed
        : renterFacingError(failure, "Couldn’t prepare verification for these dates. Please try again."));
    } finally {
      actionPending.current = false;
      if (active.current) setBusy(false);
    }
  }
  return <div ref={rootRef} role="group" aria-label="Rental options" tabIndex={-1} className={`mt-1 rounded ${styles.renterToolInputs} focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-amber-100`} data-testid="renter-rental-tools">
    {contextRetry}
    <RentalRequestHistory token={token} bookingId={bookingId} onReselectItems={canRequestKitChange && !contextNeedsRefresh && !context.locked && !mode && !busy ? () => {
      open("items");
      if (!unconfirmedRequests.items) setItemChangeLineIndexes([]);
      requestAnimationFrame(() => rootRef.current?.querySelector<HTMLInputElement>('[data-testid="renter-item-change-items"] input')?.focus());
    } : undefined} />
    {!actions.length && <p data-testid="renter-actions-locked" className="rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2 text-xs text-white/45">This request is not available for your rental right now. Message the team for help.</p>}
    {requestConflict && <p role="alert" className="mt-2 rounded-xl border border-amber-200/25 bg-amber-200/[0.07] px-3 py-2 text-xs leading-5 text-amber-100">Finish or close your current request before opening another. Your details are unchanged.</p>}
    {actions.length > 0 && context.locked && <p role="status" data-testid="renter-actions-temporarily-locked" className="mt-2 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2 text-xs text-white/55">Rental requests are temporarily unavailable. Check this conversation or message the team.</p>}
    {!showReplacement && !mode && !embeddedInDialog && !contextNeedsRefresh && !context.locked &&
      renterRequestActionAvailable(actions, { kind: "replacement" }) && <button type="button" onClick={() => setShowReplacement(true)}
        className="mt-2 min-h-11 rounded-xl border border-amber-100/25 px-3 text-xs text-amber-100">Replace collected equipment</button>}
    {showReplacement && <ActiveReplacementEnquiry token={token} bookingId={bookingId} embeddedInDialog={embeddedInDialog}
      disabled={contextNeedsRefresh || context.locked} items={context.items.filter(item => context.activeReplacementLineIndexes?.includes(item.index))}
      actionPending={actionPending} onClose={closeForm} />}
    {mode && modeSupported && !context.locked && <form id={requestFormId} aria-busy={busy} onSubmit={e => { e.preventDefault(); void submit(e.currentTarget); }} className={mode === "cancel" && embeddedInDialog ? "min-w-0" : "mt-3 min-w-0 rounded-2xl border border-white/10 bg-[radial-gradient(ellipse_at_bottom_right,rgba(202,153,94,.12),transparent_55%),linear-gradient(145deg,rgba(42,43,46,.96),rgba(23,24,27,.98))] p-3 shadow-[inset_0_1px_rgba(255,255,255,.09),0_16px_36px_rgba(0,0,0,.2)] backdrop-blur-2xl sm:p-4"}>
      <fieldset disabled={busy || context.locked || contextNeedsRefresh} className="contents">
      {(mode !== "cancel" || !embeddedInDialog) && <div className="flex min-w-0 items-center justify-between gap-3">{mode !== "cancel" && <div className="flex min-w-0 items-center gap-2.5">{mode === "refund" && <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-[#e6be87]/25 bg-[#e6be87]/[.07] text-[#f1c991]"><svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><rect x="3.5" y="5.5" width="17" height="15" rx="2.5"/><path d="M8 3.5v4M16 3.5v4M3.5 10h17M9 14l6 4M15 14l-6 4"/></svg></span>}<h3 id={embeddedInDialog ? "renter-request-dialog-title" : undefined} className="min-w-0 text-sm font-semibold leading-snug text-white">{mode === "refund" ? "Ask for a refund review" : mode === "dates" ? "Ask to change rental dates" : mode === "handover" ? context.status === "active" ? "Ask to change return time" : "Ask to change a pickup or return time" : mode === "items" ? "Ask to change rented items" : mode === "delivery" ? (canRequestCollection ? "Ask for a collection quote" : "Ask for a delivery quote") : "Ask the team"}</h3></div>}{!embeddedInDialog && <button type="button" disabled={busy} onClick={closeForm} className="min-h-10 min-w-12 shrink-0 rounded-full px-2 text-xs text-white/65 hover:bg-white/[0.06] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 lg:min-h-0 lg:min-w-0">Close form</button>}</div>}
      {originalRequest && mode !== "dates" && mode !== "cancel" ? (
        <div className="mt-2 rounded-xl border border-amber-100/20 bg-amber-100/[.06] p-3 text-xs leading-relaxed text-amber-50">
          <p className="font-semibold">{mode === "refund" ? "Original refund review request" : "Original request"}</p>
          {originalRequest.deliveryLegs && <p className="mt-1">{originalRequest.deliveryLegs === "one_way" ? "One-way delivery" : originalRequest.deliveryLegs === "collection_only" ? "Collection only" : "Delivery and collection"}</p>}
          {originalRequest.handoverTime && <p className="mt-1">{originalRequest.handoverKind === "return" ? "Return" : "Pickup"} at {originalRequest.handoverTime} London time</p>}
          {!!originalRequestItems?.length && (
            <ul aria-label="Items in the original request" className="mt-1 grid gap-1 [overflow-wrap:anywhere]">
              {originalRequestItems.map(item => <li key={item.index}>{item.qty}× {rentalTitle(item.title)}</li>)}
            </ul>
          )}
          <p className="mt-1 whitespace-pre-line [overflow-wrap:anywhere]">{originalRequest.detail}</p>
          {mode === "refund" && <p className="mt-2 text-white/70">Retry sends the same request for review. Any refund is confirmed separately.</p>}
        </div>
      ) : <>
      {bookedItemsChanged && (mode === "items" || mode === "handover") && <p role="status" className="mt-3 rounded-xl border border-amber-100/20 bg-amber-100/[.055] p-3 text-xs leading-relaxed text-amber-100">Booked items changed. Select the items again to continue.</p>}
      {mode === "cancel" ? retryingCancellation ? (
        <div className="rounded-xl border border-amber-100/20 bg-amber-100/[.06] p-3 text-xs leading-relaxed text-amber-50">
          <h3 id={embeddedInDialog ? "renter-request-dialog-title" : undefined} className="font-semibold">Original request</h3>
          <p className="mt-1">{unconfirmedCancellation?.creditOfferId ? "Proposed account credit" : unconfirmedCancellation?.cancellationChoice === "refund" ? "Full refund to the original payment method, with any used account credit restored" : unconfirmedCancellation?.cancellationChoice === "credit" || unconfirmedCancellation?.displayedCancellationKind === "store_credit" ? "Account credit" : unconfirmedCancellation?.displayedCancellationKind === "full_refund" ? "Full refund under your accepted terms" : unconfirmedCancellation?.displayedCancellationKind === "no_refund" ? "No refund or credit" : "Cancellation request"}</p>
          {unconfirmedCancellation?.displayedCancellationVersion && <a className="mt-1 inline-flex min-h-11 items-center text-amber-100 underline underline-offset-2" href={`/legal/cancellation?version=${encodeURIComponent(unconfirmedCancellation.displayedCancellationVersion)}`} target="_blank" rel="noopener noreferrer">Read the original cancellation terms</a>}
        </div>
      ) : creditOffer ? (
        <section tabIndex={-1} data-testid="renter-cancellation-summary" aria-label="Cancellation with credit" className="rounded-2xl border border-amber-100/20 bg-amber-100/[.06] p-4 text-white">
          <h3 id={embeddedInDialog ? "renter-request-dialog-title" : undefined} className="text-sm font-semibold">{creditOfferReady ? "Cancellation with credit" : "Cancellation credit offer"}</h3>
          {creditOfferReady ? <><div className="my-3 flex flex-wrap items-baseline justify-between gap-2 rounded-xl bg-black/20 px-3 py-2.5">
            <span className="text-xs text-white/75">Proposed account credit</span>
            <strong className="text-lg text-amber-100">{formatGbp(creditOffer.amountPence / 100)}</strong>
          </div>
          <p className="text-xs leading-relaxed text-white/70">Your rental stays booked until the team approves your request.</p>
          </> : <div className="my-3 rounded-xl border border-amber-100/20 bg-black/20 p-3 text-xs leading-relaxed text-white/80">
            <p ref={creditOfferStatus} tabIndex={-1} role="status" className="rounded-sm focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-amber-100">{creditOfferChecking ? "Checking this credit offer…" : creditOfferCheckFailed ? "We couldn’t check this credit offer." : currentCreditOffer?.processing ? "The team is processing this cancellation and credit." : "This credit offer is no longer available."}</p>
            {!creditOfferChecking && !currentCreditOffer?.processing && <button type="button" className="mt-2 min-h-11 rounded-xl border border-amber-100/25 px-3 font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100" onClick={() => {
              setCreditOffer(null);
              setDetail("");
              setError("");
              requestId.current = null;
              setCreditReviewFocus(value => value + 1);
            }}>Review standard cancellation options</button>}
          </div>}
          <a className="mt-2 inline-flex min-h-11 items-center text-xs text-amber-100 underline underline-offset-2" href={`/legal/cancellation?version=${encodeURIComponent(context.cancellationTermsVersion)}`} target="_blank" rel="noopener noreferrer">Read cancellation terms</a>
        </section>
      ) : <div className="space-y-2 text-xs leading-relaxed text-white/70">
        {cancellationWindowChanged && <p role="status" className="rounded-xl border border-amber-100/20 bg-amber-100/[.055] p-3 text-amber-100">Your cancellation options changed. Review the current outcome before sending your request.</p>}
        <RenterCancellationOptions
          bookingId={bookingId}
          headingId={embeddedInDialog ? "renter-request-dialog-title" : undefined}
          version={context.cancellationTermsVersion}
          kind={context.cancellationKind}
          unpaid={context.status === "pending_payment"}
          choice={cancellationChoice}
          onChoice={choice => { setCancellationChoice(choice); requestId.current = null; }}
        />
        {!canCancel && <p data-testid="renter-cancellation-next-step" className="rounded-xl border border-white/[0.08] bg-white/[0.035] px-3 py-2.5 text-xs leading-relaxed text-white/80">
          Your booking stays unchanged until the team processes the cancellation.
        </p>}
        {canCancel && <label className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl border border-white/[0.09] bg-black/10 px-3 py-2 text-xs leading-relaxed text-white/80"><input required type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} className="size-4 shrink-0 accent-[#e7bd85]" />I have read the terms and want to cancel this checkout.</label>}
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
        <fieldset disabled={retryingDates} hidden={retryingDates} className="space-y-3">
        <label className="block text-xs text-white/65">New rental start date · all items move together<input aria-label="New rental start date" type="date" required min={londonDateIso()} value={rescheduleDate} onChange={e => { setRescheduleDate(e.target.value); requestId.current = null; }} className="mt-1.5 block w-full rounded-xl border border-white/10 bg-[#151515] px-3 py-2.5 text-sm text-white" /></label>
        <label className="block text-xs text-white/65">Reason<textarea aria-label="Reschedule reason" required minLength={5} maxLength={500} value={detail} onChange={e => { setDetail(e.target.value); requestId.current = null; }} placeholder="Why do you need to move the rental?" className="mt-1.5 w-full rounded-xl bg-[#151515] p-3 text-sm text-white" /></label>
        {mode === "dates" && rescheduleDate && <ClosedDayNotice ranges={[{ start: rescheduleDate, end: reviewedDates ? new Date(reviewedDates.returnDay).toISOString().slice(0, 10) : rescheduleDate }]} />}
        {rescheduleDate && !datePreviewFailed && (detail.trim().length < 5 ? <p role="status" className="text-xs text-white/45">Add a short reason to check availability.</p> : reviewedDates ? <p role="status" className="text-xs text-emerald-200">Proposed return: {new Date(reviewedDates.returnDay).toLocaleDateString("en-GB", { dateStyle: "medium", timeZone: "UTC" })}. Available now, but not reserved. Your dates change only when the team approves and confirms your request.</p> : preview && !preview.ok ? <p role="status" tabIndex={-1} data-renter-request-availability className="text-xs text-amber-200">{preview.reason ?? "These dates are not currently available."}</p> : <p role="status" className="text-xs text-white/45">Checking availability…</p>)}
        {preview && !preview.ok && preview.needsReverification && <button type="button" disabled={busy} onClick={() => void startProposedVerification()} className="min-h-11 rounded-xl border border-amber-200/30 bg-amber-200/10 px-4 py-2 text-xs font-semibold text-amber-100 disabled:opacity-40">{busy ? "Preparing…" : "Verify for these dates"}</button>}
        </fieldset>
        {unconfirmedDateRequest?.proposedStart && unconfirmedDateRequest.displayedDatePreview && <p className="rounded-xl border border-amber-100/20 bg-amber-100/[.06] p-3 text-xs leading-relaxed text-amber-50">
          Original request · {new Date(unconfirmedDateRequest.proposedStart).toLocaleDateString("en-GB", { dateStyle: "medium", timeZone: "UTC" })} to {new Date(unconfirmedDateRequest.displayedDatePreview.end).toLocaleDateString("en-GB", { dateStyle: "medium", timeZone: "UTC" })}
        </p>}
      </div> : mode === "handover" ? <div className="mt-3 space-y-3">
        {handoverChangedToReturn && <p role="status" className="rounded-xl border border-amber-100/20 bg-amber-100/[.055] p-3 text-xs leading-relaxed text-amber-100">Pickup time can no longer be changed. Choose a new return time to continue.</p>}
        <label className="block text-xs text-white/65">Change<select data-testid="renter-handover-kind" aria-label="Time to change" value={handoverKind} onChange={e => { setHandoverKind(e.target.value as "pickup" | "return"); requestId.current = null; }} className="mt-1.5 block w-full rounded-xl border border-white/10 bg-[#151515] px-3 py-2.5 text-sm text-white">
          {context.status === "confirmed" && <option value="pickup">Pickup time</option>}<option value="return">Return time</option>
        </select></label>
        <fieldset data-testid="renter-handover-items" className="grid gap-2 rounded-2xl border border-white/10 bg-black/20 p-3">
          <legend className="px-1 text-xs font-medium text-white/75">Items affected</legend>
          <label className="flex min-h-10 items-center gap-2 text-xs text-white/75"><input data-testid="renter-handover-all" type="checkbox" checked={handoverLineIndexes.length === context.items.length} onChange={e => { setHandoverLineIndexes(e.target.checked ? context.items.map(item => item.index) : []); requestId.current = null; }} />All items</label>
          {context.items.map(item => {
            const pickup = handoverKind === "pickup";
            const scheduledDate = new Date(pickup ? item.start : item.end);
            const scheduledClock = rentalClockLabel(pickup ? item.pickupTime : item.returnTime);
            const clockLabel = scheduledClock === "Time to confirm" ? scheduledClock : `${scheduledClock} London time`;
            return <label key={item.index} className="flex min-w-0 items-center gap-3 rounded-xl border border-white/[.08] bg-white/[.025] p-2 text-xs text-white/70">
              <input data-testid={`renter-handover-item-${item.index}`} type="checkbox" checked={handoverLineIndexes.includes(item.index)} onChange={e => { setHandoverLineIndexes(current => e.target.checked ? [...current, item.index].sort((a,b) => a-b) : current.filter(index => index !== item.index)); requestId.current = null; }} />
              <SmartImage fit="contain" src={item.heroImage ?? item.imageSources?.[0]} fallbackSources={item.imageSources} alt={`${rentalTitle(item.title)} listing photo`} className="h-12 w-16 shrink-0 rounded-lg bg-black/20" />
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <span className="block font-medium text-white/90">{item.qty}× {rentalTitle(item.title)}</span>
                <span className="mt-1 block text-[11px] leading-4 text-white/65">
                  {pickup ? "Pickup" : "Return"} · {Number.isFinite(scheduledDate.getTime()) ? handoverDateLabel.format(scheduledDate) : "Date to confirm"} · {clockLabel}
                </span>
              </span>
            </label>;
          })}
        </fieldset>
        <label className="block text-xs text-white/65">New {handoverKind} time<select data-testid="renter-handover-time" aria-label={`New ${handoverKind} time`} required value={handoverTime} onChange={e => { setHandoverTime(e.target.value); requestId.current = null; }} className="mt-1.5 block w-full rounded-xl border border-white/10 bg-[#151515] px-3 py-2.5 text-sm text-white"><option value="">Choose a time</option>{RENTAL_TIME_SLOTS.map(time => <option key={time} value={time}>{time}</option>)}</select></label>
        <label className="block text-xs text-white/65">Why do you need to change the time?<textarea data-testid="renter-handover-reason" aria-label="Time change reason" required minLength={5} maxLength={500} value={detail} onChange={e => { setDetail(e.target.value); requestId.current = null; }} placeholder="Tell us what needs to change" className="mt-1.5 w-full rounded-xl bg-[#151515] p-3 text-sm text-white" /></label>
        {!handoverTime || !handoverLineIndexes.length || handoverReason.length < 5 ? <p className="text-xs text-white/45">Choose a time and affected items, then tell us why.</p> : handoverPreviewFailed ? null : handoverPreview === undefined || handoverPreview.ok && !reviewedHandover ? <p role="status" className="text-xs text-white/45">Checking availability…</p> : reviewedHandover ? <p role="status" className="text-xs text-emerald-200">Available now, but not reserved. Your time changes only when the team approves and confirms your request.</p> : <p role="status" tabIndex={-1} data-renter-request-availability className="text-xs text-amber-200">{handoverPreview.reason ?? "That time is not currently available."}</p>}
      </div> : mode === "delivery" ? <div className="mt-3 space-y-3" data-testid="renter-delivery-request">
        {deliveryOptionsChanged && <p role="status" className="rounded-xl border border-amber-100/20 bg-amber-100/[.055] p-3 text-xs leading-relaxed text-amber-100">Your rental arrangements changed. Enter the {canRequestCollection ? "collection" : "delivery"} address to request a new quote.</p>}
        {canRequestCollection ? <p className="text-xs text-white/70">Ask the team about collecting your equipment. Your existing return arrangements stay unchanged until confirmed.</p> : <fieldset className="grid gap-2 text-xs text-white/75">
          <legend className="mb-1 font-medium">What should we quote?</legend>
          <label className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 transition ${deliveryLegs === "round_trip" ? "border-accent-300/35 bg-accent-300/[0.06]" : "border-white/[0.08] bg-black/10"}`}><input type="radio" name={`renter-delivery-legs-${bookingId}`} value="round_trip" checked={deliveryLegs === "round_trip"} onChange={() => { setDeliveryLegs("round_trip"); requestId.current = null; }} /><span><strong className="block font-medium text-white/85">Delivery + collection</strong><span className="text-[10px] text-white/45">Courier delivers and collects the kit.</span></span></label>
          <label className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 transition ${deliveryLegs === "one_way" ? "border-accent-300/35 bg-accent-300/[0.06]" : "border-white/[0.08] bg-black/10"}`}><input type="radio" name={`renter-delivery-legs-${bookingId}`} value="one_way" checked={deliveryLegs === "one_way"} onChange={() => { setDeliveryLegs("one_way"); requestId.current = null; }} /><span><strong className="block font-medium text-white/85">One-way delivery</strong><span className="text-[10px] text-white/45">You return the kit at the agreed Trafalgar Square point.</span></span></label>
        </fieldset>}
        <label className="block text-xs text-white/75">{canRequestCollection ? "Collection address" : "Delivery address"}<textarea data-testid="renter-delivery-address" required minLength={5} maxLength={250} rows={2} autoComplete="street-address" value={deliveryAddress} onChange={event => { setDeliveryAddress(event.target.value); requestId.current = null; }} placeholder="Building and street" className="mt-1.5 w-full rounded-xl border border-white/10 bg-black/20 p-3 text-sm text-white placeholder:text-white/35" /></label>
        <label className="block text-xs text-white/75">Postcode<input data-testid="renter-delivery-postcode" required minLength={3} maxLength={12} autoComplete="postal-code" value={deliveryPostcode} onChange={event => { setDeliveryPostcode(event.target.value); requestId.current = null; }} placeholder="e.g. SW1A 1AA" className="mt-1.5 w-full rounded-xl border border-white/10 bg-black/20 p-3 text-sm uppercase text-white placeholder:normal-case placeholder:text-white/35" /></label>
        <p className="rounded-xl border border-white/[0.08] bg-black/15 px-3 py-2.5 text-[11px] leading-4 text-white/55">{canRequestCollection ? "The team will follow up in this chat. No collection or payment is arranged by this request." : "Your details are sent privately in this chat. Nothing is booked or charged yet; you’ll review the terms before paying."}</p>
      </div> : mode === "items" && <p className="mt-2 text-xs text-white/50">Tell us which items and quantities to add or remove.</p>}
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
        {requestedAlternative && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e7bd85]/25 bg-[#e7bd85]/[.06] px-3 py-2 text-xs text-[#f6dfc1]">
            <span>Suggested replacement: {requestedAlternative.title}</span>
            <button type="button" onClick={event => {
              if (document.activeElement === event.currentTarget) {
                rootRef.current?.querySelector<HTMLTextAreaElement>('[data-testid="renter-item-change-request"]')?.focus();
              }
              setRequestedAlternative(null);
              requestId.current = null;
            }} className="min-h-11 underline underline-offset-2">Remove suggestion</button>
          </div>
        )}
        <label className="mt-3 block text-[11px] text-white/70">{requestedAlternative ? "Anything else? (Optional)" : "What would you like changed?"}<textarea data-testid="renter-item-change-request" aria-label="Requested kit changes" required={!requestedAlternative} minLength={requestedAlternative ? undefined : 5} maxLength={500} value={detail} onChange={e => { setDetail(e.target.value); requestId.current = null; }} placeholder="Name the item or alternative you need, and the quantity." className="mt-1.5 w-full rounded-xl border border-white/10 bg-[#151515] p-3 text-sm text-white placeholder:text-white/35" /></label>
        {(detail.trim() || requestedAlternative) && <button type="button" data-testid="reset-kit-request-draft" onClick={resetKitChangeDraft} className="mt-1 min-h-11 rounded-lg px-2 text-xs font-medium text-amber-100/85 underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Reset draft</button>}
        <p role="note" className="mt-2 rounded-xl border border-[#d8ae7a]/15 bg-[#d8ae7a]/[0.04] px-3 py-2 text-[10px] leading-4 text-white/60">{canPrepareKitQuote ? "The team will check availability and price, then send a proposal." : "Your request reaches the team for review. Live stock checks and quotes are temporarily unavailable."} Your kit stays the same until you accept a proposal. Return the current items at the original booked time unless the team confirms a new time.</p>
      </section>}
      {(mode === "cancel" && !canCancel && !retryingCancellation && !creditOffer) && <label className="mt-3 block text-sm text-white/85">Why do you need to cancel?<textarea aria-label="Cancellation request details" required minLength={5} maxLength={500} rows={2} value={detail} onChange={e => { setDetail(e.target.value); requestId.current = null; }} className="mt-1.5 block min-h-16 w-full resize-y rounded-xl border border-white/15 bg-black/20 px-3 py-2.5 text-base text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100" /></label>}
      {mode === "refund" && <div className="mt-3 space-y-2"><p className="rounded-xl border border-white/[0.08] bg-white/[0.025] px-3 py-2 text-[11px] leading-4 text-white/60">The team will review your rental charge under your accepted terms. Any refund will be confirmed separately.</p><label className="block text-xs text-white/65">Reason for the refund request<textarea aria-label="Refund review reason" required minLength={5} maxLength={500} rows={3} value={detail} onChange={e => { setDetail(e.target.value); requestId.current = null; }} placeholder="Tell us briefly what happened." className="mt-1.5 w-full rounded-xl border border-white/10 bg-black/20 p-3 text-sm text-white placeholder:text-white/40" /></label></div>}
      </>}
      {!originalRequest && (mode === "dates" && datePreviewFailed || mode === "handover" && handoverPreviewFailed) && <div data-testid="renter-request-preview-error" className="mt-2 text-xs text-amber-100">
        <p role="status">We couldn’t check availability for this change. Your details are still here.</p>
        <button type="button" onClick={event => {
          if ((mode === "dates" || mode === "handover") && document.activeElement === event.currentTarget) previewRetryFocus.current = mode;
          setPreviewReadAttempt(attempt => attempt + 1);
        }} className="mt-1 min-h-11 rounded-lg border border-amber-200/30 px-3">Retry availability</button>
      </div>}
      {(mode !== "cancel" || !creditOfferId || !!originalRequest || creditOfferReady) && <button data-testid="send-renter-rental-request" onFocus={() => { creditOfferSubmitFocused.current = !!creditOfferId; }} onBlur={event => { if (event.relatedTarget) creditOfferSubmitFocused.current = false; }} disabled={busy || (!originalRequest && (itemSelectionStale || (mode === "items" && (!itemChangeLineIndexes.length || !requestedAlternative && detail.trim().length < 5)) || (mode === "refund" && detail.trim().length < 5) || (mode === "cancel" && !retryingCancellation && canCancel && !consent) || (mode === "cancel" && !retryingCancellation && !canCancel && currentCancellationTerms && context.cancellationKind === "full_refund" && !cancellationChoice) || (mode === "dates" && !retryingDates && (!reviewedDates || detail.trim().length < 5)) || (mode === "handover" && (!handoverTime || !handoverLineIndexes.length || handoverReason.length < 5 || !reviewedHandover)) || (mode === "delivery" && (!canRequestDelivery || deliveryDraftStale))))} className={`mt-3 min-h-11 max-w-full scroll-mb-8 rounded-xl border px-4 py-2 text-xs font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:cursor-not-allowed ${mode === "cancel" ? "border-rose-300/35 bg-rose-600 text-white hover:bg-rose-500 disabled:border-rose-300/25 disabled:bg-rose-950/80 disabled:text-rose-100/90 disabled:opacity-100" : "border-amber-100/20 bg-gradient-to-r from-[#ffda90] to-[#c99452] text-[#21170e] hover:brightness-110 disabled:opacity-40"}`}>{busy ? mode === "cancel" && canCancel ? "Cancelling checkout…" : "Sending…" : retryingCancellation ? "Retry same cancellation request" : originalRequest && !retryingDates ? "Retry same request" : mode === "cancel" && canCancel ? "Cancel unpaid checkout" : mode === "cancel" ? creditOffer ? "Request cancellation with credit" : "Request cancellation" : mode === "dates" ? retryingDates ? "Retry same date request" : "Send date change request" : mode === "handover" ? "Request time change" : mode === "items" ? "Send kit change request" : mode === "refund" ? "Send refund request" : mode === "delivery" ? (canRequestCollection ? "Request collection quote" : "Request delivery quote") : "Send request"}</button>}
      </fieldset>
    </form>}
    {error && <p role="alert" className="mt-2 text-xs text-rose-300">{error}</p>}
    {resultStatus}
  </div>;
}

function ActiveReplacementEnquiry({ token, bookingId, items, disabled, embeddedInDialog, actionPending, onClose }: {
  token: string;
  bookingId: string;
  items: { index: number; selectionKey: string; title: string; qty: number; imageSources: string[] }[];
  disabled: boolean;
  embeddedInDialog: boolean;
  actionPending: { current: boolean };
  onClose: () => void;
}) {
  const request = useMutation(api.rentalRequests.requestActiveReplacement);
  const [selection, setSelection] = useState("");
  const [detail, setDetail] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [sent, setSent] = useState(false);
  const [uncertain, setUncertain] = useState<ReplacementRequest>();
  const currentItem = items.find(item => item.selectionKey === selection);
  async function send() {
    if (actionPending.current || (!uncertain && (disabled || !currentItem || detail.trim().length < 5))) return;
    const payload = uncertain ?? {
      token, bookingId: bookingId as ReplacementRequest["bookingId"], requestId: crypto.randomUUID(),
      lineIndex: currentItem!.index, selectionKey: currentItem!.selectionKey, detail: detail.trim(),
    };
    actionPending.current = true;
    setBusy(true);
    setNotice("");
    try {
      const receipt = await withActionDeadline(request(payload), "Replacement request timed out");
      if (!receipt?.messageId) throw new IncompleteRentalRequestReceipt();
      setUncertain(undefined);
      setSent(true);
    } catch (failure) {
      const unknown = failure instanceof IncompleteRentalRequestReceipt ||
        (failure instanceof Error && failure.message === "Replacement request timed out") || checkoutActionOutcomeUnknown(failure) ||
        (failure instanceof Error && /failed to fetch|networkerror|network request failed|connection (?:was )?lost/i.test(failure.message));
      setUncertain(unknown ? payload : undefined);
      setNotice(unknown ? "We couldn’t confirm delivery. Retry the same request to check without sending it twice."
        : renterFacingError(failure, "We couldn’t send this request. Check the equipment or message the team."));
    } finally {
      actionPending.current = false;
      setBusy(false);
    }
  }
  return <form data-testid="active-replacement-form" aria-busy={busy} onSubmit={event => { event.preventDefault(); void send(); }}
    className="mt-3 min-w-0 space-y-3 rounded-2xl border border-white/10 bg-[linear-gradient(145deg,rgba(42,43,46,.96),rgba(23,24,27,.98))] p-4 shadow-raised">
    <h3 id={embeddedInDialog ? "renter-request-dialog-title" : undefined} className="text-sm font-semibold text-white">Replace collected equipment</h3>
    {sent ? <p role="status" className="text-sm text-emerald-100">Request sent. The team will reply in this rental chat.</p> : <>
      {!items.length && !uncertain && <p role="status" className="text-sm text-white/75">No collected equipment is available here. Message the team for help.</p>}
      <fieldset disabled={disabled || busy || !!uncertain} className="min-w-0 space-y-2">
        <legend className="mb-1 text-xs text-white/70">Select one item</legend>
        {items.map(item => <label key={item.selectionKey} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-white/10 p-2 text-sm text-white/90">
          <input type="radio" name="active-replacement-item" checked={selection === item.selectionKey}
            onChange={() => setSelection(item.selectionKey)} className="h-4 w-4 shrink-0 accent-[#e7bd85]" />
          {item.imageSources[0] && <SmartImage src={item.imageSources[0]} fallbackSources={item.imageSources.slice(1)} alt="" fit="contain" className="h-10 w-12 shrink-0 rounded-lg" />}
          <span className="min-w-0 [overflow-wrap:anywhere]">{item.qty} × {rentalTitle(item.title)}</span>
        </label>)}
        <label className="block text-xs text-white/80">What replacement do you need?
          <textarea maxLength={500} rows={3} value={detail} onChange={event => setDetail(event.target.value)} className="mt-1 w-full resize-y rounded-xl border border-white/15 bg-black/25 p-3 text-sm text-white" />
        </label>
      </fieldset>
      {notice && <p role="alert" className="text-xs text-amber-100">{notice}</p>}
      <button type="submit" disabled={busy || (!uncertain && (disabled || !currentItem || detail.trim().length < 5))}
        className="min-h-11 rounded-xl bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 py-2 text-xs font-semibold text-[#21170e] disabled:opacity-40">
        {busy ? "Sending…" : uncertain ? "Retry same request" : "Send replacement request"}
      </button>
    </>}
    {!embeddedInDialog && <button type="button" disabled={busy} onClick={onClose} className="min-h-11 px-2 text-xs text-white/70">Close form</button>}
  </form>;
}
