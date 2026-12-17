"use client";

import { useEffect, useRef, useState } from "react";
import { useAction, useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import { accountControls, type AccountControl } from "./accountControlSearch";
import { AuthenticatedBookingDownload } from "@/components/account/AuthenticatedBookingDownload";
import { useAdminDocumentIdentity } from "./AdminDocumentIdentity";
import { SmartImage } from "@/components/SmartImage";
import { withActionDeadline } from "@/lib/withActionDeadline";
import { postcodeFromAddress } from "../../../shared/deliveryPostcode";
import { handoverTimeChangeMessage } from "../../../shared/handoverReceipts";
import { stripeApprovalLink } from "../../../shared/stripeApprovalLink";
import { formatGbp } from "@/lib/pricing";
import type { Id } from "@cvx/_generated/dataModel";

type AdminGafferRentalItems = {
  items: { title: string; qty: number | null; start: number | null; end: number | null; pickupTime: string | null; returnTime: string | null; imageSources: string[] }[];
  totalLines: number;
  incomplete: boolean;
};
const confirmActionStyle = "inline-flex min-h-11 max-w-full items-center justify-center rounded-xl border border-[#f1cca1]/35 bg-gradient-to-br from-[#efd0aa] to-[#bc8853] px-3.5 py-2 text-center text-xs font-semibold text-[#24180d] transition hover:brightness-110 disabled:opacity-50";
const dismissActionStyle = "inline-flex min-h-11 max-w-full items-center justify-center rounded-xl border border-white/15 bg-white/[.04] px-3 py-2 text-xs text-white/85 transition hover:bg-white/[.08] disabled:opacity-50";
const GAFFER_ANSWER_TIMEOUT = "Gaffer answer timed out";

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
  const setStarred = useMutation((api as any).accountAdmin.setStarredFromRental);
  const addNote = useMutation((api as any).accountAdmin.addNote);
  const setEncoreLevel = useMutation((api as any).accountAdmin.setEncoreLevel);
  const grantCredit = useMutation((api as any).accountCredits.grantAdmin);
  const reschedule = useMutation((api as any).rentalOperations.reschedule);
  const changeHandoverTimes = useMutation((api as any).rentalOperations.changeHandoverTimes);
  const createDeliveryQuote = useAction((api as any).rentalDelivery.createQuote);
  const proposeExtraPayment = useMutation((api as any).rentalPriceState.propose);
  const [question, setQuestion] = useState("");
  const fetchDocumentIdentity = useAdminDocumentIdentity();
  const [turns, setTurns] = useState<{ question: string; answer: string; controlIds: string[]; customerSearchEmail?: string; conversationTarget?: { accountId: string; bookingId: string }; invoiceReady?: true; returnStatementReady?: true; extensionReviewTarget?: string; priceAdjustmentInvoices?: { adjustmentId: string; number: string }[]; deliveryInvoices?: { receiptId: string; deliveryLegs: "one_way" | "round_trip" | "collection_only"; issuedAt: number }[]; refundApprovalLinks?: string[]; rentalItems?: AdminGafferRentalItems }[]>([]);
  const conversationRef = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  useEffect(() => {
    const conversation = conversationRef.current;
    if (conversation && followLatest.current) conversation.scrollTop = conversation.scrollHeight;
  }, [turns]);
  const [busy, setBusy] = useState(false);
  const operationInFlight = useRef(false);
  const [error, setError] = useState("");
  const [proposal, setProposal] = useState<"star" | "unstar" | "note" | "encore" | "credit" | "reschedule" | "handover" | "deliveryQuote" | null>(null);
  const [extraPayment, setExtraPayment] = useState<{ current: number; newTotal: number; delta: number; snapshot: string; requestId: string } | null>(null);
  const [credit, setCredit] = useState<{ amount: number; reason: string; expectedRevision: number; accountLabel: string; requestId: string } | null>(null);
  const [encore, setEncore] = useState<{ level: "automatic" | 1 | 2 | 3; expectedLevel: "automatic" | 1 | 2 | 3; expectedRevision: number; requestId: string; reason: string } | null>(null);
  const [note, setNote] = useState("");
  const [dateChange, setDateChange] = useState<{ start: number; end: number; expectedSnapshot: string; reason: string } | null>(null);
  const [dateChangeSubmitted, setDateChangeSubmitted] = useState(false);
  const [handoverChange, setHandoverChange] = useState<{ kind: "pickup" | "return"; time: string; lineIndexes: number[]; expectedSnapshot: string; reason: string; requestId: string } | null>(null);
  const [submittedHandoverId, setSubmittedHandoverId] = useState<string | null>(null);
  const handoverSubmitted = !!handoverChange && submittedHandoverId === handoverChange.requestId;
  const [deliveryQuote, setDeliveryQuote] = useState<{ legs: "one_way" | "round_trip" | null; address: string; expectedSourceAddress: string; expectedFingerprint: string; requestId: string } | null>(null);
  const [submittedDeliveryId, setSubmittedDeliveryId] = useState<string | null>(null);
  const deliverySubmitted = !!deliveryQuote && submittedDeliveryId === deliveryQuote.requestId;
  const noteRequestId = useRef<string | null>(null);
  const starRequest = useRef<{ revision: number; requestId: string } | null>(null);
  const scope = `${token}:${accountId}:${bookingId}`;
  const currentScope = useRef(scope);
  currentScope.current = scope;
  useEffect(() => { setQuestion(""); setTurns([]); setError(""); setBusy(false); setProposal(null); setDateChange(null); setHandoverChange(null); setDeliveryQuote(null); setExtraPayment(null); }, [scope]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (operationInFlight.current || !question.trim()) return;
    operationInFlight.current = true;
    setBusy(true);
    setError("");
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
          ...(!alreadyOpen && typeof result.customerSearchEmail === "string" ? { customerSearchEmail: result.customerSearchEmail } : {}),
          ...(conversationTarget && !alreadyOpen ? { conversationTarget } : {}),
          ...(result.invoiceReady === true ? { invoiceReady: true as const } : {}),
          ...(result.returnStatementReady === true ? { returnStatementReady: true as const } : {}),
          ...(typeof result.extensionReviewTarget === "string" && /^[a-f0-9]{64}$/.test(result.extensionReviewTarget) ? { extensionReviewTarget: result.extensionReviewTarget } : {}),
          ...(Array.isArray(result.priceAdjustmentInvoices) ? { priceAdjustmentInvoices: result.priceAdjustmentInvoices } : {}),
          ...(Array.isArray(result.deliveryInvoices) ? { deliveryInvoices: result.deliveryInvoices } : {}),
          ...(rentalItems ? { rentalItems } : {}),
          ...(refundApprovalLinks.length ? { refundApprovalLinks } : {}),
        }].slice(-5));
        const validLevel = (value: unknown): value is "automatic" | 1 | 2 | 3 => value === "automatic" || value === 1 || value === 2 || value === 3;
        const validEncore = result.proposedAction === "encore" && validLevel(result.encoreLevel) && validLevel(result.expectedEncoreLevel) && Number.isSafeInteger(result.expectedEncoreRevision) && result.expectedEncoreRevision >= 0 && typeof result.encoreReason === "string" && !!result.encoreReason.trim();
        setEncore(validEncore ? { level: result.encoreLevel, expectedLevel: result.expectedEncoreLevel, expectedRevision: result.expectedEncoreRevision, requestId: crypto.randomUUID(), reason: result.encoreReason } : null);
        const validStar = (result.proposedAction === "star" || result.proposedAction === "unstar") && Number.isSafeInteger(result.expectedStarRevision) && result.expectedStarRevision >= 0;
        const validCredit = result.proposedAction === "credit" && Number.isFinite(result.creditAmount) && result.creditAmount > 0 && Number.isSafeInteger(Math.round(result.creditAmount * 100)) && Number.isSafeInteger(result.expectedCreditRevision) && result.expectedCreditRevision >= 0 && typeof result.creditReason === "string" && !!result.creditReason.trim() && typeof result.creditAccountLabel === "string" && !!result.creditAccountLabel.trim();
        const validDateChange = result.proposedAction === "reschedule" && Number.isSafeInteger(result.rescheduleStart) && result.rescheduleStart % 86400000 === 0 && Number.isSafeInteger(result.rescheduleEnd) && result.rescheduleEnd >= result.rescheduleStart && result.rescheduleEnd % 86400000 === 0 && typeof result.expectedRescheduleSnapshot === "string" && result.expectedRescheduleSnapshot.length > 0 && result.expectedRescheduleSnapshot.length <= 16000;
        const validHandover = result.proposedAction === "handover" && (result.handoverKind === "pickup" || result.handoverKind === "return") && typeof result.handoverTime === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(result.handoverTime) && Array.isArray(result.handoverLineIndexes) && result.handoverLineIndexes.length > 0 && result.handoverLineIndexes.length <= 100 && result.handoverLineIndexes.every((index: unknown, position: number) => index === position) && typeof result.expectedHandoverSnapshot === "string" && result.expectedHandoverSnapshot.length > 0 && result.expectedHandoverSnapshot.length <= 16000;
        const validDeliveryQuote = result.proposedAction === "deliveryQuote" && (result.deliveryQuoteLegs === undefined || result.deliveryQuoteLegs === "one_way" || result.deliveryQuoteLegs === "round_trip") && typeof result.deliveryQuoteAddress === "string" && result.deliveryQuoteAddress.length <= 300 && typeof result.deliveryQuoteExpectedSourceAddress === "string" && result.deliveryQuoteExpectedSourceAddress.length <= 300 && typeof result.deliveryQuoteExpectedFingerprint === "string" && result.deliveryQuoteExpectedFingerprint.length > 0 && result.deliveryQuoteExpectedFingerprint.length <= 16000;
        const draft = result.extraPaymentDraft;
        const validExtraPayment = draft && [draft.current, draft.newTotal, draft.delta].every(amount =>
          typeof amount === "number" && amount >= 0 && Number.isSafeInteger(Math.round(amount * 100)) && Math.round(amount * 100) / 100 === amount) &&
          draft.delta > 0 && Math.round(draft.newTotal * 100) - Math.round(draft.current * 100) === Math.round(draft.delta * 100) &&
          typeof draft.snapshot === "string" && /^[a-f0-9]{64}$/.test(draft.snapshot);
        setExtraPayment(validExtraPayment ? { ...draft, requestId: crypto.randomUUID() } : null);
        setCredit(validCredit ? { amount: result.creditAmount, reason: result.creditReason, expectedRevision: result.expectedCreditRevision, accountLabel: result.creditAccountLabel, requestId: crypto.randomUUID() } : null);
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

  async function sendExtraPayment() {
    if (!extraPayment || operationInFlight.current) return;
    operationInFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const proposalId = await withActionDeadline(proposeExtraPayment({
        token, bookingId: bookingId as Id<"bookings">, expectedAccountId: accountId as Id<"accounts">,
        requestId: extraPayment.requestId, newTotal: extraPayment.newTotal,
        expectedSnapshot: extraPayment.snapshot, confirmed: true,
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
      {turns.map((turn, index) => <div key={`${index}:${turn.question}`} className="space-y-1"><p className="text-amber-100/80">{turn.question}</p><p className="whitespace-pre-wrap text-neutral-100">{turn.answer}</p>{turn.rentalItems && <GafferRentalItems rentalItems={turn.rentalItems} />}{(turn.invoiceReady || turn.returnStatementReady) && <AuthenticatedBookingDownload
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
      </div>}{turn.extensionReviewTarget && onOpenControl && <button type="button" className="min-h-11 rounded-lg border border-sky-200/30 px-3 text-xs text-sky-100 hover:bg-sky-200/10" onClick={() => {
        const extension = accountControls.find(control => control.id === "extension");
        if (extension) onOpenControl({
          ...extension, label: "Review extension request", selector: "extension-review", focusOnly: false,
          extensionReviewTarget: turn.extensionReviewTarget,
        });
      }}>Review extension request</button>}{turn.conversationTarget && onOpenConversation ? <button type="button" data-testid="admin-gaffer-open-conversation" onClick={() => onOpenConversation(turn.conversationTarget!.accountId, turn.conversationTarget!.bookingId)} className="rounded-lg border border-amber-200/30 px-3 py-1.5 text-xs text-amber-100 hover:bg-amber-200/10">{turn.conversationTarget.accountId === accountId ? "Open rental conversation" : "Open customer conversation"}</button> : turn.customerSearchEmail && onSearchCustomer ? <button type="button" onClick={() => onSearchCustomer(turn.customerSearchEmail!)} className="rounded-lg border border-amber-200/30 px-3 py-1.5 text-xs text-amber-100 hover:bg-amber-200/10">Search customer directory</button> : null}{onOpenControl && <div className="flex flex-wrap gap-2">{turn.controlIds.map(id => accountControls.find(control => control.id === id)).filter((control): control is AccountControl => Boolean(control)).map(control => <button type="button" key={control.id} onClick={() => onOpenControl(control)} className="rounded-lg border border-amber-200/30 px-3 py-1.5 text-xs text-amber-100 hover:bg-amber-200/10">Open {control.label}</button>)}</div>}</div>)}
    </div>}

    {extraPayment && <div role="group" aria-label="Review additional rental payment" className="mt-3 grid gap-3 rounded-xl border border-amber-200/25 bg-amber-200/[.05] p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <strong className="text-sm text-white">Additional payment</strong>
        <strong className="text-lg tabular-nums text-amber-100">+{formatGbp(extraPayment.delta)}</strong>
      </div>
      <p className="text-xs text-white/70">New rental total {formatGbp(extraPayment.newTotal)}. The renter must accept and pay.</p>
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
      <div className="text-sm text-amber-100"><strong>Change all {handoverChange.kind} times?</strong><p className="mt-1">{handoverChange.lineIndexes.length} booked item{handoverChange.lineIndexes.length === 1 ? "" : "s"} · {handoverChange.kind === "pickup" ? "Pickup" : "Return"} at {handoverChange.time} London time</p><p className="mt-1 text-xs text-neutral-300">Availability was checked for every item. The rental and agreed charges stay the same. The schedule is checked again when you confirm.</p></div>
      <label className="block text-xs text-neutral-300">Reason recorded in the rental chat<input aria-label="Reason for handover time change" value={handoverChange.reason} readOnly={handoverSubmitted} onChange={event => setHandoverChange(current => current ? { ...current, reason: event.target.value.slice(0, 500) } : current)} maxLength={500} className="mt-1 w-full rounded-lg border border-white/15 bg-black/20 px-3 py-2 text-sm text-white read-only:text-white/65" /></label>
      <div className="flex flex-wrap gap-2"><button type="button" disabled={busy || handoverChange.reason.trim().length < 5} onClick={() => void confirmProposal()} className="rounded-lg bg-amber-200 px-3 py-2 text-xs font-semibold text-black disabled:opacity-40">{busy ? "Applying…" : handoverSubmitted ? "Retry time change" : "Confirm time change"}</button><button type="button" disabled={busy} onClick={() => { setProposal(null); setHandoverChange(null); }} className="rounded-lg border border-white/20 px-3 py-2 text-xs text-white disabled:opacity-40">{handoverSubmitted ? "Dismiss" : "Cancel"}</button></div>
    </div> : proposal === "deliveryQuote" && deliveryQuote ? <div className="mt-3 space-y-3 rounded-xl border border-amber-200/25 bg-amber-200/5 p-3" role="group" aria-label="Review delivery quote" data-testid="admin-gaffer-delivery-quote-proposal">
      <div className="text-sm text-amber-100"><strong>Prepare a delivery quote?</strong><p className="mt-1 text-xs text-neutral-300">Choose the delivery type and enter the full address. The existing calculator will post the priced quote to this renter’s chat.</p><p className="mt-1 text-xs text-neutral-300">Nothing changes until the renter accepts the terms and pays any amount due.</p></div>
      <fieldset disabled={busy || deliverySubmitted} className="space-y-2 text-xs text-neutral-200"><legend className="mb-1 font-medium text-neutral-300">Delivery type</legend>
        <label className="flex min-h-11 items-center gap-2 rounded-lg border border-white/10 bg-black/20 px-3 py-2"><input type="radio" name={`gaffer-delivery-${bookingId}`} checked={deliveryQuote.legs === "one_way"} onChange={() => setDeliveryQuote(current => current ? { ...current, legs: "one_way", requestId: crypto.randomUUID() } : current)} className="accent-[#d5a474]" />One-way · renter returns items at the agreed meeting point</label>
        <label className="flex min-h-11 items-center gap-2 rounded-lg border border-white/10 bg-black/20 px-3 py-2"><input type="radio" name={`gaffer-delivery-${bookingId}`} checked={deliveryQuote.legs === "round_trip"} onChange={() => setDeliveryQuote(current => current ? { ...current, legs: "round_trip", requestId: crypto.randomUUID() } : current)} className="accent-[#d5a474]" />Delivery and collection</label>
      </fieldset>
      <label className="block text-xs text-neutral-300">Full delivery address<textarea aria-label="Delivery quote address" rows={2} maxLength={300} value={deliveryQuote.address} readOnly={busy || deliverySubmitted} onChange={event => setDeliveryQuote(current => current ? { ...current, address: event.target.value.slice(0, 300), requestId: crypto.randomUUID() } : current)} placeholder="Street, town, postcode" className="mt-1 w-full rounded-lg border border-white/15 bg-black/20 px-3 py-2 text-sm text-white read-only:text-white/65" autoComplete="street-address" /></label>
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
