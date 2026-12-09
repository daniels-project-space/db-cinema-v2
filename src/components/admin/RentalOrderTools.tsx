"use client";
import chatStyles from "@/components/rentals/RentalConversation.module.css";
import { useCallback, useRef, useState, useEffect } from "react";
import { useAction, useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { makeFunctionReference } from "convex/server";
import { api } from "@cvx/_generated/api";
import type { Id } from "@cvx/_generated/dataModel";
import { ReturnRentalForm } from "./ReturnRentalForm";
import { DepositRefundStatus } from "./DepositRefundStatus";
import { ReturnInspectionHistory } from "./ReturnInspectionHistory";
import { RentalManagerDelivery } from "./RentalManagerDelivery";
import { SmartImage } from "@/components/SmartImage";
import { rentalTitle } from "@/lib/rentalPresentation";
import { formatGbp } from "@/lib/pricing";
import { rentalHandoverLabel } from "../../../shared/rentalHandover";
import { rentalDate } from "@/lib/rentalPresentation";
import { rentalAdditionResultMessage } from "@/lib/rentalAdditionStatus";
import { RentalRequestHistory } from "@/components/rentals/RentalRequestHistory";
import { RentalDateStockStatus } from "./RentalDateStockStatus";
import { SavedCardCharges } from "@/components/rentals/SavedCardCharges";
import {OperatorCancellationStatus} from "./OperatorCancellationStatus";
import { RentalDeliveryQuotePanel } from "./RentalDeliveryQuotePanel";
import { RentalReviewRequest } from "./RentalReviewRequest";
import { RentalPricePanel } from "@/components/rentals/RentalPricePanel";
import { RentalCasePanel } from "./RentalCasePanel";
import { RentalSwapRecovery } from "./RentalSwapRecovery";
import { RentalSwapStockReview } from "./RentalSwapStockReview";
import { RentalSwapProposal } from "./RentalSwapProposal";
import { ActiveExchangeQuote } from "./ActiveExchangeQuote";
import { InventoryConflictRefund } from "./InventoryConflictRefund";
import { CompactRentalImages } from "./CompactRentalImages";
import { RentalFulfilmentDetails } from "./RentalFulfilmentDetails";
import { RENTAL_TIME_SLOTS } from "../../../shared/rentalWindow";
import { hasCashDepositPolicy } from "../../../shared/rentalSecurity";
import { adminSecurityDisplay } from "@/lib/adminSecurityDisplay";
import { confirmedRentalRefundPence, rentalRefundSummary } from "../../../shared/rentalRefundSummary";
import { cancellationActionMessage } from "@/lib/cancellationActionMessage";
import { rentalRefundProgress } from "@/lib/rentalRefundProgress";
import { clearRefundAttemptMarker, readRefundAttemptMarker, withRefundAttemptLock, writeRefundAttemptMarker } from "@/lib/refundAttemptMarker";

const stripeApprovalUrlPattern = /^https:\/\/dashboard\.stripe\.com\/(?:acct_[A-Za-z0-9]+\/)?settings\/approvals\/requests\/apreq_[A-Za-z0-9]+$/;
function safeStripeApprovalUrl(value: unknown): string | undefined {
  return typeof value === "string" && stripeApprovalUrlPattern.test(value) ? value : undefined;
}

function refundOutcome(status: string, amount: number) {
  const value = formatGbp(amount);
  if (status === "succeeded") return `Stripe confirms the ${value} refund. Bank processing may take longer.`;
  if (status === "awaiting_approval") return `${value} refund awaits Stripe approval; it is not complete.`;
  if (status === "pending") return `${value} refund is processing; Stripe has not confirmed completion.`;
  return `${value} refund needs checking in Stripe; completion is not confirmed.`;
}

type NoHandoverAssessment = { paymentRecorded: boolean; deadline: string; rentalEnd: string; lateOverride: boolean; handoverHistory: string; changeOrSettlementOpen: boolean; caseHistory: string; diditStatus: string; managerObservation: { observedAt: number; reason: string } | null; observationImportEnabled: boolean };
const noHandoverQuery = makeFunctionReference<"query", { token: string; bookingId: Id<"bookings"> }, NoHandoverAssessment | null>("noHandoverAssessment:inspect");
const noHandoverImport = makeFunctionReference<"action", { token: string; bookingId: Id<"bookings">; requestId: string }, { recorded: boolean; replayed: boolean }>("noHandoverEvidence:fetchObservation");

export function RentalOrderTools(props: Parameters<typeof RentalOrderToolsForScope>[0]) {
  return <RentalOrderToolsForScope key={JSON.stringify([props.token, props.bookingId])} {...props} />;
}

function RentalOrderToolsForScope({
  token,
  bookingId,
  showReturn = true,
  showSavedCardTools = true,
  compactControls = false,
  showPriceTools = false,
  showBookingContext = true,
  initialMode,
  equipmentEnquiry,
}: {
  token: string;
  bookingId: string;
  /** Return settlement belongs in the rental conversation, where the customer record is visible. */
  showReturn?: boolean;
  /** AccountAdmin has one dedicated Payments section; keep the rental action panel focused. */
  showSavedCardTools?: boolean;
  /** Group the account-rail actions into short, discoverable rows. */
  compactControls?: boolean;
  /** Show the existing renter-accepted price-change path beside rental payments. */
  showPriceTools?: boolean;
  /** The full rental workspace presents its kit and handover plan alongside these tools. */
  showBookingContext?: boolean;
  /** The exact extension request already shown by the adjacent live extension panel. */
  initialMode?:"reschedule"|"refund"|"add";
  equipmentEnquiry?: { messageId: string; sequence: number };
}) {
  const requestScope = `${token}:${bookingId}`;
  const [itemQuoteRequest, setItemQuoteRequest] = useState<{ requestId: string; lineIndexes: number[]; requestedAlternative?: { id: string; title: string } } | null>(null);
  const prepareItemChangeQuote = useCallback((request: { requestId: string; lineIndexes: number[]; requestedAlternative?: { id: string; title: string } }) => setItemQuoteRequest(request), []);
  const clearItemChangeQuote = useCallback(() => setItemQuoteRequest(null), []);
  const blockingRequests = useQuery(api.rentalRequests.blockingActions, { token, bookingId: bookingId as any }) ?? { ready: false, any: true, dates: true, cancel: true, handover: true };
  const blockingRequestStateReady = blockingRequests.ready === true;
  const b = useQuery(api.rentalOperations.details, {
    token,
    bookingId: bookingId as any,
  });
  const noHandover = useQuery(noHandoverQuery, b?.status === "pending_verification" && b.verificationWindowClosed ? { token, bookingId: bookingId as Id<"bookings"> } : "skip");
  const importNoHandover = useAction(noHandoverImport);
  const [observationRequest, setObservationRequest] = useState("");
  const [observationMessage, setObservationMessage] = useState("");
  const cancellation = useQuery(api.cancellationRecovery.ownerStatus, { token, bookingId: bookingId as any });
  const additions =
    useQuery(api.rentalAdditionState.list, {
      token,
      bookingId: bookingId as any,
    }) ?? [];
  const [lookup, setLookup] = useState(""),
    [listingId, setListingId] = useState(""),
    [quantity, setQuantity] = useState(1),
    [complimentary, setComplimentary] = useState(false);
  const [debouncedLookup, setDebouncedLookup] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedLookup(lookup), 250);
    return () => window.clearTimeout(timer);
  }, [lookup]);
  const add = useAction(api.rentalAdditions.start),
    withdraw = useAction(api.rentalAdditions.withdrawByOwner),
    recoverAdditionPayment = useAction(api.rentalAdditions.recoverPayment),
    recoverLegacyRefund = useAction(api.checkout.recoverLegacyAddonRefund);
  const setStatus = useMutation(api.bookings.adminSetStatus);
  const recheckInsuranceCapacity = useMutation(api.bookings.adminRecheckInsuranceCapacity);
  const [returnOpen, setReturnOpen] = useState(false);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [receiptSnapshot, setReceiptSnapshot] = useState("");
  const [receiptQuantities, setReceiptQuantities] = useState<Record<string, number>>({});
  const receiptRequest = useRef<{requestId:string;expectedSnapshot:string;items:{lineInstanceId:string;quantity:number}[]} | null>(null);
  const [receiptUncertain, setReceiptUncertain] = useState(false);
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [correctionReason, setCorrectionReason] = useState("");
  const [correctionTotals, setCorrectionTotals] = useState<Record<string, number>>({});
  const [correctionQuantities, setCorrectionQuantities] = useState<Record<string, number>>({});
  const correctionRequest = useRef<{requestId:string;reason:string;expectedTotals:{lineInstanceId:string;quantity:number}[];items:{lineInstanceId:string;quantity:number}[]} | null>(null);
  const [correctionUncertain, setCorrectionUncertain] = useState(false);
  useEffect(() => {
    setReceiptOpen(false);
    setReceiptSnapshot("");
    setReceiptQuantities({});
    receiptRequest.current = null;
    setReceiptUncertain(false);
    setCorrectionUncertain(false);
    setCorrectionOpen(false);
    setCorrectionReason("");
    setCorrectionTotals({});
    setCorrectionQuantities({});
    correctionRequest.current = null;
  }, [requestScope]);
  const reschedule = useMutation(api.rentalOperations.reschedule),
    resumeDateStockTransfer = useMutation(api.rentalOperations.resumeDateStockTransfer),
    changeHandoverTimes = useMutation(api.rentalOperations.changeHandoverTimes),
    cancel = useAction(api.checkout.cancelByAdmin),
    refund = useAction(api.checkout.refundRental),
    registerRefund = useAction(api.checkout.registerRentalRefund),
    abandonRefundAttempt = useMutation(api.rentalOperations.abandonUnregisteredRefundAttempt);
  const [mode, setMode] = useState<
      "reschedule" | "pickup-time" | "return-time" | "cancel" | "refund" | "add" | null
    >(initialMode??null),
    [date, setDate] = useState(""),
    [endDate, setEndDate] = useState(""),
    [reason, setReason] = useState(""),
    [amount, setAmount] = useState(""),
    [refundLineIndex, setRefundLineIndex] = useState("");
  const [keepAgreedPrice, setKeepAgreedPrice] = useState(false);
  const [rescheduleSnapshot, setRescheduleSnapshot] = useState<string | undefined>();
  const [dateTransferReceipt, setDateTransferReceipt] = useState<{ status: "pending" | "needs_review"; operationId: string; targetStart: number; targetEnd: number } | null>(null);
  const stockCheckInFlight = useRef(false);
  const [submittedDateTransferId, setSubmittedDateTransferId] = useState<string | null>(null);
  const storedDateTransfer = b?.dateStockTransfer;
  useEffect(() => {
    if (dateTransferReceipt && (storedDateTransfer?.operationId === dateTransferReceipt.operationId ||
      storedDateTransfer?.status === "pending" || storedDateTransfer?.status === "needs_review")) setDateTransferReceipt(null);
  }, [dateTransferReceipt, storedDateTransfer]);
  useEffect(() => {
    if (mode !== "reschedule" || rescheduleSnapshot || !b?.controlsSnapshot || !b.lineItems.length) return;
    setDate(new Date(Math.min(...b.lineItems.map(line => line.start))).toISOString().slice(0, 10));
    setRescheduleSnapshot(b.controlsSnapshot);
  }, [b, mode, rescheduleSnapshot]);
  const [handoverLines, setHandoverLines] = useState<number[]>([]), [handoverTime, setHandoverTime] = useState(""), [handoverSnapshot, setHandoverSnapshot] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [result, setResult] = useState("");
  const [refundApproval, setRefundApproval] = useState<{ requestId: string; url: string } | null>(null);
  const refundRows = b?.rentalRefunds;
  useEffect(() => {
    if (!refundApproval || !refundRows) return;
    const saved = refundRows.find((refund) => refund.requestId === refundApproval.requestId);
    if (saved && (!["prepared", "pending"].includes(saved.status) || !saved.refundReceipts?.some(receipt => receipt.status === "awaiting_approval"))) {
      setRefundApproval(null);
    }
  }, [refundApproval, refundRows]);
  const request = useRef<string | null>(null);
  const [refundMarker, setRefundMarker] = useState<string | null | undefined>(undefined);
  const [refundStorageError, setRefundStorageError] = useState(false);
  useEffect(() => {
    setRefundMarker(undefined);
    const read = () => {
      try { setRefundMarker(readRefundAttemptMarker(bookingId)); setRefundStorageError(false); }
      catch { setRefundMarker(undefined); setRefundStorageError(true); }
    };
    read();
    window.addEventListener("storage", read);
    return () => window.removeEventListener("storage", read);
  }, [bookingId]);
  const attemptStatus = useQuery(api.rentalOperations.refundAttemptStatus, refundMarker ? { token, bookingId: bookingId as any, requestId: refundMarker } : "skip");
  const [enquiryMessageId, setEnquiryMessageId] = useState<Id<"messages"> | null>(null);
  const [enquirySelection, setEnquirySelection] = useState<string | null>(null);
  const lastEnquiry = useRef<typeof equipmentEnquiry>(undefined);
  useEffect(() => {
    if (busy) return;
    if (!equipmentEnquiry) {
      if (enquiryMessageId) {
        setEnquiryMessageId(null);
        setEnquirySelection(null);
        setMode(current => current === "add" ? null : current);
      }
      lastEnquiry.current = undefined;
      return;
    }
    if (equipmentEnquiry === lastEnquiry.current) return;
    if (mode && mode !== "add") {
      lastEnquiry.current = equipmentEnquiry;
      setError("Close the current rental form before reviewing requested gear.");
      return;
    }
    lastEnquiry.current = equipmentEnquiry;
    request.current = null;
    setError("");
    setResult("");
    setEnquirySelection(null);
    setEnquiryMessageId(equipmentEnquiry.messageId as Id<"messages">);
    setMode("add");
  }, [equipmentEnquiry, enquiryMessageId, busy, mode]);
  const enquiryOpen = mode === "add" && !!enquiryMessageId;
  const enquiry = useQuery(api.rentalAdditionState.enquiryDraft, enquiryOpen
    ? { token, bookingId: bookingId as Id<"bookings">, messageId: enquiryMessageId! } : "skip");
  const enquiryKey = (item: { listingId: string; start: number; end: number }) => JSON.stringify([item.listingId, item.start, item.end]);
  const availableEnquiryItems = enquiry?.items.filter(item => item.availableToReview) ?? [];
  const selectedEnquiryItem = availableEnquiryItems.find(item => enquiryKey(item) === enquirySelection)
    ?? (!enquirySelection && availableEnquiryItems.length === 1 ? availableEnquiryItems[0] : null);
  const enquiryReason = "Equipment requested in the rental chat.";
  const enquiryArgs = enquiryOpen && selectedEnquiryItem ? {
    token, bookingId: bookingId as Id<"bookings">, enquiryMessageId: enquiryMessageId!,
    listingId: selectedEnquiryItem.listingId, qty: selectedEnquiryItem.qty,
    start: selectedEnquiryItem.start, end: selectedEnquiryItem.end, reason: enquiryReason,
  } : null;
  const enquiryPreview = useQuery(api.rentalAdditionState.preview, enquiryArgs ?? "skip");
  useEffect(() => {
    if (b?.activeAdditionId && mode === "add" && !busy && !enquiryOpen) setMode(null);
  }, [b?.activeAdditionId, mode, busy, enquiryOpen]);
  const catalog = usePaginatedQuery(
    api.catalog.adminListListings,
    mode === "add" && !enquiryOpen ? { token, search: debouncedLookup } : "skip",
    { initialNumItems: 40 },
  );
  if (!b) return null;
  const paidDiditDateCorrection = b.status === "pending_verification" &&
    b.verificationProvider === "didit" && b.idVerifyStatus === "verified" &&
    b.verificationConfirmationIssue === "rental_window_expired";
  const processing = b.rentalRefunds.find(
    (r) => r.status === "prepared" || r.status === "pending",
  );
  const dateTransfer = dateTransferReceipt && storedDateTransfer?.operationId !== dateTransferReceipt.operationId &&
    storedDateTransfer?.status !== "pending" && storedDateTransfer?.status !== "needs_review" ? dateTransferReceipt : storedDateTransfer;
  const activeDateTransfer = dateTransfer?.status === "pending" || dateTransfer?.status === "needs_review" ? dateTransfer : null;
  const hasActiveRentalChange = Boolean(
    activeDateTransfer || b.activeAdditionId || b.activeDeliveryQuoteId || b.activeItemSwapId ||
    b.activeExtensionId || b.activePriceAdjustmentId || b.activeExchangeProposalId,
  );
  const diditDeclinedPending = b.status === "pending_verification" && b.verificationProvider === "didit" && b.idVerifyStatus === "rejected";
  const refundSummary = rentalRefundSummary(b.total, b.depositAmount ?? 0, b.rentalRefunds ?? []);
  const hasUnitemizedConfirmedRefund = b.rentalRefunds.some((refund: any) => !refund.lineAllocation && confirmedRentalRefundPence(refund) > 0 && !(b.itemPaymentLedgerVersion===1 && b.itemPaymentLedger && b.itemPaymentLedgerRefundIds?.some(id=>String(id)===String(refund._id))));
  const refundItemOptions = b.lineItems.map((line: any, index: number) => {
    const funding = b.checkoutLineFunding?.[index];
    const additionCardPence = b.addedItemCardPence?.[index];
    const fundingMatches = funding && String(funding.listingId) === String(line.listingId) && funding.qty === line.qty && Number.isFinite(funding.card) && funding.card >= 0 || Number.isSafeInteger(additionCardPence) && additionCardPence! > 0;
    const recorded = b.itemPaymentLedgerVersion === 1 && b.itemPaymentLedger?.length === b.lineItems.length ? b.itemPaymentLedger[index] : null;
    const recordedSourcesValid = !!(recorded && funding && String(recorded.listingId) === String(line.listingId) && recorded.qty === line.qty && String(funding.listingId) === String(line.listingId) && funding.qty === line.qty && recorded.sources.every(source => !!source.paymentIntentId && Number.isSafeInteger(source.amountPence) && source.amountPence > 0) && new Set(recorded.sources.map(source => source.paymentIntentId)).size === recorded.sources.length && recorded.sources.reduce((sum,source) => sum + source.amountPence,0) === Math.round(funding.card * 100));
    const sourceUncertain = !!b.itemRefundSourceUncertain && !recordedSourcesValid;
    const itemRefunded = b.rentalRefunds.reduce((total: number, refund: any) => {
      const allocation = refund.lineAllocation;
      return allocation && allocation.lineIndex === index && String(allocation.listingId) === String(line.listingId) && allocation.qty === line.qty
        ? total + confirmedRentalRefundPence(refund)
        : total;
    }, 0);
    const maxPence = fundingMatches ? Math.min(refundSummary.remainingRefundCapPence, Math.max(0, (funding ? Math.round(funding.card * 100) : additionCardPence!) - itemRefunded)) : 0;
    return { line, index, maxPence, sourceUncertain, selectable: !!fundingMatches && maxPence > 0 && !hasUnitemizedConfirmedRefund && !sourceUncertain };
  });
  const selectedRefundLine = refundLineIndex === "" ? undefined : refundItemOptions[Number(refundLineIndex)];
  const savedApprovalUrl = safeStripeApprovalUrl(processing?.refundReceipts?.find(receipt => receipt.status === "awaiting_approval")?.approvalUrl);
  const processingApprovalUrl = savedApprovalUrl ?? (refundApproval && processing?.requestId === refundApproval.requestId ? safeStripeApprovalUrl(refundApproval.url) : undefined);
  async function submit() {
    if (!b || busy) return;
    setBusy(true);
    setError("");
    setResult("");
    try {
      if (mode === "add") {
        if (enquiryOpen) {
          if (!enquiryArgs || !enquiryPreview?.ok || !enquiryPreview.quoteSnapshot || !enquiryPreview.snapshot ||
            enquiryPreview.listingId !== enquiryArgs.listingId || enquiryPreview.qty !== enquiryArgs.qty ||
            enquiryPreview.start !== enquiryArgs.start || enquiryPreview.end !== enquiryArgs.end)
            throw Error("Check the current equipment quote before sending.");
          await add({ ...enquiryArgs, requestId: crypto.randomUUID(), expectedQuote: enquiryPreview.quoteSnapshot,
            expectedSnapshot: enquiryPreview.snapshot });
          setResult("Equipment quote sent for the renter to review.");
          setEnquiryMessageId(null);
          setMode(null);
          return;
        }
        request.current ??= crypto.randomUUID();
        const r = await add({
          token,
          bookingId: bookingId as any,
          requestId: request.current,
          listingId: listingId as any,
          qty: quantity,
          reason,
          complimentary,
        });
        setResult(rentalAdditionResultMessage(r));
        request.current = null;
      }
      if (mode === "reschedule") {
        setSubmittedDateTransferId(null);
        const changed = await reschedule({
          token,
          bookingId: bookingId as any,
          start: Date.parse(`${date}T00:00:00Z`),
          end: endDate ? Date.parse(`${endDate}T00:00:00Z`) : undefined,
          keepAgreedPrice,
          reason,
          expectedSnapshot: rescheduleSnapshot,
        });
        if (changed.status === "pending" || changed.status === "needs_review") {
          setSubmittedDateTransferId(changed.operationId);
          setDateTransferReceipt(changed);
        } else if (changed.status === "applied") {
          setDateTransferReceipt(null);
          setResult(paidDiditDateCorrection
            ? "Rental dates updated. The paid booking still awaits confirmation."
            : "Rental dates updated. The renter’s update is queued.");
        } else setError("The date change could not be confirmed. Check the saved status before trying again.");
      }
      if (mode === "pickup-time" || mode === "return-time") {
        request.current ??= crypto.randomUUID();
        const changed = await changeHandoverTimes({token,bookingId:bookingId as any,requestId:request.current,lineIndexes:handoverLines,kind:mode === "pickup-time" ? "pickup" : "return",time:handoverTime,expectedSnapshot:handoverSnapshot,reason});
        setResult(`${changed.detail} A confirmation email is queued; delivery is not yet confirmed.`);
        request.current = null;
      }
      if (mode === "cancel") {
        const r = await cancel({ token, bookingId: bookingId as any, reason });
        setResult(
          cancellationActionMessage(r, formatGbp),
        );
      }
      if (mode === "refund") {
        const requestId = crypto.randomUUID();
        const refundReason = selectedRefundLine ? `${reason.trim()} — ${rentalTitle(selectedRefundLine.line.title)}` : reason;
        const args = {
          token,
          bookingId: bookingId as any,
          requestId,
          amountPence: amount ? Math.round(Number(amount) * 100) : undefined,
          ...(selectedRefundLine ? { lineIndex: selectedRefundLine.index } : {}),
          reason: refundReason,
          expectedSnapshot: b.controlsSnapshot,
        };
        const r = await withRefundAttemptLock(bookingId, async () => {
          writeRefundAttemptMarker(bookingId, requestId);
          setRefundMarker(requestId);
          const registered = await registerRefund(args);
          if (["succeeded", "failed"].includes(registered.status)) return { status: registered.status, amount: registered.amountPence / 100 };
          if (!["prepared", "pending"].includes(registered.status)) throw Error("Refund registration needs review.");
          return refund(args);
        });
        setResult(refundOutcome(r.status, r.amount));
        const approvalUrl = safeStripeApprovalUrl("approvalUrl" in r ? r.approvalUrl : undefined);
        setRefundApproval(r.status === "awaiting_approval" && approvalUrl ? { requestId, url: approvalUrl } : null);
      }
      setMode(null);
      setReason("");
    } catch (e: any) {
      if (mode === "refund") {
        try { setRefundMarker(readRefundAttemptMarker(bookingId)); }
        catch { setRefundStorageError(true); }
      }
      setError(mode === "refund" ? "The refund outcome needs checking. Review the saved attempt and payment history before taking another action." : mode === "cancel" && /failed to fetch|network|timeout|timed out/i.test(e?.message ?? "") ? "The cancellation may have started. Check the rental and cancellation status before trying again." : mode === "add" && /failed to fetch|network|timeout|timed out/i.test(e?.message ?? "") ? "The item request may have been sent. Check the rental and chat before changing it; retry only with the same details." : mode === "reschedule" && /failed to fetch|network|timeout|timed out/i.test(e?.message ?? "") ? "The date change may have been saved. Check the rental dates and messages before trying again." : e.data?.message ?? e.message ?? "The action could not be completed.");
    } finally {
      setBusy(false);
    }
  }
  async function checkSavedDateChange(operationId: string) {
    if (busy || stockCheckInFlight.current) return;
    stockCheckInFlight.current = true;
    setBusy(true); setError("");
    try {
      await resumeDateStockTransfer({ token, bookingId: bookingId as Id<"bookings">, operationId });
    } catch {
      setError("The saved date change could not be checked. Refresh its status before trying again.");
    } finally {
      stockCheckInFlight.current = false;
      setBusy(false);
    }
  }
  async function retry() {
    if (!processing) return;
    if (!window.confirm("This checks and may retry the original refund in Stripe. It will not create a new rental charge. Continue?")) return;
    setBusy(true);
    setError("");
    try {
      const r = await refund({
        token,
        bookingId: bookingId as any,
        requestId: processing.requestId,
        ...(processing.lineAllocation ? { lineIndex: processing.lineAllocation.lineIndex } : {}),
        reason: processing.reason,
      });
      setResult(refundOutcome(r.status, r.amount));
      const approvalUrl = safeStripeApprovalUrl(r.approvalUrl);
      setRefundApproval(r.status === "awaiting_approval" && approvalUrl ? { requestId: processing.requestId, url: approvalUrl } : null);
    } catch {
      setError("Could not confirm the refund outcome. Check this rental and Stripe before retrying.");
    } finally {
      setBusy(false);
    }
  }
  async function resolveRefundMarker() {
    if (!refundMarker || busy || !attemptStatus || !window.confirm(attemptStatus.state === "unknown" ? "Close this unregistered attempt? A late registration for it will be blocked. No refund is sent." : "You have checked this refund outcome. Allow a new refund to be reviewed?")) return;
    setBusy(true); setError("");
    try {
      await withRefundAttemptLock(bookingId, async () => {
        if (attemptStatus.state === "unknown") {
          const result = await abandonRefundAttempt({ token, bookingId: bookingId as any, requestId: refundMarker });
          if (result.state !== "abandoned") throw Error("The refund was registered. Check its status before continuing.");
        } else if (attemptStatus.state !== "abandoned" && !(attemptStatus.state === "found" && attemptStatus.status === "succeeded")) {
          throw Error("This refund is still processing. Check or retry the saved attempt instead.");
        }
        clearRefundAttemptMarker(bookingId, refundMarker);
        setRefundMarker(null);
      });
    } catch (e: any) { setError(e?.message ?? "Could not resolve this refund attempt. Check the payment history."); }
    finally { setBusy(false); }
  }
  async function resumeAddition(r: any) {
    setBusy(true);
    setError("");
    try {
      const result = await add({
        token,
        bookingId: bookingId as any,
        requestId: r.requestId,
        listingId: r.listingId,
        qty: r.qty,
        reason: r.reason,
        start: r.requestIdentityVersion === 1 ? r.requestStart : r.start,
        end: r.requestIdentityVersion === 1 ? r.requestEnd : r.end,
        complimentary: r.requestedComplimentary ?? r.complimentary,
      });
      setResult(rentalAdditionResultMessage(result));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function withdrawAddition(addition: any) {
    const warning = addition.draftReplacement
      ? "This may cancel the entire unpaid booking and its associated subscription, not just this item. Any payment already taken may be refunded. Continue?"
      : "This closes the item proposal, expires any payment link and may refund a payment already taken. Continue?";
    if (!window.confirm(warning)) return;
    setBusy(true);
    setError("");
    setResult("");
    try {
      const result = await withdraw({ token, id: addition._id as any });
      setResult(
        result.outcome === "needs_review" ? "Cancellation requested. The refund needs attention; the rental remains locked until it is resolved." : result.outcome === "pending" ? "Cancellation requested. The refund is processing; the rental remains locked until Stripe confirms it." : result.outcome === "refunded" ? "Item proposal closed. Stripe confirmed the refund; check the booking status and account credit." : result.outcome === "closed" ? "Item proposal closed. Check the booking status, payment history and account credit." : "Could not confirm the cancellation outcome. Check the proposal and payment status.",
      );
    } catch (e: any) {
      setError(/failed to fetch|network|timeout|timed out/i.test(e?.message ?? "") ? "The cancellation outcome is unknown. Check the existing proposal and payment status before trying again." : e?.message ?? "Check the existing proposal and payment status before trying again.");
    } finally {
      setBusy(false);
    }
  }
  async function recoverAddition(id: string) {
    setBusy(true); setError(""); setResult("");
    try {
      const result = await recoverAdditionPayment({ token, id: id as any });
      setResult(result.status === "paid" ? "Item added. Check its payment details in the rental." : result.status === "closed" ? "Proposal closed. Check account credit." : result.status === "processing" ? "Payment is not confirmed yet. Check the proposal and payment status." : "Payment or proposal needs review. Check the rental and Stripe.");
    } catch { setError("Payment check could not finish. Check the rental and Stripe before retrying."); }
    finally { setBusy(false); }
  }
  const compactButton = (base: string) => `${compactControls ? "w-full justify-start rounded-xl text-left" : "rounded-full"} ${base}`;
  const changeButtons = <>
    {["pending_payment", "confirmed", "active"].includes(b.status) && <button data-testid="rental-action-add-item" aria-expanded={mode === "add"} disabled={busy || !!b.returnDecision || !!processing || hasActiveRentalChange || !!b.cancellationDecision} onClick={() => { if (mode === "add") { setMode(null); setEnquiryMessageId(null); return; } request.current = null; setEnquiryMessageId(null); setMode("add"); setError(""); }} className={compactButton("border border-white/10 px-3 py-2 text-white/65 disabled:opacity-35")}>Add an item to this rental</button>}
    {(b.status === "confirmed" || paidDiditDateCorrection) && blockingRequestStateReady && !blockingRequests.any && <button data-testid="rental-action-reschedule" aria-expanded={mode === "reschedule"} disabled={busy || !!b.returnDecision || !!processing || !!b.cancellationDecision || hasActiveRentalChange} onClick={() => { if (mode === "reschedule") { setMode(null); return; } setDate(new Date(Math.min(...b.lineItems.map(l => l.start))).toISOString().slice(0, 10)); setEndDate(""); setKeepAgreedPrice(false); setRescheduleSnapshot(b.controlsSnapshot); setMode("reschedule"); setError(""); }} className={compactButton("border border-white/10 px-3 py-2 text-white/65 disabled:opacity-35")}>{paidDiditDateCorrection ? "Update rental dates" : "Change dates without extra charge"}</button>}
    {blockingRequestStateReady && !blockingRequests.any
      ? (["pickup-time", "return-time"] as const)
        .filter(kind => b.status === "confirmed" || b.status === "active" && kind === "return-time")
        .map(kind => (
          <button data-testid={`rental-action-${kind}`} key={kind} type="button" aria-expanded={mode === kind} disabled={busy || !!b.returnDecision || !!processing || !!b.cancellationDecision || hasActiveRentalChange} onClick={() => { if (mode === kind) { setMode(null); return; } setHandoverLines(b.lineItems.map((_, index) => index)); setHandoverTime(""); setHandoverSnapshot(b.controlsSnapshot); request.current = null; setMode(kind); setError(""); }} className={compactButton("border border-white/10 px-3 py-2 text-white/65 disabled:opacity-35")}>
            Change {kind === "pickup-time" ? "pickup" : "return"} time
          </button>
        ))
      : null}
  </>;
  const handoverButtons = <>
    {(["confirmed", "active"].includes(b.status) && b.lineItems.every(line => !!line.lineInstanceId)) && <div className="w-full rounded-xl border border-white/10 bg-white/[.025] p-3">
      <button type="button" data-testid="rental-action-pickup" aria-expanded={receiptOpen} disabled={receiptUncertain || !blockingRequestStateReady || blockingRequests.any || busy || !!processing || hasActiveRentalChange || !!b.cancellationDecision || !!b.returnDecision} onClick={() => { if (!receiptOpen) setReceiptSnapshot(b.controlsSnapshot); setReceiptOpen(open => !open); }} className="text-left text-xs font-medium text-accent-200 disabled:opacity-35">{b.status === "confirmed" ? "Choose items picked up" : "Record items handed over"} {receiptOpen ? "−" : "+"}</button>
      {receiptOpen && <div className="mt-3 grid gap-3"><p className="text-xs text-white/55">Enter only quantities handed over now.</p>
        {b.status === "active" && <p className="text-xs text-white/45">Older booking-wide pickups may not have item receipts. Check the physical handover before recording more.</p>}
        {!b.handoverHistoryComplete && <p role="alert" className="text-xs text-amber-200">Handover history needs review before more items can be recorded.</p>}
        {b.lineItems.map(line => {
          const recorded = b.handedOverByLine?.[line.lineInstanceId!] ?? 0;
          const valid = b.handoverHistoryComplete && Number.isSafeInteger(recorded) && recorded >= 0 && recorded <= line.qty;
          const remaining = valid ? line.qty - recorded : 0;
          return <label key={line.lineInstanceId} className="flex items-center justify-between gap-3 text-xs text-white/80"><span className="min-w-0 break-words">{line.title}<span className="mt-1 block text-white/45">{valid ? `${recorded} recorded · ${remaining} not recorded` : "History needs review"}</span></span><input aria-label={`Quantity handed over: ${line.title}`} type="number" min={0} max={remaining} value={receiptQuantities[line.lineInstanceId!] ?? 0} disabled={busy || receiptUncertain || !valid || remaining === 0} onChange={event => setReceiptQuantities(previous=>({...previous,[line.lineInstanceId!]:Number(event.target.value)}))} className="w-16 rounded-lg border border-white/15 bg-black/30 px-2 py-1 text-right disabled:opacity-40" /></label>;
        })}
        <button type="button" data-testid="confirm-item-handover" disabled={busy || !receiptUncertain && (!b.handoverHistoryComplete || !Object.values(receiptQuantities).some(quantity => Number.isSafeInteger(quantity) && quantity > 0) || b.lineItems.some(line => {const quantity = receiptQuantities[line.lineInstanceId!] ?? 0; const recorded = b.handedOverByLine?.[line.lineInstanceId!] ?? 0; return !Number.isSafeInteger(quantity) || quantity < 0 || !Number.isSafeInteger(recorded) || recorded < 0 || recorded + quantity > line.qty;}))} onClick={async () => {setBusy(true);setError("");setResult("");try {receiptRequest.current ??= {requestId:crypto.randomUUID(),expectedSnapshot:receiptSnapshot,items:Object.entries(receiptQuantities).filter(([,quantity])=>quantity>0).map(([lineInstanceId,quantity])=>({lineInstanceId,quantity}))};await setStatus({token,bookingId:bookingId as any,status:"active",handover:receiptRequest.current});receiptRequest.current=null;setReceiptUncertain(false);setReceiptQuantities({});setReceiptOpen(false);setResult("Item handover recorded.");} catch (error:any) {if (/failed to fetch|network\s*(?:error|request failed)|connection (?:was )?lost|timed?\s*out|load failed/i.test(String(error?.message ?? ""))) {setReceiptUncertain(true);setError("We couldn’t confirm pickup. Check recorded handover before retrying the same details.");} else {setReceiptUncertain(false);receiptRequest.current=null;setError(error?.message ?? "Check recorded handover before retrying.");}} finally {setBusy(false);}}} className="rounded-xl bg-accent-300 px-3 py-2 text-xs font-semibold text-black disabled:opacity-35">Record selected items as picked up</button></div>}
      {b.status === "active" && b.handoverHistoryComplete && Object.values(b.handedOverByLine ?? {}).some(quantity => typeof quantity === "number" && quantity > 0) && <div className="mt-3 border-t border-white/10 pt-3">
        <button type="button" aria-expanded={correctionOpen} disabled={busy || correctionUncertain} onClick={() => { if (!correctionOpen) {setCorrectionTotals({...b.handedOverByLine}); setCorrectionQuantities({}); setCorrectionReason(""); correctionRequest.current = null;} setCorrectionOpen(open => !open); }} className="text-xs text-accent-200">Correct items recorded as picked up {correctionOpen ? "−" : "+"}</button>
        {correctionOpen && <div className="mt-3 grid gap-3"><p className="text-xs text-white/55">Remove quantities recorded by mistake. You cannot remove every recorded item here; check the pickup history with the team.</p>
          {b.lineItems.map(line => <label key={line.lineInstanceId} className="flex items-center justify-between gap-3 text-xs text-white/80"><span className="min-w-0 break-words">{line.title}<span className="block text-white/45">{correctionTotals[line.lineInstanceId!] ?? 0} recorded</span></span><input aria-label={`Incorrect quantity: ${line.title}`} type="number" min={0} max={correctionTotals[line.lineInstanceId!] ?? 0} value={correctionQuantities[line.lineInstanceId!] ?? 0} disabled={busy || correctionUncertain} onChange={event => setCorrectionQuantities(previous => ({...previous,[line.lineInstanceId!]:Number(event.target.value)}))} className="w-16 rounded-lg border border-white/15 bg-black/30 px-2 py-1 text-right" /></label>)}
          <label className="grid gap-1 text-xs text-white/70">Reason<input value={correctionReason} disabled={busy || correctionUncertain} maxLength={500} onChange={event => setCorrectionReason(event.target.value)} className="rounded-lg border border-white/15 bg-black/30 px-2 py-2 text-white" /></label>
          {Object.values(correctionQuantities).some(quantity => quantity > 0) && Object.values(correctionQuantities).reduce((sum, quantity) => sum + quantity, 0) >= Object.values(correctionTotals).reduce((sum, quantity) => sum + quantity, 0) && <p role="alert" className="text-xs text-amber-200">You cannot remove every recorded item here. Check the pickup history with the team.</p>}
          <button type="button" disabled={busy || correctionReason.trim().length < 5 || !Object.values(correctionQuantities).some(quantity => Number.isSafeInteger(quantity) && quantity > 0) || Object.values(correctionQuantities).reduce((sum, quantity) => sum + quantity, 0) >= Object.values(correctionTotals).reduce((sum, quantity) => sum + quantity, 0) || Object.entries(correctionQuantities).some(([id, quantity]) => !Number.isSafeInteger(quantity) || quantity < 0 || quantity > (correctionTotals[id] ?? 0))} onClick={async () => {setBusy(true);setError("");setResult("");try {correctionRequest.current ??= {requestId:crypto.randomUUID(),reason:correctionReason,items:Object.entries(correctionQuantities).filter(([,quantity])=>quantity>0).map(([lineInstanceId,quantity])=>({lineInstanceId,quantity})),expectedTotals:b.lineItems.map(line=>({lineInstanceId:line.lineInstanceId!,quantity:correctionTotals[line.lineInstanceId!] ?? 0}))}; await setStatus({token,bookingId:bookingId as any,status:"active",correction:correctionRequest.current}); correctionRequest.current=null;setCorrectionUncertain(false);setCorrectionOpen(false);setCorrectionQuantities({});setResult("Handover correction recorded.");} catch (error:any) {if (/failed to fetch|network\s*(?:error|request failed)|connection (?:was )?lost|timed?\s*out|load failed/i.test(String(error?.message ?? ""))) {setCorrectionUncertain(true);setError("We couldn’t confirm the correction. Check recorded handover before retrying the same details.");} else {setCorrectionUncertain(false);correctionRequest.current=null;setError(error?.message ?? "Check recorded handover before retrying.");}} finally {setBusy(false);}}} className="rounded-xl bg-accent-300 px-3 py-2 text-xs font-semibold text-black disabled:opacity-35">Save pickup correction</button>
        </div>}
      </div>}
    </div>}
    {b.status === "confirmed" && !b.lineItems.every(line => !!line.lineInstanceId) && <button data-testid="rental-action-pickup" disabled={!blockingRequestStateReady || blockingRequests.any || busy || !!processing || hasActiveRentalChange || !!b.cancellationDecision || !!b.returnDecision} onClick={async () => { setBusy(true); setError(""); setResult(""); try { await setStatus({ token, bookingId: bookingId as any, status: "active" }); setResult("Pickup recorded. Rental is now out."); } catch (e: any) { setError(/failed to fetch|network\s*(?:error|request failed)|connection (?:was )?lost|timed?\s*out|load failed/i.test(String(e?.message ?? "")) ? "We couldn’t confirm pickup. Check the rental status before trying again." : e.message ?? "Check the rental status before trying again."); } finally { setBusy(false); } }} className={compactButton("border border-accent-300/30 bg-accent-300/10 px-3 py-2 text-accent-200 disabled:opacity-35")}>Mark picked up</button>}
    {showReturn && (b.status === "active" || !!b.returnDecision && b.status !== "returned") && <button data-testid="rental-action-return" aria-expanded={returnOpen} aria-label={b.returnDecision ? "Continue recording this rental return" : "Review this rental return"} disabled={busy || !!processing || hasActiveRentalChange || !!b.cancellationDecision} onClick={() => setReturnOpen(v => !v)} className={compactButton("border border-accent-300/30 bg-accent-300/10 px-3 py-2 text-accent-200 disabled:opacity-35")}>{b.returnDecision ? "Continue recording return" : "Review equipment return"}</button>}
  </>;
  const paymentButtons = <>
    {(["confirmed", "pending_payment"].includes(b.status) || diditDeclinedPending) && blockingRequestStateReady && !blockingRequests.cancel && <button data-testid="rental-action-cancel" aria-expanded={mode === "cancel"} disabled={busy || blockingRequests.any || !!b.returnDecision || !!processing || hasActiveRentalChange} title={blockingRequests.any ? "Resolve the renter’s open request first" : undefined} onClick={() => { setMode(mode === "cancel" ? null : "cancel"); setError(""); }} className={compactButton("border border-white/10 px-3 py-2 text-white/65 disabled:opacity-35")}>{b.cancellationDecision ? "Resume cancellation" : diditDeclinedPending ? "Review cancellation and settlement" : "Review cancellation"}</button>}
    {["confirmed", "active"].includes(b.status) && (b.hasRefundablePayment || b.stripePaymentIntentId) && <button data-testid="rental-action-refund" aria-expanded={mode === "refund"} disabled={busy || refundMarker !== null || refundStorageError || !!processing || !!b.returnDecision || !!b.cancellationDecision || hasActiveRentalChange} onClick={() => { if (mode === "refund") { setMode(null); return; } request.current = null; setAmount(""); setRefundLineIndex(""); setReason(""); setMode("refund"); setError(""); }} className={compactButton("border border-white/10 px-3 py-2 text-white/65 disabled:opacity-35")}>Set up a rental refund</button>}
  </>;
  const hasChangeActions = ["pending_payment", "confirmed", "active"].includes(b.status) || paidDiditDateCorrection;
  const hasHandoverActions = b.status === "confirmed" || b.status === "active" && b.lineItems.every(line => !!line.lineInstanceId) || showReturn && (b.status === "active" || !!b.returnDecision && b.status !== "returned");
  const hasPaymentActions = ["confirmed", "pending_payment"].includes(b.status) || ["confirmed", "active"].includes(b.status) && !!(b.hasRefundablePayment || b.stripePaymentIntentId) || diditDeclinedPending;
  const securityDisplay = adminSecurityDisplay(b);
  return (
    <div data-testid="owner-rental-tools" data-active-control={mode ? `rental-action-${mode === "add" ? "add-item" : mode}` : returnOpen ? "rental-action-return" : undefined}>
      {activeDateTransfer && <RentalDateStockStatus status={activeDateTransfer.status === "needs_review" ? "needs_review" : "pending"} start={activeDateTransfer.targetStart} end={activeDateTransfer.targetEnd} busy={busy} onCheck={storedDateTransfer?.operationId === activeDateTransfer.operationId ? () => void checkSavedDateChange(activeDateTransfer.operationId) : undefined} />}
      {storedDateTransfer?.operationId === submittedDateTransferId && storedDateTransfer?.status === "applied" && <p role="status" data-testid="rental-date-stock-applied" className="mb-3 text-xs text-emerald-200">Rental dates updated. Rental Manager confirmed the stock move.</p>}
      {dateTransfer?.status === "aborted" && <p role="status" data-testid="rental-date-stock-aborted" className="mb-3 rounded-xl border border-amber-200/20 bg-amber-200/5 p-3 text-xs text-amber-100">The proposed dates were not applied. Review availability before starting a new date change.</p>}
      {b.verificationConfirmationIssue === "rental_window_expired" && !activeDateTransfer && <div role="alert" className="mb-3 rounded-xl border border-amber-400/25 bg-amber-400/5 p-3 text-xs text-amber-100">
        <p className="font-semibold">Paid rental dates have passed · booking not confirmed</p>
        <p className="mt-1">Update the dates through the normal reschedule workflow and check current availability before arranging pickup. No pickup confirmation was sent.</p>
      </div>}
      {b.verificationConfirmationIssue === "renter_exposure_review" && <div role="status" className="mb-3 rounded-xl border border-amber-400/25 bg-amber-400/5 p-3 text-xs text-amber-100">
        <p className="font-semibold">Insurance capacity review</p>
        <p className="mt-1 text-amber-100/70">Verification passed. Payment is recorded and the equipment remains reserved.</p>
        <button type="button" disabled={busy} className={compactButton("mt-2 border border-amber-300/25 bg-amber-300/10 px-3 py-2 text-amber-100 disabled:opacity-40")}
          onClick={async () => {
            setBusy(true); setError(""); setResult("");
            try {
              const { status } = await recheckInsuranceCapacity({ token, bookingId: bookingId as Id<"bookings"> });
              if (status === "queued") setResult("Capacity check passed. The normal confirmation checks are running.");
              else setError(status === "limit_exceeded" ? "The overlapping bookings still exceed the £12,000 insurance limit." : "Insurance capacity could not be checked. Refresh the rental and check the equipment values.");
            } catch { setError("Couldn’t recheck insurance capacity. Try again."); }
            finally { setBusy(false); }
          }}>Recheck insurance capacity</button>
      </div>}
      {(b.verificationConfirmationIssue === "inventory_unavailable" || b.verificationConfirmationIssue === "manager_capacity_conflict") && <div role="alert" className="mb-3 rounded-xl border border-amber-400/25 bg-amber-400/5 p-3 text-xs text-amber-100">
        <p className="font-semibold">Checkout completed · {b.verificationConfirmationIssue === "manager_capacity_conflict" ? "Manager could not reserve stock" : "equipment needs review"}</p>
        <p className="mt-1">This booking is not confirmed. Recheck live availability and payment, and contact the renter before offering alternatives. If it cannot be fulfilled, resolve the original payment through the approved settlement process. Do not mark it confirmed without an acknowledged stock reservation.</p>
      </div>}
      {diditDeclinedPending && <div role="alert" data-testid="didit-declined-rental-notice" className="mb-3 rounded-xl border border-rose-300/20 bg-rose-300/[.05] px-3 py-2.5 text-xs text-rose-100"><p className="font-medium">Didit declined · rental needs resolution</p><p className="mt-1 text-rose-100/70">{b.cancellationDecision ? "Retry the saved settlement." : "Cancel to begin settlement under the accepted terms."} No 130% bonus applies.</p></div>}
      {showBookingContext && <>
      <section className={chatStyles.bookingFacts} aria-label="Booked equipment and handover">
        {b.lineItems.length > 0 && <div className="mb-3"><CompactRentalImages items={b.lineItems} /></div>}
        <div className={chatStyles.factsIdentity}><div className="min-w-0"><h5>{rentalTitle(b.lineItems[0]?.title ?? "Rental kit")}</h5><p>DBC-{bookingId.slice(-8).toUpperCase()} · {b.lineItems.length} listings</p></div></div>
        <dl><div><dt>Rental dates</dt><dd>{b.lineItems.length ? rentalDate(Math.min(...b.lineItems.map(l => l.start)), Math.max(...b.lineItems.map(l => l.end))) : "Dates need review"}</dd></div><div><dt>Customer</dt><dd>{b.guestName || b.guestEmail}</dd></div><div><dt>Verification</dt><dd data-verified={b.idVerifyStatus === "verified" && b.diditProviderPendingRevision == null}>{b.diditProviderPendingRevision != null ? "Checking latest result" : b.idVerifyStatus === "verified" ? "✓ Verified" : (b.idVerifyStatus ?? "Required").replaceAll("_", " ")}</dd></div></dl>
      </section>
      <RentalFulfilmentDetails booking={b} token={token} />
      </>}
      <InventoryConflictRefund key={`inventory-conflict:${token}:${bookingId}`} token={token} bookingId={bookingId}/>
      <RentalRequestHistory token={token} bookingId={bookingId} admin dateChangePending={!!activeDateTransfer} onPrepareItemChange={prepareItemChangeQuote} />
      <RentalSwapRecovery key={`swap-recovery:${token}:${bookingId}`} token={token} bookingId={bookingId} />
      <RentalSwapStockReview key={`swap-stock-review:${token}:${bookingId}`} token={token} bookingId={bookingId} />
      {b.status === "confirmed" && <RentalSwapProposal key={`swap-proposal:${token}:${bookingId}`} token={token} bookingId={bookingId} items={b.lineItems} itemChangeRequest={itemQuoteRequest} onItemChangeQuoteSent={clearItemChangeQuote} />}
      {b.status === "active" && <ActiveExchangeQuote key={`active-exchange:${token}:${bookingId}`} token={token} bookingId={bookingId} items={b.lineItems} />}
      <OperatorCancellationStatus key={`cancellation-status:${bookingId}`} token={token} bookingId={bookingId}/>
      <dl className={chatStyles.paymentSummary} aria-label="Booking financial summary" data-testid="rental-financial-summary">
        <div><dt>Rental charge · security excluded</dt><dd>{formatGbp(refundSummary.rentalAmountPence / 100)}</dd></div>
        <div><dt>Rental refunds confirmed</dt><dd>{formatGbp(refundSummary.confirmedRefundedPence / 100)}</dd></div>
        {refundSummary.pendingRefundPence > 0 && <div><dt>Refund in progress</dt><dd>{formatGbp(refundSummary.pendingRefundPence / 100)}</dd></div>}
        <div><dt>Remaining rental refund limit</dt><dd>{formatGbp(refundSummary.remainingRefundCapPence / 100)}</dd></div>
        {(b.depositAmount ?? 0) > 0 && <div><dt>Original deposit amount</dt><dd>{formatGbp(b.depositAmount ?? 0)}</dd></div>}
        {securityDisplay && <div><dt>{securityDisplay.label}</dt><dd>{typeof securityDisplay.amount === "number" && Number.isFinite(securityDisplay.amount) ? formatGbp(securityDisplay.amount) : "Unavailable"}</dd></div>}
      </dl>
      <p className="mt-1 text-[10px] leading-4 text-white/40">Pending refunds reduce this limit; failed refunds restore it. Security is separate. Stripe checks the refundable payment.</p>
      <RentalDeliveryQuotePanel token={token} booking={b} />
      <RentalReviewRequest key={`review-request:${token}:${bookingId}`} token={token} bookingId={bookingId} />
      {["confirmed", "active", "returned"].includes(b.status) && <RentalCasePanel key={`rental-case:${token}:${bookingId}`} token={token} bookingId={bookingId} />}
      <p className="mb-2 text-[10px] uppercase tracking-[.16em] text-white/35">Rental actions</p>
      {b.status === "pending_verification" && b.verificationWindowClosed && <div data-testid="verification-closed-notice" role="status" className="mb-3 overflow-hidden rounded-2xl border border-amber-200/20 bg-gradient-to-br from-amber-100/[.09] via-white/[.035] to-transparent p-4 text-xs leading-5 text-white/85 shadow-[inset_0_1px_0_rgba(255,255,255,.06)] backdrop-blur-xl">
        <div className="flex items-start gap-3">
          <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-amber-200/25 bg-amber-200/10 text-base text-amber-200">◷</span>
          <div className="min-w-0"><p className="text-[10px] font-semibold uppercase tracking-[.14em] text-amber-200/70">Booking still open</p><p className="mt-0.5 text-sm font-semibold text-white">Verification window closed</p></div>
        </div>
        <p className="mt-3 text-white/65">This booking remains open. Check handover and stock; do not mark it returned if the equipment was never collected.</p>
        <details className="group mt-3 rounded-xl border border-white/10 bg-black/20">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-3 py-2 font-medium text-amber-100 [&::-webkit-details-marker]:hidden"><span>Review recorded details</span><span aria-hidden="true" className="text-base text-amber-200/70 transition-transform group-open:rotate-45">＋</span></summary>
          <div className="border-t border-white/[.08] px-3 pb-3 pt-1">
            {noHandover ? <dl className="divide-y divide-white/[.07]">
              {[
                ["Payment", noHandover.paymentRecorded ? "recorded" : "check required"],
                ["Verification deadline", noHandover.deadline === "passed" ? "passed" : noHandover.deadline === "upcoming" ? "upcoming" : "time missing"],
                ["Rental end", noHandover.rentalEnd === "passed" ? "passed" : noHandover.rentalEnd === "upcoming" ? "upcoming" : "time missing"],
                ["Handover", noHandover.handoverHistory === "recorded" ? "history recorded — review" : "no pickup time or item receipts recorded"],
                ["Late verification override", noHandover.lateOverride ? "recorded" : "none recorded"],
                ["Rental change or settlement", noHandover.changeOrSettlementOpen ? "in progress" : "check other requests"],
                ["Cases", noHandover.caseHistory === "open" ? "open — review" : noHandover.caseHistory === "closed" ? "closed history" : noHandover.caseHistory === "needs_review" ? "history needs review" : "none recorded"],
                ["Recorded verification", noHandover.diditStatus === "verified_recorded" ? "verified — review" : noHandover.diditStatus === "rejection_recorded" ? "rejection recorded" : "check provider"],
              ].map(([label, value]) => <div key={label} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-2"><dt className="text-white/50">{label}:</dt><dd className="min-w-0 text-white/85 sm:text-right">{value}</dd></div>)}
            </dl> : <p className="py-2 text-white/65">Recorded details are unavailable.</p>}
            {noHandover?.managerObservation && <p className="mt-2 text-white/75">Manager observation: {noHandover.managerObservation.reason}</p>}
            {noHandover?.observationImportEnabled && !noHandover.managerObservation && <div className="mt-2 flex flex-wrap gap-2"><label className="sr-only" htmlFor="no-handover-request">Manager observation reference</label><input id="no-handover-request" value={observationRequest} onChange={event => setObservationRequest(event.target.value)} placeholder="Manager observation reference" className="min-w-0 flex-1 rounded-lg border border-white/15 bg-black/20 px-3 py-2 text-white" /><button type="button" className="rounded-lg border border-amber-200/30 px-3 py-2" onClick={async () => { setObservationMessage(""); try { await importNoHandover({token,bookingId:bookingId as Id<"bookings">,requestId:observationRequest.trim()}); setObservationMessage("Observation imported. Stock remains reserved."); } catch { setObservationMessage("Observation unavailable. Check its reference and booking revision."); } }}>Import observation</button><p role="status" className="w-full text-white/60">{observationMessage}</p></div>}
            <p className="mt-2 rounded-lg border border-amber-200/10 bg-amber-200/[.06] px-3 py-2 text-amber-100/80">Didit: check the current provider decision, including any delayed approval.</p>
            <p className="mt-3 text-[11px] text-white/45">This is a read-only check. It does not close the booking or release stock.</p>
          </div>
        </details>
      </div>}
      {cancellation && cancellation.status !== "succeeded" && <div role="status" className="mb-3 rounded-xl border border-amber-400/25 bg-amber-400/5 p-3 text-xs text-amber-100">
        <p>{cancellation.status === "attention" ? "Cancellation needs payment review. The existing refund was not completed." : b.status === "pending_verification" ? "Refund settlement is processing. This booking remains unconfirmed until the provider settlement is complete." : "Cancellation settlement is processing. The rental remains reserved until refunds and security release are confirmed."}</p>
        {cancellation.refunds.map((r, i) => <p key={i} className="mt-2">{formatGbp(r.amount)} · {r.status.replaceAll("_", " ")}{r.approvalUrl && r.status === "awaiting_approval" && <a className="ml-2 underline" href={r.approvalUrl} target="_blank" rel="noopener noreferrer">Review in Stripe</a>}</p>)}
      </div>}
      {compactControls ? <div data-testid="compact-rental-action-groups" className="mb-3 grid gap-2" aria-label="Rental controls">
        {hasChangeActions && <details data-testid="rental-action-group-change" className="group rounded-xl border border-white/10 bg-white/[.025]"><summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 py-2 text-xs font-medium text-white/80 [&::-webkit-details-marker]:hidden"><span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-white/10 bg-white/[.04] text-accent-200" aria-hidden="true">↗</span><span className="min-w-0 flex-1">Items & dates</span><span className="text-white/35 transition-transform group-open:rotate-45" aria-hidden="true">＋</span></summary><div className="grid gap-2 border-t border-white/[.07] p-2.5">{changeButtons}</div></details>}
        {hasHandoverActions && <details data-testid="rental-action-group-handover" className="group rounded-xl border border-white/10 bg-white/[.025]"><summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 py-2 text-xs font-medium text-white/80 [&::-webkit-details-marker]:hidden"><span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-white/10 bg-white/[.04] text-emerald-200" aria-hidden="true">↔</span><span className="min-w-0 flex-1">Pickup & return</span><span className="text-white/35 transition-transform group-open:rotate-45" aria-hidden="true">＋</span></summary><div className="grid gap-2 border-t border-white/[.07] p-2.5">{handoverButtons}</div></details>}
        {hasPaymentActions && <details data-testid="rental-action-group-payment" className="group rounded-xl border border-white/10 bg-white/[.025]"><summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 py-2 text-xs font-medium text-white/80 [&::-webkit-details-marker]:hidden"><span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-white/10 bg-white/[.04] text-amber-200" aria-hidden="true">£</span><span className="min-w-0 flex-1">{b.status === "active" ? "Payments" : "Cancellation & payments"}</span><span className="text-white/35 transition-transform group-open:rotate-45" aria-hidden="true">＋</span></summary><div className="grid gap-2 border-t border-white/[.07] p-2.5">{paymentButtons}</div></details>}
      </div> : <div className="flex flex-wrap items-center gap-2 text-xs" aria-label="Owner rental controls">{handoverButtons}{changeButtons}{paymentButtons}</div>}
      {showReturn && returnOpen && <ReturnRentalForm booking={b} token={token} onClose={() => setReturnOpen(false)} />}
      {showReturn && !returnOpen && b.status === "returned" && !!b.returnDecision && (hasCashDepositPolicy(b.securityPolicyVersion) || b.returnDecision.legacyRefundTracked) && <DepositRefundStatus token={token} bookingId={bookingId} />}
      <ReturnInspectionHistory token={token} bookingId={bookingId} />
      <RentalManagerDelivery token={token} bookingId={bookingId} />
      {showPriceTools && <details data-testid="rental-price-adjustment-tools" className="mt-3 rounded-xl border border-white/10 bg-white/[.025] p-3">
        <summary className="cursor-pointer text-xs font-medium text-white/75">Change rental total</summary>
        <RentalPricePanel token={token} bookingId={bookingId} admin />
      </details>}
      {additions
        .filter(
          (r) =>
            !["applied", "applied_draft", "expired", "refunded"].includes(
              r.status,
            ),
        )
        .map((r) => r.status === "legacy_closed" ? (
          <div key={r._id} data-testid="legacy-addition-refund-review" role="status" className="mt-3 rounded-xl border border-amber-200/20 bg-amber-200/[0.06] p-3 text-xs text-amber-100">
            <p className="font-medium">Earlier item payment needs a refund check</p>
            <p className="mt-1 text-amber-100/70">{r.qty}× {rentalTitle(r.title)} · £{r.lineTotal.toFixed(2)}. The item was not added. {r.legacyRefundReceipt?.status === "succeeded" ? "Stripe confirms the refund." : "A refund is not confirmed here. Retrying may submit the original refund."}</p>
            <button type="button" disabled={busy} className="mt-2 rounded-full border border-amber-200/30 px-3 py-1.5 disabled:opacity-40" onClick={async()=>{setBusy(true);setError("");setResult("");try{const outcome=await recoverLegacyRefund({token,id:r._id});setResult(outcome.status === "succeeded" ? "Stripe confirms the refund." : outcome.status === "awaiting_approval" ? "Stripe approval is needed." : outcome.status === "pending" ? "The refund is processing." : "The refund needs review in Stripe.");}catch{setError("The refund could not be confirmed. Check the original payment in Stripe before retrying.");}finally{setBusy(false);}}}>Check or retry refund</button>
          </div>
        ) : (
          <div
            key={r._id}
            data-testid="rental-addition-recovery"
            className="mt-3 rounded-xl bg-white/[0.035] p-3 text-xs text-white/60"
          >
            <p>
              {r.qty}× {rentalTitle(r.title)} · £
              {(r.lineTotal + r.securityCharge).toFixed(2)} ·{" "}
              {r.status.replaceAll("_", " ")}
            </p>
            <div className="mt-2 flex gap-3">
              {r.recoveryNeedsReview ? <button disabled={busy} onClick={() => void recoverAddition(r._id)} className="rounded-full border border-amber-200/30 px-3 py-1.5 text-amber-100 disabled:opacity-40">Check payment and update item</button> : !r.paymentUrl && (
                <button
                  disabled={busy}
                  onClick={() => resumeAddition(r)}
                  className="text-accent-300"
                >
                  {r.complimentary ? "Continue adding free item" : "Continue adding item or preparing payment"}
                </button>
              )}
              {r.paymentUrl && (
                <a
                  target="_blank"
                  rel="noopener noreferrer"
                  href={r.paymentUrl}
                  className="text-accent-300"
                >
                  Open payment link
                </a>
              )}
              {!r.recoveryNeedsReview && <button
                disabled={busy}
                onClick={() => withdrawAddition(r)}
                className="text-rose-300"
              >
                {r.draftReplacement ? "Cancel proposal and check booking" : "Cancel item proposal"}
              </button>}
            </div>
            {r.recoveryNeedsReview && <p role="status" className="mt-2 text-amber-100">Checks Stripe and adds the item if payment is confirmed. Otherwise, the proposal remains under review or closes without adding the item.</p>}
            {!r.recoveryNeedsReview && <p className="mt-2 text-white/35">
              Continuing may add a fully funded item or prepare a payment link.
              {" "}
              Finish or withdraw this proposal before a refund, return,
              reschedule or cancellation.
            </p>}
          </div>
        ))}
      {refundStorageError && <p role="alert" className="mt-3 text-xs text-amber-200">Refund recovery storage is unavailable. Do not start a refund here; check payment history with the team.</p>}
      {refundMarker && <div data-testid="refund-attempt-recovery" className="mt-3 rounded-xl border border-amber-200/20 bg-amber-100/[.04] p-3 text-xs text-amber-100">
        <p>{attemptStatus === undefined ? "Checking the saved refund attempt…" : !attemptStatus ? "Refund access unavailable. Check with the team." : attemptStatus.state === "unknown" ? "The saved attempt is not yet confirmed. Close it safely before reviewing a new refund." : attemptStatus.state === "abandoned" ? "The unregistered attempt was safely closed. No refund was sent by it." : attemptStatus.status === "succeeded" ? "Stripe confirms this refund. Check the payment history before reviewing another." : attemptStatus.status === "failed" ? "This refund needs provider review. Its status can still change; do not start another refund." : "The saved refund is processing. Use its existing recovery control below; do not create a new refund."}</p>
        {attemptStatus && (attemptStatus.state === "unknown" || attemptStatus.state === "abandoned" || attemptStatus.state === "found" && attemptStatus.status === "succeeded") && <button type="button" disabled={busy} onClick={() => void resolveRefundMarker()} className="mt-2 min-h-11 rounded-lg border border-amber-200/30 px-3">{attemptStatus.state === "unknown" ? "Close unregistered refund attempt" : "Allow another refund to be reviewed"}</button>}
      </div>}
      {processing && (
        <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-amber-200">
          <span>
            {formatGbp(processing.amountPence / 100)} · {rentalRefundProgress(processing)}
          </span>
          <button disabled={busy} onClick={retry} className="underline">
            Check or retry this refund
          </button>
          {processingApprovalUrl && <a aria-label="Review rental refund in Stripe" className="font-semibold underline" href={processingApprovalUrl} target="_blank" rel="noopener noreferrer">Review in Stripe</a>}
        </div>
      )}
      {mode && !activeDateTransfer && !(mode === "refund" && refundMarker) && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
          className="mt-4 rounded-2xl bg-white/[0.035] p-4"
        >
          <div className="flex justify-between">
            <h4 className="text-sm font-semibold text-white">
              {mode === "cancel"
                ? "Cancel this rental"
                : mode === "reschedule"
                  ? "Move rental dates"
                  : mode === "pickup-time"
                    ? "Change pickup time"
                  : mode === "return-time"
                    ? "Change return time"
                  : mode === "add"
                    ? enquiryOpen ? "Review equipment quote" : "Add another item"
                    : "Refund rental charge"}
            </h4>
            <button
              type="button"
              disabled={busy}
              onClick={() => setMode(null)}
              className="text-xs text-white/40"
            >
              Close
            </button>
          </div>
          {!enquiryOpen && <p className="mt-2 text-xs leading-relaxed text-white/45">
            {mode === "cancel"
              ? "This starts a team-initiated cancellation. Depending on the booking and settings, it may send the renter a choice or begin settlement. Check the cancellation status before retrying."
              : mode === "add"
                ? "We check stock. The item may be added immediately, or the renter receives a payment request in chat."
                : mode === "reschedule"
                  ? "Move the rental or change its return date. Extra days are free; the agreed price and security stay unchanged. For an eligible refund, use Set up a rental refund separately. We check stock before saving."
                  : mode === "pickup-time" || mode === "return-time"
                    ? "Choose all items or select the affected items. Other items keep their times. We recheck availability before saving and notify the renter in chat and by email. Times are London local time."
                  : "Choose an item or the rental payment. Submitting requests a card refund; security is separate."}
          </p>}
          {enquiryOpen && <section data-testid="admin-equipment-enquiry-review" className="mt-3 grid gap-2 rounded-xl border border-amber-100/20 bg-white/[.04] p-3">
            <h4 className="text-sm font-semibold text-amber-100">Requested equipment</h4>
            {!enquiry ? <p role="status" className="text-xs text-white/60">Checking the enquiry…</p>
              : !enquiry.ready ? <p role="status" className="text-xs text-white/65">{enquiry.reason}</p>
              : enquiry.items.map(item => <button key={enquiryKey(item)} type="button" disabled={busy || !item.availableToReview}
                aria-pressed={selectedEnquiryItem === item} onClick={() => {setEnquirySelection(enquiryKey(item));setError("");}}
                className="flex items-center gap-2 rounded-lg border border-white/10 p-2 text-left text-xs text-white/80 aria-pressed:border-accent-300/50 disabled:opacity-65">
                <SmartImage fit="contain" src={item.imageSources[0]} fallbackSources={item.imageSources} alt="" className="h-10 w-12 shrink-0 rounded bg-black/20" />
                <span className="min-w-0 break-words"><strong>{item.qty}× {item.title}</strong><span className="block text-white/60">{rentalDate(item.start, item.end)}</span>
                  {!item.availableToReview && <span className="block text-amber-100/80">{item.quoteStatus ? "Quote already issued" : !item.pickupCovered ? "Verification expires before pickup" : "Unavailable for this enquiry"}</span>}
                </span>
              </button>)}
            {enquiryArgs && (!enquiryPreview ? <p role="status" className="text-xs text-white/60">Checking dates, stock and price…</p>
              : enquiryPreview.ok ? <div data-testid="admin-equipment-enquiry-price" className="grid gap-1 border-t border-white/10 pt-2 text-xs text-white/75">
                <p className="flex justify-between gap-2"><span>Rental charge</span><strong>{formatGbp(enquiryPreview.lineTotal ?? 0)}</strong></p>
                {!!enquiryPreview.securityCharge && <p className="flex justify-between gap-2"><span>Security amount</span><strong>{formatGbp(enquiryPreview.securityCharge)}</strong></p>}
                <p>The renter will review this quote before payment.</p>
              </div> : <p role="status" className="text-xs text-amber-100/80">{enquiryPreview.reason}</p>)}
          </section>}
          {mode === "add" && !enquiryOpen && (
            <div className="mt-3">
              <input
                aria-label="Search items to add"
                placeholder="Search kit"
                value={lookup}
                onChange={(e) => setLookup(e.target.value)}
                className="w-full rounded-xl bg-[#151515] p-3 text-sm text-white"
              />
              <div className="mt-2 grid max-h-60 gap-2 overflow-y-auto sm:grid-cols-2">
                {catalog.results
                  .filter((l) => !l.displayOnly)
                  .map((l) => (
                    <button
                      type="button"
                      key={l._id}
                      onClick={() => setListingId(l._id)}
                      title={l.title}
                      className={`flex items-center gap-2 rounded-xl border p-2 text-left ${listingId === l._id ? "border-accent-400/60" : "border-white/10"}`}
                    >
                      <SmartImage fit="contain"
                        src={l.heroImage}
                        alt=""
                        className="h-9 w-9 shrink-0 overflow-hidden rounded-lg"
                      />
                      <span className="text-xs text-white/70">
                        {rentalTitle(l.title)}
                      </span>
                    </button>
                  ))}
              </div>
              {catalog.status === "CanLoadMore" && <button type="button" onClick={() => catalog.loadMore(40)} className="mt-2 text-xs text-white/70 underline">Load more items</button>}
              <label className="mt-3 block text-xs text-white/55">
                Quantity
                <input
                  type="number"
                  min={1}
                  max={20}
                  required
                  value={quantity}
                  onChange={(e) => setQuantity(Number(e.target.value))}
                  className="ml-3 w-20 rounded-lg bg-[#151515] p-2 text-white"
                />
              </label>
              <label className="mt-3 flex items-center gap-2 text-xs text-white/55">
                <input
                  type="checkbox"
                  checked={complimentary}
                  onChange={(e) => setComplimentary(e.target.checked)}
                />{" "}
                No rental charge · any required refundable security still
                applies
              </label>
            </div>
          )}
          {mode === "reschedule" && (
            <div className="grid gap-3 sm:grid-cols-2"><label className="mt-3 block text-xs text-white/55">
              New start date
              <input
                data-testid="rental-reschedule-start"
                required
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="mt-1 block rounded-xl border border-white/10 bg-[#151515] p-3 text-white [color-scheme:dark]"
              />
            </label>
            <label className="mt-3 block text-xs text-white/55">New return date · optional
              <input type="date" min={date || undefined} value={endDate} onChange={e => setEndDate(e.target.value)} className="mt-1 block max-w-full rounded-xl border border-white/10 bg-[#151515] p-3 text-white [color-scheme:dark]" />
              <span className="mt-1 block text-white/35">Leave blank to keep the same duration.</span>
            </label></div>
          )}
          {(mode === "pickup-time" || mode === "return-time") && <div className="mt-3 grid gap-3"><fieldset className="grid gap-2"><legend className="text-xs text-white/55">Items affected</legend><label className="mt-2 flex items-center gap-2 text-xs text-white/80"><input type="checkbox" checked={handoverLines.length === b.lineItems.length} onChange={event=>{setHandoverLines(event.target.checked?b.lineItems.map((_,index)=>index):[]);request.current=null;}}/>All items</label>{b.lineItems.map((line,index)=><label key={index} className="flex items-center gap-2 rounded-xl border border-white/10 p-3 text-xs text-white/70"><input type="checkbox" checked={handoverLines.includes(index)} onChange={event=>{setHandoverLines(current=>event.target.checked?[...current,index]:current.filter(value=>value!==index));request.current=null;}}/>{line.qty}× {rentalTitle(line.title)} · {mode === "pickup-time" ? line.pickupTime ?? "pickup time not set" : line.returnTime ?? "return time not set"}</label>)}</fieldset><label className="text-xs text-white/55">New {mode === "pickup-time" ? "pickup" : "return"} time<select data-testid="rental-handover-time" aria-label={`New ${mode === "pickup-time" ? "pickup" : "return"} time`} required value={handoverTime} onChange={event=>{setHandoverTime(event.target.value);request.current=null;}} className="mt-1 block w-full rounded-xl border border-white/10 bg-[#151515] p-3 text-white"><option value="">Choose a time</option>{RENTAL_TIME_SLOTS.map(time=><option key={time} value={time}>{time}</option>)}</select></label></div>}
          {mode === "reschedule" && endDate && <label className="mt-3 flex items-start gap-2 text-xs text-white/60"><input type="checkbox" required checked={keepAgreedPrice} onChange={e => setKeepAgreedPrice(e.target.checked)} className="mt-0.5" />Keep the agreed rental charge for these dates. I approve any extra days as complimentary; any eligible refund is handled separately.</label>}
          {mode === "refund" && (
            <>
            <div className="mt-3 rounded-xl border border-white/10 bg-black/15 p-3" data-testid="refund-summary-card">
              <div className="flex justify-between gap-3 text-xs"><span className="text-white/55">Rental amount</span><strong>{formatGbp(refundSummary.rentalAmountPence / 100)}</strong></div>
              <div className="mt-2 flex justify-between gap-3 text-xs"><span className="text-white/55">Confirmed refunds</span><strong>{formatGbp(refundSummary.confirmedRefundedPence / 100)}</strong></div>
              {refundSummary.pendingRefundPence > 0 && <div className="mt-2 flex justify-between gap-3 text-xs text-amber-100"><span>In progress</span><strong>{formatGbp(refundSummary.pendingRefundPence / 100)}</strong></div>}
              <div className="mt-2 flex justify-between gap-3 border-t border-white/10 pt-2 text-xs"><span className="text-white/65">Rental cap remaining</span><strong className="text-emerald-100">{formatGbp(refundSummary.remainingRefundCapPence / 100)}</strong></div>
              <p className="mt-2 text-[10px] leading-4 text-white/40">The card refund may be lower after credit or previous refunds; security is separate. Submitting sends a request to Stripe. Approval may be required, and completion is not guaranteed.</p>
            </div>
            <label className="mt-3 block text-xs text-white/55">What are you refunding?
              <select data-testid="refund-item-choice" value={refundLineIndex} disabled={busy || !!processing} onChange={event=>{const value=event.target.value;setRefundLineIndex(value);request.current=null;setAmount(value===""?"":((refundItemOptions[Number(value)]?.maxPence??0)/100).toFixed(2));}} className="mt-1 w-full rounded-xl border border-white/10 bg-[#151515] p-3 text-white">
                <option value="">Rental payment (all items)</option>
                {refundItemOptions.map(({line,index,selectable,sourceUncertain})=><option key={`${line.listingId}-${index}`} value={index} disabled={!selectable}>{line.qty}× {rentalTitle(line.title)}{selectable?"":sourceUncertain?" · payment needs review":hasUnitemizedConfirmedRefund?" · refund needs review":" · no card payment"}</option>)}
              </select>
            </label>
            {hasUnitemizedConfirmedRefund && <p role="status" className="mt-2 rounded-lg border border-amber-200/15 bg-amber-100/[.04] p-2 text-[11px] leading-4 text-amber-100/80">An earlier refund has no item record. Review the refund history before targeting an individual item; the overall refund option remains available.</p>}
            {refundItemOptions.some(item=>item.sourceUncertain) && <p role="status" className="mt-2 rounded-lg border border-amber-200/15 bg-amber-100/[.04] p-2 text-[11px] leading-4 text-amber-100/80">Some item payment sources need review. You can use a rental-total refund.</p>}
            {selectedRefundLine && <p className="mt-2 text-[11px] leading-4 text-sky-100/70">Item card payment: up to {formatGbp(selectedRefundLine.maxPence/100)}. Delivery and security are separate.</p>}
            <label className="mt-3 block text-xs text-white/55">
              Amount (£)
              <input
                type="number"
                min="0.01"
                max={selectedRefundLine?selectedRefundLine.maxPence/100:undefined}
                required={!!selectedRefundLine}
                step="0.01"
                placeholder={selectedRefundLine ? `Up to ${formatGbp(selectedRefundLine.maxPence/100)}` : "Blank = full amount"}
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  request.current = null;
                }}
                className="mt-1 w-full rounded-xl bg-[#151515] p-3 text-white"
              />
            </label>
            </>
          )}
          {mode === "add" && !enquiryOpen && b.status !== "pending_payment" && <p role="status" className="mt-3 rounded-xl border border-amber-300/30 bg-amber-300/10 p-3 text-xs leading-relaxed text-amber-100">Check that verification covers this item’s pickup before sending a payment request. This check is not automatic for item additions; handover still requires valid verification.</p>}
          {!enquiryOpen && <label className="mt-3 block text-xs text-white/55">
            {mode==="cancel"?"Note (optional)":mode==="refund"?"Reason (sent to renter)":"Reason · shared with the customer"}
            <textarea
              data-testid="rental-operation-reason"
              aria-label={mode === "cancel" ? "Cancellation note" : "Reason shared with renter"}
              required={mode!=="cancel"}
              minLength={mode==="cancel"?undefined:5}
              maxLength={mode === "refund" && selectedRefundLine ? Math.max(5,400-rentalTitle(selectedRefundLine.line.title).length-3) : 400}
              value={reason}
              onChange={(e) => {setReason(e.target.value);if(mode === "pickup-time" || mode === "return-time") request.current=null;}}
              className="mt-1 w-full rounded-xl bg-[#151515] p-3 text-sm text-white"
            />
          </label>}
          <button
            data-testid="rental-change-submit"
            disabled={busy || (mode === "reschedule" && (!rescheduleSnapshot || !blockingRequestStateReady || blockingRequests.any || hasActiveRentalChange)) || (mode === "add" && (enquiryOpen ? !enquiryPreview?.ok || !enquiryArgs || hasActiveRentalChange : !listingId)) || ((mode === "pickup-time" || mode === "return-time") && !handoverLines.length)}
            className={`mt-3 rounded-full px-4 py-2 text-xs font-semibold text-white ${mode === "cancel" ? "bg-rose-600" : "bg-accent-500"}`}
          >
            {busy
              ? "Processing…"
              : enquiryOpen ? "Send equipment quote"
              : mode === "cancel"
                ? "Start cancellation"
                : mode === "reschedule"
                  ? "Save new dates"
                  : mode === "pickup-time"
                    ? "Save pickup time"
                  : mode === "return-time"
                    ? "Save return time"
                  : mode === "add"
                    ? "Add item or send payment request"
                    : "Submit refund to Stripe"}
          </button>
        </form>
      )}
      {error && (
        <p role="alert" className="mt-3 text-xs text-rose-300">
          {error}
        </p>
      )}
      {result && (
        <div role="status" className={`mt-3 flex flex-wrap items-center gap-3 text-xs ${/needs (?:review|checking|attention)|not (?:yet )?confirmed|not complete|awaits Stripe approval|processing|Review Stripe/i.test(result) ? "text-amber-100" : "text-emerald-300"}`}>
          <span>{result}</span>
          {refundApproval && <a aria-label="Review rental refund in Stripe" className="font-semibold underline" href={safeStripeApprovalUrl(refundApproval.url)} target="_blank" rel="noopener noreferrer">Review in Stripe</a>}
        </div>
      )}
      {showSavedCardTools && <SavedCardCharges token={token} bookingId={bookingId} admin />}
    </div>
  );
}
