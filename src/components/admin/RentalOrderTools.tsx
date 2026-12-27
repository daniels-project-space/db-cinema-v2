"use client";
import { validAdminGafferAdditionDraft } from "../../../shared/adminGafferAdditionDraft";
import { validAdminGafferCancellationDraft } from "../../../shared/adminGafferCancellationDraft";
import { validAdminGafferReturnDraft, type AdminGafferReturnDraft } from "../../../shared/adminGafferReturnDraft";
import { adminGafferRefundLineIdentity, validAdminGafferRefundDraft } from "../../../shared/adminGafferRefundDraft";
import chatStyles from "@/components/rentals/RentalConversation.module.css";
import { useCallback, useId, useRef, useState, useEffect } from "react";
import { useAction, useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { makeFunctionReference } from "convex/server";
import { api } from "@cvx/_generated/api";
import type { Id } from "@cvx/_generated/dataModel";
import { canFinishCleanReturnStatement, ReturnRentalForm } from "./ReturnRentalForm";
import { DepositRefundStatus } from "./DepositRefundStatus";
import { ReturnInspectionHistory } from "./ReturnInspectionHistory";
import { ReturnStatementDelivery } from "./ReturnStatementDelivery";
import { ReturnRefundObservation } from "./ReturnRefundObservation";
import { RentalManagerDelivery } from "./RentalManagerDelivery";
import { SmartImage } from "@/components/SmartImage";
import { rentalTitle } from "@/lib/rentalPresentation";
import { formatGbp } from "@/lib/pricing";
import { rentalHandoverLabel } from "../../../shared/rentalHandover";
import { handoverTimeChangeMessage } from "../../../shared/handoverReceipts";
import { rentalDate } from "@/lib/rentalPresentation";
import { londonDateIso } from "@/lib/dates";
import { rentalAdditionResultMessage } from "@/lib/rentalAdditionStatus";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import { withActionDeadline } from "@/lib/withActionDeadline";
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
import { adminSavedCardAllowanceBasis, adminSecurityDisplay } from "@/lib/adminSecurityDisplay";
import { confirmedRentalRefundPence, rentalRefundSummary } from "../../../shared/rentalRefundSummary";
import { cancellationActionMessage } from "@/lib/cancellationActionMessage";
import { rentalRefundProgress } from "@/lib/rentalRefundProgress";
import { rentalRefundBlocksNewOperation } from "@cvx/lib/rentalRefundFence";
import { clearRefundAttemptMarker, readRefundAttemptMarker, withRefundAttemptLock, writeRefundAttemptMarker } from "@/lib/refundAttemptMarker";
import { clearItemCreditMarker, readItemCreditMarker, writeItemCreditMarker, type ItemCreditMarker } from "@/lib/itemCreditAttemptMarker";
import { AdminRentalRefundReview } from "./AdminRentalRefundReview";
import { adminRentalRefundReviewKey, buildAdminRentalRefundReview, rentalItemRefundHistoryBlocked, type AdminRentalRefundReview as RefundReview } from "@/lib/adminRentalRefundReview";

const stripeApprovalUrlPattern = /^https:\/\/dashboard\.stripe\.com\/(?:acct_[A-Za-z0-9]+\/)?settings\/approvals\/requests\/apreq_[A-Za-z0-9]+$/;
function safeStripeApprovalUrl(value: unknown): string | undefined {
  return typeof value === "string" && stripeApprovalUrlPattern.test(value) ? value : undefined;
}
function refundApprovalUrls(refund: {
  status: string;
  refundReceipts?: ReadonlyArray<{ status: string; approvalUrl?: string }>;
}) {
  const approvals = new Set<string>();
  if (refund.status === "succeeded") return [];
  for (const receipt of refund.refundReceipts ?? []) {
    if (receipt.status !== "awaiting_approval") continue;
    const url = safeStripeApprovalUrl(receipt.approvalUrl);
    if (url) approvals.add(url);
  }
  return [...approvals];
}

function RefundApprovalLinks({ urls }: { urls: readonly string[] }) {
  if (urls.length === 0) return null;
  return <span className="flex flex-wrap gap-x-3 gap-y-1">
    {urls.map((url, index) => <a
      key={url}
      className="font-semibold text-amber-100 underline underline-offset-2"
      aria-label={urls.length === 1 ? "Review rental refund in Stripe" : undefined}
      href={url}
      target="_blank"
      rel="noopener noreferrer"
    >{urls.length === 1 ? "Review refund in Stripe" : `Review payment ${index + 1} in Stripe`}</a>)}
  </span>;
}

function readAdminCancellationPence(value: string) {
  const amount = value.trim();
  const [pounds, pence = ""] = amount.split(".");
  // Convert the two decimal fields separately so valid penny amounts never
  // pick up binary rounding noise before the integer check.
  const totalPence = Number(pounds) * 100 + Number(pence.padEnd(2, "0"));
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(amount) || !Number.isSafeInteger(totalPence) || totalPence <= 0)
    throw new Error("Enter a positive amount in pounds and pence.");
  return totalPence;
}

function refundOutcome(status: string, amount: number) {
  const value = formatGbp(amount);
  if (status === "succeeded") return `Stripe confirms the ${value} refund. Bank processing may take longer.`;
  if (status === "awaiting_approval") return `${value} refund awaits Stripe approval; it is not complete.`;
  if (status === "pending") return `${value} refund is processing; Stripe has not confirmed completion.`;
  return `${value} refund needs checking in Stripe; completion is not confirmed.`;
}

type NoHandoverAssessment = { paymentRecorded: boolean; deadline: string; rentalEnd: string; lateOverride: boolean; handoverHistory: string; changeOrSettlementOpen: boolean; caseHistory: string; diditStatus: string; managerObservation: { observedAt: number; reason: string } | null; observationImportEnabled: boolean; closure?: { ready: boolean; staged: { decisionId: string; reason: string } | null } };
const noHandoverQuery = makeFunctionReference<"query", { token: string; bookingId: Id<"bookings"> }, NoHandoverAssessment | null>("noHandoverAssessment:inspect");
const noHandoverImport = makeFunctionReference<"action", { token: string; bookingId: Id<"bookings">; requestId: string }, { recorded: boolean; replayed: boolean }>("noHandoverEvidence:fetchObservation");
const noHandoverClose = makeFunctionReference<"action", { token: string; bookingId: Id<"bookings">; decisionId: string; reason: string }, { closed: boolean; replayed?: boolean }>("noHandoverClosure:closeAsAdmin");
const retryPaidDiditConfirmationRef = makeFunctionReference<"mutation", { token: string; bookingId: Id<"bookings"> }, { status: "unavailable" | "already_queued" | "queued" }>("bookings:adminRetryPaidDiditConfirmation");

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
  showBookingImages = showBookingContext,
  showHandoverDetails = showBookingContext,
  showManagerDelivery = true,
  focusStockReview = false,
  focusPickupRecord = false,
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
  /** Show the real listing photos independently from the fuller booking summary. */
  showBookingImages?: boolean;
  /** Keep pickup and delivery details available when the full booking summary is hidden. */
  showHandoverDetails?: boolean;
  showManagerDelivery?: boolean;
  focusStockReview?: boolean;
  focusPickupRecord?: boolean;
  /** The exact extension request already shown by the adjacent live extension panel. */
  initialMode?:"reschedule"|"refund"|"add";
  equipmentEnquiry?: { messageId: string; sequence: number; replacement?: boolean };
}) {
  const requestScope = `${token}:${bookingId}`;
  const pickupStockReviewId = useId();
  const cancellationSettlementId = useId();
  const cancellationActionRef = useRef<HTMLButtonElement>(null);
  const refundActionRef = useRef<HTMLButtonElement>(null);
  const paidStockReviewRef = useRef<HTMLDivElement>(null);
  const pickupRecordRef = useRef<HTMLButtonElement>(null);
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
  const closeNoHandover = useAction(noHandoverClose);
  const [observationRequest, setObservationRequest] = useState("");
  const [observationMessage, setObservationMessage] = useState("");
  const [closureReason, setClosureReason] = useState("");
  const [closurePending, setClosurePending] = useState(false);
  const [closureMessage, setClosureMessage] = useState("");
  const closureAttempt = useRef<{ decisionId: string; reason: string } | null>(null);
  const stagedClosure = noHandover?.closure?.staged;

  async function submitNoHandover() {
    const reason = stagedClosure?.reason ?? closureReason.trim();
    if (reason.length < 10 || closurePending) return;
    const pending = stagedClosure ?? (closureAttempt.current?.reason === reason ? closureAttempt.current : null)
      ?? { decisionId: crypto.randomUUID(), reason };
    closureAttempt.current = pending;
    setClosureMessage("");
    setClosurePending(true);
    try {
      const result = await closeNoHandover({ token, bookingId: bookingId as Id<"bookings">, ...pending });
      if (!result.closed) setClosureMessage("Closure is still unconfirmed. Verify the records and retry.");
      else { closureAttempt.current = null; setClosureReason(""); }
    } catch {
      setClosureMessage("Closure is still unconfirmed. Refresh the rental and retry the existing decision.");
    } finally { setClosurePending(false); }
  }
  const [cancellationReadAttempt, setCancellationReadAttempt] = useState(0);
  const { data: cancellation, failed: cancellationReadFailed } = useOptionalConvexQuery(api.cancellationRecovery.ownerStatus, {
    token, bookingId: bookingId as Id<"bookings">, ...(cancellationReadAttempt ? { readAttempt: cancellationReadAttempt } : {}),
  });
  const cancellationReadTimedOut = useChatReadTimeout(cancellation === undefined && !cancellationReadFailed ? String(cancellationReadAttempt) : null);
  const cancellationStatusUnavailable = cancellationReadFailed || cancellationReadTimedOut;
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
  const retryPaidDiditConfirmation = useMutation(retryPaidDiditConfirmationRef);
  const [returnOpen, setReturnOpen] = useState(false);
  const [returnDraft, setReturnDraft] = useState<AdminGafferReturnDraft | null>(null);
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
    itemCreditRequest.current = null;
    setRefundSettlement("card");
    setItemCreditAmount("");
    setRefundReviewOpen(false);
    setRefundReviewKey(null);
  }, [requestScope]);
  const recoverPaidDateStock = useAction(api.rentalOperations.recoverPaidDateStock);
  const reschedule = useMutation(api.rentalOperations.reschedule),
    resumeDateStockTransfer = useMutation(api.rentalOperations.resumeDateStockTransfer),
    changeHandoverTimes = useMutation(api.rentalOperations.changeHandoverTimes),
    grantAccountCredit = useMutation(api.accountCredits.grantAdmin),
    resolveItemCreditAttempt = useMutation(api.accountCredits.resolveItemCreditAttempt),
    cancel = useAction(api.checkout.cancelByAdmin),
    retryAdminCancellation = useAction(api.checkout.retryAdminCancellation),
    refund = useAction(api.checkout.refundRental),
    retryFailedRentalRefund = useAction(api.checkout.retryRentalRefund),
    registerRefund = useAction(api.checkout.registerRentalRefund),
    abandonRefundAttempt = useMutation(api.rentalOperations.abandonUnregisteredRefundAttempt);
  const [mode, setMode] = useState<
      "reschedule" | "pickup-time" | "return-time" | "cancel" | "refund" | "add" | null
    >(initialMode??null),
    [date, setDate] = useState(""),
    [endDate, setEndDate] = useState(""),
    [reason, setReason] = useState(""),
    [amount, setAmount] = useState(""),
    [refundItemSelection, setRefundItemSelection] = useState<{ index: string; identity: string } | null>(null);
  const [refundSettlement,setRefundSettlement]=useState<"card"|"credit"|"split">("card"),
    [itemCreditAmount,setItemCreditAmount]=useState("");
  const [refundReviewOpen, setRefundReviewOpen] = useState(false);
  const [refundReviewKey, setRefundReviewKey] = useState<string | null>(null);
  const itemCreditRequest=useRef<{requestId:string;lineIndex:number;amountPence:number;reason:string;expectedRevision:number;expectedSnapshot:string;accountId:string}|null>(null);
  const [itemCreditMarker, setItemCreditMarker] = useState<ItemCreditMarker | null | undefined>(undefined);
  const [itemCreditStorageError, setItemCreditStorageError] = useState(false);
  useEffect(() => {
    const read = () => {
      try { setItemCreditMarker(readItemCreditMarker(bookingId)); setItemCreditStorageError(false); }
      catch { setItemCreditMarker(undefined); setItemCreditStorageError(true); }
    };
    read();
    window.addEventListener("storage", read);
    return () => window.removeEventListener("storage", read);
  }, [bookingId]);
  const submitInFlight = useRef(false);
  const [keepAgreedPrice, setKeepAgreedPrice] = useState(false);
  const [cancelDraftSnapshot,setCancelDraftSnapshot]=useState<string | null>(null);
  const [adminCancelChoice,setAdminCancelChoice]=useState<"refund"|"credit"|"split"|"no_refund">("refund");
  const [adminCancelRefund,setAdminCancelRefund]=useState("");
  const [adminCancelCredit,setAdminCancelCredit]=useState("");
  const adminCancelRequest=useRef<string|null>(null);
  const [unconfirmedCancelDraft,setUnconfirmedCancelDraft]=useState(false);
  const [cancelDraftStatusCheck,setCancelDraftStatusCheck]=useState(false);
  const [rescheduleSnapshot, setRescheduleSnapshot] = useState<string | undefined>();
  const [dateTransferReceipt, setDateTransferReceipt] = useState<{
    status: "pending" | "needs_review"; operationId: string; targetStart: number; targetEnd: number;
    handover?: { kind: "pickup" | "return"; time: string };
  } | null>(null);
  const stockCheckInFlight = useRef(false);
  const [submittedDateTransferId, setSubmittedDateTransferId] = useState<string | null>(null);
  const storedDateTransfer = b?.dateStockTransfer;
  useEffect(() => {
    if (dateTransferReceipt && (storedDateTransfer?.operationId === dateTransferReceipt.operationId ||
      storedDateTransfer?.status === "pending" || storedDateTransfer?.status === "needs_review")) setDateTransferReceipt(null);
  }, [dateTransferReceipt, storedDateTransfer]);
  useEffect(() => {
    if (mode !== "reschedule" || rescheduleSnapshot || !b?.controlsSnapshot || !b.lineItems.length) return;
    const starts = b.lineItems.map(line => line.start);
    if (starts.some(start => !Number.isFinite(new Date(start).getTime()))) return;
    setDate(londonDateIso(new Date(Math.min(...starts))));
    setRescheduleSnapshot(b.controlsSnapshot);
  }, [b, mode, rescheduleSnapshot]);
  const [handoverLines, setHandoverLines] = useState<number[]>([]), [handoverTime, setHandoverTime] = useState(""), [handoverSnapshot, setHandoverSnapshot] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [result, setResult] = useState("");
  const [confirmationRetryMessage, setConfirmationRetryMessage] = useState("");
  const [cancellationRetryFor, setCancellationRetryFor] = useState<string | null>(null);
  const [unconfirmedCancellationRetry, setUnconfirmedCancellationRetry] = useState<string | null>(null);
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
  const [refundReadAttempt, setRefundReadAttempt] = useState(0);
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
  const {data: attemptStatus, failed: refundReadFailed} = useOptionalConvexQuery(
    api.rentalOperations.refundAttemptStatus,
    refundMarker ? { token, bookingId: bookingId as Id<"bookings">, requestId: refundMarker, ...(refundReadAttempt ? {readAttempt:refundReadAttempt} : {}) } : "skip",
  );
  const refundReadTimedOut = useChatReadTimeout(refundMarker && attemptStatus === undefined && !refundReadFailed
    ? JSON.stringify([token, bookingId, refundMarker, refundReadAttempt]) : null);
  const refundReadUnavailable = refundReadFailed || refundReadTimedOut;
  const refundRecoveryRef = useRef<HTMLDivElement>(null);
  const failedRefundRetryIds = useRef(new Map<string, string>());
  const [enquiryMessageId, setEnquiryMessageId] = useState<Id<"messages"> | null>(null);
  const [enquirySelection, setEnquirySelection] = useState<string | null>(null);
  const lastEnquiry = useRef<typeof equipmentEnquiry>(undefined);
  useEffect(() => {
    if (busy) return;
    if (!equipmentEnquiry || equipmentEnquiry.replacement) {
      if (enquiryMessageId) {
        setEnquiryMessageId(null);
        setEnquirySelection(null);
        setMode(current => current === "add" ? null : current);
      }
      lastEnquiry.current = undefined;
      return;
    }
    if (equipmentEnquiry === lastEnquiry.current) return;
    if (returnOpen || receiptOpen || correctionOpen || (mode && mode !== "add")) {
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
  }, [equipmentEnquiry, enquiryMessageId, busy, mode, returnOpen, receiptOpen, correctionOpen]);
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
  const pendingStockReviewTitle = b?.verificationConfirmationIssue === "manager_capacity_conflict" ? "Manager could not reserve stock"
    : b?.verificationConfirmationIssue === "inventory_unavailable" || b?.checkoutLocalStockStatus === "capacity_conflict" ? "Equipment needs review"
    : b?.checkoutPaidAt != null && b.checkoutLocalStockStatus === "unknown" ? "Stock allocation needs review"
    : null;
  const pendingStockReview = (b?.status === "pending_payment" || b?.status === "pending_verification") && pendingStockReviewTitle;
  useEffect(() => {
    const target = paidStockReviewRef.current;
    if (!focusStockReview || !pendingStockReview || !target) return;
    target.focus({ preventScroll: true });
    const frame = requestAnimationFrame(() => target.scrollIntoView({ block: "center", behavior: "instant" }));
    return () => cancelAnimationFrame(frame);
  }, [focusStockReview, pendingStockReview]);
  useEffect(() => {
    const target = pickupRecordRef.current;
    if (!focusPickupRecord || !target) return;
    const container = target.closest("details");
    if (container) container.open = true;
    const frame = requestAnimationFrame(() => {
      target.scrollIntoView({ block: "center", behavior: "instant" });
      if (!target.disabled) target.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusPickupRecord, b?._id, b?.status, blockingRequestStateReady]);
  if (!b) return null;
  const paidDiditDateCorrection = b.status === "pending_verification" &&
    b.verificationProvider === "didit" && b.idVerifyStatus === "verified" &&
    b.verificationConfirmationIssue === "rental_window_expired";
  const paidUnverifiedDateCorrection = b.status === "pending_verification" &&
    b.verificationProvider === "didit" && ["required", "requires_input"].includes(b.idVerifyStatus ?? "");
  const processing = b.rentalRefunds.find(
    (r) => (!refundMarker || (r.requestId === refundMarker && !(attemptStatus?.state === "found" && ["review", "succeeded", "failed"].includes(attemptStatus.status))))
      && (r.status === "prepared" || r.status === "pending") && !r.refundStatusConflict && !r.refundAmbiguity,
  );
  const savedRefund = refundMarker ? b.rentalRefunds.find(refund => refund.requestId === refundMarker) : undefined;
  const savedRefundLabel = refundReadUnavailable ? "Couldn’t check the saved refund."
    : attemptStatus === undefined ? "Checking the saved refund attempt…"
    : !attemptStatus ? "Refund access unavailable. Check with the team."
    : attemptStatus.state === "unknown" ? "The saved attempt is not yet confirmed. Close it safely before reviewing a new refund."
    : attemptStatus.state === "abandoned" ? "The unregistered attempt was safely closed. No refund was sent by it."
    : attemptStatus.status === "succeeded" ? "Stripe confirms this refund. Check the payment history before reviewing another."
    : attemptStatus.status === "review" ? "Stripe reports conflicting results. Review this refund before retrying."
    : savedRefund?.status === attemptStatus.status ? rentalRefundProgress(savedRefund)
    : rentalRefundProgress({status:attemptStatus.status});
  const refundBlocksSettlement = b.rentalRefunds.length > 100 || b.rentalRefunds.some(rentalRefundBlocksNewOperation);
  const dateTransfer = dateTransferReceipt && storedDateTransfer?.operationId !== dateTransferReceipt.operationId &&
    storedDateTransfer?.status !== "pending" && storedDateTransfer?.status !== "needs_review" ? dateTransferReceipt : storedDateTransfer;
  const activeDateTransfer = dateTransfer?.status === "pending" || dateTransfer?.status === "needs_review" ? dateTransfer : null;
  const activeStoredDateTransfer = storedDateTransfer && activeDateTransfer &&
    storedDateTransfer.operationId === activeDateTransfer.operationId ? storedDateTransfer : null;
  const hasActiveRentalChange = Boolean(
    activeDateTransfer || b.activeAdditionId || b.activeDeliveryQuoteId || b.activeItemSwapId ||
    b.activeExtensionId || b.activePriceAdjustmentId || b.activeExchangeProposalId,
  );
  const diditDeclinedPending = b.status === "pending_verification" && b.verificationProvider === "didit" && b.idVerifyStatus === "rejected";
  const refundSummary = rentalRefundSummary(b.total, b.depositAmount ?? 0, b.rentalRefunds ?? [], b.rentalAccountCreditPence ?? 0);
  const latestRentalRefund = b.rentalRefunds.reduce<(typeof b.rentalRefunds)[number] | null>(
    (latest, refund) => !latest || refund.updatedAt > latest.updatedAt ? refund : latest, null,
  );
  const otherUnresolvedRefunds = b.rentalRefunds.filter(refund => refund !== latestRentalRefund &&
    (refund.status !== "succeeded" || refund.refundStatusConflict || refund.refundAmbiguity));
  const hasUnitemizedConfirmedRefund = b.rentalRefunds.some((refund: any) => !refund.lineAllocation && confirmedRentalRefundPence(refund) > 0 && !(b.itemPaymentLedgerVersion===1 && b.itemPaymentLedger && b.itemPaymentLedgerRefundIds?.some(id=>String(id)===String(refund._id))));
  const itemRefundHistoryBlocked = rentalItemRefundHistoryBlocked(b.rentalItemCreditHistoryReady);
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
    const itemCreditPence=(b.rentalItemCredits??[]).reduce((total:number,issue:any)=>{
      const allocation=issue.lineAllocation;
      return allocation&&allocation.lineIndex===index&&String(allocation.listingId)===String(line.listingId)&&allocation.start===line.start&&allocation.end===line.end&&allocation.qty===line.qty?total+issue.amountPence:total;
    },0);
    const maxPence = fundingMatches ? Math.min(refundSummary.remainingRefundCapPence, Math.max(0, (funding ? Math.round(funding.card * 100) : additionCardPence!) - itemRefunded - itemCreditPence)) : 0;
    const creditEligible=!!b.itemCreditEligible?.[index]&&!!b.rentalItemCreditHistoryReady&&!hasUnitemizedConfirmedRefund&&!sourceUncertain;
    // Older line items lack a stable ID, so any snapshot change requires reselection.
    const identity = JSON.stringify([line.lineInstanceId ?? b.controlsSnapshot, line.listingId, line.qty, line.start, line.end]);
    return { line, index, identity, maxPence, sourceUncertain, creditEligible, selectable: !!fundingMatches && maxPence > 0 && !hasUnitemizedConfirmedRefund && !sourceUncertain && !itemRefundHistoryBlocked };
  });
  const currentRefundLine = refundItemSelection ? refundItemOptions[Number(refundItemSelection.index)] : undefined;
  const selectedRefundLine = currentRefundLine?.identity === refundItemSelection?.identity ? currentRefundLine : undefined;
  const refundItemSourceChanged = !!refundItemSelection && !selectedRefundLine;
  const refundItemSourceMessage = "The selected item changed. Select the refund scope again.";
  const refundLineIndex = refundItemSourceChanged ? "changed" : refundItemSelection?.index ?? "";
  const creditAccountId=b?.documentAccountId??b?.accountId;
  const pendingItemCredit = itemCreditRequest.current;
  const itemCreditGrantState=useQuery(api.accountCredits.grantStatus,
    mode==="refund"&&creditAccountId&&(selectedRefundLine?.creditEligible||pendingItemCredit?.accountId===String(creditAccountId))
      ? {token,accountId:creditAccountId as any, ...(pendingItemCredit ? {requestId:pendingItemCredit.requestId} : {})}
      : "skip");
  const { data: recoveredItemCredit, failed: itemCreditReadFailed } = useOptionalConvexQuery(
    api.accountCredits.grantStatus,
    itemCreditMarker ? { token, accountId: itemCreditMarker.accountId as Id<"accounts">, requestId: itemCreditMarker.requestId } : "skip",
  );
  async function resolveItemCreditMarker() {
    if (!itemCreditMarker || !recoveredItemCredit || busy) return;
    const marker = itemCreditMarker;
    if (!window.confirm(recoveredItemCredit.receipt
      ? "Confirm the recorded credit and close this recovery notice? No new credit will be issued."
      : "Close this unregistered credit attempt? A delayed request will be blocked.")) return;
    setBusy(true); setError("");
    try {
      await withRefundAttemptLock(bookingId, async () => {
        const outcome = await resolveItemCreditAttempt({ token, accountId: marker.accountId as Id<"accounts">,
          requestId: marker.requestId, expectedRevision: marker.revision });
        clearItemCreditMarker(bookingId, marker.requestId);
        setItemCreditMarker(null);
        itemCreditRequest.current = null;
        setRefundReviewOpen(false); setRefundReviewKey(null);
        setMode(null);
        setResult(outcome.state === "issued" ? `${formatGbp(outcome.amount)} account credit is recorded. Check any separate card refund before continuing.` : "Unregistered credit attempt closed. No credit was issued.");
      });
    } catch { setError("Credit recovery could not be confirmed. Check the credit history before continuing."); }
    finally { setBusy(false); }
  }
  const matchingItemCredit = !busy && pendingItemCredit && itemCreditGrantState?.receipt?.requestId === pendingItemCredit.requestId
    && itemCreditGrantState.receipt.creditId && itemCreditGrantState.receipt.amount === pendingItemCredit.amountPence / 100
    ? itemCreditGrantState.receipt : null;
  function reviewAfterItemCredit() {
    if (!matchingItemCredit) return;
    const requestId = matchingItemCredit.requestId;
    try {
      const marker = readItemCreditMarker(bookingId);
      if (marker && marker.requestId !== requestId) {
        setError("Another item credit needs checking before continuing.");
        return;
      }
      if (marker) clearItemCreditMarker(bookingId, requestId);
      setItemCreditMarker(null);
    } catch {
      setError("Credit recovery storage could not be cleared. Check the recorded credit before continuing.");
      return;
    }
    itemCreditRequest.current = null;
    setRefundReviewOpen(false);
    setRefundReviewKey(null);
    setError("");
    setRefundSettlement("card");
    setItemCreditAmount("");
    if (refundSettlement === "credit") {
      setMode(null);
      setResult(`${formatGbp(matchingItemCredit.amount)} account credit is recorded.`);
    }
  }
  function getRefundReview(): RefundReview {
    if (!b) throw new Error("Refresh the rental before preparing a refund.");
    if (refundBlocksSettlement) throw new Error("Resolve the existing rental refund before continuing.");
    if (refundItemSourceChanged) throw new Error(refundItemSourceMessage);
    if (selectedRefundLine && !selectedRefundLine.selectable) throw new Error("This item’s card funding needs review. Select a current refund scope.");
    return buildAdminRentalRefundReview({
      ...(selectedRefundLine ? { item: {
        title: rentalTitle(selectedRefundLine.line.title),
        quantity: selectedRefundLine.line.qty,
        maxPence: selectedRefundLine.maxPence,
        creditEligible: selectedRefundLine.creditEligible,
      } } : {}),
      settlement: refundSettlement,
      cardAmount: amount,
      accountCreditAmount: itemCreditAmount,
      remainingRentalCapPence: refundSummary.remainingRefundCapPence,
      accountCreditReady: !!creditAccountId && !!itemCreditGrantState,
      reason,
    });
  }
  function refundReviewIdentity(review: RefundReview) {
    return adminRentalRefundReviewKey(review, b?.controlsSnapshot, itemCreditGrantState?.revision);
  }
  let refundReviewDetails: RefundReview | null = null;
  let refundReviewProblem = "";
  if (mode === "refund") {
    try { refundReviewDetails = getRefundReview(); }
    catch (error) { refundReviewProblem = error instanceof Error ? error.message : "Check the refund details."; }
  }
  const refundReviewIsCurrent = !!refundReviewOpen && !!refundReviewDetails && refundReviewIdentity(refundReviewDetails) === refundReviewKey;
  const processingApprovalUrls = processing ? refundApprovalUrls(processing) : [];
  if (!processingApprovalUrls.length && refundApproval && processing?.requestId === refundApproval.requestId) {
    const url = safeStripeApprovalUrl(refundApproval.url);
    if (url) processingApprovalUrls.push(url);
  }
  const staleCancellationDraft = mode === "cancel" && (!cancelDraftSnapshot || cancelDraftSnapshot !== b.controlsSnapshot);
  const cancellationDraftCheckRequired = unconfirmedCancelDraft && (!cancelDraftStatusCheck || cancellation === undefined || cancellationStatusUnavailable);
  async function submit() {
    if (!b || busy || submitInFlight.current || (mode === "refund" && matchingItemCredit)) return;
    if (mode === "refund" && (itemCreditStorageError || itemCreditMarker === undefined ||
        itemCreditMarker && itemCreditRequest.current?.requestId !== itemCreditMarker.requestId)) {
      setError("Resolve the saved item credit attempt before starting another adjustment.");
      return;
    }
    if (staleCancellationDraft || mode === "cancel" && cancellationDraftCheckRequired) return;
    if (refundBlocksSettlement && (mode === "refund" || mode === "cancel" || mode === "reschedule" || mode === "pickup-time" || mode === "return-time")) {
      setError("Resolve the existing rental refund before continuing.");
      return;
    }
    let confirmedRefundReview: RefundReview | undefined;
    if (mode === "refund" && !refundReviewOpen) {
      try {
        const review = getRefundReview();
        setRefundReviewKey(refundReviewIdentity(review));
        setRefundReviewOpen(true);
        setError("");
      } catch (error: any) {
        setError(error?.message ?? "Check the refund details before continuing.");
      }
      return;
    }
    if (mode === "refund" && refundReviewOpen) {
      try {
        const review = getRefundReview();
        const currentKey = refundReviewIdentity(review);
        if (currentKey !== refundReviewKey) {
          setRefundReviewOpen(false);
          setRefundReviewKey(null);
          setError("The rental or payment history changed. Review the current amounts before continuing.");
          return;
        }
        confirmedRefundReview = review;
      } catch (error: any) {
        setRefundReviewOpen(false);
        setRefundReviewKey(null);
        setError(error?.message ?? "The refund details changed. Review them before continuing.");
        return;
      }
    }
    submitInFlight.current = true;
    setBusy(true);
    setError("");
    setResult("");
    let issuedItemCreditPence=0;
    let creditedItemTitle="";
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
        const kind = mode === "pickup-time" ? "pickup" : "return";
        request.current ??= crypto.randomUUID();
        const changed = await changeHandoverTimes({token,bookingId:bookingId as any,requestId:request.current,lineIndexes:handoverLines,kind,time:handoverTime,expectedSnapshot:handoverSnapshot,reason});
        if (!changed?.ok) throw Error("The time change was not confirmed. Refresh the rental and review it again.");
        if ("pending" in changed && changed.pending && changed.operationId) {
          setSubmittedDateTransferId(changed.operationId);
          setDateTransferReceipt({ ...changed, status: changed.status === "needs_review" ? "needs_review" : "pending", handover: { kind, time: handoverTime } });
        } else setResult(handoverTimeChangeMessage(changed));
        request.current = null;
      }
      if (mode === "cancel") {
        const adminSettlement=b.status==="confirmed"?{
          requestId:adminCancelRequest.current??(adminCancelRequest.current=crypto.randomUUID()),
          choice:adminCancelChoice,
          ...((adminCancelChoice==="refund"||adminCancelChoice==="split")&&adminCancelRefund.trim()?{rentalRefundPence:readAdminCancellationPence(adminCancelRefund)}:{}),
          ...((adminCancelChoice==="credit"||adminCancelChoice==="split")&&adminCancelCredit.trim()?{accountCreditPence:readAdminCancellationPence(adminCancelCredit)}:{}),
        }:undefined;
        const r = await withActionDeadline(
          cancel({ token, bookingId: bookingId as any, reason, expectedSnapshot: cancelDraftSnapshot ?? undefined, ...(adminSettlement?{adminSettlement}: {}) }),
          "The cancellation response timed out.",
        );
        setResult(
          cancellationActionMessage(r, formatGbp),
        );
        adminCancelRequest.current=null;
        setUnconfirmedCancelDraft(false);
        setCancelDraftStatusCheck(false);
      }
      if (confirmedRefundReview) {
        const { cardRefundPence: cardPence, accountCreditPence: creditPence, reason: refundReason } = confirmedRefundReview;
        if (selectedRefundLine && creditPence > 0) {
          if (!creditAccountId || !itemCreditGrantState) throw Error("Account credit is unavailable for this item.");
          const creditReason = refundReason;
          const saved=itemCreditRequest.current;
          if(saved&&(saved.lineIndex!==selectedRefundLine.index||saved.amountPence!==creditPence||saved.reason!==creditReason||saved.accountId!==String(creditAccountId)))throw Error("The account credit may have started. Retry the same item, amount and reason before changing this request.");
          const request=saved??{requestId:crypto.randomUUID(),lineIndex:selectedRefundLine.index,amountPence:creditPence,reason:creditReason,expectedRevision:itemCreditGrantState.revision,expectedSnapshot:b.controlsSnapshot,accountId:String(creditAccountId)};
          itemCreditRequest.current=request;
          const issued=await withRefundAttemptLock(bookingId, async () => {
            const marker = { requestId: request.requestId, accountId: request.accountId, revision: request.expectedRevision };
            const existing = readItemCreditMarker(bookingId);
            if (!existing) writeItemCreditMarker(bookingId, marker);
            else if (existing.requestId !== marker.requestId) throw Error("Another item credit needs checking.");
            setItemCreditMarker(marker);
            return withActionDeadline(
              grantAccountCredit({token,accountId:creditAccountId as any,bookingId:bookingId as any,lineIndex:selectedRefundLine.index,amount:creditPence/100,requestId:request.requestId,expectedRevision:request.expectedRevision,expectedSnapshot:request.expectedSnapshot,reason:creditReason}),
              "The item credit response timed out.",
            );
          });
          if(!issued?.creditId||issued.amount!==request.amountPence/100)throw Error("The item credit receipt is not confirmed.");
          issuedItemCreditPence=request.amountPence;
          creditedItemTitle=rentalTitle(selectedRefundLine.line.title);
          itemCreditRequest.current=null;
        }
        if (cardPence > 0) {
          const requestId = crypto.randomUUID();
          const args = {
            token,
            bookingId: bookingId as any,
            requestId,
            amountPence: cardPence,
            ...(selectedRefundLine ? { lineIndex: selectedRefundLine.index } : {}),
            reason: refundReason,
            expectedSnapshot: b.controlsSnapshot,
          };
          const r = await withRefundAttemptLock(bookingId, async () => {
            writeRefundAttemptMarker(bookingId, requestId);
            setRefundMarker(requestId);
            const registered = await withActionDeadline(registerRefund(args), "Refund registration timed out.");
            if (["succeeded", "failed"].includes(registered.status)) return { status: registered.status, amount: registered.amountPence / 100 };
            if (!["prepared", "pending"].includes(registered.status)) throw Error("Refund registration needs review.");
            return withActionDeadline(refund(args), "The card refund response timed out.");
          });
          setResult([issuedItemCreditPence>0?`${formatGbp(issuedItemCreditPence/100)} account credit issued for ${creditedItemTitle}.`:"",refundOutcome(r.status, r.amount)].filter(Boolean).join(" "));
          const approvalUrl = safeStripeApprovalUrl("approvalUrl" in r ? r.approvalUrl : undefined);
          setRefundApproval(r.status === "awaiting_approval" && approvalUrl ? { requestId, url: approvalUrl } : null);
        }else{
          setResult(`${formatGbp(issuedItemCreditPence/100)} account credit issued for ${creditedItemTitle}. This is account credit, not a cash refund.`);
        }
        if (issuedItemCreditPence > 0) {
          const marker = readItemCreditMarker(bookingId);
          if (marker) { clearItemCreditMarker(bookingId, marker.requestId); setItemCreditMarker(null); }
        }
      }
      setMode(null);
      setReason("");
      setRefundReviewOpen(false);
      setRefundReviewKey(null);
    } catch (e: any) {
      if (mode === "cancel" && /failed to fetch|network|timeout|timed out/i.test(e?.message ?? "")) {
        setUnconfirmedCancelDraft(true);
        setCancelDraftStatusCheck(false);
      }
      if (mode === "refund" && e?.data?.code === "ITEM_CREDIT_REVIEW_CHANGED") {
        const rejectedRequest = itemCreditRequest.current;
        if (rejectedRequest) {
          try {
            clearItemCreditMarker(bookingId, rejectedRequest.requestId);
            setItemCreditMarker(null);
          } catch {
            setItemCreditStorageError(true);
          }
        }
        itemCreditRequest.current = null;
        setRefundReviewOpen(false);
        setRefundReviewKey(null);
        setRefundItemSelection(null);
        setRefundSettlement("card");
        setAmount("");
        setItemCreditAmount("");
        setError("The rental changed. Select the current item and review the amounts again.");
        return;
      }
      if (mode === "refund") {
        try { setRefundMarker(readRefundAttemptMarker(bookingId)); }
        catch { setRefundStorageError(true); }
      }
      setError(mode === "refund"&&itemCreditRequest.current ? "The account credit may have started. Retry the same item, amount and reason; the saved request ID prevents a duplicate." : mode === "refund"&&issuedItemCreditPence>0 ? `${formatGbp(issuedItemCreditPence/100)} account credit was issued for ${creditedItemTitle}. The separate card refund outcome needs checking; review the saved attempt and payment history before retrying.` : mode === "refund" ? "The refund outcome needs checking. Review the saved attempt and payment history before taking another action." : mode === "cancel" && /failed to fetch|network|timeout|timed out/i.test(e?.message ?? "") ? "The cancellation may have started. Check the rental and cancellation status before trying again." : mode === "add" && /failed to fetch|network|timeout|timed out/i.test(e?.message ?? "") ? "The item request may have been sent. Check the rental and chat before changing it; retry only with the same details." : mode === "reschedule" && /failed to fetch|network|timeout|timed out/i.test(e?.message ?? "") ? "The date change may have been saved. Check the rental dates and messages before trying again." : e.data?.message ?? e.message ?? "The action could not be completed.");
    } finally {
      submitInFlight.current = false;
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
  async function retryFailedRefund(refundId: Id<"rental_refunds">) {
    if (busy || submitInFlight.current || !window.confirm("Check Stripe and retry only the confirmed failed refund parts?")) return;
    submitInFlight.current = true;
    setBusy(true);
    setError("");
    const requestId = failedRefundRetryIds.current.get(refundId) ?? crypto.randomUUID();
    failedRefundRetryIds.current.set(refundId, requestId);
    try {
      const result = await withRefundAttemptLock(bookingId, () => withActionDeadline(
        retryFailedRentalRefund({token, refundId, requestId, confirmed:true}), "The refund retry response timed out."));
      if (result.status === "failed") failedRefundRetryIds.current.delete(refundId);
      setResult(refundOutcome(result.status, result.amount));
      const url = safeStripeApprovalUrl(result.approvalUrl);
      setRefundApproval(result.status === "awaiting_approval" && url ? {requestId:requestId,url} : null);
    } catch {
      setError("The failed refund could not be safely retried. Check its current Stripe status before continuing.");
    } finally {
      submitInFlight.current = false;
      setBusy(false);
    }
  }
  async function retry() {
    if (!processing || busy || submitInFlight.current) return;
    if (!window.confirm("This checks and may retry the original refund in Stripe. It will not create a new rental charge. Continue?")) return;
    submitInFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const r = await withRefundAttemptLock(bookingId, () => withActionDeadline(refund({
        token,
        bookingId: bookingId as any,
        requestId: processing.requestId,
        ...(processing.lineAllocation ? { lineIndex: processing.lineAllocation.lineIndex } : {}),
        reason: processing.reason,
      }), "The card refund response timed out."));
      setResult(refundOutcome(r.status, r.amount));
      const approvalUrl = safeStripeApprovalUrl(r.approvalUrl);
      setRefundApproval(r.status === "awaiting_approval" && approvalUrl ? { requestId: processing.requestId, url: approvalUrl } : null);
    } catch {
      setError("Could not confirm the refund outcome. Check this rental and Stripe before retrying.");
    } finally {
      submitInFlight.current = false;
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
  async function resumeCancellation() {
    const saved = cancellation?.adminSettlement;
    if (!saved || saved.id !== cancellationRetryFor || saved.state === "settled" || !b ||
        b.cancellationDecision?.adminSettlementId !== saved.id ||
        !["confirmed", "cancelled"].includes(b.status) || unconfirmedCancellationRetry === saved.id || busy || submitInFlight.current) return;
    submitInFlight.current = true;
    setBusy(true);
    setError("");
    setResult("");
    try {
      await withActionDeadline(
        retryAdminCancellation({ token, bookingId: bookingId as Id<"bookings">, expectedSettlementId: saved.id, confirmed: true }),
        "Cancellation settlement response timed out.",
      );
      setResult("The saved cancellation was checked. See the latest settlement status here.");
    } catch (error) {
      const code = (error as {data?: {code?: string}})?.data?.code;
      if (code === "CANCELLATION_PENDING") setResult("The saved cancellation is still processing.");
      else {
        setUnconfirmedCancellationRetry(saved.id);
        setError("Could not confirm the saved settlement. Check the current status before retrying.");
      }
    } finally {
      setCancellationRetryFor(null);
      submitInFlight.current = false;
      setBusy(false);
    }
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
  const activeHandoverForm = returnOpen ? "return" : receiptOpen ? "pickup" : correctionOpen ? "pickup-correction" : null;
  const pickupBlocked = b.pickupStockNeedsReview || !blockingRequestStateReady || blockingRequests.any || !!processing || hasActiveRentalChange || !!b.cancellationDecision || !!b.returnDecision;
  const stalePickupDraft = receiptOpen && !receiptUncertain && receiptSnapshot !== b.controlsSnapshot;
  const handoverTotals = b.handedOverByLine ?? {};
  const pickupCorrectionBlocked = !!b.returnDecision || !!b.cancellationDecision || hasActiveRentalChange;
  const staleCorrectionDraft = correctionOpen && !correctionUncertain &&
    [...Object.keys(correctionTotals), ...Object.keys(handoverTotals)].some(id => (correctionTotals[id] ?? 0) !== (handoverTotals[id] ?? 0));
  const changeButtons = <>
    {["pending_payment", "confirmed", "active"].includes(b.status) && <button data-testid="rental-action-add-item" aria-expanded={mode === "add"} disabled={!!activeHandoverForm || busy || !!b.returnDecision || !!processing || hasActiveRentalChange || !!b.cancellationDecision} onClick={(event) => { if (mode === "add") { setMode(null); setEnquiryMessageId(null); return; } let draft: unknown;
      try { draft = JSON.parse(event.currentTarget.dataset.additionDraft ?? "null"); } catch { draft = null; }
      if (validAdminGafferAdditionDraft(draft)) { setLookup(draft.search); setQuantity(draft.quantity); setListingId(""); setComplimentary(false); }
      request.current = null; setEnquiryMessageId(null); setMode("add"); setError(""); }} className={compactButton("border border-white/10 px-3 py-2 text-white/65 disabled:opacity-35")}>Add an item to this rental</button>}
    {(b.status === "confirmed" || paidDiditDateCorrection || paidUnverifiedDateCorrection) && blockingRequestStateReady && !blockingRequests.any && <button data-testid="rental-action-reschedule" aria-expanded={mode === "reschedule"} disabled={!!activeHandoverForm || busy || !!b.returnDecision || refundBlocksSettlement || !!b.cancellationDecision || hasActiveRentalChange} onClick={() => { if (mode === "reschedule") { setMode(null); return; } const starts = b.lineItems.map(l => l.start); if (!starts.length || starts.some(start => !Number.isFinite(new Date(start).getTime()))) { setError("Rental dates are unavailable. Check the rental details before changing dates."); return; } setDate(londonDateIso(new Date(Math.min(...starts)))); setEndDate(""); setKeepAgreedPrice(false); setRescheduleSnapshot(b.controlsSnapshot); setMode("reschedule"); setError(""); }} className={compactButton("border border-white/10 px-3 py-2 text-white/65 disabled:opacity-35")}>{paidUnverifiedDateCorrection ? "Move dates and send verification link" : paidDiditDateCorrection ? "Update rental dates" : "Change dates without extra charge"}</button>}
    {blockingRequestStateReady && !blockingRequests.any
      ? (["pickup-time", "return-time"] as const)
        .filter(kind => b.status === "confirmed" || b.status === "active" && kind === "return-time")
        .map(kind => (
          <button data-testid={`rental-action-${kind}`} key={kind} type="button" aria-expanded={mode === kind} disabled={!!activeHandoverForm || busy || !!b.returnDecision || refundBlocksSettlement || !!b.cancellationDecision || hasActiveRentalChange} onClick={() => { if (mode === kind) { setMode(null); return; } setHandoverLines(b.lineItems.map((_, index) => index)); setHandoverTime(""); setHandoverSnapshot(b.controlsSnapshot); request.current = null; setMode(kind); setError(""); }} className={compactButton("border border-white/10 px-3 py-2 text-white/65 disabled:opacity-35")}>
            Change {kind === "pickup-time" ? "pickup" : "return"} time
          </button>
        ))
      : null}
  </>;
  const finishReturnStatement = canFinishCleanReturnStatement(b);
  const handoverButtons = <>
    {b.pickupStockNeedsReview && <div id={pickupStockReviewId} tabIndex={-1} role="status" data-testid="rental-pickup-stock-review" className="w-full rounded-xl border border-amber-200/20 bg-amber-200/[.055] px-3 py-2 text-xs leading-5 text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-300">
      <strong className="block font-semibold">Stock review needed</strong>
      Check this rental in Rental Manager before recording pickup.
    </div>}
    {(["confirmed", "active"].includes(b.status) && b.lineItems.every(line => !!line.lineInstanceId)) && <div className="w-full rounded-xl border border-white/10 bg-white/[.025] p-3">
      <button ref={pickupRecordRef} type="button" data-testid="rental-action-pickup" aria-expanded={receiptOpen} aria-describedby={b.pickupStockNeedsReview ? pickupStockReviewId : undefined} disabled={busy || receiptUncertain || (!receiptOpen && (!!mode || !!activeHandoverForm || pickupBlocked))} onClick={() => {
        if (!receiptOpen) {
          setReceiptSnapshot(b.controlsSnapshot);
          setReceiptQuantities({});
          receiptRequest.current = null;
        }
        setReceiptOpen(!receiptOpen);
      }} className="text-left text-xs font-medium text-accent-200 disabled:opacity-35">Record items handed over {receiptOpen ? "−" : "+"}</button>
      {receiptOpen && <div className="mt-3 grid gap-3"><p className="text-xs text-white/55">Enter only quantities handed over now.</p>
        {stalePickupDraft && <p role="status" className="text-xs text-amber-200">Rental details changed. Close and reopen the pickup form to review the current items.</p>}
        {b.status === "active" && <p className="text-xs text-white/45">Older booking-wide pickups may not have item receipts. Check the physical handover before recording more.</p>}
        {!b.handoverHistoryComplete && <p role="alert" className="text-xs text-amber-200">Handover history needs review before more items can be recorded.</p>}
        {b.lineItems.map(line => {
          const recorded = b.handedOverByLine?.[line.lineInstanceId!] ?? 0;
          const valid = b.handoverHistoryComplete && Number.isSafeInteger(recorded) && recorded >= 0 && recorded <= line.qty;
          const remaining = valid ? line.qty - recorded : 0;
          return <label key={line.lineInstanceId} className="flex items-center justify-between gap-3 text-xs text-white/80"><span className="min-w-0 break-words">{line.title}<span className="mt-1 block text-white/45">{valid ? `${recorded} recorded · ${remaining} not recorded` : "History needs review"}</span></span><input aria-label={`Quantity handed over: ${line.title}`} type="number" min={0} max={remaining} value={receiptQuantities[line.lineInstanceId!] ?? 0} disabled={busy || receiptUncertain || !valid || remaining === 0} onChange={event => setReceiptQuantities(previous=>({...previous,[line.lineInstanceId!]:Number(event.target.value)}))} className="w-16 rounded-lg border border-white/15 bg-black/30 px-2 py-1 text-right disabled:opacity-40" /></label>;
        })}
        <button type="button" data-testid="confirm-item-handover" disabled={busy || !receiptUncertain && (stalePickupDraft || pickupBlocked || !b.handoverHistoryComplete || !Object.values(receiptQuantities).some(quantity => Number.isSafeInteger(quantity) && quantity > 0) || b.lineItems.some(line => {const quantity = receiptQuantities[line.lineInstanceId!] ?? 0; const recorded = b.handedOverByLine?.[line.lineInstanceId!] ?? 0; return !Number.isSafeInteger(quantity) || quantity < 0 || !Number.isSafeInteger(recorded) || recorded < 0 || recorded + quantity > line.qty;}))} onClick={async () => {setBusy(true);setError("");setResult("");try {receiptRequest.current ??= {requestId:crypto.randomUUID(),expectedSnapshot:receiptSnapshot,items:Object.entries(receiptQuantities).filter(([,quantity])=>quantity>0).map(([lineInstanceId,quantity])=>({lineInstanceId,quantity}))};await setStatus({token,bookingId:bookingId as any,status:"active",handover:receiptRequest.current});receiptRequest.current=null;setReceiptUncertain(false);setReceiptQuantities({});setReceiptOpen(false);setResult("Item handover recorded.");} catch (error:any) {if (/failed to fetch|network\s*(?:error|request failed)|connection (?:was )?lost|timed?\s*out|load failed/i.test(String(error?.message ?? ""))) {setReceiptUncertain(true);setError("We couldn’t confirm pickup. Check recorded handover before retrying the same details.");} else {setReceiptUncertain(false);receiptRequest.current=null;setError(error?.message ?? "Check recorded handover before retrying.");}} finally {setBusy(false);}}} className="rounded-xl bg-accent-300 px-3 py-2 text-xs font-semibold text-black disabled:opacity-35">Record selected items as picked up</button></div>}
      {b.status === "active" && b.handoverHistoryComplete && Object.values(b.handedOverByLine ?? {}).some(quantity => typeof quantity === "number" && quantity > 0) && <div className="mt-3 border-t border-white/10 pt-3">
        <button type="button" data-testid="rental-action-pickup-correction" aria-expanded={correctionOpen} disabled={(!correctionOpen && (!!mode || !!activeHandoverForm || pickupCorrectionBlocked)) || busy || correctionUncertain} onClick={() => { if (!correctionOpen) {setCorrectionTotals({...b.handedOverByLine}); setCorrectionQuantities({}); setCorrectionReason(""); correctionRequest.current = null;} setCorrectionOpen(open => !open); }} className="text-xs text-accent-200">Fix handover record {correctionOpen ? "−" : "+"}</button>
        {correctionOpen && <div className="mt-3 grid gap-3"><p className="text-xs text-white/55">Remove quantities recorded by mistake. You cannot remove every recorded item here; check the pickup history with the team.</p>
          <p role="status" className="text-xs text-amber-200">{pickupCorrectionBlocked && !correctionUncertain && "Finish the current rental operation before correcting pickup."}</p>
          {staleCorrectionDraft && <p role="status" className="text-xs text-amber-200">Recorded quantities changed. Close and reopen this form to review the current totals.</p>}
          {b.lineItems.map(line => <label key={line.lineInstanceId} className="flex items-center justify-between gap-3 text-xs text-white/80"><span className="min-w-0 break-words">{line.title}<span className="block text-white/45">{correctionTotals[line.lineInstanceId!] ?? 0} recorded</span></span><input aria-label={`Incorrect quantity: ${line.title}`} type="number" min={0} max={correctionTotals[line.lineInstanceId!] ?? 0} value={correctionQuantities[line.lineInstanceId!] ?? 0} disabled={busy || correctionUncertain} onChange={event => setCorrectionQuantities(previous => ({...previous,[line.lineInstanceId!]:Number(event.target.value)}))} className="w-16 rounded-lg border border-white/15 bg-black/30 px-2 py-1 text-right" /></label>)}
          <label className="grid gap-1 text-xs text-white/70">Reason<input value={correctionReason} disabled={busy || correctionUncertain} maxLength={500} onChange={event => setCorrectionReason(event.target.value)} className="rounded-lg border border-white/15 bg-black/30 px-2 py-2 text-white" /></label>
          {Object.values(correctionQuantities).some(quantity => quantity > 0) && Object.values(correctionQuantities).reduce((sum, quantity) => sum + quantity, 0) >= Object.values(correctionTotals).reduce((sum, quantity) => sum + quantity, 0) && <p role="alert" className="text-xs text-amber-200">You cannot remove every recorded item here. Check the pickup history with the team.</p>}
          <button type="button" disabled={busy || pickupCorrectionBlocked && !correctionUncertain || staleCorrectionDraft || correctionReason.trim().length < 5 || !Object.values(correctionQuantities).some(quantity => Number.isSafeInteger(quantity) && quantity > 0) || Object.values(correctionQuantities).reduce((sum, quantity) => sum + quantity, 0) >= Object.values(correctionTotals).reduce((sum, quantity) => sum + quantity, 0) || Object.entries(correctionQuantities).some(([id, quantity]) => !Number.isSafeInteger(quantity) || quantity < 0 || quantity > (correctionTotals[id] ?? 0))} onClick={async () => {if (pickupCorrectionBlocked && !correctionUncertain) return;setBusy(true);setError("");setResult("");try {correctionRequest.current ??= {requestId:crypto.randomUUID(),reason:correctionReason,items:Object.entries(correctionQuantities).filter(([,quantity])=>quantity>0).map(([lineInstanceId,quantity])=>({lineInstanceId,quantity})),expectedTotals:b.lineItems.map(line=>({lineInstanceId:line.lineInstanceId!,quantity:correctionTotals[line.lineInstanceId!] ?? 0}))}; await setStatus({token,bookingId:bookingId as any,status:"active",correction:correctionRequest.current}); correctionRequest.current=null;setCorrectionUncertain(false);setCorrectionOpen(false);setCorrectionQuantities({});setResult("Handover correction recorded.");} catch (error:any) {if (/failed to fetch|network\s*(?:error|request failed)|connection (?:was )?lost|timed?\s*out|load failed/i.test(String(error?.message ?? ""))) {setCorrectionUncertain(true);setError("We couldn’t confirm the correction. Check recorded handover before retrying the same details.");} else {setCorrectionUncertain(false);correctionRequest.current=null;setError(error?.message ?? "Check recorded handover before retrying.");}} finally {setBusy(false);}}} className="rounded-xl bg-accent-300 px-3 py-2 text-xs font-semibold text-black disabled:opacity-35">Save pickup correction</button>
        </div>}
      </div>}
    </div>}
    {b.status === "confirmed" && !b.lineItems.every(line => !!line.lineInstanceId) && <button ref={pickupRecordRef} data-testid="rental-action-pickup" aria-describedby={b.pickupStockNeedsReview ? pickupStockReviewId : undefined} disabled={!!mode || !!activeHandoverForm || busy || pickupBlocked} onClick={async () => { setBusy(true); setError(""); setResult(""); try { await setStatus({ token, bookingId: bookingId as any, status: "active" }); setResult("Pickup recorded. Rental is now out."); } catch (e: any) { setError(/failed to fetch|network\s*(?:error|request failed)|connection (?:was )?lost|timed?\s*out|load failed/i.test(String(e?.message ?? "")) ? "We couldn’t confirm pickup. Check the rental status before trying again." : e.message ?? "Check the rental status before trying again."); } finally { setBusy(false); } }} className={compactButton("border border-accent-300/30 bg-accent-300/10 px-3 py-2 text-accent-200 disabled:opacity-35")}>Mark picked up</button>}
    {showReturn && (b.status === "active" || !!b.returnDecision && b.status !== "returned" || finishReturnStatement) && <button data-testid="rental-action-return" aria-expanded={returnOpen} aria-label={finishReturnStatement ? "Finish this rental’s return statement" : b.returnDecision ? "Continue recording this rental return" : "Review this rental return"} disabled={(!returnOpen && (!!mode || !!activeHandoverForm)) || busy || refundBlocksSettlement || hasActiveRentalChange || !!b.cancellationDecision} onClick={event => {
      let draft: unknown;
      try { draft = JSON.parse(event.currentTarget.dataset.returnDraft ?? "null"); } catch { draft = null; }
      setReturnDraft(!returnOpen && validAdminGafferReturnDraft(draft) ? draft : null);
      setReturnOpen(v => !v);
    }} className={compactButton("border border-accent-300/30 bg-accent-300/10 px-3 py-2 text-accent-200 disabled:opacity-35")}>{finishReturnStatement ? "Finish return statement" : b.returnDecision ? "Continue recording return" : "Review equipment return"}</button>}
  </>;
  const savedAdminCancellation = cancellation?.adminSettlement?.id === b.cancellationDecision?.adminSettlementId ? cancellation?.adminSettlement : null;
  const cancellationButton = !b.cancellationDecision?.adminSettlementId && (["confirmed", "pending_payment"].includes(b.status) || diditDeclinedPending) && blockingRequestStateReady && !blockingRequests.cancel && <button ref={cancellationActionRef} data-testid="rental-action-cancel" aria-expanded={mode === "cancel"} disabled={!!activeHandoverForm || busy || unconfirmedCancelDraft || blockingRequests.any || !!b.returnDecision || refundBlocksSettlement || hasActiveRentalChange} title={blockingRequests.any ? "Resolve the renter’s open request first" : undefined} onClick={event => {
      if (mode === "cancel") setMode(null);
      else {
        let draft: unknown;
        try { draft = JSON.parse(event.currentTarget.dataset.cancellationDraft ?? "null"); } catch { draft = null; }
        setCancelDraftSnapshot(b.controlsSnapshot); setMode("cancel"); setReason(validAdminGafferCancellationDraft(draft) ? draft.reason.trim() : ""); setAdminCancelChoice(validAdminGafferCancellationDraft(draft) ? draft.choice : "refund");
        setAdminCancelRefund(""); setAdminCancelCredit(""); adminCancelRequest.current = null;
      }
      setError("");
    }} className={compactButton("border border-white/10 px-3 py-2 text-white/65 disabled:opacity-35")}>{b.cancellationDecision ? "Resume cancellation" : diditDeclinedPending ? "Review cancellation and settlement" : "Review cancellation"}</button>;
  const refundAttemptLoading = refundMarker === undefined && !refundStorageError;
  const refundButton = ["confirmed", "active"].includes(b.status) && (b.hasRefundablePayment || b.stripePaymentIntentId) && <button ref={refundActionRef} data-testid="rental-action-refund" aria-expanded={mode === "refund"} aria-busy={refundAttemptLoading || undefined} disabled={!!activeHandoverForm || busy || refundMarker !== null || refundStorageError || refundBlocksSettlement || !!b.returnDecision || !!b.cancellationDecision || hasActiveRentalChange} onClick={event => {
    if (mode === "refund") { setMode(null); setRefundReviewOpen(false); setRefundReviewKey(null); return; }
    let draft: unknown;
    try { draft = JSON.parse(event.currentTarget.dataset.refundDraft ?? "null"); } catch { draft = null; }
    if (validAdminGafferRefundDraft(draft) && draft.item) {
      const option = refundItemOptions[draft.item.index];
      if (!option?.selectable || adminGafferRefundLineIdentity(option.line, option.index) !== draft.item.identity ||
        option.line.title.trim().slice(0, 120) !== draft.item.title || draft.amountPence > option.maxPence) {
        setRefundItemSelection(null); setAmount(""); setReason(""); setRefundReviewOpen(false); setRefundReviewKey(null);
        setRefundSettlement("card"); setItemCreditAmount(""); setMode("refund");
        setError("The item or its refundable balance changed. Open Refund and select the item again.");
        return;
      }
      setRefundItemSelection({ index: String(option.index), identity: option.identity });
      if (draft.settlement === "credit" && !option.creditEligible) {
        setAmount(""); setReason(""); setMode("refund");
        setError("This item cannot receive account credit. Review its payment history.");
        return;
      }
    } else setRefundItemSelection(null);
    request.current = null; setAmount(validAdminGafferRefundDraft(draft) ? (draft.amountPence / 100).toFixed(2) : "");
    setRefundSettlement(validAdminGafferRefundDraft(draft) && draft.settlement === "credit" ? "credit" : "card");
    setItemCreditAmount(validAdminGafferRefundDraft(draft) && draft.settlement === "credit" ? (draft.amountPence / 100).toFixed(2) : ""); setRefundReviewOpen(false);
    setRefundReviewKey(null); setReason(validAdminGafferRefundDraft(draft) ? draft.reason.trim() : ""); setMode("refund"); setError("");
  }} className={compactButton("border border-white/10 px-3 py-2 text-white/65 disabled:opacity-35")}>Refund rental payment only</button>;
  const paymentButtons = <>{cancellationButton}{refundButton}</>;
  const hasChangeActions = ["pending_payment", "confirmed", "active"].includes(b.status) || paidDiditDateCorrection || paidUnverifiedDateCorrection;
  const hasHandoverActions = b.pickupStockNeedsReview || b.status === "confirmed" || b.status === "active" && b.lineItems.every(line => !!line.lineInstanceId) || showReturn && (b.status === "active" || !!b.returnDecision && b.status !== "returned");
  const hasCancellationActions = !!cancellationButton;
  const hasRefundActions = !!refundButton;
  const hasPaymentActions = hasCancellationActions || hasRefundActions;
  const securityDisplay = adminSecurityDisplay(b);
  const allowanceBasis = adminSavedCardAllowanceBasis(b);
  return (
    <div data-testid="owner-rental-tools" data-active-control={mode ? `rental-action-${mode === "add" ? "add-item" : mode}` : activeHandoverForm ? `rental-action-${activeHandoverForm}` : undefined}>
      {b.status === "no_handover_closed" && <div role="status" data-testid="rental-no-handover-closed" className="mb-3 rounded-xl border border-white/15 bg-white/[.045] p-3 text-xs leading-5 text-white/75">
        <p className="font-semibold text-white">Closed without pickup</p>
        <p>Rental Manager released the equipment. The original payment remains recorded.</p>
      </div>}
      {activeDateTransfer && <RentalDateStockStatus
        status={activeDateTransfer.status === "needs_review" ? "needs_review" : "pending"}
        start={activeDateTransfer.targetStart}
        end={activeDateTransfer.targetEnd}
        handover={activeDateTransfer.handover}
        busy={busy}
        receiptState={activeStoredDateTransfer?.receiptState}
        onCheck={activeStoredDateTransfer?.resumable ? () => void checkSavedDateChange(activeDateTransfer.operationId) : undefined}
      />}
      {storedDateTransfer?.operationId === submittedDateTransferId && storedDateTransfer?.status === "applied" && <p role="status" data-testid="rental-date-stock-applied" className="mb-3 text-xs text-emerald-200">{storedDateTransfer.handover ? "Handover time updated." : "Rental dates updated."} Rental Manager confirmed the stock move.</p>}
      {dateTransfer?.status === "aborted" && <p role="status" data-testid="rental-date-stock-aborted" className="mb-3 rounded-xl border border-amber-200/20 bg-amber-200/5 p-3 text-xs text-amber-100">{storedDateTransfer?.handover ? "The original handover time is still in place. Check availability before suggesting another time." : "The proposed dates were not applied. Review availability before starting a new date change."}</p>}
      {b.status === "pending_verification" && b.verificationConfirmationIssue === "rental_window_expired" && !activeDateTransfer && <div role="alert" className="mb-3 rounded-xl border border-amber-400/25 bg-amber-400/5 p-3 text-xs text-amber-100">
        <p className="font-semibold">Paid rental dates have passed · booking not confirmed</p>
        <p className="mt-1">Update the dates through the normal reschedule workflow and check current availability before arranging pickup. No pickup confirmation was sent.</p>
      </div>}
      {b.status === "pending_verification" && b.verificationProvider === "didit" && b.idVerifyStatus === "verified" && b.verificationConfirmationIssue === "provider_confirmation_failed" && Number.isSafeInteger(b.verificationConfirmationRetryAvailableAt) && <div data-testid="paid-didit-confirmation-retry" role="status" tabIndex={-1} className="mb-3 scroll-mt-24 rounded-xl border border-amber-400/25 bg-amber-400/5 p-3 text-xs text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-300">
        <p className="font-semibold">Payment and Didit passed · booking still needs confirmation</p>
        <p className="mt-1 text-amber-100/70">Retry the normal checkout, stock, and timing checks. This does not bypass them.</p>
        <button type="button" disabled={busy} className={compactButton("mt-2 border border-amber-300/25 bg-amber-300/10 px-3 py-2 text-amber-100 disabled:opacity-40")}
          onClick={async () => {
            setBusy(true); setError(""); setResult(""); setConfirmationRetryMessage("");
            try {
              const { status } = await retryPaidDiditConfirmation({ token, bookingId: bookingId as Id<"bookings"> });
              setConfirmationRetryMessage(status === "queued" ? "Retry queued. The normal confirmation checks are running." : status === "already_queued" ? "A retry is already queued. Wait a few minutes, then refresh this rental." : "This rental changed and can no longer use this retry. Refresh and review the current status.");
            } catch {
              setConfirmationRetryMessage("Couldn’t queue the retry. Refresh the rental and try again.");
            } finally { setBusy(false); }
          }}>Retry booking confirmation</button>
        {confirmationRetryMessage && <p className="mt-2 text-amber-100/80">{confirmationRetryMessage}</p>}
      </div>}
      {b.verificationConfirmationIssue === "renter_exposure_review" && <div data-testid="rental-insurance-capacity-review" role="status" tabIndex={-1} className="mb-3 scroll-mt-24 rounded-xl border border-amber-400/25 bg-amber-400/5 p-3 text-xs text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-300">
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
      {b.paidDateRecoveryAvailable && !activeDateTransfer && <button type="button" data-testid="paid-rental-stock-reconcile" disabled={busy}
        className="mb-3 rounded-xl border border-amber-200/30 px-3 py-2 text-xs text-amber-100 disabled:opacity-50"
        onClick={async () => {
          if (!window.confirm("Check both stock records and reconcile the existing paid booking? No payment will be changed.")) return;
          setBusy(true); setError(""); setResult("");
          try {
            await recoverPaidDateStock({ token, bookingId: bookingId as Id<"bookings"> });
            setResult("Stock reconciliation started. The booking stays pending until the checks finish.");
          } catch { setError("Stock could not be reconciled automatically. Review the booking and Manager records."); }
          finally { setBusy(false); }
        }}>Check and reconcile paid stock</button>}
      {pendingStockReview && <div ref={paidStockReviewRef} tabIndex={-1} data-testid="paid-rental-stock-review" role="alert" className="mb-3 scroll-mt-24 rounded-xl border border-amber-400/25 bg-amber-400/5 p-3 text-xs text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-300">
        <p className="font-semibold">{pendingStockReview}</p>
        <p className="mt-1 text-amber-100/70">Payment was received. Check the stock reservation before confirming or handing over equipment.</p>
      </div>}
      {diditDeclinedPending && <div role="alert" data-testid="didit-declined-rental-notice" className="mb-3 rounded-xl border border-rose-300/20 bg-rose-300/[.05] px-3 py-2.5 text-xs text-rose-100"><p className="font-medium">Didit declined · rental needs resolution</p><p className="mt-1 text-rose-100/70">{b.cancellationDecision ? "Retry the saved settlement." : "Cancel to begin settlement under the accepted terms."} No 130% bonus applies.</p></div>}
      {showBookingImages && b.lineItems.length > 0 && <section className={chatStyles.bookingFacts} aria-label="Booked equipment">
        <div className="mb-3"><CompactRentalImages items={b.lineItems} /></div>
      </section>}
      {showBookingContext && <>
      <section className={chatStyles.bookingFacts} aria-label="Booked equipment and handover">
        <div className={chatStyles.factsIdentity}><div className="min-w-0"><h5>{rentalTitle(b.lineItems[0]?.title ?? "Rental kit")}</h5><p>DBC-{bookingId.slice(-8).toUpperCase()} · {b.lineItems.length} listings</p></div></div>
        <dl><div><dt>Rental dates</dt><dd>{b.lineItems.length && b.lineItems.every(l => Number.isFinite(new Date(l.start).getTime()) && Number.isFinite(new Date(l.end).getTime()) && l.start <= l.end) ? rentalDate(Math.min(...b.lineItems.map(l => l.start)), Math.max(...b.lineItems.map(l => l.end))) : "Dates need review"}</dd></div><div><dt>Customer</dt><dd>{b.guestName || b.guestEmail}</dd></div><div><dt>Verification</dt><dd data-verified={b.idVerifyStatus === "verified" && b.diditProviderPendingRevision == null}>{b.diditProviderPendingRevision != null ? "Checking latest result" : b.idVerifyStatus === "verified" ? "✓ Verified" : (b.idVerifyStatus ?? "Required").replaceAll("_", " ")}</dd></div></dl>
      </section>
      </>}
      {showHandoverDetails && b.status !== "no_handover_closed" && <>
      <RentalFulfilmentDetails booking={b} token={token} />
      </>}
      <InventoryConflictRefund key={`inventory-conflict:${token}:${bookingId}`} token={token} bookingId={bookingId} settlementId={cancellation && cancellation.status !== "succeeded" ? cancellationSettlementId : undefined}/>
      <RentalRequestHistory token={token} bookingId={bookingId} admin dateChangePending={!!activeDateTransfer} onPrepareItemChange={prepareItemChangeQuote} />
      <RentalSwapRecovery key={`swap-recovery:${token}:${bookingId}`} token={token} bookingId={bookingId} />
      <RentalSwapStockReview key={`swap-stock-review:${token}:${bookingId}`} token={token} bookingId={bookingId} />
      {b.status === "confirmed" && <RentalSwapProposal key={`swap-proposal:${token}:${bookingId}`} token={token} bookingId={bookingId} items={b.lineItems} itemChangeRequest={itemQuoteRequest} onItemChangeQuoteSent={clearItemChangeQuote} />}
      {b.status === "active" && <ActiveExchangeQuote key={`active-exchange:${token}:${bookingId}`} token={token} bookingId={bookingId} items={b.lineItems} enquiry={equipmentEnquiry?.replacement ? equipmentEnquiry : undefined} />}
      <OperatorCancellationStatus key={`cancellation-status:${bookingId}`} token={token} bookingId={bookingId}/>
      <dl className={chatStyles.paymentSummary} aria-label="Booking financial summary" data-testid="rental-financial-summary" tabIndex={-1}>
        <div data-testid="rental-checkout-payment-status" tabIndex={-1}>
          <dt>Checkout payment</dt>
          <dd>{!b.checkoutPaymentRecorded ? "Payment evidence unavailable"
            : b.checkoutPaymentAmountPence === 0 ? "Covered by account credit"
              : typeof b.checkoutPaymentAmountPence === "number" ? `${formatGbp(b.checkoutPaymentAmountPence / 100)} recorded`
                : "Payment recorded"}</dd>
        </div>
        <div><dt>Rental charge · security excluded</dt><dd>{formatGbp(refundSummary.rentalAmountPence / 100)}</dd></div>
        <div><dt>Rental refunds confirmed</dt><dd>{formatGbp(refundSummary.confirmedRefundedPence / 100)}</dd></div>
        {refundSummary.accountCreditIssuedPence > 0 && <div><dt>Account credit issued</dt><dd>{formatGbp(refundSummary.accountCreditIssuedPence / 100)}</dd></div>}
        {refundSummary.pendingRefundPence > 0 && <div><dt>Refund in progress</dt><dd>{formatGbp(refundSummary.pendingRefundPence / 100)}</dd></div>}
        {latestRentalRefund && <div className={chatStyles.latestRefundStatus} data-testid="admin-latest-rental-refund-status">
          <dt>Latest refund · {formatGbp(latestRentalRefund.amountPence / 100)}</dt>
          <dd className="space-y-1">
            <p>{rentalRefundProgress(latestRentalRefund)}</p>
            {latestRentalRefund.status === "failed" && !latestRentalRefund.refundAmbiguity && !latestRentalRefund.refundStatusConflict && typeof latestRentalRefund.requestId === "string" && !!latestRentalRefund.requestId.trim() && !latestRentalRefund.requestId.startsWith("swap-") &&
              <button type="button" disabled={busy} className="min-h-11 rounded-xl border border-amber-200/30 px-3 text-amber-100"
                onClick={() => void retryFailedRefund(latestRentalRefund._id)}>Check and retry failed refund</button>}
            {latestRentalRefund !== processing && <RefundApprovalLinks urls={refundApprovalUrls(latestRentalRefund)} />}
          </dd>
        </div>}
        <div><dt>Remaining rental refund limit</dt><dd>{formatGbp(refundSummary.remainingRefundCapPence / 100)}</dd></div>
        {(b.depositAmount ?? 0) > 0 && <div><dt>Original deposit amount</dt><dd>{formatGbp(b.depositAmount ?? 0)}</dd></div>}
        {securityDisplay && <div><dt>{securityDisplay.label}</dt><dd>{typeof securityDisplay.amount === "number" && Number.isFinite(securityDisplay.amount) ? formatGbp(securityDisplay.amount) : "Unavailable"}</dd></div>}
      </dl>
      {allowanceBasis && <details className="mb-3 rounded-xl border border-white/10 bg-white/[.025] px-3 py-2 text-xs text-white/70" data-testid="saved-card-allowance-basis">
        <summary className="min-h-8 cursor-pointer font-medium text-white/85">How the saved-card limit is calculated</summary>
        <p>Signed equipment replacement value: {formatGbp(allowanceBasis.replacementValue)}. The limit is £50 below £1,000, £100 from £1,000 to below £4,000, then £200 plus £100 per additional £1,000, scaled continuously.</p>
        <p className="mt-1">No funds are held. Only an evidenced, permitted claim can be collected under the signed terms. Insurance is separate.</p>
      </details>}
      {refundBlocksSettlement && !processing && <p role="status" className="mb-3 rounded-xl border border-amber-200/20 bg-amber-100/[.04] p-3 text-xs text-amber-100" data-testid="admin-rental-refund-fence">
        Review the existing refund before recording a return, changing dates, cancelling or issuing another refund.
      </p>}
      {otherUnresolvedRefunds.length > 0 && <details className="mb-3 rounded-xl border border-amber-200/20 bg-amber-100/[.04] text-xs" data-testid="admin-other-rental-refund-status">
        <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 px-3 text-amber-100">
          <span>Other refunds to check</span><strong>{otherUnresolvedRefunds.length}</strong>
        </summary>
        <ul className="divide-y divide-white/10 border-t border-white/10 px-3">
          {otherUnresolvedRefunds.map(refund => <li key={refund._id} className="space-y-1 py-2 [overflow-wrap:anywhere]">
            <p className="font-medium text-white/85">{formatGbp(refund.amountPence / 100)}</p>
            <p className="text-white/70">{rentalRefundProgress(refund)}</p>
            {refund.status === "failed" && !refund.refundAmbiguity && !refund.refundStatusConflict && typeof refund.requestId === "string" && !!refund.requestId.trim() && !refund.requestId.startsWith("swap-") &&
              <button type="button" disabled={busy} className="min-h-11 rounded-xl border border-amber-200/30 px-3 text-amber-100"
                onClick={() => void retryFailedRefund(refund._id)}>Check and retry failed refund</button>}
            {refund !== processing && <RefundApprovalLinks urls={refundApprovalUrls(refund)} />}
          </li>)}
        </ul>
      </details>}
      <p className="mt-1 text-[10px] leading-4 text-white/40">Pending refunds reduce this limit; failed refunds restore it. Security is separate. Stripe checks the refundable payment.</p>
      <RentalDeliveryQuotePanel token={token} booking={b} />
      <RentalReviewRequest key={`review-request:${token}:${bookingId}`} token={token} bookingId={bookingId} />
      {["confirmed", "active", "returned"].includes(b.status) && <RentalCasePanel key={`rental-case:${token}:${bookingId}`} token={token} bookingId={bookingId} />}
      <p className="mb-2 text-[10px] uppercase tracking-[.16em] text-white/35">Rental actions</p>
      {b.status === "pending_verification" && b.verificationWindowClosed && <div data-testid="verification-closed-notice" role="status" className="mb-3 overflow-hidden rounded-2xl border border-amber-200/20 bg-gradient-to-br from-amber-100/[.09] via-white/[.035] to-transparent p-4 text-xs leading-5 text-white/85 shadow-[inset_0_1px_0_rgba(255,255,255,.06)] backdrop-blur-xl">
        <div className="flex items-start gap-3">
          <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-amber-200/25 bg-amber-200/10 text-base text-amber-200">◷</span>
          <div className="min-w-0"><p className="text-sm font-semibold text-white">Verification window closed</p><p className="text-white/60">Equipment is still reserved.</p></div>
        </div>
        <details data-testid="no-handover-assessment" className="group mt-3 rounded-xl border border-white/10 bg-black/20">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-3 py-2 font-medium text-amber-100 [&::-webkit-details-marker]:hidden"><span>Review recorded details</span><span aria-hidden="true" className="text-base text-amber-200/70 transition-transform group-open:rotate-45">＋</span></summary>
          <div className="border-t border-white/[.08] px-3 pb-3 pt-1">
            {noHandover ? <dl className="grid gap-x-8 lg:grid-cols-2">
              {[
                ["Payment", noHandover.paymentRecorded ? "recorded" : "check required"],
                ["Verification deadline", noHandover.deadline === "passed" ? "passed" : noHandover.deadline === "upcoming" ? "upcoming" : "time missing"],
                ["Rental end", noHandover.rentalEnd === "passed" ? "passed" : noHandover.rentalEnd === "upcoming" ? "upcoming" : "time missing"],
                ["Handover", noHandover.handoverHistory === "recorded" ? "history recorded — review" : "no pickup time or item receipts recorded"],
                ["Late verification override", noHandover.lateOverride ? "recorded" : "none recorded"],
                ["Rental change or settlement", noHandover.changeOrSettlementOpen ? "in progress" : "check other requests"],
                ["Cases", noHandover.caseHistory === "open" ? "open — review" : noHandover.caseHistory === "closed" ? "closed history" : noHandover.caseHistory === "needs_review" ? "history needs review" : "none recorded"],
                ["Recorded verification", noHandover.diditStatus === "verified_recorded" ? "verified — review" : noHandover.diditStatus === "rejection_recorded" ? "rejection recorded" : "check provider"],
              ].map(([label, value]) => <div key={label} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-b border-white/[.07] py-2"><dt className="text-white/50">{label}</dt><dd className="min-w-0 text-white/85 sm:text-right">{value}</dd></div>)}
            </dl> : <p className="py-2 text-white/65">Recorded details are unavailable.</p>}
            {noHandover?.managerObservation && <p className="mt-2 text-white/75">Manager observation: {noHandover.managerObservation.reason}</p>}
            {noHandover?.observationImportEnabled && !noHandover.managerObservation && <div className="mt-2 flex flex-wrap gap-2"><label className="sr-only" htmlFor="no-handover-request">Manager observation reference</label><input id="no-handover-request" value={observationRequest} onChange={event => setObservationRequest(event.target.value)} placeholder="Manager observation reference" className="min-w-0 flex-1 rounded-lg border border-white/15 bg-black/20 px-3 py-2 text-white" /><button type="button" className="rounded-lg border border-amber-200/30 px-3 py-2" onClick={async () => { setObservationMessage(""); try { await importNoHandover({token,bookingId:bookingId as Id<"bookings">,requestId:observationRequest.trim()}); setObservationMessage("Observation imported. Stock remains reserved."); } catch { setObservationMessage("Observation unavailable. Check its reference and booking revision."); } }}>Import observation</button><p role="status" className="w-full text-white/60">{observationMessage}</p></div>}
            {(noHandover?.closure?.ready || stagedClosure) && <div data-testid="no-handover-close" className="mt-3 grid gap-2 rounded-xl border border-amber-200/15 bg-amber-200/[.06] p-3">
              <p className="font-semibold text-amber-100">{stagedClosure ? "Closure in progress" : "Close without pickup"}</p>
              <p className="text-white/65">Keep the payment and release the equipment in both systems.</p>
              {stagedClosure ? <p className="break-words text-white/75">{stagedClosure.reason}</p> : <label className="grid gap-1 text-white/75">Reason for closure
                <textarea rows={2} maxLength={500} value={closureReason} disabled={closurePending} onChange={event => setClosureReason(event.target.value)} className="min-w-0 resize-y rounded-lg border border-white/15 bg-black/20 px-3 py-2 text-white" />
              </label>}
              <button type="button" className="min-h-11 rounded-lg border border-amber-200/30 px-3 text-amber-100 disabled:opacity-40" disabled={closurePending || (!stagedClosure && closureReason.trim().length < 10)} onClick={submitNoHandover}>{closurePending ? "Checking with Rental Manager…" : stagedClosure ? "Retry closure" : "Confirm closure"}</button>
              {closureMessage && <p role="status" className="text-white/70">{closureMessage}</p>}
            </div>}
            {!noHandover?.closure?.ready && !stagedClosure && <p className="mt-2 text-white/55">Check the latest Didit decision before taking action.</p>}
          </div>
        </details>
      </div>}
      {(cancellationStatusUnavailable || (cancellation === undefined && cancellationReadAttempt > 0)) && <section aria-label="Cancellation settlement" className="mb-3 rounded-xl border border-amber-400/25 bg-amber-400/5 p-3 text-xs text-amber-100">
        <p role="status">{cancellationStatusUnavailable ? "Couldn’t load the cancellation settlement." : "Checking cancellation settlement…"}</p>
        <button type="button" disabled={!cancellationStatusUnavailable} onClick={() => {
          setCancellationRetryFor(null);
          setCancellationReadAttempt(attempt => attempt + 1);
        }} className="mt-2 min-h-11 rounded-xl border border-amber-200/30 px-3 disabled:opacity-40">{cancellationStatusUnavailable ? "Retry status check" : "Checking…"}</button>
      </section>}
      {cancellation && (cancellation.status !== "succeeded" || savedAdminCancellation && savedAdminCancellation.state !== "settled") && <section id={cancellationSettlementId} tabIndex={-1} aria-label="Cancellation settlement" className="mb-3 scroll-mt-24 rounded-xl border border-amber-400/25 bg-amber-400/5 p-3 text-xs text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-300">
        <p role="status">{cancellation.status === "attention" ? b.status === "cancelled" ? "Rental cancelled. Its payment or security settlement needs review." : "Cancellation needs review. Check the existing settlement before taking another action." : b.status === "cancelled" ? "Rental cancelled. The settlement is still processing." : b.status === "pending_verification" ? "Refund settlement is processing. This booking remains unconfirmed until the provider settlement is complete." : "Cancellation settlement is processing. Check the booking and payment status before taking another action."}</p>
        {cancellation.refunds.map((r, i) => <p key={i} className="mt-2">{formatGbp(r.amount)} · {r.status.replaceAll("_", " ")}{r.approvalUrl && r.status === "awaiting_approval" && <a className="ml-2 underline" href={r.approvalUrl} target="_blank" rel="noopener noreferrer">Review in Stripe</a>}</p>)}
        {savedAdminCancellation && savedAdminCancellation.state !== "settled" && ["confirmed", "cancelled"].includes(b.status) && <div className="mt-3 grid gap-2">
          <dl className="grid gap-1">
            {([
              ["Rental refund", savedAdminCancellation.rentalRefundPence],
              ["Security refund", savedAdminCancellation.securityRefundPence],
              ["Account credit", savedAdminCancellation.creditPence],
            ] as const).map(([label, amount]) => amount !== null && <div key={label} className="flex flex-wrap justify-between gap-x-3"><dt>{label}</dt><dd>{formatGbp(amount / 100)}</dd></div>)}
          </dl>
          {unconfirmedCancellationRetry === savedAdminCancellation.id ? <button type="button" data-testid="admin-cancellation-refresh" className="min-h-11 rounded-xl border border-amber-200/30 px-3 text-left" onClick={()=>{
            document.getElementById(cancellationSettlementId)?.focus({preventScroll:true});
            setUnconfirmedCancellationRetry(null);
            setCancellationRetryFor(null);
            setCancellationReadAttempt(attempt=>attempt+1);
          }}>Refresh settlement status</button> : <>
            <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={cancellationRetryFor === savedAdminCancellation.id} disabled={busy} onChange={event => setCancellationRetryFor(event.target.checked ? savedAdminCancellation.id : null)} /> Resume the saved settlement</label>
            <button type="button" data-testid="admin-cancellation-retry" className="min-h-11 rounded-xl border border-amber-200/30 px-3 text-left disabled:opacity-40" disabled={busy || cancellationRetryFor !== savedAdminCancellation.id} onClick={() => void resumeCancellation()}>Check or retry settlement</button>
          </>}
        </div>}
      </section>}
      {compactControls ? <div data-testid="compact-rental-action-groups" className="mb-3 grid gap-2" aria-label="Rental controls">
        {hasChangeActions && <details data-testid="rental-action-group-change" className="group rounded-xl border border-white/10 bg-white/[.025]"><summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 py-2 text-xs font-medium text-white/80 [&::-webkit-details-marker]:hidden"><span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-white/10 bg-white/[.04] text-accent-200" aria-hidden="true">↗</span><span className="min-w-0 flex-1">Items & dates</span><span className="text-white/35 transition-transform group-open:rotate-45" aria-hidden="true">＋</span></summary><div className="grid gap-2 border-t border-white/[.07] p-2.5">{changeButtons}</div></details>}
        {hasHandoverActions && <details data-testid="rental-action-group-handover" className="group rounded-xl border border-white/10 bg-white/[.025]"><summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 py-2 text-xs font-medium text-white/80 [&::-webkit-details-marker]:hidden"><span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-white/10 bg-white/[.04] text-emerald-200" aria-hidden="true">↔</span><span className="min-w-0 flex-1">Pickup & return</span><span className="text-white/35 transition-transform group-open:rotate-45" aria-hidden="true">＋</span></summary><div className="grid gap-2 border-t border-white/[.07] p-2.5">{handoverButtons}</div></details>}
        {hasCancellationActions && <details data-testid="rental-action-group-cancel" className="group rounded-xl border border-white/10 bg-white/[.025]"><summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 py-2 text-xs font-medium text-white/80 [&::-webkit-details-marker]:hidden"><span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-white/10 bg-white/[.04] text-rose-200" aria-hidden="true">×</span><span className="min-w-0 flex-1">Cancel rental</span><span className="text-white/35 transition-transform group-open:rotate-45" aria-hidden="true">＋</span></summary><div className="grid gap-2 border-t border-white/[.07] p-2.5">{cancellationButton}</div></details>}
        {(hasRefundActions || showPriceTools) && <details data-testid="rental-action-group-payment" className="group rounded-xl border border-white/10 bg-white/[.025]"><summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 py-2 text-xs font-medium text-white/80 [&::-webkit-details-marker]:hidden"><span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-white/10 bg-white/[.04] text-amber-200" aria-hidden="true">£</span><span className="min-w-0 flex-1">Adjust rental payment</span><span className="text-white/35 transition-transform group-open:rotate-45" aria-hidden="true">＋</span></summary><div className="grid gap-2 border-t border-white/[.07] p-2.5">{refundButton}{showPriceTools && <details data-testid="rental-price-adjustment-tools" className="rounded-xl border border-white/10 bg-white/[.025] px-3"><summary className="min-h-11 cursor-pointer py-3 text-xs font-medium text-white/75">Change rental total</summary><RentalPricePanel token={token} bookingId={bookingId} admin /></details>}</div></details>}
      </div> : <div className="flex flex-wrap items-center gap-2 text-xs" aria-label="Owner rental controls">{handoverButtons}{changeButtons}{paymentButtons}</div>}
      {showReturn && returnOpen && <ReturnRentalForm booking={b} token={token} initialDraft={returnDraft} onClose={() => { setReturnOpen(false); setReturnDraft(null); }} />}
      {showReturn && !returnOpen && b.status === "returned" && (b.returnDecision || b.returnStatementStored || b.returnStatement) && <ReturnStatementDelivery
        bookingId={bookingId} token={token} expectedAccountId={b.documentAccountId ?? undefined}
        statementReady={!!b.returnStatement} statementStored={b.returnStatementStored} status={b.returnStatementEmailStatus} ambiguous={b.returnStatementEmailAmbiguous}
      />}
      {showReturn && !returnOpen && b.status === "returned" && !!b.returnDecision && (b.returnStatementStored || !!b.returnStatement) && <ReturnRefundObservation token={token} bookingId={bookingId} />}
      {showReturn && !returnOpen && b.status === "returned" && !!b.returnDecision && (hasCashDepositPolicy(b.securityPolicyVersion) || b.returnDecision.legacyRefundTracked) && <DepositRefundStatus token={token} bookingId={bookingId} />}
      {showReturn && !returnOpen && b.status === "returned" && !!b.returnDecision?.capturedHoldRefunds?.length && <DepositRefundStatus token={token} bookingId={bookingId} capturedHold />}
      <ReturnInspectionHistory token={token} bookingId={bookingId} />
      {showManagerDelivery && <RentalManagerDelivery token={token} bookingId={bookingId} />}
      {showPriceTools && !compactControls && <details data-testid="rental-price-adjustment-tools" className="mt-3 rounded-xl border border-white/10 bg-white/[.025] p-3">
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
          <div key={r._id} data-testid="legacy-addition-refund-review" data-active-rental-addition={r._id === b.activeAdditionId} tabIndex={-1} role="status" className="mt-3 rounded-xl border border-amber-200/20 bg-amber-200/[0.06] p-3 text-xs text-amber-100">
            <p className="font-medium">Earlier item payment needs a refund check</p>
            <p className="mt-1 text-amber-100/70">{r.qty}× {rentalTitle(r.title)} · £{r.lineTotal.toFixed(2)}. The item was not added. {r.legacyRefundReceipt?.status === "succeeded" ? "Stripe confirms the refund." : "A refund is not confirmed here. Retrying may submit the original refund."}</p>
            <button type="button" disabled={busy} className="mt-2 rounded-full border border-amber-200/30 px-3 py-1.5 disabled:opacity-40" onClick={async()=>{setBusy(true);setError("");setResult("");try{const outcome=await recoverLegacyRefund({token,id:r._id});setResult(outcome.status === "succeeded" ? "Stripe confirms the refund." : outcome.status === "awaiting_approval" ? "Stripe approval is needed." : outcome.status === "pending" ? "The refund is processing." : "The refund needs review in Stripe.");}catch{setError("The refund could not be confirmed. Check the original payment in Stripe before retrying.");}finally{setBusy(false);}}}>Check or retry refund</button>
          </div>
        ) : (
          <div
            key={r._id}
            data-testid="rental-addition-recovery"
            data-active-rental-addition={r._id === b.activeAdditionId}
            tabIndex={-1}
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
      {itemCreditStorageError && <p role="alert" className="mt-3 text-xs text-amber-200">Credit recovery storage is unavailable. Check the credit history before issuing another credit.</p>}
      {itemCreditMarker && !busy && <div role="status" data-testid="item-credit-recovery" className="mt-3 rounded-xl border border-amber-200/20 bg-amber-100/[.04] p-3 text-xs text-amber-100">
        <p>{itemCreditReadFailed ? "Credit status could not be loaded. Reopen this rental to check again." : recoveredItemCredit
          ? recoveredItemCredit.receipt ? `${formatGbp(recoveredItemCredit.receipt.amount)} account credit is recorded. Check any separate card refund.`
            : "This credit has not been recorded. Close the attempt before starting another."
          : "Checking the saved credit attempt…"}</p>
        {recoveredItemCredit && <button type="button" className="mt-2 min-h-11 rounded-lg border border-amber-200/30 px-3" onClick={() => void resolveItemCreditMarker()}>
          {recoveredItemCredit.receipt ? "Confirm recorded credit" : "Close unregistered credit attempt"}
        </button>}
      </div>}
      {refundMarker && <div ref={refundRecoveryRef} tabIndex={-1} data-testid="refund-attempt-recovery" className="mt-3 rounded-xl border border-amber-200/20 bg-amber-100/[.04] p-3 text-xs text-amber-100">
        <p role="status">{savedRefundLabel}</p>
        {refundReadUnavailable && <button type="button" className="mt-2 min-h-11 rounded-lg border border-amber-200/30 px-3" onClick={()=>{
          refundRecoveryRef.current?.focus({preventScroll:true});
          setRefundReadAttempt(attempt=>attempt+1);
        }}>Retry refund status</button>}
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
          <RefundApprovalLinks urls={processingApprovalUrls} />
        </div>
      )}
      {mode && !activeDateTransfer && !(mode === "cancel" && b.cancellationDecision?.adminSettlementId) && !(mode === "refund" && refundMarker) && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
          className="mt-4 rounded-2xl bg-white/[0.035] p-4"
        >
          <div className="flex items-center justify-between gap-3">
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
              disabled={busy || mode === "cancel" && unconfirmedCancelDraft && !staleCancellationDraft}
              onClick={() => {
                setMode(null);
                setRefundReviewOpen(false);
                setRefundReviewKey(null);
                const trigger = mode === "cancel" ? cancellationActionRef : mode === "refund" ? refundActionRef : null;
                if (trigger) requestAnimationFrame(() => trigger.current?.focus());
              }}
              className="min-h-[44px] shrink-0 rounded-xl border border-white/12 px-3 text-xs font-medium text-white/80 hover:bg-white/[.06] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:opacity-40"
            >
              Close
            </button>
          </div>
          {!enquiryOpen && <p className="mt-2 text-xs leading-relaxed text-white/45">
            {mode === "cancel"
              ? diditDeclinedPending
                ? "This declined-verification rental follows the renter’s accepted terms. Starting cancellation begins settlement; there is no separate refund or account-credit choice on this route."
                : b.status === "confirmed"
                  ? adminCancelChoice==="split"
                    ? "Enter both the card refund and account credit below; together they cannot exceed the eligible rental balance."
                    : adminCancelChoice === "no_refund"
                      ? "Cancel the whole rental and release its stock."
                      : "Choose a card refund, account credit or split below. Enter an amount to limit it; leaving an amount blank uses all eligible remaining value."
                  : "Cancel the rental. This route has no manual settlement choice or custom amount; check the payment and cancellation status before taking another action."
              : mode === "add"
                ? "We check stock. The item may be added immediately, or the renter receives a payment request in chat."
                : mode === "reschedule"
                  ? "Move the rental or change its return date. Extra days are free; the agreed price and security stay unchanged. For an eligible refund, use Refund rental payment only separately. We check stock before saving."
                  : mode === "pickup-time" || mode === "return-time"
                    ? "Choose all items or select the affected items. Other items keep their times. We recheck availability before saving and notify the renter in chat and by email. Times are London local time."
                  : "Refund a rental payment without cancelling the booking. Security is separate; Stripe may still require approval."}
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
                className="mt-1 block max-w-full rounded-xl border border-white/10 bg-[#151515] p-3 text-white [color-scheme:dark]"
              />
              {date && date < new Date().toLocaleDateString("en-CA", { timeZone: "Europe/London" }) && <span role="status" className="mt-1 block text-amber-200/90">This start date is in the past. Only use it to correct the record.</span>}
            </label>
            <label className="mt-3 block text-xs text-white/55">New return date · optional
              <input type="date" min={date || undefined} value={endDate} onChange={e => setEndDate(e.target.value)} className="mt-1 block max-w-full rounded-xl border border-white/10 bg-[#151515] p-3 text-white [color-scheme:dark]" />
              <span className="mt-1 block text-white/35">Leave blank to keep the same duration.</span>
            </label></div>
          )}
          {(mode === "pickup-time" || mode === "return-time") && <div className="mt-3 grid gap-3"><fieldset className="grid gap-2"><legend className="text-xs text-white/55">Items affected</legend><label className="mt-2 flex items-center gap-2 text-xs text-white/80"><input type="checkbox" checked={handoverLines.length === b.lineItems.length} onChange={event=>{setHandoverLines(event.target.checked?b.lineItems.map((_,index)=>index):[]);request.current=null;}}/>All items</label>{b.lineItems.map((line,index)=><label key={index} className="flex items-center gap-2 rounded-xl border border-white/10 p-3 text-xs text-white/70"><input type="checkbox" checked={handoverLines.includes(index)} onChange={event=>{setHandoverLines(current=>event.target.checked?[...current,index]:current.filter(value=>value!==index));request.current=null;}}/>{line.qty}× {rentalTitle(line.title)} · {mode === "pickup-time" ? line.pickupTime ?? "pickup time not set" : line.returnTime ?? "return time not set"}</label>)}</fieldset><label className="text-xs text-white/55">New {mode === "pickup-time" ? "pickup" : "return"} time<select data-testid="rental-handover-time" aria-label={`New ${mode === "pickup-time" ? "pickup" : "return"} time`} required value={handoverTime} onChange={event=>{setHandoverTime(event.target.value);request.current=null;}} className="mt-1 block w-full rounded-xl border border-white/10 bg-[#151515] p-3 text-white"><option value="">Choose a time</option>{RENTAL_TIME_SLOTS.map(time=><option key={time} value={time}>{time}</option>)}</select></label></div>}
          {mode === "reschedule" && endDate && <label className="mt-3 flex items-start gap-2 text-xs text-white/60"><input type="checkbox" required checked={keepAgreedPrice} onChange={e => setKeepAgreedPrice(e.target.checked)} className="mt-0.5" />Keep the agreed rental charge for these dates. I approve any extra days as complimentary; any eligible refund is handled separately.</label>}
      {mode === "refund" && !refundReviewOpen && !matchingItemCredit && (
            <>
            {selectedRefundLine && <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2 rounded-xl border border-white/10 bg-black/15 px-3 py-2.5 text-xs" data-testid="refund-item-balance"><span className="min-w-0 text-white/60">Available for {selectedRefundLine.line.qty}× {rentalTitle(selectedRefundLine.line.title)}</span><strong className="text-emerald-100">{formatGbp(selectedRefundLine.maxPence / 100)}</strong></div>}
            <label className="mt-3 block text-xs text-white/55">What are you refunding?
              <select data-testid="refund-item-choice" value={refundLineIndex} disabled={busy || !!processing || !!itemCreditRequest.current} onChange={event=>{const value=event.target.value;const item=value===""?undefined:refundItemOptions[Number(value)];setRefundItemSelection(item?{index:value,identity:item.identity}:null);setError("");setRefundSettlement("card");setItemCreditAmount("");setRefundReviewOpen(false);setRefundReviewKey(null);request.current=null;setAmount(value===""?"":((refundItemOptions[Number(value)]?.maxPence??0)/100).toFixed(2));}} className="mt-1 w-full rounded-xl border border-white/10 bg-[#151515] p-3 text-white">
                {refundItemSourceChanged && <option value="changed" disabled>Select the refund scope again</option>}
                <option value="">Rental payment (all items)</option>
                {refundItemOptions.map(({line,index,selectable,sourceUncertain})=><option key={`${line.listingId}-${index}`} value={index} disabled={!selectable}>{line.qty}× {rentalTitle(line.title)}{selectable?"":sourceUncertain?" · payment needs review":hasUnitemizedConfirmedRefund?" · refund needs review":" · no card payment"}</option>)}
              </select>
            </label>
            <p role="status" className={refundItemSourceChanged ? "mt-2 text-xs text-amber-100" : "sr-only"}>{refundItemSourceChanged ? refundItemSourceMessage : ""}</p>
            {selectedRefundLine?.creditEligible&&creditAccountId&&<>
              <label className="mt-3 block text-xs text-white/55">Settle item with
                <select data-testid="refund-item-settlement" value={refundSettlement} disabled={busy||!!processing||!!itemCreditRequest.current||!itemCreditGrantState} onChange={event=>{const choice=event.target.value as "card"|"credit"|"split";setRefundSettlement(choice);setRefundReviewOpen(false);setRefundReviewKey(null);if(choice==="credit")setItemCreditAmount((selectedRefundLine.maxPence/100).toFixed(2));else setItemCreditAmount("");if(choice==="card")setAmount((selectedRefundLine.maxPence/100).toFixed(2));if(choice==="split")setAmount("");}} className="mt-1 w-full rounded-xl border border-white/10 bg-[#151515] p-3 text-white">
                  <option value="card">Refund to card</option><option value="credit">Issue account credit</option><option value="split">Split card refund + credit</option>
                </select>
              </label>
              {refundSettlement!=="card"&&<p data-testid="refund-item-credit-help" className="mt-2 break-words text-[11px] leading-4 text-sky-100/70">Card refund + credit share the available item balance. Account credit is immediate, not cash; Stripe may require approval for card refunds.</p>}
            </>}
            {selectedRefundLine&&!creditAccountId&&<p role="status" className="mt-2 text-[11px] leading-4 text-amber-100/80">Account credit needs a renter account. This item’s card refund remains available.</p>}
            {selectedRefundLine&&!selectedRefundLine.creditEligible&&creditAccountId&&<p role="status" className="mt-2 text-[11px] leading-4 text-amber-100/80">This item does not have one verified card payment source for account credit. Review the payment history before offering credit.</p>}
            {hasUnitemizedConfirmedRefund && <p role="status" className="mt-2 rounded-lg border border-amber-200/15 bg-amber-100/[.04] p-2 text-[11px] leading-4 text-amber-100/80">An earlier refund has no item record. Review the refund history before targeting an individual item; the overall refund option remains available.</p>}
            {itemRefundHistoryBlocked && <p role="status" className="mt-2 rounded-lg border border-amber-200/15 bg-amber-100/[.04] p-2 text-[11px] leading-4 text-amber-100/80">Earlier credit has no complete item record. Use the rental payment option or review the credit history first.</p>}
            {refundItemOptions.some(item=>item.sourceUncertain) && <p role="status" className="mt-2 rounded-lg border border-amber-200/15 bg-amber-100/[.04] p-2 text-[11px] leading-4 text-amber-100/80">Some item payment sources need review. You can use a rental-total refund.</p>}
            {selectedRefundLine && <p data-testid="refund-selected-item" className="mt-2 break-words text-[11px] leading-4 text-sky-100/70">Selected: {selectedRefundLine.line.qty}× {rentalTitle(selectedRefundLine.line.title)}</p>}
            {(!selectedRefundLine||refundSettlement!=="credit")&&<label className="mt-3 block text-xs text-white/55">
              {selectedRefundLine?"Card refund (£)":"Amount (£)"}
              <input
                type="number"
                min="0.01"
                max={selectedRefundLine?Math.max(0,selectedRefundLine.maxPence-(refundSettlement==="split"?Math.max(0,Math.round(Number(itemCreditAmount)*100)||0):0))/100:undefined}
                required={!!selectedRefundLine}
                step="0.01"
                placeholder={selectedRefundLine ? `Up to ${formatGbp(Math.max(0,selectedRefundLine.maxPence-(refundSettlement==="split"?Math.max(0,Math.round(Number(itemCreditAmount)*100)||0):0))/100)}` : "Blank = full amount"}
                value={amount}
                disabled={!!itemCreditRequest.current}
                onChange={(e) => {
                  setAmount(e.target.value);
                  setRefundReviewOpen(false);
                  setRefundReviewKey(null);
                  request.current = null;
                }}
                className="mt-1 w-full rounded-xl bg-[#151515] p-3 text-white"
              />
            </label>}
            {selectedRefundLine&&refundSettlement!=="card"&&<label className="mt-3 block text-xs text-white/55">
              Account credit (£)
              <input data-testid="refund-item-credit-amount" type="number" min="0.01" max={Math.max(0,selectedRefundLine.maxPence-(refundSettlement==="split"?Math.max(0,Math.round(Number(amount)*100)||0):0))/100} required step="0.01" value={itemCreditAmount} disabled={busy||!!processing||!!itemCreditRequest.current||!itemCreditGrantState} onChange={event=>{setItemCreditAmount(event.target.value);setRefundReviewOpen(false);setRefundReviewKey(null);}} className="mt-1 w-full rounded-xl bg-[#151515] p-3 text-white" />
            </label>}
            </>
          )}
          {staleCancellationDraft && <div role="status" className="mt-3 rounded-xl border border-amber-100/20 p-3 text-xs text-amber-100">
            <p>The rental changed. Review cancellation again before starting it.</p>
            <button type="button" className="mt-2 min-h-11 rounded-lg border border-amber-100/20 px-3" onClick={() => {
              setUnconfirmedCancelDraft(false);
              setCancelDraftStatusCheck(false);
              setMode(null);
            }}>Close cancellation draft</button>
          </div>}
          {mode === "cancel" && unconfirmedCancelDraft && !staleCancellationDraft && <div role="status" className="mt-3 rounded-xl border border-amber-100/20 p-3 text-xs text-amber-100">
            <p>{cancellationDraftCheckRequired ? "Check the status before trying this cancellation again." : "You can retry the same cancellation details."}</p>
            {cancellationDraftCheckRequired && <button type="button" data-testid="admin-cancellation-draft-refresh" disabled={cancelDraftStatusCheck && cancellation === undefined && !cancellationStatusUnavailable} className="mt-2 min-h-11 rounded-lg border border-amber-200/30 px-3" onClick={()=>{
              setCancelDraftStatusCheck(true);
              setCancellationReadAttempt(attempt=>attempt+1);
            }}>Refresh cancellation status</button>}
          </div>}
          {mode==="cancel"&&b.status==="confirmed"&&<div className="mt-3 grid gap-3 rounded-xl border border-rose-200/15 bg-rose-300/[.04] p-3" data-testid="admin-cancellation-settlement">
            <label className="block text-xs text-white/65">Cancellation outcome
              <select data-testid="admin-cancellation-choice" disabled={busy || unconfirmedCancelDraft} value={adminCancelChoice} onChange={event=>{setAdminCancelChoice(event.target.value as "refund"|"credit"|"split"|"no_refund");adminCancelRequest.current=null;setAdminCancelRefund("");setAdminCancelCredit("");}} className="mt-1 w-full rounded-xl border border-white/10 bg-[#151515] p-3 text-white">
                <option value="refund">Card refund</option><option value="credit">Account credit</option><option value="split">Split refund and credit</option><option value="no_refund">No refund or credit</option>
              </select>
            </label>
            {(adminCancelChoice==="refund"||adminCancelChoice==="split")&&<label className="block text-xs text-white/65">Rental payment to refund (£)
              <input data-testid="admin-cancellation-refund-amount" readOnly={busy || unconfirmedCancelDraft} inputMode="decimal" type="number" min="0.01" step="0.01" required={adminCancelChoice==="split"} value={adminCancelRefund} placeholder={adminCancelChoice==="split"?"Required for split":"Blank = all eligible rental value"} onChange={event=>{setAdminCancelRefund(event.target.value);adminCancelRequest.current=null;}} className="mt-1 w-full rounded-xl border border-white/10 bg-[#151515] p-3 text-white"/>
            </label>}
            {(adminCancelChoice==="credit"||adminCancelChoice==="split")&&<label className="block text-xs text-white/65">New account credit (£)
              <input data-testid="admin-cancellation-credit-amount" readOnly={busy || unconfirmedCancelDraft} inputMode="decimal" type="number" min="0.01" step="0.01" required={adminCancelChoice==="split"} value={adminCancelCredit} placeholder={adminCancelChoice==="split"?"Required for split":"Blank = all remaining eligible value"} onChange={event=>{setAdminCancelCredit(event.target.value);adminCancelRequest.current=null;}} className="mt-1 w-full rounded-xl border border-white/10 bg-[#151515] p-3 text-white"/>
            </label>}
            {adminCancelChoice==="split"&&<p role="note" data-testid="admin-cancellation-split-help" className="text-[11px] leading-4 text-white/55">Enter both amounts. Their combined total must fit the eligible balance.</p>}
            <p className="text-[11px] leading-4 text-white/50">{adminCancelChoice==="no_refund"?"No rental refund or new credit will be issued. Captured refundable security and credit used on this rental are settled separately. Cancelling releases the rental’s stock.":"Captured refundable security always returns to the card. Credit used on this rental is restored automatically. This cancels the rental and releases its stock; a card refund may still need Stripe approval."}</p>
          </div>}
          {!enquiryOpen && (mode !== "refund" || !refundReviewOpen && !matchingItemCredit) && <label className="mt-3 block text-xs text-white/55">
            {mode==="cancel"?"Reason (required; shown to renter)":mode==="refund"?"Reason (sent to renter)":"Reason · shared with the customer"}
            <textarea
              data-testid="rental-operation-reason"
              aria-label={mode === "cancel" ? "Cancellation note" : "Reason shared with renter"}
              required
              minLength={5}
              maxLength={400}
              value={reason}
              readOnly={mode === "cancel" && (busy || unconfirmedCancelDraft)}
              onChange={(e) => {setReason(e.target.value);setRefundReviewOpen(false);setRefundReviewKey(null);if(mode === "pickup-time" || mode === "return-time") request.current=null;}}
              className="mt-1 w-full rounded-xl bg-[#151515] p-3 text-sm text-white"
            />
          </label>}
          {mode === "refund" && matchingItemCredit && <div role="status" className="mt-3 rounded-xl border border-emerald-200/20 bg-emerald-200/[.05] p-3 text-xs text-emerald-50">
            <p>{formatGbp(matchingItemCredit.amount)} account credit is recorded.</p>
            <button type="button" className="mt-3 min-h-11 rounded-xl border border-white/15 px-3 text-white/85" onClick={reviewAfterItemCredit}>{refundSettlement === "credit" ? "Done" : "Review remaining card refund"}</button>
          </div>}
          {mode === "refund" && !matchingItemCredit && refundReviewOpen && refundReviewIsCurrent && refundReviewDetails && <AdminRentalRefundReview
            review={refundReviewDetails}
            busy={busy}
            onEdit={() => { setRefundReviewOpen(false); setRefundReviewKey(null); setError(""); }}
          />}
          {mode === "refund" && !matchingItemCredit && refundReviewOpen && !refundReviewIsCurrent && <div role="alert" data-testid="stale-rental-refund-review" className="mt-3 rounded-xl border border-amber-200/20 bg-amber-100/[.05] p-3 text-xs text-amber-100">
            <p>{refundReviewProblem || "The rental or payment history changed. Review the current amounts before continuing."}</p>
            <button type="button" className="mt-3 min-h-11 rounded-xl border border-white/15 px-3 text-white/80" onClick={() => { setRefundReviewOpen(false); setRefundReviewKey(null); }}>Edit details</button>
          </div>}
          {!(mode === "refund" && (refundReviewOpen || matchingItemCredit)) && <button
            data-testid="rental-change-submit"
            disabled={busy || staleCancellationDraft || mode === "cancel" && cancellationDraftCheckRequired || (refundBlocksSettlement && mode !== "add") || (mode === "refund" && refundItemSourceChanged) || (mode === "reschedule" && (!rescheduleSnapshot || !blockingRequestStateReady || blockingRequests.any || hasActiveRentalChange)) || (mode === "add" && (enquiryOpen ? !enquiryPreview?.ok || !enquiryArgs || hasActiveRentalChange : !listingId)) || ((mode === "pickup-time" || mode === "return-time") && !handoverLines.length)}
            className={`mt-3 min-h-[44px] max-w-full rounded-xl px-4 py-2 text-xs font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:opacity-45 ${mode === "cancel" ? "bg-rose-600" : "bg-accent-500"}`}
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
                    : selectedRefundLine && refundSettlement === "credit"
                      ? "Review adjustment"
                      : selectedRefundLine && refundSettlement === "split"
                        ? "Review adjustment"
                        : mode === "refund" ? "Review adjustment" : "Submit refund to Stripe"}
          </button>
          }
        </form>
      )}
      {error && !matchingItemCredit && (
        <p role="alert" className="mt-3 text-xs text-rose-300">
          {error}
        </p>
      )}
      {result && (
        <div role="status" className={`mt-3 flex flex-wrap items-center gap-3 text-xs ${/needs (?:review|checking|attention)|not (?:yet )?confirmed|not complete|awaits Stripe approval|processing|Review Stripe/i.test(result) ? "text-amber-100" : "text-emerald-300"}`}>
          <span>{result}</span>
          {refundApproval && processing?.requestId !== refundApproval.requestId && <RefundApprovalLinks urls={[refundApproval.url]} />}
        </div>
      )}
      {showSavedCardTools && <SavedCardCharges token={token} bookingId={bookingId} admin />}
    </div>
  );
}
