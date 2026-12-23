"use client";
import { validAdminGafferAdditionDraft, type AdminGafferAdditionDraft } from "../../../shared/adminGafferAdditionDraft";
import { GafferProfileEditDraft } from "./GafferProfileEditDraft";
import { validAdminGafferProfileDraft, type AdminGafferProfileDraft } from "../../../shared/adminGafferProfileDraft";
import { GafferDiditReviewCard, validGafferDiditReviewDraft, type GafferDiditReviewDraft } from "./GafferDiditReviewDraft";

import { useEffect, useRef, useState } from "react";
import { useAction, useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import { accountControls, type AccountControl } from "./accountControlSearch";
import { AuthenticatedBookingDownload } from "@/components/account/AuthenticatedBookingDownload";
import { useAdminDocumentIdentity } from "./AdminDocumentIdentity";
import { SmartImage } from "@/components/SmartImage";
import { withActionDeadline } from "@/lib/withActionDeadline";
import { sendDirectChat } from "@/lib/chatSendRecovery";
import { createClientRequestId } from "@/lib/clientRequestId";
import { postcodeFromAddress } from "../../../shared/deliveryPostcode";
import { handoverTimeChangeMessage } from "../../../shared/handoverReceipts";
import { stripeApprovalLink } from "../../../shared/stripeApprovalLink";
import { formatGbp } from "@/lib/pricing";
import { withRefundAttemptLock } from "@/lib/refundAttemptMarker";
import { validAdminGafferLateOfferDraft, type AdminGafferLateOfferDraft } from "../../../shared/adminGafferLateOfferDraft";
import { validAdminGafferRemovalDraft, type AdminGafferRemovalDraft } from "../../../shared/adminGafferRemovalDraft";
import { validAdminGafferCancellationDraft, type AdminGafferCancellationDraft } from "../../../shared/adminGafferCancellationDraft";
import { validAdminGafferReturnDraft, type AdminGafferReturnDraft } from "../../../shared/adminGafferReturnDraft";
import { validAdminGafferRefundDraft, type AdminGafferRefundDraft } from "../../../shared/adminGafferRefundDraft";
import type { Id } from "@cvx/_generated/dataModel";

type AccessDraft = {
  membership: "automatic" | "standard" | "plus" | "pro" | "studio";
  encore: "automatic" | 1 | 2 | 3;
  expectedMembership: "automatic" | "standard" | "plus" | "pro" | "studio";
  expectedEncore: "automatic" | 1 | 2 | 3;
  expectedRevision: number;
  reason: string;
};

function validAccessDraft(value: any): value is AccessDraft {
  const tiers = ["automatic", "standard", "plus", "pro", "studio"];
  const encore = ["automatic", 1, 2, 3];
  return !!value && tiers.includes(value.membership) && tiers.includes(value.expectedMembership)
    && encore.includes(value.encore) && encore.includes(value.expectedEncore) && value.encore === value.expectedEncore
    && Number.isSafeInteger(value.expectedRevision) && value.expectedRevision >= 0
    && typeof value.reason === "string" && value.reason.trim().length > 0 && value.reason.length <= 500;
}

type RestrictionDraft = {
  blocked: boolean;
  restrictionClass: "access_only" | "identity_safety_blacklist";
  reason: string;
  accountLabel: string;
  expected: { blockedAt: number | null; restrictionClass: "access_only" | "identity_safety_blacklist" | null; noticeId: string | null; reason: string; revision: number };
};

type AdminGafferRentalItems = {
  items: { title: string; qty: number | null; start: number | null; end: number | null; pickupTime: string | null; returnTime: string | null; imageSources: string[] }[];
  totalLines: number;
  incomplete: boolean;
};
const confirmActionStyle = "inline-flex min-h-11 max-w-full items-center justify-center rounded-xl border border-[#f1cca1]/35 bg-gradient-to-br from-[#efd0aa] to-[#bc8853] px-3.5 py-2 text-center text-xs font-semibold text-[#24180d] transition hover:brightness-110 disabled:opacity-50";
const dismissActionStyle = "inline-flex min-h-11 max-w-full items-center justify-center rounded-xl border border-white/15 bg-white/[.04] px-3 py-2 text-xs text-white/85 transition hover:bg-white/[.08] disabled:opacity-50";
const GAFFER_ANSWER_TIMEOUT = "Gaffer answer timed out";

function validRestrictionDraft(value: any): value is RestrictionDraft {
  if (!value || typeof value.blocked !== "boolean" || !["access_only", "identity_safety_blacklist"].includes(value.restrictionClass)
    || typeof value.reason !== "string" || value.reason.length < 5 || value.reason.length > 500
    || typeof value.accountLabel !== "string" || !value.accountLabel.length || value.accountLabel.length > 120) return false;
  const e = value.expected;
  return !!e && (e.blockedAt === null || (Number.isSafeInteger(e.blockedAt) && e.blockedAt > 0))
    && (e.restrictionClass === null || ["access_only", "identity_safety_blacklist"].includes(e.restrictionClass))
    && (e.noticeId === null || (typeof e.noticeId === "string" && e.noticeId.length > 0 && e.noticeId.length <= 128))
    && typeof e.reason === "string" && e.reason.length <= 500 && Number.isSafeInteger(e.revision) && e.revision >= 0;
}

function ProposalGlyph({ kind }: { kind: "credit" | "encore" | "note" | "star" }) {
  const paths = {
    credit: <><rect x="3.5" y="6" width="17" height="12" rx="2.5"/><path d="M3.5 10h17M7 14.5h3m5 0h3m-1.5-1.5v3"/></>,
    encore: <><path d="m3 16 3 3h12l3-3-3-8-4 3-2-6-2 6-4-3-3 8Z"/><path d="M7.5 16h9"/></>,
    note: <><rect x="5" y="3.5" width="14" height="17" rx="2.5"/><path d="M8.5 8h7m-7 4h7m-7 4H12"/></>,
    star: <path d="m12 4 2.45 4.95 5.47.8-3.96 3.85.94 5.45-4.9-2.57-4.9 2.57.94-5.45-3.96-3.85 5.47-.8L12 4Z"/>,
  };
  return <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-xl border border-amber-100/20 bg-amber-100/[.07] text-amber-100">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="size-5">{paths[kind]}</svg>
  </span>;
}

function encoreDisplay(level: "automatic" | 1 | 2 | 3) {
  return level === "automatic" ? "Automatic" : ["", "Encore I", "Encore II", "Encore III"][level];
}

function GafferRentalItems({ rentalItems }: { rentalItems: AdminGafferRentalItems }) {
  return (
    <section data-testid="admin-gaffer-rental-items-list" aria-label="Selected rental items" className="mt-2 grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
      {rentalItems.items.map((item, itemIndex) => (
        <article key={item.title + ":" + itemIndex} className="flex min-w-0 items-center gap-3 rounded-xl border border-white/10 bg-black/20 p-2">
          <SmartImage src={item.imageSources[0] || null} fallbackSources={item.imageSources.slice(1)} alt={item.title} className="h-14 w-16 shrink-0 rounded-lg" loading="lazy" />
          <div className="min-w-0">
            <p className="break-words text-sm font-medium text-neutral-100">{item.title}</p>
            <p className="mt-0.5 text-xs text-neutral-300">Qty {item.qty ?? "not recorded"} · {rentalItemDate(item.start)}–{rentalItemDate(item.end)}</p>
            {(item.pickupTime || item.returnTime) && <p className="text-xs text-neutral-400">{item.pickupTime ? "Pickup " + item.pickupTime : ""}{item.pickupTime && item.returnTime ? " · " : ""}{item.returnTime ? "Return " + item.returnTime : ""} London time</p>}
          </div>
        </article>
      ))}
      {rentalItems.incomplete && <p className="col-span-full text-xs text-neutral-400">Showing the first 12 listings. Open the rental record for the full list.</p>}
    </section>
  );
}

function rentalItemDate(value: number | null) {
  return typeof value === "number" && Number.isFinite(value)
    ? new Date(value).toLocaleDateString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric" })
    : "Date not recorded";
}

function proposalErrorDetail(error: unknown) {
  const raw = error && typeof error === "object"
    ? ("data" in error && typeof (error as any).data?.message === "string" ? (error as any).data.message : "message" in error && typeof (error as any).message === "string" ? (error as any).message : "")
    : "";
  return raw.replace(/[\r\n\t]+/g, " ").trim().slice(0, 300);
}

function proposalFailureMessage(action: string, error: unknown) {
  const detail = proposalErrorDetail(error);
  if (action === "reschedule" || action === "handover") {
    if (/unauthori[sz]ed|admin session|permission/i.test(detail)) return "Your admin session can’t make this change. Refresh the admin page and try again.";
    if (/changed|stale|snapshot|stock|reserv|inventory|availability|verification/i.test(detail)) return "The rental or availability changed since this check. Refresh the rental and ask Gaffer to check again.";
    if (/failed to fetch|network|timeout|timed out/i.test(detail)) return "The change result is uncertain. Check the rental schedule and chat before retrying.";
    return action === "reschedule"
      ? "Gaffer couldn’t confirm the date change. Check the rental dates and messages before retrying."
      : "Gaffer couldn’t confirm the time change. Check the rental schedule and messages before retrying.";
  }
  if (action === "deliveryQuote") {
    if (/address the renter gave you|full delivery address/i.test(detail)) return "Enter the full delivery address, including postcode.";
    if (/postcode/i.test(detail)) return "Enter one complete UK postcode in the delivery address.";
    if (/choose one delivery type/i.test(detail)) return "Choose one delivery type before sending the quote.";
    if (/approved delivery type|latest delivery request/i.test(detail)) return "Review the renter’s latest delivery request and select its approved delivery type.";
    if (/confirm the item handover times/i.test(detail)) return "Confirm the rental’s handover times before preparing the delivery quote.";
    if (/selected rental changed|no longer owns|conversation unavailable|not available/i.test(detail)) return "The selected rental changed. Refresh its delivery details and ask Gaffer to prepare a new quote.";
    if (/failed to fetch|network|timeout|timed out/i.test(detail)) return "We couldn’t confirm whether the quote was sent. Check this rental’s chat before retrying with the same details.";
    return "Gaffer couldn’t prepare the delivery quote. Check the rental and its delivery request before trying again.";
  }
  if (action === "credit") {
    if (/credits changed in another tab/i.test(detail)) return "The account balance changed. Open Account credit to review the latest balance before preparing a new grant.";
    return "Gaffer couldn’t confirm the credit. Check the account credit history before trying again.";
  }
  if (action === "note") return "Gaffer couldn’t confirm the note. Check the customer’s notes or retry the same draft.";
  return "Gaffer couldn’t update this customer. Check the relevant account control before trying again.";
}

export function AdminGaffer({ token, accountId, bookingId, onOpenControl, onOpenConversation, onSearchCustomer, inRentalInbox = false }: { token: string; accountId: string; bookingId: string; onOpenControl?: (control: AccountControl) => void; onOpenConversation?: (accountId: string, bookingId: string) => void; onSearchCustomer?: (email: string) => void; inRentalInbox?: boolean }) {
  return <ScopedAdminGaffer key={JSON.stringify([token, accountId, bookingId])} token={token} accountId={accountId} bookingId={bookingId} onOpenControl={onOpenControl} onOpenConversation={onOpenConversation} onSearchCustomer={onSearchCustomer} inRentalInbox={inRentalInbox} />;
}

function ScopedAdminGaffer({ token, accountId, bookingId, onOpenControl, onOpenConversation, onSearchCustomer, inRentalInbox = false }: { token: string; accountId: string; bookingId: string; onOpenControl?: (control: AccountControl) => void; onOpenConversation?: (accountId: string, bookingId: string) => void; onSearchCustomer?: (email: string) => void; inRentalInbox?: boolean }) {
  const ask = useAction((api as any).adminGaffer.answer);
  const reviewRenterRequest = useMutation((api as any).rentalRequests.review);
  const closeCase = useMutation((api as any).returnInspections.closeCase);
  const [caseCloseConfirmation, setCaseCloseConfirmation] = useState<number | null>(null);
  const addCaseUpdate = useMutation((api as any).returnInspections.addCaseUpdate);
  const [caseUpdateConfirmation, setCaseUpdateConfirmation] = useState<number | null>(null);
  const caseUpdateAttempts = useRef(new WeakMap<object, string>());
  const sendRentalEmail = useAction((api as any).emailInbox.sendRentalOwnerEmail);
  const [emailConfirmation, setEmailConfirmation] = useState<number | null>(null);
  const emailAttempts = useRef(new WeakMap<object, string>());
  const beginChat = useMutation((api as any).rentalChat.beginSendAttempt);
  const sendChat = useMutation((api as any).rentalChat.sendOwner);
  const [chatConfirmation, setChatConfirmation] = useState<number | null>(null);
  const [renterDecisionConfirmation, setRenterDecisionConfirmation] = useState<number | null>(null);
  const [renterDecisionReason, setRenterDecisionReason] = useState("");
  const refreshVerification = useAction((api as any).adminGaffer.refreshVerification);
  const [verificationConfirmation, setVerificationConfirmation] = useState<number | null>(null);
  const sendInvoice = useAction(api.adminGafferInvoice.send);
  const retryDeliveryInvoice = useMutation(api.deliveryInvoice.retryReceiptEmail);
  const retryPaidConfirmation = useMutation(api.bookings.adminRetryPaidDiditConfirmation);
  const recheckInsuranceCapacity = useMutation(api.bookings.adminRecheckInsuranceCapacity);
  const retryFailedRefund = useAction(api.checkout.retryRentalRefund);
  const sendReviewInvitation = useMutation((api as any).reviewInvitations.sendFromGaffer);
  const openInternalCase = useMutation((api as any).returnInspections.openCase);
  const setBlocked = useMutation((api as any).accountAdmin.setBlocked);
  const setRentalAccess = useMutation((api as any).accountAdmin.setRentalAccess);
  const [accessConfirmation, setAccessConfirmation] = useState<number | null>(null);
  const [restrictionConfirmation, setRestrictionConfirmation] = useState<number | null>(null);
  const caseRequests = useRef(new WeakMap<object, string>());
  const [caseConfirmation, setCaseConfirmation] = useState<number | null>(null);
  const [reviewConfirmation, setReviewConfirmation] = useState<number | null>(null);
  const setStarred = useMutation((api as any).accountAdmin.setStarredFromRental);
  const addNote = useMutation((api as any).accountAdmin.addNote);
  const setEncoreLevel = useMutation((api as any).accountAdmin.setEncoreLevel);
  const grantCredit = useMutation((api as any).accountCredits.grantAdmin);
  const reschedule = useMutation((api as any).rentalOperations.reschedule);
  const changeHandoverTimes = useMutation((api as any).rentalOperations.changeHandoverTimes);
  const createDeliveryQuote = useAction((api as any).rentalDelivery.createQuote);
  const proposeExtraPayment = useMutation((api as any).rentalPriceState.propose);
  const withdrawPrice = useAction((api as any).rentalPricePayments.withdraw);
  const withdrawEquipment = useAction((api as any).rentalSwapPayments.withdraw);
  const declineExtension = useMutation((api as any).rentalExtensions.declineFromGaffer);
  const [question, setQuestion] = useState("");
  const fetchDocumentIdentity = useAdminDocumentIdentity();
  const [turns, setTurns] = useState<{ question: string; answer: string; controlIds: string[]; profileEdit?: AdminGafferProfileDraft; diditReviewDraft?: GafferDiditReviewDraft; additionDraft?: AdminGafferAdditionDraft; customerSearchEmail?: string; conversationTarget?: { accountId: string; bookingId: string }; pendingVerifications?: { accountId: string; bookingId: string; status: string }[]; invoiceReady?: true; returnStatementReady?: true; extensionReviewTarget?: string; extensionDecline?: { requestId: string; reviewTarget: string }; priceAdjustmentInvoices?: { adjustmentId: string; number: string }[]; failedRefundRetry?: { refundId: string; amountPence: number; updatedAt: number }; paidConfirmationRetry?: { retryAt: number }; insuranceCapacityRetry?: { paidAt: number }; deliveryEmailRetry?: { receiptId: string; reviewAt: number; generation: number; number: string }; deliveryInvoices?: { receiptId: string; deliveryLegs: "one_way" | "round_trip" | "collection_only"; issuedAt: number }[]; refundApprovalLinks?: string[]; rentalItems?: AdminGafferRentalItems; refundDraft?: AdminGafferRefundDraft; returnDraft?: AdminGafferReturnDraft; cancellationDraft?: AdminGafferCancellationDraft; removalDraft?: AdminGafferRemovalDraft; lateOfferDraft?: AdminGafferLateOfferDraft; reviewInvitationReady?: true; renterDecision?: { requestId: string; snapshot: string; kind: string; detail: string; decision: "approved" | "declined" }; caseClose?: { caseId: string; title: string; resolution: string; version: number; updateCount: number }; caseUpdate?: { caseId: string; title: string; details: string }; chatDraft?: string; emailDraft?: { text: string; email: string }; verificationRefreshReady?: true; accessDraft?: AccessDraft; restrictionDraft?: RestrictionDraft; reverificationDraft?: { revision: number; reason: string }; caseDraft?: { itemKey: string; itemTitle: string; caseType: "damage" | "loss" | "theft" | "insurance_follow_up"; details: string } }[]>([]);
  const conversationRef = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  useEffect(() => {
    const conversation = conversationRef.current;
    if (conversation && followLatest.current) conversation.scrollTop = conversation.scrollHeight;
  }, [turns]);
  const [refundRetryConfirmation, setRefundRetryConfirmation] = useState<number | null>(null);
  const refundRetryRequests = useRef(new WeakMap<object, string>());
  const [paidRetryConfirmation, setPaidRetryConfirmation] = useState<number | null>(null);
  const [reverificationConfirmation, setReverificationConfirmation] = useState<number | null>(null);
  const requireReverification = useMutation((api as any).bookings.adminRequireReverification);
  const [insuranceRetryConfirmation, setInsuranceRetryConfirmation] = useState<number | null>(null);
  const [deliveryRetryConfirmation, setDeliveryRetryConfirmation] = useState<number | null>(null);
  const [invoiceSend, setInvoiceSend] = useState<{ email: string; number: string; requestId: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const operationInFlight = useRef(false);
  const [error, setError] = useState("");
  const [proposal, setProposal] = useState<"star" | "unstar" | "note" | "encore" | "credit" | "reschedule" | "handover" | "deliveryQuote" | null>(null);
  const [extraPayment, setExtraPayment] = useState<{ current: number; newTotal: number; delta: number; snapshot: string; requestId: string; note: string; submitted: boolean } | null>(null);
  const [priceWithdrawal, setPriceWithdrawal] = useState<{ proposalId: string; delta: number } | null>(null);
  const [equipmentWithdrawal, setEquipmentWithdrawal] = useState<{ swapId: string; delta: number } | null>(null);
  const [extensionDecline, setExtensionDecline] = useState<{ requestId: string; reviewTarget: string } | null>(null);
  const [extensionDeclineReason, setExtensionDeclineReason] = useState("");
  const [credit, setCredit] = useState<{ amount: number; reason: string; expectedRevision: number; accountLabel: string; balancePence: number | null; requestId: string } | null>(null);
  const [encore, setEncore] = useState<{ level: "automatic" | 1 | 2 | 3; expectedLevel: "automatic" | 1 | 2 | 3; expectedRevision: number; requestId: string; reason: string } | null>(null);
  const [note, setNote] = useState("");
  const [dateChange, setDateChange] = useState<{ start: number; end: number; expectedSnapshot: string; reason: string } | null>(null);
  const [dateChangeSubmitted, setDateChangeSubmitted] = useState(false);
  const [handoverChange, setHandoverChange] = useState<{ kind: "pickup" | "return"; time: string; lineIndexes: number[]; expectedSnapshot: string; reason: string; requestId: string } | null>(null);
  const [submittedHandoverId, setSubmittedHandoverId] = useState<string | null>(null);
  const handoverSubmitted = !!handoverChange && submittedHandoverId === handoverChange.requestId;
  const [deliveryQuote, setDeliveryQuote] = useState<{ legs: "one_way" | "round_trip" | "collection_only" | null; address: string; expectedSourceAddress: string; expectedFingerprint: string; requestId: string } | null>(null);
  const [submittedDeliveryId, setSubmittedDeliveryId] = useState<string | null>(null);
  const deliverySubmitted = !!deliveryQuote && submittedDeliveryId === deliveryQuote.requestId;
  const noteRequestId = useRef<string | null>(null);
  const starRequest = useRef<{ revision: number; requestId: string } | null>(null);
  const scope = `${token}:${accountId}:${bookingId}`;
  const currentScope = useRef(scope);
  currentScope.current = scope;
  useEffect(() => { setQuestion(""); setTurns([]); setError(""); setBusy(false); setProposal(null); setDateChange(null); setHandoverChange(null); setDeliveryQuote(null); setExtraPayment(null); setPriceWithdrawal(null); setEquipmentWithdrawal(null); setExtensionDecline(null); setExtensionDeclineReason(""); setInvoiceSend(null); setDeliveryRetryConfirmation(null); setPaidRetryConfirmation(null); setReverificationConfirmation(null); setInsuranceRetryConfirmation(null); setRefundRetryConfirmation(null); refundRetryRequests.current = new WeakMap<object, string>(); setReviewConfirmation(null); setRenterDecisionConfirmation(null); setRenterDecisionReason(""); setChatConfirmation(null); setEmailConfirmation(null); setCaseUpdateConfirmation(null); setCaseCloseConfirmation(null); caseUpdateAttempts.current = new WeakMap<object, string>(); emailAttempts.current = new WeakMap<object, string>(); setVerificationConfirmation(null); setCaseConfirmation(null); setRestrictionConfirmation(null); setAccessConfirmation(null); caseRequests.current = new WeakMap<object, string>(); }, [scope]);

  async function confirmAccess(index: number) {
    const draft = turns[index]?.accessDraft;
    if (!draft || accessConfirmation !== index || operationInFlight.current) return;
    operationInFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await withActionDeadline(setRentalAccess({ token, accountId, level: draft.membership, encoreLevel: draft.encore,
        expectedLevel: draft.expectedMembership, expectedEncoreLevel: draft.expectedEncore,
        expectedRevision: draft.expectedRevision, reason: draft.reason }), "Membership change timed out");
      if (currentScope.current !== scope) return;
      setAccessConfirmation(null);
      setTurns(current => current.map((turn, position) => position === index
        ? { ...turn, accessDraft: undefined, answer: "Membership override updated. Assigned Encore remains unchanged." } : turn));
    } catch {
      if (currentScope.current === scope) {
        setAccessConfirmation(null);
        setError("Couldn’t confirm the membership change. Check Membership access before trying again.");
      }
    } finally {
      operationInFlight.current = false;
      if (currentScope.current === scope) setBusy(false);
    }
  }

  async function confirmRestriction(index: number) {
    const draft = turns[index]?.restrictionDraft;
    if (!draft || restrictionConfirmation !== index || operationInFlight.current) return;
    operationInFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await withActionDeadline(setBlocked({ token, accountId, blocked: draft.blocked, restrictionClass: draft.restrictionClass,
        reason: draft.reason, expected: draft.expected }), "Account restriction timed out");
      if (currentScope.current !== scope) return;
      setRestrictionConfirmation(null);
      setTurns(current => current.map((turn, position) => position === index
        ? { ...turn, restrictionDraft: undefined, answer: draft.blocked ? "Account restriction recorded. Check account activity for notice delivery." : "Account access restored." } : turn));
    } catch {
      if (currentScope.current === scope) {
        setRestrictionConfirmation(null);
        setError("Couldn’t confirm the account change. Check Restrict account before trying again.");
      }
    } finally {
      operationInFlight.current = false;
      if (currentScope.current === scope) setBusy(false);
    }
  }

  async function confirmReverification(index: number) {
    const draft = turns[index]?.reverificationDraft;
    if (!draft || reverificationConfirmation !== index || operationInFlight.current) return;
    operationInFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await withActionDeadline(requireReverification({ token, bookingId, expectedAccountId: accountId,
        expectedRevision: draft.revision, note: draft.reason }), "Verification request timed out");
      if (currentScope.current !== scope) return;
      setReverificationConfirmation(null);
      setTurns(current => current.map((turn, position) => position === index ? { ...turn, reverificationDraft: undefined,
        answer: "Fresh verification requested. The renter will receive the normal verification notification." } : turn));
    } catch {
      if (currentScope.current === scope) {
        setReverificationConfirmation(null);
        setError("Couldn’t confirm the request. Check Verification before retrying.");
      }
    } finally {
      operationInFlight.current = false;
      if (currentScope.current === scope) setBusy(false);
    }
  }

  async function confirmCaseDraft(index: number) {
    const draft = turns[index]?.caseDraft;
    if (!draft || caseConfirmation !== index || operationInFlight.current) return;
    operationInFlight.current = true;
    setBusy(true);
    setError("");
    const requestId = caseRequests.current.get(draft) ?? crypto.randomUUID();
    caseRequests.current.set(draft, requestId);
    try {
      await withActionDeadline(openInternalCase({ token, bookingId: bookingId as any, itemKey: draft.itemKey,
        caseType: draft.caseType, expectedItemTitle: draft.itemTitle, details: draft.details, requestId, confirmed: true }), "Case opening timed out");
      if (currentScope.current !== scope) return;
      setCaseConfirmation(null);
      caseRequests.current.delete(draft);
      setTurns(current => current.map((turn, position) => position === index
        ? { ...turn, caseDraft: undefined, answer: "Internal case opened. Review it in Return inspection & cases." } : turn));
    } catch (error: any) {
      if (currentScope.current === scope) {
        setCaseConfirmation(null);
        if (error?.data?.code === "CASE_MATCH_REVIEW") {
          setError("A matching case exists. Open Return inspection & cases to review it, or use the case form to explicitly open a separate case.");
          setTurns(current => current.map((turn, position) => position === index
            ? { ...turn, caseDraft: undefined, controlIds: ["case-history"] } : turn));
          caseRequests.current.delete(draft);
        } else setError("Couldn’t confirm the case. Check Return inspection & cases before retrying the same request.");
      }
    } finally {
      operationInFlight.current = false;
      if (currentScope.current === scope) setBusy(false);
    }
  }

  async function confirmCaseClose(index: number) {
    const draft = turns[index]?.caseClose;
    if (!draft || caseCloseConfirmation !== index || operationInFlight.current) return;
    operationInFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await withActionDeadline(closeCase({ token, bookingId, caseId: draft.caseId, resolution: draft.resolution,
        expectedVersion: draft.version, expectedUpdateCount: draft.updateCount, confirmed: true }), "Case closure timed out");
      if (currentScope.current !== scope) return;
      setCaseCloseConfirmation(null);
      setTurns(current => current.map((turn, position) => position === index ? { ...turn, caseClose: undefined, answer: "Private case closed." } : turn));
    } catch {
      if (currentScope.current === scope) {
        setCaseCloseConfirmation(null);
        setError("Couldn’t confirm closure. Review current case history before trying again.");
      }
    } finally {
      operationInFlight.current = false;
      if (currentScope.current === scope) setBusy(false);
    }
  }

  async function confirmCaseUpdate(index: number) {
    const draft = turns[index]?.caseUpdate;
    if (!draft || caseUpdateConfirmation !== index || operationInFlight.current) return;
    let requestId = caseUpdateAttempts.current.get(draft);
    if (!requestId) { requestId = createClientRequestId(); caseUpdateAttempts.current.set(draft, requestId); }
    operationInFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await withActionDeadline(addCaseUpdate({ token, bookingId, caseId: draft.caseId, details: draft.details, requestId, confirmed: true }), "Case update timed out");
      if (currentScope.current !== scope) return;
      setCaseUpdateConfirmation(null);
      caseUpdateAttempts.current.delete(draft);
      setTurns(current => current.map((turn, position) => position === index ? { ...turn, caseUpdate: undefined, answer: "Private case update saved." } : turn));
    } catch {
      if (currentScope.current === scope) {
        setCaseUpdateConfirmation(null);
        setError("Couldn’t confirm the update. Check case history before retrying.");
      }
    } finally {
      operationInFlight.current = false;
      if (currentScope.current === scope) setBusy(false);
    }
  }

  async function confirmEmail(index: number) {
    const draft = turns[index]?.emailDraft;
    if (!draft || emailConfirmation !== index || operationInFlight.current) return;
    let replyId = emailAttempts.current.get(draft);
    if (!replyId) { replyId = createClientRequestId(); emailAttempts.current.set(draft, replyId); }
    operationInFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await withActionDeadline(sendRentalEmail({ token, accountId, bookingId, expectedEmail: draft.email, replyId, text: draft.text }), "Email send timed out");
      if (currentScope.current !== scope) return;
      setEmailConfirmation(null);
      if (!result?.ok) {
        setError(result?.recipientChanged ? "The recipient changed. Prepare the email again." :
          "Email delivery was not confirmed. Check the email timeline before trying again.");
        return;
      }
      emailAttempts.current.delete(draft);
      setTurns(current => current.map((turn, position) => position === index ? { ...turn, emailDraft: undefined, answer: "Email accepted for sending. Check the email timeline for delivery status." } : turn));
    } catch {
      if (currentScope.current === scope) {
        setEmailConfirmation(null);
        setError("Couldn’t confirm the email. Check the email timeline before retrying.");
      }
    } finally {
      operationInFlight.current = false;
      if (currentScope.current === scope) setBusy(false);
    }
  }

  async function confirmChat(index: number) {
    const text = turns[index]?.chatDraft;
    if (!text || chatConfirmation !== index || operationInFlight.current) return;
    operationInFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await sendDirectChat(text,
        textDigest => beginChat({ token, accountId: accountId as Id<"accounts">, bookingId: bookingId as Id<"bookings">, admin: true, textDigest, proposedRequestId: createClientRequestId() }),
        async requestId => {
          const receipt = await sendChat({ token, accountId: accountId as Id<"accounts">, bookingId: bookingId as Id<"bookings">, text, requestId });
          if (receipt?.ok !== true) throw Error("Message not confirmed.");
        }, () => currentScope.current === scope);
      if (currentScope.current !== scope) return;
      setChatConfirmation(null);
      setTurns(current => current.map((turn, position) => position === index ? { ...turn, chatDraft: undefined,
        answer: result.state === "sent" ? "Message sent to the rental chat." : "Check the rental chat before sending this message again." } : turn));
    } catch {
      if (currentScope.current === scope) {
        setChatConfirmation(null);
        setError("Couldn’t confirm the message. Check the rental chat before retrying.");
      }
    } finally {
      operationInFlight.current = false;
      if (currentScope.current === scope) setBusy(false);
    }
  }

  async function confirmRenterDecision(index: number) {
    const draft = turns[index]?.renterDecision;
    const note = renterDecisionReason.trim();
    if (!draft || renterDecisionConfirmation !== index || note.length < 5 || note.length > 1000 || operationInFlight.current) return;
    operationInFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await withActionDeadline(reviewRenterRequest({ token, bookingId, id: draft.requestId, decision: draft.decision,
        note, expectedReviewSnapshot: draft.snapshot }), "Request decision timed out");
      if (currentScope.current !== scope) return;
      setRenterDecisionConfirmation(null);
      setRenterDecisionReason("");
      setTurns(current => current.map((turn, position) => position === index
        ? { ...turn, renterDecision: undefined, answer: `Request ${draft.decision}. The reason was recorded in the rental chat.` } : turn));
    } catch {
      if (currentScope.current === scope) {
        setRenterDecisionConfirmation(null);
        setError("Couldn’t confirm the decision. Check Customer requests before trying again.");
      }
    } finally {
      operationInFlight.current = false;
      if (currentScope.current === scope) setBusy(false);
    }
  }

  async function confirmVerificationRefresh(index: number) {
    if (verificationConfirmation !== index || operationInFlight.current) return;
    operationInFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await withActionDeadline(refreshVerification({ token, accountId, bookingId }), "Verification refresh timed out");
      if (currentScope.current !== scope) return;
      if (!result || typeof result.status !== "string") throw Error("No verification result.");
      setVerificationConfirmation(null);
      setTurns(current => current.map((turn, position) => position === index
        ? { ...turn, verificationRefreshReady: undefined, answer: `Didit check completed · ${result.status.replaceAll("_", " ")}. Check the rental for its current confirmation status.` } : turn));
    } catch (error) {
      if (currentScope.current === scope) {
        setVerificationConfirmation(null);
        setError("Couldn’t confirm the verification refresh. Check Verification before retrying.");
      }
    } finally {
      operationInFlight.current = false;
      if (currentScope.current === scope) setBusy(false);
    }
  }

  async function confirmReviewInvitation(index: number) {
    if (reviewConfirmation !== index || operationInFlight.current) return;
    operationInFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await withActionDeadline(sendReviewInvitation({ token, accountId: accountId as any, bookingId: bookingId as any }), "Review invitation timed out");
      if (currentScope.current !== scope) return;
      setReviewConfirmation(null);
      setTurns(current => current.map((turn, position) => position === index
        ? { ...turn, reviewInvitationReady: undefined, answer: result.state === "sent" ? "Review invitation recorded. Check the rental chat for delivery details." : "An invitation is already recorded or being checked. Check the rental chat before trying again." } : turn));
    } catch {
      if (currentScope.current === scope) {
        setReviewConfirmation(null);
        setError("Couldn’t confirm the invitation. Check the rental chat before trying again.");
      }
    } finally {
      operationInFlight.current = false;
      if (currentScope.current === scope) setBusy(false);
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (operationInFlight.current || !question.trim()) return;
    setReviewConfirmation(null);
    operationInFlight.current = true;
    setBusy(true);
    setError("");
    setInvoiceSend(null);
    const submittedQuestion = question.trim();
    try {
      const result = await withActionDeadline(
        ask({ token, accountId, bookingId, question: submittedQuestion, previousQuestions: turns.slice(-4).map(turn => turn.question.slice(0, 300)), previousAnswers: turns.slice(-4).map(turn => turn.answer.slice(0, 1600)) }),
        GAFFER_ANSWER_TIMEOUT,
      );
      if (currentScope.current === scope) {
        if (typeof result?.answer !== "string" || !result.answer.trim()) throw Error("Gaffer returned no answer.");
        const target = result.conversationTarget;
        const conversationTarget = target && typeof target.accountId === "string" && target.accountId.length > 0 && target.accountId.length <= 128
          && typeof target.bookingId === "string" && target.bookingId.length > 0 && target.bookingId.length <= 128
          ? { accountId: target.accountId, bookingId: target.bookingId } : undefined;
        const alreadyOpen = inRentalInbox && conversationTarget?.accountId === accountId && conversationTarget.bookingId === bookingId;
        const rentalItems = result.rentalItems && Array.isArray(result.rentalItems.items)
          ? result.rentalItems as AdminGafferRentalItems
          : undefined;
        const refundApprovalLinks = Array.isArray(result.refundApprovalLinks) ? [...new Set<string>(result.refundApprovalLinks.slice(0, 5).flatMap((value: unknown) => {
          if (typeof value !== "string") return [];
          const requestId = value.split(/[?#]/)[0].split("/").at(-1);
          const link = stripeApprovalLink(value, requestId);
          return link ? [link] : [];
        }))] : [];
        setTurns(current => [...current, {
          question: submittedQuestion,
          answer: result.answer,
          controlIds: Array.isArray(result.controlIds) ? [...new Set<string>(result.controlIds)] : [],
          ...(Array.isArray(result.pendingVerifications) ? { pendingVerifications: result.pendingVerifications.slice(0, 10).flatMap((item: any) => typeof item?.accountId === "string" && item.accountId.length > 0 && item.accountId.length <= 128 && typeof item.bookingId === "string" && item.bookingId.length > 0 && item.bookingId.length <= 128 && typeof item.status === "string" && item.status.length <= 80 ? [{ accountId: item.accountId, bookingId: item.bookingId, status: item.status }] : []) } : {}),
          ...(!alreadyOpen && typeof result.customerSearchEmail === "string" ? { customerSearchEmail: result.customerSearchEmail } : {}),
          ...(conversationTarget && !alreadyOpen ? { conversationTarget } : {}),
          ...(validAdminGafferProfileDraft(result.profileEdit) ? { profileEdit: result.profileEdit } : {}),
          ...(validGafferDiditReviewDraft(result.diditReviewDraft) ? { diditReviewDraft: result.diditReviewDraft } : {}),
          ...(validAdminGafferAdditionDraft(result.additionDraft) ? { additionDraft: result.additionDraft } : {}),
          ...(result.invoiceReady === true ? { invoiceReady: true as const } : {}),
          ...(result.returnStatementReady === true ? { returnStatementReady: true as const } : {}),
          ...(validAccessDraft(result.accessDraft) ? { accessDraft: result.accessDraft as AccessDraft } : {}),
          ...(validRestrictionDraft(result.restrictionDraft) ? { restrictionDraft: result.restrictionDraft as RestrictionDraft } : {}),
          ...(result.reverificationDraft && Number.isSafeInteger(result.reverificationDraft.revision) && result.reverificationDraft.revision >= 0 &&
            typeof result.reverificationDraft.reason === "string" && result.reverificationDraft.reason.length >= 10 && result.reverificationDraft.reason.length <= 300
            ? { reverificationDraft: result.reverificationDraft } : {}),
          ...(result.caseDraft && typeof result.caseDraft.itemKey === "string" && result.caseDraft.itemKey.length <= 160 &&
            typeof result.caseDraft.itemTitle === "string" && result.caseDraft.itemTitle.length <= 120 &&
            ["damage", "loss", "theft", "insurance_follow_up"].includes(result.caseDraft.caseType) &&
            typeof result.caseDraft.details === "string" && result.caseDraft.details.length >= 10 && result.caseDraft.details.length <= 2000
            ? { caseDraft: result.caseDraft } : {}),
          ...(result.caseClose && typeof result.caseClose.caseId === "string" && result.caseClose.caseId.length <= 128 &&
            typeof result.caseClose.title === "string" && result.caseClose.title.length <= 120 && typeof result.caseClose.resolution === "string" &&
            result.caseClose.resolution.length >= 10 && result.caseClose.resolution.length <= 2000 &&
            Number.isSafeInteger(result.caseClose.version) && result.caseClose.version >= 0 &&
            Number.isSafeInteger(result.caseClose.updateCount) && result.caseClose.updateCount >= 0 && result.caseClose.updateCount <= 100 ? { caseClose: result.caseClose } : {}),
          ...(result.caseUpdate && typeof result.caseUpdate.caseId === "string" && result.caseUpdate.caseId.length <= 128 &&
            typeof result.caseUpdate.title === "string" && result.caseUpdate.title.length <= 120 &&
            typeof result.caseUpdate.details === "string" && result.caseUpdate.details.length >= 10 && result.caseUpdate.details.length <= 2000 ? { caseUpdate: result.caseUpdate } : {}),
          ...(result.emailDraft && typeof result.emailDraft.text === "string" && result.emailDraft.text.trim().length > 0 && result.emailDraft.text.length <= 2000 &&
            typeof result.emailDraft.email === "string" && result.emailDraft.email.length <= 254 ? { emailDraft: result.emailDraft } : {}),
          ...(typeof result.chatDraft === "string" && result.chatDraft.trim().length > 0 && result.chatDraft.length <= 2000 ? { chatDraft: result.chatDraft } : {}),
          ...(result.renterDecision && typeof result.renterDecision.requestId === "string" && result.renterDecision.requestId.length > 0 && result.renterDecision.requestId.length <= 128 &&
            typeof result.renterDecision.snapshot === "string" && result.renterDecision.snapshot.length > 0 && result.renterDecision.snapshot.length <= 20000 &&
            typeof result.renterDecision.detail === "string" && result.renterDecision.detail.length <= 1000 &&
            ["approved", "declined"].includes(result.renterDecision.decision) &&
            ["dates", "cancel", "refund", "items", "delivery", "handover"].includes(result.renterDecision.kind)
            ? { renterDecision: result.renterDecision } : {}),
          ...(result.verificationRefreshReady === true ? { verificationRefreshReady: true as const } : {}),
          ...(result.reviewInvitationReady === true ? { reviewInvitationReady: true as const } : {}),
          ...(typeof result.extensionReviewTarget === "string" && /^[a-f0-9]{64}$/.test(result.extensionReviewTarget) ? { extensionReviewTarget: result.extensionReviewTarget } : {}),
          ...(typeof result.extensionDecline?.requestId === "string" && result.extensionDecline.requestId.length >= 8 &&
            result.extensionDecline.requestId.length <= 128 && /^[a-f0-9]{64}$/.test(result.extensionDecline.reviewTarget ?? "")
            ? { extensionDecline: result.extensionDecline } : {}),
          ...(Array.isArray(result.priceAdjustmentInvoices) ? { priceAdjustmentInvoices: result.priceAdjustmentInvoices } : {}),
          ...(result.failedRefundRetry && typeof result.failedRefundRetry.refundId === "string" &&
            Number.isSafeInteger(result.failedRefundRetry.amountPence) && result.failedRefundRetry.amountPence > 0 &&
            Number.isSafeInteger(result.failedRefundRetry.updatedAt) ? { failedRefundRetry: result.failedRefundRetry } : {}),
          ...(result.insuranceCapacityRetry && Number.isSafeInteger(result.insuranceCapacityRetry.paidAt) ? { insuranceCapacityRetry: result.insuranceCapacityRetry } : {}),
          ...(result.paidConfirmationRetry && Number.isSafeInteger(result.paidConfirmationRetry.retryAt) ? { paidConfirmationRetry: result.paidConfirmationRetry } : {}),
          ...(result.deliveryEmailRetry && typeof result.deliveryEmailRetry.receiptId === "string" &&
            Number.isSafeInteger(result.deliveryEmailRetry.reviewAt) && Number.isSafeInteger(result.deliveryEmailRetry.generation) &&
            typeof result.deliveryEmailRetry.number === "string" ? { deliveryEmailRetry: result.deliveryEmailRetry } : {}),
          ...(Array.isArray(result.deliveryInvoices) ? { deliveryInvoices: result.deliveryInvoices } : {}),
          ...(rentalItems ? { rentalItems } : {}),
          ...(validAdminGafferLateOfferDraft(result.lateOfferDraft) ? { lateOfferDraft: result.lateOfferDraft } : {}),
          ...(validAdminGafferRemovalDraft(result.removalDraft) ? { removalDraft: result.removalDraft } : {}),
          ...(validAdminGafferCancellationDraft(result.cancellationDraft) ? { cancellationDraft: result.cancellationDraft } : {}),
          ...(validAdminGafferReturnDraft(result.returnDraft) ? { returnDraft: result.returnDraft } : {}),
          ...(validAdminGafferRefundDraft(result.refundDraft) ? { refundDraft: result.refundDraft } : {}),
          ...(refundApprovalLinks.length ? { refundApprovalLinks } : {}),
        }].slice(-5));
        const invoice = result.invoiceSend;
        setInvoiceSend(invoice && typeof invoice.email === "string" && invoice.email.length <= 254 &&
          typeof invoice.number === "string" && /^DBC-[A-Z0-9]{8}$/.test(invoice.number)
          ? { email: invoice.email, number: invoice.number, requestId: crypto.randomUUID() } : null);
        const validLevel = (value: unknown): value is "automatic" | 1 | 2 | 3 => value === "automatic" || value === 1 || value === 2 || value === 3;
        const validEncore = result.proposedAction === "encore" && validLevel(result.encoreLevel) && validLevel(result.expectedEncoreLevel) && Number.isSafeInteger(result.expectedEncoreRevision) && result.expectedEncoreRevision >= 0 && typeof result.encoreReason === "string" && !!result.encoreReason.trim();
        setEncore(validEncore ? { level: result.encoreLevel, expectedLevel: result.expectedEncoreLevel, expectedRevision: result.expectedEncoreRevision, requestId: crypto.randomUUID(), reason: result.encoreReason } : null);
        const validStar = (result.proposedAction === "star" || result.proposedAction === "unstar") && Number.isSafeInteger(result.expectedStarRevision) && result.expectedStarRevision >= 0;
        const validCredit = result.proposedAction === "credit" && Number.isFinite(result.creditAmount) && result.creditAmount > 0 && Number.isSafeInteger(Math.round(result.creditAmount * 100)) && Number.isSafeInteger(result.expectedCreditRevision) && result.expectedCreditRevision >= 0 && typeof result.creditReason === "string" && !!result.creditReason.trim() && typeof result.creditAccountLabel === "string" && !!result.creditAccountLabel.trim();
        const validDateChange = result.proposedAction === "reschedule" && Number.isSafeInteger(result.rescheduleStart) && result.rescheduleStart % 86400000 === 0 && Number.isSafeInteger(result.rescheduleEnd) && result.rescheduleEnd >= result.rescheduleStart && result.rescheduleEnd % 86400000 === 0 && typeof result.expectedRescheduleSnapshot === "string" && result.expectedRescheduleSnapshot.length > 0 && result.expectedRescheduleSnapshot.length <= 16000;
        const validHandover = result.proposedAction === "handover" && (result.handoverKind === "pickup" || result.handoverKind === "return") && typeof result.handoverTime === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(result.handoverTime) && Array.isArray(result.handoverLineIndexes) && result.handoverLineIndexes.length > 0 && result.handoverLineIndexes.length <= 100 && result.handoverLineIndexes.every((index: unknown, position: number, indexes: number[]) => Number.isSafeInteger(index) && Number(index) >= 0 && Number(index) < 100 && (position === 0 || Number(index) > indexes[position - 1])) && typeof result.expectedHandoverSnapshot === "string" && result.expectedHandoverSnapshot.length > 0 && result.expectedHandoverSnapshot.length <= 16000;
        const validDeliveryQuote = result.proposedAction === "deliveryQuote" && (result.deliveryQuoteLegs === undefined || result.deliveryQuoteLegs === "one_way" || result.deliveryQuoteLegs === "round_trip" || result.deliveryQuoteLegs === "collection_only") && typeof result.deliveryQuoteAddress === "string" && result.deliveryQuoteAddress.length <= 300 && typeof result.deliveryQuoteExpectedSourceAddress === "string" && result.deliveryQuoteExpectedSourceAddress.length <= 300 && typeof result.deliveryQuoteExpectedFingerprint === "string" && result.deliveryQuoteExpectedFingerprint.length > 0 && result.deliveryQuoteExpectedFingerprint.length <= 16000;
        const draft = result.extraPaymentDraft;
        const validExtraPayment = draft && [draft.current, draft.newTotal, draft.delta].every(amount =>
          typeof amount === "number" && amount >= 0 && Number.isSafeInteger(Math.round(amount * 100)) && Math.round(amount * 100) / 100 === amount) &&
          draft.delta > 0 && Math.round(draft.newTotal * 100) - Math.round(draft.current * 100) === Math.round(draft.delta * 100) &&
          typeof draft.snapshot === "string" && /^[a-f0-9]{64}$/.test(draft.snapshot);
        setExtraPayment(validExtraPayment ? { ...draft, requestId: crypto.randomUUID(), note: "", submitted: false } : null);
        const withdrawal = result.priceWithdrawal;
        const decline = result.extensionDecline;
        setExtensionDecline(decline && typeof decline.requestId === "string" && decline.requestId.length >= 8 &&
          decline.requestId.length <= 128 && /^[a-f0-9]{64}$/.test(decline.reviewTarget ?? "") ? decline : null);
        setExtensionDeclineReason("");
        setPriceWithdrawal(withdrawal && typeof withdrawal.proposalId === "string" && withdrawal.proposalId.length >= 8 &&
          withdrawal.proposalId.length <= 128 && Number.isFinite(withdrawal.delta) && withdrawal.delta > 0 &&
          Number.isSafeInteger(Math.round(withdrawal.delta * 100)) ? withdrawal : null);
        const equipment = result.equipmentWithdrawal;
        setEquipmentWithdrawal(equipment && typeof equipment.swapId === "string" && equipment.swapId.length >= 8 &&
          equipment.swapId.length <= 128 && Number.isFinite(equipment.delta) ? equipment : null);
        setCredit(validCredit ? { amount: result.creditAmount, reason: result.creditReason, expectedRevision: result.expectedCreditRevision, accountLabel: result.creditAccountLabel,
          balancePence: Number.isSafeInteger(result.creditBalancePence) && result.creditBalancePence >= 0 ? result.creditBalancePence : null, requestId: crypto.randomUUID() } : null);
        starRequest.current = validStar ? { revision: result.expectedStarRevision, requestId: crypto.randomUUID() } : null;
        setDateChange(validDateChange ? { start: result.rescheduleStart, end: result.rescheduleEnd, expectedSnapshot: result.expectedRescheduleSnapshot, reason: "Admin approved date change from Gaffer" } : null);
        setDateChangeSubmitted(false);
        setHandoverChange(validHandover ? { kind: result.handoverKind, time: result.handoverTime, lineIndexes: result.handoverLineIndexes, expectedSnapshot: result.expectedHandoverSnapshot, reason: "Admin approved handover time change from Gaffer", requestId: crypto.randomUUID() } : null);
        setDeliveryQuote(validDeliveryQuote ? { legs: result.deliveryQuoteLegs ?? null, address: result.deliveryQuoteAddress, expectedSourceAddress: result.deliveryQuoteExpectedSourceAddress, expectedFingerprint: result.deliveryQuoteExpectedFingerprint, requestId: crypto.randomUUID() } : null);
        setProposal(validStar || (result.proposedAction === "note" && typeof result.noteText === "string" && result.noteText.trim()) || validEncore || validCredit || validDateChange || validHandover || validDeliveryQuote ? result.proposedAction : null);
        setNote(result.proposedAction === "note" && typeof result.noteText === "string" ? result.noteText : "");
        noteRequestId.current = null;
        setQuestion(current => current.trim() === submittedQuestion ? "" : current);
      }
    } catch (failure) {
      if (currentScope.current === scope) setError(failure instanceof Error && failure.message === GAFFER_ANSWER_TIMEOUT
        ? "Gaffer is taking longer than expected. Your question is still here. Try again."
        : "Gaffer couldn't check this rental. Please try again.");
    } finally {
      operationInFlight.current = false;
      if (currentScope.current === scope) setBusy(false);
    }
  }

  async function confirmRefundRetry(index: number) {
    const draft = turns[index]?.failedRefundRetry;
    if (!draft || refundRetryConfirmation !== index || operationInFlight.current) return;
    operationInFlight.current = true;
    setBusy(true);
    setError("");
    const requestId = refundRetryRequests.current.get(draft) ?? createClientRequestId();
    refundRetryRequests.current.set(draft, requestId);
    try {
      const result = await withRefundAttemptLock(bookingId, () => withActionDeadline(retryFailedRefund({
        token, refundId: draft.refundId as Id<"rental_refunds">, requestId, confirmed: true,
        expectedBookingId: bookingId as Id<"bookings">, expectedAccountId: accountId as Id<"accounts">,
        expectedUpdatedAt: draft.updatedAt,
      }), "Refund retry timed out"));
      if (currentScope.current !== scope) return;
      const outcome = result?.status === "succeeded" ? "Stripe confirms the refund." :
        result?.status === "awaiting_approval" ? "The refund awaits Stripe approval." :
        result?.status === "pending" ? "The refund is processing." : "Check the refund status in Payments before retrying.";
      setRefundRetryConfirmation(null);
      setTurns(current => current.map((turn, position) => position === index ? { ...turn, failedRefundRetry: undefined,
        answer: outcome } : turn));
    } catch {
      if (currentScope.current === scope) {
        setRefundRetryConfirmation(null);
        setError("The refund retry could not be confirmed. Check Stripe and Payments before continuing.");
      }
    } finally {
      operationInFlight.current = false;
      if (currentScope.current === scope) setBusy(false);
    }
  }

  async function confirmInsuranceRetry(index: number) {
    const draft = turns[index]?.insuranceCapacityRetry;
    if (!draft || insuranceRetryConfirmation !== index || operationInFlight.current) return;
    operationInFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await withActionDeadline(recheckInsuranceCapacity({ token, bookingId: bookingId as Id<"bookings">,
        expectedAccountId: accountId as Id<"accounts">, expectedPaidAt: draft.paidAt }), "Insurance recheck timed out");
      if (currentScope.current !== scope) return;
      setInsuranceRetryConfirmation(null);
      setTurns(current => current.map((turn, position) => position === index ? { ...turn, insuranceCapacityRetry: undefined,
        answer: result.status === "queued" ? "Insurance recheck queued. Normal booking checks will run again." :
          "The rental still needs attention or has changed. Check its current verification and exposure status." } : turn));
    } catch {
      if (currentScope.current === scope) {
        setInsuranceRetryConfirmation(null);
        setError("Couldn’t confirm the recheck. Check the rental status before trying again.");
      }
    } finally {
      operationInFlight.current = false;
      if (currentScope.current === scope) setBusy(false);
    }
  }

  async function confirmPaidRetry(index: number) {
    const draft = turns[index]?.paidConfirmationRetry;
    if (!draft || paidRetryConfirmation !== index || operationInFlight.current) return;
    operationInFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await withActionDeadline(retryPaidConfirmation({ token, bookingId: bookingId as Id<"bookings">,
        expectedAccountId: accountId as Id<"accounts">, expectedRetryAt: draft.retryAt }), "Confirmation retry timed out");
      if (currentScope.current !== scope) return;
      setPaidRetryConfirmation(null);
      setTurns(current => current.map((turn, position) => position === index ? { ...turn, paidConfirmationRetry: undefined,
        answer: result.status === "queued" ? "Confirmation retry queued. Normal checks are running." :
          result.status === "already_queued" ? "A confirmation retry is already queued." : "The rental changed and cannot use this retry. Check Verification." } : turn));
    } catch {
      if (currentScope.current === scope) {
        setPaidRetryConfirmation(null);
        setError("Couldn’t confirm the retry. Check the rental status before trying again.");
      }
    } finally {
      operationInFlight.current = false;
      if (currentScope.current === scope) setBusy(false);
    }
  }

  async function confirmDeliveryInvoiceRetry(index: number) {
    const draft = turns[index]?.deliveryEmailRetry;
    if (!draft || deliveryRetryConfirmation !== index || operationInFlight.current) return;
    operationInFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await withActionDeadline(retryDeliveryInvoice({ token, receiptId: draft.receiptId as Id<"rental_delivery_receipts">,
        expectedBookingId: bookingId as Id<"bookings">, expectedAccountId: accountId as Id<"accounts">,
        expectedReviewAt: draft.reviewAt, expectedGeneration: draft.generation }), "Delivery invoice retry timed out");
      if (currentScope.current !== scope) return;
      if (!result?.queued) throw Error("No queue receipt.");
      setDeliveryRetryConfirmation(null);
      setTurns(current => current.map((turn, position) => position === index
        ? { ...turn, deliveryEmailRetry: undefined, answer: "Delivery invoice email queued. Check its delivery status in Invoices." } : turn));
    } catch {
      if (currentScope.current === scope) {
        setDeliveryRetryConfirmation(null);
        setError("Couldn’t confirm the retry. Check the delivery invoice email status before trying again.");
      }
    } finally {
      operationInFlight.current = false;
      if (currentScope.current === scope) setBusy(false);
    }
  }

  async function confirmInvoiceSend() {
    if (!invoiceSend || operationInFlight.current) return;
    operationInFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await withActionDeadline(sendInvoice({ token, accountId: accountId as Id<"accounts">, bookingId: bookingId as Id<"bookings">,
        expectedEmail: invoiceSend.email, requestId: invoiceSend.requestId, confirmed: true }), "Invoice email timed out");
      if (currentScope.current !== scope) return;
      if (!result?.sent) {
        setError(result?.state === "uncertain" || result?.state === "busy"
          ? "Delivery is unconfirmed. Check the email history before sending again."
          : "The invoice was not sent. Check the email status and try again.");
        return;
      }
      setInvoiceSend(null);
      setTurns(current => [...current, { question: "Invoice email", answer: "The invoice email was sent.", controlIds: [] }].slice(-5));
    } catch {
      if (currentScope.current === scope) setError("The invoice email could not be confirmed. Check email history before retrying.");
    } finally {
      operationInFlight.current = false;
      if (currentScope.current === scope) setBusy(false);
    }
  }

  async function confirmProposal() {
    if (!proposal || operationInFlight.current) return;
    const action = proposal;
    operationInFlight.current = true;
    setBusy(true);
    setError("");
    try {
      if (action === "note") {
        noteRequestId.current ??= crypto.randomUUID();
        const noteId = await addNote({ token, accountId, bookingId, text: note, requestId: noteRequestId.current });
        if (typeof noteId !== "string" || !noteId.trim()) throw Error("No saved note receipt.");
      } else if (action === "credit") {
        if (!credit) throw Error("Credit proposal unavailable.");
        const receipt = await withActionDeadline(
          grantCredit({ token, accountId, bookingId, amount: credit.amount, reason: credit.reason, expectedRevision: credit.expectedRevision, requestId: credit.requestId }),
          "Account credit grant timed out",
        );
        if (!receipt?.creditId || receipt.amount !== credit.amount) throw Error("No matching credit receipt.");
        const amount = `£${receipt.amount.toFixed(2)}`;
        if (currentScope.current === scope) setTurns(current => [...current, {
          question: "Account credit",
          answer: receipt.replayed ? `${amount} account credit was already recorded for this request.` : `${amount} account credit issued.`,
          controlIds: ["credits"],
        }].slice(-5));
      } else if (action === "encore") {
        if (!encore) throw Error("Encore proposal unavailable.");
        await setEncoreLevel({ token, accountId, bookingId, ...encore });
      } else if (action === "deliveryQuote") {
        if (!deliveryQuote?.legs) throw Error("Choose one delivery type before sending the quote.");
        if (deliveryQuote.address.trim().length < 10) throw Error("Enter the full delivery address, including postcode.");
        if (!postcodeFromAddress(deliveryQuote.address)) throw Error("Enter one complete UK postcode in the delivery address.");
        setSubmittedDeliveryId(deliveryQuote.requestId);
        const result = await withActionDeadline(
          createDeliveryQuote({ token, expectedAccountId: accountId, bookingId, expectedSourceAddress: deliveryQuote.expectedSourceAddress, expectedBookingFingerprint: deliveryQuote.expectedFingerprint, requestId: deliveryQuote.requestId, deliveryLegs: deliveryQuote.legs, deliveryAddress: deliveryQuote.address.trim() }),
          "Delivery quote timed out",
        );
        const amount = typeof result?.amountPence === "number" ? `£${(result.amountPence / 100).toFixed(2)}` : "the calculated price";
        const message = result?.status === "awaiting_acceptance"
          ? `${result.replayed === true ? `The delivery quote for ${amount} is already in this renter’s chat.` : `Delivery quote posted in this renter’s chat for ${amount}.`} Their rental schedule and pickup status are unchanged until they accept the terms and pay any amount due.`
          : result?.status === "checkout_open" || result?.status === "creating_checkout"
            ? `This rental already has a delivery quote for ${amount} awaiting the renter’s next step. No schedule change is confirmed yet.`
            : result?.status === "paid"
              ? `Delivery is already active for ${amount}. Check the rental before sending another quote.`
              : result?.status === "declined"
                ? "The existing delivery quote was declined. No delivery was added."
                : "The delivery quote was not created. Check its current status before trying again.";
        if (!result || !["awaiting_acceptance", "checkout_open", "creating_checkout", "paid", "declined"].includes(result.status)) throw Error("The quote status could not be confirmed. Check this rental and its chat before retrying.");
        if (currentScope.current === scope) setTurns(current => [...current, { question: "Delivery quote result", answer: message, controlIds: ["delivery"] }].slice(-5));
      } else if (action === "reschedule") {
        if (!dateChange || dateChange.reason.trim().length < 5) throw Error("Enter a clear reason of at least five characters.");
        setDateChangeSubmitted(true);
        const changed = await withActionDeadline(
          reschedule({ token, expectedAccountId: accountId, bookingId, start: dateChange.start, reason: dateChange.reason.trim(), expectedSnapshot: dateChange.expectedSnapshot }),
          "Rental date change timed out",
        );
        if (!changed || !["applied", "needs_review", "pending"].includes(changed.status)) throw Error("The system did not confirm the date change.");
        const message = changed?.status === "applied"
          ? "Rental dates updated. The agreed rental charges are unchanged."
          : changed?.status === "needs_review"
            ? "The date change needs review before it can finish. Check its saved status in the rental controls."
            : "The date change is syncing with Rental Manager. Check its saved status before making another change.";
        if (currentScope.current === scope) setTurns(current => [...current, { question: "Date change result", answer: message, controlIds: ["dates"] }].slice(-5));
      } else if (action === "handover") {
        if (!handoverChange || handoverChange.reason.trim().length < 5) throw Error("Enter a clear reason of at least five characters.");
        setSubmittedHandoverId(handoverChange.requestId);
        const changed = await withActionDeadline(
          changeHandoverTimes({ token, expectedAccountId: accountId, bookingId, requestId: handoverChange.requestId, lineIndexes: handoverChange.lineIndexes, kind: handoverChange.kind, time: handoverChange.time, expectedSnapshot: handoverChange.expectedSnapshot, reason: handoverChange.reason.trim() }),
          "Rental time change timed out",
        );
        if (!changed?.ok) throw Error("The time change was not confirmed. Refresh the rental and review it again.");
        if (currentScope.current === scope) setTurns(current => [...current, { question: "Time change result", answer: handoverTimeChangeMessage(changed), controlIds: [handoverChange.kind === "pickup" ? "pickup" : "return-time"] }].slice(-5));
      } else {
        if (!starRequest.current) throw Error("Star proposal unavailable.");
        await setStarred({ token, accountId, bookingId, starred: action === "star", expectedRevision: starRequest.current.revision, requestId: starRequest.current.requestId });
      }
      if (currentScope.current === scope) {
        setProposal(null);
        setDateChange(null);
        setHandoverChange(null);
        setDeliveryQuote(null);
        if (action !== "reschedule" && action !== "handover" && action !== "deliveryQuote" && action !== "credit") setTurns(current => [...current, { question: "Confirmed", answer: action === "note" ? "Private note saved." : action === "encore" ? "Encore assignment updated." : action === "star" ? "Customer starred." : "Customer unstarred.", controlIds: [] }].slice(-5));
      }
    } catch (error) {
      if (currentScope.current === scope) {
        if (action === "deliveryQuote" && /approved delivery type|latest delivery request/i.test(proposalErrorDetail(error))) setSubmittedDeliveryId(null);
        setError(proposalFailureMessage(action, error));
      }
    } finally {
      operationInFlight.current = false;
      if (currentScope.current === scope) setBusy(false);
    }
  }

  async function confirmExtensionDecline() {
    if (!extensionDecline || extensionDeclineReason.trim().length < 5 || operationInFlight.current) return;
    operationInFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await withActionDeadline(declineExtension({ token, accountId: accountId as Id<"accounts">,
        bookingId: bookingId as Id<"bookings">, ...extensionDecline, reason: extensionDeclineReason.trim(),
      }), "Extension decision timed out");
      if (currentScope.current !== scope) return;
      setExtensionDecline(null);
      setExtensionDeclineReason("");
      setTurns(current => [...current, { question: "Decline extension", answer: "The extension was declined and the renter was notified in the conversation. The original rental remains unchanged.", controlIds: ["extension"] }].slice(-5));
    } catch {
      if (currentScope.current === scope) setError("The decision was not confirmed. Check the current extension and chat before retrying.");
    } finally {
      operationInFlight.current = false;
      if (currentScope.current === scope) setBusy(false);
    }
  }

  async function confirmEquipmentWithdrawal() {
    if (!equipmentWithdrawal || operationInFlight.current) return;
    operationInFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await withActionDeadline(withdrawEquipment({
        token, id: equipmentWithdrawal.swapId as Id<"rental_item_swaps">,
        expectedAccountId: accountId as Id<"accounts">, bookingId: bookingId as Id<"bookings">,
      }), "Equipment proposal check timed out");
      if (currentScope.current !== scope) return;
      setEquipmentWithdrawal(null);
      if (result?.withdrawn !== true) {
        setError("The payment may already have completed. Check Change equipment for the recorded outcome.");
        return;
      }
      setTurns(current => [...current, {
        question: "Withdraw equipment proposal", answer: "The equipment proposal was withdrawn. The rental is unchanged.",
        controlIds: ["swap"],
      }].slice(-5));
    } catch (failure) {
      if (currentScope.current !== scope) return;
      if (/selected equipment proposal changed/i.test(proposalErrorDetail(failure))) {
        setEquipmentWithdrawal(null);
        setError("The proposal changed. Ask Gaffer to check the current equipment proposal.");
      } else setError("Withdrawal was not confirmed. Check Change equipment before retrying.");
    } finally {
      operationInFlight.current = false;
      if (currentScope.current === scope) setBusy(false);
    }
  }

  async function confirmPriceWithdrawal() {
    if (!priceWithdrawal || operationInFlight.current) return;
    operationInFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await withActionDeadline(withdrawPrice({
        token, id: priceWithdrawal.proposalId as Id<"rental_price_adjustments">,
        expectedAccountId: accountId as Id<"accounts">, bookingId: bookingId as Id<"bookings">,
      }), "Price proposal check timed out");
      if (currentScope.current !== scope) return;
      if (result?.withdrawn !== true) {
        setPriceWithdrawal(null);
        setError("The payment may already have completed. Check Change rental total for the recorded outcome.");
        return;
      }
      setPriceWithdrawal(null);
      setTurns(current => [...current, {
        question: "Withdraw price proposal", answer: "The unpaid price proposal was withdrawn. The rental total is unchanged.",
        controlIds: ["price-adjustment"],
      }].slice(-5));
    } catch (failure) {
      if (currentScope.current !== scope) return;
      if (/selected price proposal changed/i.test(proposalErrorDetail(failure))) {
        setPriceWithdrawal(null);
        setError("The proposal changed. Ask Gaffer to check the current price proposal.");
      } else setError("Withdrawal was not confirmed. Check Change rental total before retrying.");
    } finally {
      operationInFlight.current = false;
      if (currentScope.current === scope) setBusy(false);
    }
  }

  async function sendExtraPayment() {
    if (!extraPayment || operationInFlight.current) return;
    operationInFlight.current = true;
    setExtraPayment(current => current ? { ...current, submitted: true } : current);
    setBusy(true);
    setError("");
    try {
      const proposalId = await withActionDeadline(proposeExtraPayment({
        token, bookingId: bookingId as Id<"bookings">, expectedAccountId: accountId as Id<"accounts">,
        requestId: extraPayment.requestId, newTotal: extraPayment.newTotal,
        expectedSnapshot: extraPayment.snapshot, confirmed: true, renterNote: extraPayment.note.trim() || undefined,
      }), "Additional payment proposal timed out");
      if (typeof proposalId !== "string" || !proposalId) throw Error("No saved proposal receipt");
      if (currentScope.current !== scope) return;
      setExtraPayment(null);
      setTurns(current => [...current, {
        question: "Additional payment",
        answer: `The ${formatGbp(extraPayment.delta)} proposal is in the renter’s chat. The rental total changes after they accept and pay.`,
        controlIds: ["price-adjustment"],
      }].slice(-5));
    } catch (failure) {
      if (currentScope.current !== scope) return;
      if (/rental changed after price review|different price decision/i.test(proposalErrorDetail(failure))) {
        setExtraPayment(null);
        setError("The rental changed. Ask Gaffer for a fresh payment preview.");
      } else {
        setError("The proposal wasn’t confirmed. Check Change rental total or retry this same proposal.");
      }
    } finally {
      operationInFlight.current = false;
      if (currentScope.current === scope) setBusy(false);
    }
  }

  return <section aria-label="Private Gaffer assistant" className="min-w-0 rounded-2xl border border-amber-200/20 bg-white/[0.04] p-4">
    <h3 className="font-semibold text-amber-100">Ask Gaffer</h3>
    <p className="mt-1 text-xs text-neutral-400">Staff-only assistant · ask about this rental, or name another renter by full name, email or DBC reference. Suggestions change nothing until you choose the named action.</p>
    {turns.length > 0 && <div ref={conversationRef} aria-label="Gaffer conversation" aria-live="polite" onScroll={event => {
      const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
      followLatest.current = scrollHeight - scrollTop - clientHeight <= 24;
    }} className="mt-3 max-h-72 space-y-3 overflow-y-auto text-sm">
      {invoiceSend && <div className="space-y-2 rounded-xl border border-amber-100/25 bg-white/[.04] p-3">
        <p className="text-sm font-semibold">Send invoice PDF</p>
        <p className="break-all text-xs text-white/75">{invoiceSend.number} · {invoiceSend.email}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={confirmActionStyle} disabled={busy} onClick={() => void confirmInvoiceSend()}>Confirm send</button>
          <button type="button" className={dismissActionStyle} disabled={busy} onClick={() => setInvoiceSend(null)}>Cancel</button>
        </div>
      </div>}
      {turns.map((turn, index) => <div key={`${index}:${turn.question}`} className="space-y-1"><p className="text-amber-100/80">{turn.question}</p><p className="whitespace-pre-wrap text-neutral-100">{turn.answer}</p>{turn.rentalItems && <GafferRentalItems rentalItems={turn.rentalItems} />}{onOpenConversation && !!turn.pendingVerifications?.length && <div className="space-y-2">{turn.pendingVerifications.map(item => <button key={item.bookingId} type="button" className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200/30 px-3 py-2 text-left text-xs text-amber-100 hover:bg-amber-200/10" onClick={() => onOpenConversation(item.accountId, item.bookingId)}><span>DBC-{item.bookingId.slice(-8).toUpperCase()} · {item.status}</span><span>Open conversation →</span></button>)}</div>}{(turn.invoiceReady || turn.returnStatementReady) && <AuthenticatedBookingDownload
        bookingId={bookingId} expectedAccountId={accountId} token={token}
        kind={turn.returnStatementReady ? "return" : "invoice"}
        label={turn.returnStatementReady ? "Download return statement PDF" : "Download invoice PDF"}
        className="min-h-11 rounded-lg border border-amber-200/30 px-3 text-xs text-amber-100 hover:bg-amber-200/10"
      />}{!!turn.priceAdjustmentInvoices?.length && <div className="flex flex-wrap gap-2">
        {turn.priceAdjustmentInvoices.map(invoice => <AuthenticatedBookingDownload
          key={invoice.adjustmentId} kind="price-adjustment" adjustmentId={invoice.adjustmentId}
          bookingId={bookingId} expectedAccountId={accountId} token={token}
          label={`Download ${invoice.number}`}
          className="min-h-11 max-w-full break-all rounded-lg border border-amber-200/30 px-3 text-xs text-amber-100 hover:bg-amber-200/10"
        />)}
      </div>}{!!turn.deliveryInvoices?.length && <div className="flex flex-wrap gap-2">
        {turn.deliveryInvoices.map(invoice => <AuthenticatedBookingDownload
          key={invoice.receiptId} kind="delivery" receiptId={invoice.receiptId} fetchIdentityToken={fetchDocumentIdentity}
          bookingId={bookingId} expectedAccountId={accountId} token={token}
          label={`Download ${invoice.deliveryLegs === "collection_only" ? "collection" : "delivery"} invoice · ${new Date(invoice.issuedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Europe/London" })}`}
          className="min-h-11 max-w-full rounded-lg border border-amber-200/30 px-3 text-xs text-amber-100 hover:bg-amber-200/10"
        />)}
      </div>}{!!turn.refundApprovalLinks?.length && <div className="flex flex-wrap gap-2">
        {turn.refundApprovalLinks.map((url, index) => <a key={url} data-testid="admin-gaffer-refund-approval" href={url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center rounded-lg border border-amber-200/30 px-3 text-xs font-medium text-amber-100 hover:bg-amber-200/10">
          {turn.refundApprovalLinks!.length === 1 ? "Review refund in Stripe" : `Review refund ${index + 1} in Stripe`}
        </a>)}
      </div> }{turn.accessDraft && (accessConfirmation === index
        ? <div role="group" aria-label="Confirm membership change" className="space-y-2 rounded-xl border border-amber-200/25 bg-amber-200/5 p-3">
          <p className="text-xs font-semibold text-amber-100">Membership · {turn.accessDraft.expectedMembership} → {turn.accessDraft.membership}</p>
          <p className="break-words text-xs text-white/75">{turn.accessDraft.reason}</p>
          <p className="text-xs text-white/60">Assigned Encore remains {encoreDisplay(turn.accessDraft.encore)}.</p>
          <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} className={confirmActionStyle} onClick={() => void confirmAccess(index)}>Confirm membership change</button>
          <button type="button" disabled={busy} className={dismissActionStyle} onClick={() => setAccessConfirmation(null)}>Cancel</button></div>
        </div>
        : <button type="button" disabled={busy} className={dismissActionStyle} onClick={() => setAccessConfirmation(index)}>Review membership change</button>
      )}{turn.restrictionDraft && (restrictionConfirmation === index
        ? <div role="group" aria-label="Confirm account restriction" className="space-y-2 rounded-xl border border-amber-200/25 bg-amber-200/5 p-3">
          <p className="text-xs font-semibold text-amber-100">{turn.restrictionDraft.accountLabel} · {turn.restrictionDraft.blocked ? (turn.restrictionDraft.restrictionClass === "access_only" ? "Restrict access" : "Identity safety blacklist") : "Restore access"}</p>
          <p className="whitespace-pre-wrap break-words text-xs text-white/75">{turn.restrictionDraft.reason}</p>
          <p className="text-xs text-white/60">{turn.restrictionDraft.blocked
            ? (turn.restrictionDraft.expected.blockedAt ? "Changes the restriction type. Access stays restricted." : "Signs the customer out and queues a notice.")
            : "Restores account access. Existing retention markers remain."}</p>
          <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} className={confirmActionStyle} onClick={() => void confirmRestriction(index)}>Confirm account change</button>
          <button type="button" disabled={busy} className={dismissActionStyle} onClick={() => setRestrictionConfirmation(null)}>Cancel</button></div>
        </div>
        : <button type="button" disabled={busy} className={dismissActionStyle} onClick={() => setRestrictionConfirmation(index)}>Review account change</button>
      )}{turn.reverificationDraft && (reverificationConfirmation === index
        ? <div role="group" aria-label="Confirm fresh verification" className="space-y-2 rounded-xl border border-amber-200/25 p-3">
          <p>Clear this rental’s current approval and request a new check?</p>
          <p className="whitespace-pre-wrap break-words text-sm text-white/75">{turn.reverificationDraft.reason}</p>
          <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} className={confirmActionStyle} onClick={() => void confirmReverification(index)}>Request verification</button>
          <button type="button" disabled={busy} className={dismissActionStyle} onClick={() => setReverificationConfirmation(null)}>Cancel</button></div>
        </div>
        : <button type="button" disabled={busy} className={dismissActionStyle} onClick={() => setReverificationConfirmation(index)}>Review verification request</button>
      )}{turn.caseDraft && (caseConfirmation === index
        ? <div role="group" aria-label="Confirm internal case" className="space-y-2 rounded-xl border border-amber-200/25 bg-amber-200/5 p-3">
          <p className="text-xs font-semibold text-amber-100">{turn.caseDraft.caseType.replaceAll("_", " ")} · {turn.caseDraft.itemTitle}</p>
          <p className="whitespace-pre-wrap break-words text-xs text-white/75">{turn.caseDraft.details}</p>
          <p className="text-xs text-white/60">Opens an internal record only. No insurance filing or charge.</p>
          <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} className={confirmActionStyle} onClick={() => void confirmCaseDraft(index)}>Confirm open case</button>
          <button type="button" disabled={busy} className={dismissActionStyle} onClick={() => setCaseConfirmation(null)}>Cancel</button></div>
        </div>
        : <button type="button" disabled={busy} className={dismissActionStyle} onClick={() => setCaseConfirmation(index)}>Review case draft</button>
       )}{turn.caseClose && (caseCloseConfirmation === index
        ? <div role="group" aria-label="Confirm case closure" className="space-y-2 rounded-xl border border-amber-200/25 bg-amber-200/5 p-3">
          <p className="text-xs font-semibold text-amber-100">{turn.caseClose.title} · {turn.caseClose.updateCount} updates</p>
          <p className="whitespace-pre-wrap break-words text-sm text-white/85">{turn.caseClose.resolution}</p>
          <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} className={confirmActionStyle} onClick={() => void confirmCaseClose(index)}>Confirm case closure</button>
          <button type="button" disabled={busy} className={dismissActionStyle} onClick={() => setCaseCloseConfirmation(null)}>Cancel</button></div>
        </div>
        : <button type="button" disabled={busy} className={dismissActionStyle} onClick={() => setCaseCloseConfirmation(index)}>Review case closure</button>
       )}{turn.caseUpdate && (caseUpdateConfirmation === index
        ? <div role="group" aria-label="Confirm private case update" className="space-y-2 rounded-xl border border-amber-200/25 bg-amber-200/5 p-3">
          <p className="text-xs font-semibold text-amber-100">{turn.caseUpdate.title}</p>
          <p className="whitespace-pre-wrap break-words text-sm text-white/85">{turn.caseUpdate.details}</p>
          <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} className={confirmActionStyle} onClick={() => void confirmCaseUpdate(index)}>Save private update</button>
          <button type="button" disabled={busy} className={dismissActionStyle} onClick={() => setCaseUpdateConfirmation(null)}>Cancel</button></div>
        </div>
        : <button type="button" disabled={busy} className={dismissActionStyle} onClick={() => setCaseUpdateConfirmation(index)}>Review case update</button>
       )}{turn.emailDraft && (emailConfirmation === index
        ? <div role="group" aria-label="Confirm rental email" className="space-y-2 rounded-xl border border-amber-200/25 bg-amber-200/5 p-3">
          <p className="break-all text-xs text-amber-100">To {turn.emailDraft.email}</p>
          <p className="whitespace-pre-wrap break-words text-sm text-white/85">{turn.emailDraft.text}</p>
          <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} className={confirmActionStyle} onClick={() => void confirmEmail(index)}>Send rental email</button>
          <button type="button" disabled={busy} className={dismissActionStyle} onClick={() => setEmailConfirmation(null)}>Cancel</button></div>
        </div>
        : <button type="button" disabled={busy} className={dismissActionStyle} onClick={() => setEmailConfirmation(index)}>Review rental email</button>
       )}{turn.chatDraft && (chatConfirmation === index
        ? <div role="group" aria-label="Confirm chat message" className="space-y-2 rounded-xl border border-amber-200/25 bg-amber-200/5 p-3">
          <p className="whitespace-pre-wrap break-words text-sm text-white/85">{turn.chatDraft}</p>
          <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} className={confirmActionStyle} onClick={() => void confirmChat(index)}>Send to rental chat</button>
          <button type="button" disabled={busy} className={dismissActionStyle} onClick={() => setChatConfirmation(null)}>Cancel</button></div>
        </div>
        : <button type="button" disabled={busy} className={dismissActionStyle} onClick={() => setChatConfirmation(index)}>Review chat message</button>
       )}{turn.renterDecision && (renterDecisionConfirmation === index
        ? <div role="group" aria-label="Confirm renter request decline" className="space-y-2 rounded-xl border border-amber-200/25 bg-amber-200/5 p-3">
          <p className="text-xs font-semibold text-amber-100">{turn.renterDecision.decision === "approved" ? "Approve" : "Decline"} {turn.renterDecision.kind} request</p>
          {turn.renterDecision.detail && <p className="whitespace-pre-wrap break-words text-xs text-white/75">{turn.renterDecision.detail}</p>}
          <label className="grid gap-1 text-xs text-white/75">Reason sent to the renter
            <textarea value={renterDecisionReason} maxLength={1000} onChange={event => setRenterDecisionReason(event.target.value)} className="rounded-lg border border-white/15 bg-black/20 p-2 text-sm text-white" />
          </label>
          <div className="flex flex-wrap gap-2"><button type="button" disabled={busy || renterDecisionReason.trim().length < 5} className={confirmActionStyle} onClick={() => void confirmRenterDecision(index)}>Confirm {turn.renterDecision.decision === "approved" ? "approval" : "decline"}</button>
          <button type="button" disabled={busy} className={dismissActionStyle} onClick={() => { setRenterDecisionConfirmation(null); setRenterDecisionReason(""); }}>Cancel</button></div>
        </div>
        : <button type="button" disabled={busy} className={dismissActionStyle} onClick={() => { setRenterDecisionReason(""); setRenterDecisionConfirmation(index); }}>Review {turn.renterDecision.decision === "approved" ? "approval" : "decline"}</button>
      )}{turn.profileEdit && <GafferProfileEditDraft draft={turn.profileEdit} token={token} accountId={accountId} onDone={message => {
        setTurns(current => current.map((item, position) => position === index ? { ...item, profileEdit: undefined, answer: message } : item));
      }} />}{turn.diditReviewDraft && <GafferDiditReviewCard draft={turn.diditReviewDraft} token={token} accountId={accountId} bookingId={bookingId} onDone={message => {
        setTurns(current => current.map((item, position) => position === index ? { ...item, diditReviewDraft: undefined, answer: message } : item));
      }} />}{turn.verificationRefreshReady && (verificationConfirmation === index
        ? <div role="group" aria-label="Confirm verification refresh" className="space-y-2 rounded-xl border border-amber-200/25 bg-amber-200/5 p-3">
          <p className="text-xs text-white/75">Check Didit and sync its confirmed result to this rental? Normal booking notifications may follow.</p>
          <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} className={confirmActionStyle} onClick={() => void confirmVerificationRefresh(index)}>Confirm refresh</button>
          <button type="button" disabled={busy} className={dismissActionStyle} onClick={() => setVerificationConfirmation(null)}>Cancel</button></div>
        </div>
        : <button type="button" disabled={busy} className={dismissActionStyle} onClick={() => setVerificationConfirmation(index)}>Review verification refresh</button>
      )}{turn.failedRefundRetry && (refundRetryConfirmation === index
        ? <div role="group" aria-label="Confirm failed refund retry" className="space-y-2 rounded-xl border border-amber-100/25 p-3">
          <p>Check Stripe and retry the failed {formatGbp(turn.failedRefundRetry.amountPence / 100)} refund?</p>
          <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} className={confirmActionStyle} onClick={() => void confirmRefundRetry(index)}>Confirm refund retry</button>
          <button type="button" disabled={busy} className={dismissActionStyle} onClick={() => setRefundRetryConfirmation(null)}>Cancel</button></div>
        </div>
        : <button type="button" disabled={busy} className={dismissActionStyle} onClick={() => setRefundRetryConfirmation(index)}>Review failed refund</button>
      )}{turn.insuranceCapacityRetry && (insuranceRetryConfirmation === index
        ? <div role="group" aria-label="Confirm insurance capacity recheck" className="space-y-2 rounded-xl border border-amber-100/25 p-3">
          <p>Run the normal insurance and booking checks again?</p>
          <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} className={confirmActionStyle} onClick={() => void confirmInsuranceRetry(index)}>Confirm recheck</button>
          <button type="button" disabled={busy} className={dismissActionStyle} onClick={() => setInsuranceRetryConfirmation(null)}>Cancel</button></div>
        </div>
        : <button type="button" disabled={busy} className={dismissActionStyle} onClick={() => setInsuranceRetryConfirmation(index)}>Review insurance recheck</button>
      )}{turn.paidConfirmationRetry && (paidRetryConfirmation === index
        ? <div role="group" aria-label="Confirm booking confirmation retry" className="space-y-2 rounded-xl border border-amber-100/25 p-3">
          <p>Retry booking confirmation using the normal checks?</p>
          <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} className={confirmActionStyle} onClick={() => void confirmPaidRetry(index)}>Confirm retry</button>
          <button type="button" disabled={busy} className={dismissActionStyle} onClick={() => setPaidRetryConfirmation(null)}>Cancel</button></div>
        </div>
        : <button type="button" disabled={busy} className={dismissActionStyle} onClick={() => setPaidRetryConfirmation(index)}>Review confirmation retry</button>
      )}{turn.deliveryEmailRetry && (deliveryRetryConfirmation === index
        ? <div role="group" aria-label="Review delivery invoice email retry" className="space-y-2 rounded-xl border border-amber-100/25 p-3">
          <p>Retry email for {turn.deliveryEmailRetry.number}? The existing invoice stays unchanged.</p>
          <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} className={confirmActionStyle} onClick={() => void confirmDeliveryInvoiceRetry(index)}>Confirm retry</button>
          <button type="button" disabled={busy} className={dismissActionStyle} onClick={() => setDeliveryRetryConfirmation(null)}>Cancel</button></div>
        </div>
        : <button type="button" disabled={busy} className={dismissActionStyle} onClick={() => setDeliveryRetryConfirmation(index)}>Review email retry</button>
      )}{turn.reviewInvitationReady && (reviewConfirmation === index
        ? <div role="group" aria-label="Confirm review invitation" className="space-y-2 rounded-xl border border-amber-200/25 bg-amber-200/5 p-3">
          <p className="text-xs text-white/75">Send the review form to this rental’s chat and queue an email if available?</p>
          <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} className={confirmActionStyle} onClick={() => void confirmReviewInvitation(index)}>Confirm send</button>
          <button type="button" disabled={busy} className={dismissActionStyle} onClick={() => setReviewConfirmation(null)}>Cancel</button></div>
        </div>
        : <button type="button" disabled={busy} className={dismissActionStyle} onClick={() => setReviewConfirmation(index)}>Review invitation</button>
      )}{turn.returnDraft && onOpenControl && <button type="button" className={dismissActionStyle} onClick={() => {
        const control = accountControls.find(item => item.id === "record-return");
        if (control) onOpenControl({ ...control, returnDraft: turn.returnDraft });
      }}>Open return inspection</button>}{turn.cancellationDraft && onOpenControl && <button type="button" className={dismissActionStyle} onClick={() => {
        const control = accountControls.find(item => item.id === "cancel");
        if (control) onOpenControl({ ...control, cancellationDraft: turn.cancellationDraft });
      }}>Review cancellation</button>}{turn.additionDraft && onOpenControl && <button type="button" className={dismissActionStyle} onClick={() => {
        const control = accountControls.find(item => item.id === "add-item");
        if (control) onOpenControl({ ...control, focusOnly: false, additionDraft: turn.additionDraft });
      }}>Review equipment addition</button>}{turn.lateOfferDraft && onOpenControl && <button type="button" className={dismissActionStyle} onClick={() => {
        const control = accountControls.find(item => item.id === "late-offer");
        if (control) onOpenControl({ ...control, lateOfferDraft: turn.lateOfferDraft });
      }}>Review late offer</button>}{turn.removalDraft && onOpenControl && <button type="button" className={dismissActionStyle} onClick={() => {
        const control = accountControls.find(item => item.id === "swap");
        if (control) onOpenControl({ ...control, focusOnly: false, removalDraft: turn.removalDraft });
      }}>{turn.removalDraft.action === "replace" ? "Review item replacement" : "Review item removal"}</button>}{turn.refundDraft && onOpenControl && <button type="button" data-testid="admin-gaffer-review-refund" className="min-h-11 rounded-lg border border-amber-200/30 px-3 text-xs text-amber-100 hover:bg-amber-200/10" onClick={() => {
        const control = accountControls.find(item => item.id === "refund");
        if (control) onOpenControl({ ...control, refundDraft: turn.refundDraft });
      }}>{turn.refundDraft.settlement === "credit" ? "Review account credit" : "Review refund details"}</button>}{turn.extensionReviewTarget && onOpenControl && <button type="button" className="min-h-11 rounded-lg border border-sky-200/30 px-3 text-xs text-sky-100 hover:bg-sky-200/10" onClick={() => {
        const extension = accountControls.find(control => control.id === "extension");
        if (extension) onOpenControl({
          ...extension, label: "Review extension request", selector: "extension-review", focusOnly: false,
          extensionReviewTarget: turn.extensionReviewTarget,
        });
      }}>Review extension request</button>}{turn.conversationTarget && onOpenConversation ? <button type="button" data-testid="admin-gaffer-open-conversation" onClick={() => onOpenConversation(turn.conversationTarget!.accountId, turn.conversationTarget!.bookingId)} className="rounded-lg border border-amber-200/30 px-3 py-1.5 text-xs text-amber-100 hover:bg-amber-200/10">{turn.conversationTarget.accountId === accountId ? "Open rental conversation" : "Open customer conversation"}</button> : turn.customerSearchEmail && onSearchCustomer ? <button type="button" onClick={() => onSearchCustomer(turn.customerSearchEmail!)} className="rounded-lg border border-amber-200/30 px-3 py-1.5 text-xs text-amber-100 hover:bg-amber-200/10">Search customer directory</button> : null}{onOpenControl && <div className="flex flex-wrap gap-2">{turn.controlIds.map(id => accountControls.find(control => control.id === id)).filter((control): control is AccountControl => Boolean(control)).map(control => <button type="button" key={control.id} onClick={() => onOpenControl(control)} className="rounded-lg border border-amber-200/30 px-3 py-1.5 text-xs text-amber-100 hover:bg-amber-200/10">Open {control.label}</button>)}</div>}</div>)}
    </div>}

    {extensionDecline && <div role="group" aria-label="Decline extension request" className="mt-3 grid gap-3 rounded-xl border border-amber-200/25 bg-amber-200/[.05] p-3">
      <strong className="text-sm text-white">Decline extension</strong>
      <label className="grid gap-1 text-xs text-white/70">Reason sent to the renter
        <textarea value={extensionDeclineReason} onChange={event => setExtensionDeclineReason(event.target.value)} maxLength={500}
          className="rounded-lg border border-white/15 bg-black/20 p-2 text-sm text-white" placeholder="Enter at least 5 characters" />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={confirmActionStyle} disabled={busy || extensionDeclineReason.trim().length < 5} onClick={() => void confirmExtensionDecline()}>Confirm decline</button>
        <button type="button" className={dismissActionStyle} disabled={busy} onClick={() => { setExtensionDecline(null); setExtensionDeclineReason(""); setError(""); }}>Dismiss</button>
      </div>
    </div>}
    {equipmentWithdrawal && <div role="group" aria-label="Review equipment proposal withdrawal" className="mt-3 grid gap-3 rounded-xl border border-amber-200/25 bg-amber-200/[.05] p-3">
      <strong className="text-sm text-white">Withdraw equipment proposal</strong>
      <p className="text-xs text-white/70">The current proposal will be checked before closing it. The rental stays unchanged.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={confirmActionStyle} disabled={busy} onClick={() => void confirmEquipmentWithdrawal()}>Check and withdraw</button>
        <button type="button" className={dismissActionStyle} disabled={busy} onClick={() => { setEquipmentWithdrawal(null); setError(""); }}>Dismiss</button>
      </div>
    </div>}
    {priceWithdrawal && <div role="group" aria-label="Review price proposal withdrawal" className="mt-3 grid gap-3 rounded-xl border border-amber-200/25 bg-amber-200/[.05] p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2"><strong className="text-sm text-white">Withdraw proposal</strong><strong className="text-amber-100">{formatGbp(priceWithdrawal.delta)}</strong></div>
      <p className="text-xs text-white/70">Check the latest payment first. A completed payment may need a refund.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={confirmActionStyle} disabled={busy} onClick={() => void confirmPriceWithdrawal()}>Check and withdraw</button>
        <button type="button" className={dismissActionStyle} disabled={busy} onClick={() => { setPriceWithdrawal(null); setError(""); }}>Dismiss</button>
      </div>
    </div>}
    {extraPayment && <div role="group" aria-label="Review additional rental payment" className="mt-3 grid gap-3 rounded-xl border border-amber-200/25 bg-amber-200/[.05] p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <strong className="text-sm text-white">Additional payment</strong>
        <strong className="text-lg tabular-nums text-amber-100">+{formatGbp(extraPayment.delta)}</strong>
      </div>
      <p className="text-xs text-white/70">New rental total {formatGbp(extraPayment.newTotal)}. The renter must accept and pay.</p>
      <label className="grid gap-1 text-xs text-white/70">Message to renter (optional)
        <textarea value={extraPayment.note} maxLength={500} readOnly={busy || extraPayment.submitted}
          onChange={event => setExtraPayment(current => current ? { ...current, note: event.target.value.slice(0, 500) } : current)}
          rows={2} placeholder="Explain the additional charge"
          className="min-w-0 resize-y rounded-lg border border-white/15 bg-black/20 px-3 py-2 text-sm text-white" />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={confirmActionStyle} disabled={busy} onClick={() => void sendExtraPayment()}>Send proposal</button>
        <button type="button" className={dismissActionStyle} disabled={busy} onClick={() => { setExtraPayment(null); setError(""); }}>Dismiss</button>
      </div>
    </div>}
    {proposal && (proposal === "reschedule" && dateChange ? <div className="mt-3 space-y-3 rounded-xl border border-amber-200/25 bg-amber-200/5 p-3" role="group" aria-label="Review proposed rental date change" data-testid="admin-gaffer-date-proposal">
      <div className="text-sm text-amber-100"><strong>Change rental dates?</strong><p className="mt-1">{new Date(dateChange.start).toLocaleDateString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "long", year: "numeric" })} → {new Date(dateChange.end).toLocaleDateString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "long", year: "numeric" })}</p><p className="mt-1 text-xs text-neutral-300">All booked items move together. The rental duration and agreed price stay the same. Stock is checked again when you confirm.</p></div>
      <label className="block text-xs text-neutral-300">Reason recorded in the rental chat<input aria-label="Reason for date change" value={dateChange.reason} onChange={event => setDateChange(current => current ? { ...current, reason: event.target.value.slice(0, 500) } : current)} maxLength={500} className="mt-1 w-full rounded-lg border border-white/15 bg-black/20 px-3 py-2 text-sm text-white" /></label>
      <div className="flex flex-wrap gap-2"><button type="button" disabled={busy || dateChange.reason.trim().length < 5} onClick={() => void confirmProposal()} className="rounded-lg bg-amber-200 px-3 py-2 text-xs font-semibold text-black disabled:opacity-40">{busy ? "Applying…" : dateChangeSubmitted ? "Retry date change" : "Confirm date change"}</button><button type="button" disabled={busy} onClick={() => { setProposal(null); setDateChange(null); }} className="rounded-lg border border-white/20 px-3 py-2 text-xs text-white disabled:opacity-40">{dateChangeSubmitted ? "Dismiss" : "Cancel"}</button></div>
    </div> : proposal === "handover" && handoverChange ? <div className="mt-3 space-y-3 rounded-xl border border-amber-200/25 bg-amber-200/5 p-3" role="group" aria-label="Review proposed handover time change" data-testid="admin-gaffer-handover-proposal">
      <div className="text-sm text-amber-100"><strong>Change {handoverChange.lineIndexes.length === 1 ? `item ${handoverChange.lineIndexes[0] + 1} ${handoverChange.kind} time` : `${handoverChange.kind} times for items ${handoverChange.lineIndexes.map(index => index + 1).join(", ")}`}?</strong><p className="mt-1">{handoverChange.lineIndexes.length} booked item{handoverChange.lineIndexes.length === 1 ? "" : "s"} · {handoverChange.kind === "pickup" ? "Pickup" : "Return"} at {handoverChange.time} London time</p><p className="mt-1 text-xs text-neutral-300">Availability was checked for the selected items. The rental and agreed charges stay the same. The schedule is checked again when you confirm.</p></div>
      <label className="block text-xs text-neutral-300">Reason recorded in the rental chat<input aria-label="Reason for handover time change" value={handoverChange.reason} readOnly={handoverSubmitted} onChange={event => setHandoverChange(current => current ? { ...current, reason: event.target.value.slice(0, 500) } : current)} maxLength={500} className="mt-1 w-full rounded-lg border border-white/15 bg-black/20 px-3 py-2 text-sm text-white read-only:text-white/65" /></label>
      <div className="flex flex-wrap gap-2"><button type="button" disabled={busy || handoverChange.reason.trim().length < 5} onClick={() => void confirmProposal()} className="rounded-lg bg-amber-200 px-3 py-2 text-xs font-semibold text-black disabled:opacity-40">{busy ? "Applying…" : handoverSubmitted ? "Retry time change" : "Confirm time change"}</button><button type="button" disabled={busy} onClick={() => { setProposal(null); setHandoverChange(null); }} className="rounded-lg border border-white/20 px-3 py-2 text-xs text-white disabled:opacity-40">{handoverSubmitted ? "Dismiss" : "Cancel"}</button></div>
    </div> : proposal === "deliveryQuote" && deliveryQuote ? <div className="mt-3 space-y-3 rounded-xl border border-amber-200/25 bg-amber-200/5 p-3" role="group" aria-label="Review delivery quote" data-testid="admin-gaffer-delivery-quote-proposal">
      <div className="text-sm text-amber-100"><strong>{deliveryQuote.legs === "collection_only" ? "Prepare a return collection quote?" : "Prepare a delivery quote?"}</strong><p className="mt-1 text-xs text-neutral-300">{deliveryQuote.legs === "collection_only" ? "The agreed delivery address will be used." : "Choose the delivery type and enter the full address."} The calculator will post the priced quote to this renter’s chat.</p><p className="mt-1 text-xs text-neutral-300">Nothing changes until the renter accepts the terms and pays any amount due.</p></div>
      {deliveryQuote.legs !== "collection_only" && <fieldset disabled={busy || deliverySubmitted} className="space-y-2 text-xs text-neutral-200"><legend className="mb-1 font-medium text-neutral-300">Delivery type</legend>
        <label className="flex min-h-11 items-center gap-2 rounded-lg border border-white/10 bg-black/20 px-3 py-2"><input type="radio" name={`gaffer-delivery-${bookingId}`} checked={deliveryQuote.legs === "one_way"} onChange={() => setDeliveryQuote(current => current ? { ...current, legs: "one_way", requestId: crypto.randomUUID() } : current)} className="accent-[#d5a474]" />One-way · renter returns items at the agreed meeting point</label>
        <label className="flex min-h-11 items-center gap-2 rounded-lg border border-white/10 bg-black/20 px-3 py-2"><input type="radio" name={`gaffer-delivery-${bookingId}`} checked={deliveryQuote.legs === "round_trip"} onChange={() => setDeliveryQuote(current => current ? { ...current, legs: "round_trip", requestId: crypto.randomUUID() } : current)} className="accent-[#d5a474]" />Delivery and collection</label>
      </fieldset>}
      <label className="block text-xs text-neutral-300">{deliveryQuote.legs === "collection_only" ? "Agreed collection address" : "Full delivery address"}<textarea aria-label="Delivery quote address" rows={2} maxLength={300} value={deliveryQuote.address} readOnly={busy || deliverySubmitted || deliveryQuote.legs === "collection_only"} onChange={event => setDeliveryQuote(current => current ? { ...current, address: event.target.value.slice(0, 300), requestId: crypto.randomUUID() } : current)} placeholder="Street, town, postcode" className="mt-1 w-full rounded-lg border border-white/15 bg-black/20 px-3 py-2 text-sm text-white read-only:text-white/65" autoComplete="street-address" /></label>
      <div className="flex flex-wrap gap-2"><button type="button" disabled={busy || !deliveryQuote.legs || deliveryQuote.address.trim().length < 10} onClick={() => void confirmProposal()} className="rounded-lg bg-amber-200 px-3 py-2 text-xs font-semibold text-black disabled:opacity-40">{busy ? "Calculating and sending…" : deliverySubmitted ? "Retry delivery quote" : "Calculate and send quote"}</button><button type="button" disabled={busy} onClick={() => { setProposal(null); setDeliveryQuote(null); }} className="rounded-lg border border-white/20 px-3 py-2 text-xs text-white disabled:opacity-40">{deliverySubmitted ? "Dismiss" : "Cancel"}</button></div>
    </div> : <div className="mt-3 min-w-0 overflow-hidden rounded-2xl border border-[#d6aa73]/25 bg-[radial-gradient(ellipse_at_top_right,rgba(160,115,67,.16),transparent_65%),linear-gradient(145deg,#222326,#17181a)] shadow-[0_12px_28px_#0004]" role="group" aria-label="Review proposed account action">
      <header className="flex min-w-0 items-center gap-2.5 px-3 py-3.5">
        <ProposalGlyph kind={proposal === "note" || proposal === "credit" || proposal === "encore" ? proposal : "star"} />
        <div className="min-w-0 flex-1">
          <h4 className="text-sm font-semibold text-white/95">{proposal === "note" ? "Private note" : proposal === "credit" ? "Account credit" : proposal === "encore" ? "Manual Encore" : proposal === "star" ? "Star this customer?" : "Remove customer star?"}</h4>
          {proposal === "credit" && credit && <p className="mt-0.5 text-xs leading-4 text-white/60 [overflow-wrap:anywhere]">{credit.accountLabel}</p>}
          {proposal === "encore" && <p className="mt-0.5 text-xs leading-4 text-white/60">Your renter’s earned progress stays separate.</p>}
        </div>
        {proposal === "credit" && credit && <strong className="shrink-0 text-sm tabular-nums text-amber-50">£{credit.amount.toFixed(2)}</strong>}
      </header>
      {(proposal === "note" || proposal === "encore" && encore || proposal === "credit" && credit) && <div className="grid gap-2 border-t border-white/[.08] px-3 py-2.5 text-xs text-white/70">
        {proposal === "encore" && encore && <div className="flex flex-wrap items-center gap-2 font-medium text-amber-100"><span className="rounded-lg border border-white/10 bg-white/[.04] px-2 py-1">{encoreDisplay(encore.expectedLevel)}</span><span aria-hidden="true">→</span><span className="rounded-lg border border-amber-100/20 bg-amber-100/[.07] px-2 py-1">{encoreDisplay(encore.level)}</span></div>}
        <p className="whitespace-pre-wrap leading-5 [overflow-wrap:anywhere]">{proposal === "note" ? note : proposal === "credit" ? credit?.reason : encore?.reason}</p>
        {proposal === "credit" && credit && <p className="text-white/60">{credit.balancePence === null ? "Current available balance needs review." : `Currently available: £${(credit.balancePence / 100).toFixed(2)}`}</p>}
        {proposal === "credit" && <p className="text-white/50">Sends a notice in the account chat.</p>}
      </div>}
      <div className="flex min-w-0 flex-wrap gap-2 border-t border-white/[.08] p-3">
        <button type="button" disabled={busy} onClick={() => void confirmProposal()} className={confirmActionStyle}>{proposal === "credit" ? "Add account credit" : proposal === "encore" ? "Update Encore tier" : proposal === "note" ? "Save private note" : proposal === "star" ? "Star customer" : "Remove star"}</button>
        <button type="button" disabled={busy} onClick={() => { setProposal(null); setDateChange(null); setHandoverChange(null); setDeliveryQuote(null); }} className={dismissActionStyle}>Dismiss suggestion</button>
      </div>
    </div>)}
    <form onSubmit={submit} className="mt-3 flex gap-2">
      <input aria-label="Question for Gaffer" value={question} onChange={event => setQuestion(event.target.value)} maxLength={1000} placeholder="Ask about this rental or find a renter…" className="min-w-0 flex-1 rounded-xl border border-white/15 bg-black/20 px-3 py-2 text-sm text-white" />
      <button type="submit" disabled={busy || !question.trim()} className="rounded-xl bg-amber-200 px-3 py-2 text-sm font-semibold text-black disabled:opacity-40">{busy ? "Checking…" : "Ask"}</button>
    </form>
    {error && <div className="mt-3 space-y-2 text-sm text-red-300">
      <p role="alert">{error}</p>
      {proposal === "credit" && onOpenControl && <button type="button" className="rounded-lg border border-white/20 px-3 py-2 text-xs text-white" onClick={() => {
        const control = accountControls.find(item => item.id === "credits");
        if (control) onOpenControl(control);
      }}>Check account credit history</button>}
    </div>}
  </section>;
}
