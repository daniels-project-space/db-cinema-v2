"use client";
import { ChatAttachmentPreview } from "./ChatAttachmentPreview";
import styles from "./RentalConversation.module.css";
import { CHAT_ATTACHMENT_ACCEPT, CHAT_ATTACHMENT_HELP, CHAT_ATTACHMENT_LIMIT, CHAT_PHONE_IMAGE_SOURCE_LIMIT, CHAT_TEXT_LIMIT, isChatAttachmentNameMatched, isChatAttachmentType, isChatImageType, isConvertiblePhoneImage } from "../../../shared/chatAttachmentPolicy";
import { SmartImage } from "@/components/SmartImage";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useMutation, useQuery, useAction } from "convex/react";
import { api } from "@cvx/_generated/api";
import { RentalAdditionApproval } from "./RentalAdditionApproval";
import {RentalPricePanel} from "./RentalPricePanel";
import { rentalTitle } from "@/lib/rentalPresentation";
import { SavedCardCharges } from "./SavedCardCharges";
import { RENTAL_STAGE_LABELS } from "@/lib/rentalPresentation";
import { ChatAvatar, GafferIcon } from "./ChatIdentity";
import { RentalCreditOffer } from "./RentalCreditOffer";
import { BookingReview } from "@/components/account/BookingReview";
import { RentalExtensionPanel } from "./RentalExtensionPanel";
import { RentalVerificationSummary } from "./RentalVerificationSummary";
import { RentalDeliveryQuoteApproval } from "./RentalDeliveryQuoteApproval";
import { AttachmentAdminControls } from "./AttachmentAdminControls";
import { RentalSwapApproval } from "./RentalSwapApproval";
import { ActiveExchangeEstimate } from "./ActiveExchangeEstimate";
import { createCleanChatImage } from "@/lib/chatImageCopy";
import { attachmentRetryKey, attachmentSourceIdentity, clearAttachmentRetryKey, isPublishedUploadMismatch } from "@/lib/chatAttachmentRetry";
import { HumanHandoffOffer } from "./HumanHandoffOffer";
import { GafferExtensionOfferCard } from "./GafferExtensionOfferCard";
import { ChatAperture } from "./ChatAperture";
import { ChatErrorBoundary } from "./ChatErrorBoundary";
import { createClientRequestId } from "@/lib/clientRequestId";
import { clearCompletedChatAttempt, recoveredDraftMatches, sendDirectChat } from "@/lib/chatSendRecovery";
import { approvedCheckoutCartPath, approvedStripeCheckoutUrl, removeRedundantBusinessEmailLines, resolveRentalChatLink, stripeCheckoutDeadline } from "@/lib/chatLinks";
import { useConservativeServerClock } from "@/lib/useConservativeServerClock";
import { GafferCatalogueCards } from "./GafferCatalogueCards";
import { GafferSelectionSummary } from "./GafferSelectionControls";
import { BUSINESS_CONTACT_EMAIL } from "../../../shared/businessEmail";
import { renterFacingError } from "@/lib/renterFacingError";
import { EmailLink } from "@/components/EmailLink";
import { FormattedChatMessage, type FormattedChatLinkResolver } from "@/components/chat/FormattedChatMessage";
import { dismissChatNotificationOffer, isChatNotificationOfferDismissed, visibleChatNotificationOfferAnchor } from "@/lib/chatNotificationOffer";
import { AutomatedRentalMessageCard } from "./AutomatedRentalMessageCard";
import { retryVisibleChatRead } from "@/lib/chatReadRetry";
import { gafferAddonRequestDraftKey } from "../../../shared/gafferAddonRequestDraft";

type RentalConversationProps = {
  token: string;
  bookingId?: string;
  accountId?: string;
  admin?: boolean;
  renterDisplayName?: string | null;
  title: string;
  stage: string;
  stageLabel?: string;
  verificationWindowClosed?: boolean;
  escalated?: boolean;
  tools?: React.ReactNode;
  adminActions?: React.ReactNode;
  openRevision?: number;
  historyTarget?: { id: string; revision: number } | null;
  bookingSummary?: { heading?: string; items?: { index?: number; title: string; qty: number; heroImage?: string | null; imageSources?: string[] }[]; dates: string; count: number; handover?: string };
  handoverDetails?: { phone: string; pickupAddress?: string | null; returnAddress?: string | null; pickupInstructions?: string | null; fulfilment: "pickup" | "delivery" };
  workspaceIdentity?: { name?: string | null; phone?: string | null; photo?: string | null; privatePortrait?: React.ReactNode; membershipLabel?: string | null; encoreLabel?: string | null; verified?: boolean };
  renterWorkspace?: boolean;
  starred?: boolean;
  starDisabled?: boolean;
  onStar?: () => void;
};

function mapsDirectionsHref(address?: string | null) {
  const destination = address?.trim();
  if (!destination || destination.length > 240) return null;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`;
}

function renterActionButtonLabel(kind: string, handoverKind?: string) {
  if (kind === "handover") return handoverKind === "return" ? "Choose a return time" : handoverKind === "pickup" ? "Choose a pickup time" : "Choose a time to change";
  if (kind === "extension") return "Choose extension dates";
  if (kind === "dates") return "Choose rental dates";
  if (kind === "delivery") return "See delivery options";
  if (kind === "cancel") return "View cancellation options";
  return "Review refund options";
}

function stageTone(label: string): "positive" | "attention" | "neutral" {
  if (["Verification approved", "On hire", "Returned"].includes(label)) return "positive";
  if (/verification|documents|awaiting|cancelled/i.test(label)) return "attention";
  return "neutral";
}

function ChatMessageText({ text, allowAdminNavigation = false }: { text: string; allowAdminNavigation?: boolean }) {
  const displayText = removeRedundantBusinessEmailLines(text, BUSINESS_CONTACT_EMAIL);
  const resolveLink: FormattedChatLinkResolver = (rawUrl, suppliedLabel) =>
    resolveRentalChatLink(rawUrl, suppliedLabel, { allowAdminNavigation });
  return <FormattedChatMessage text={displayText} resolveLink={resolveLink} tone="rental" />;
}

function hasDedicatedMessageCard(meta: any, admin: boolean) {
  if (meta?.kind === "attachment") return typeof meta.attachmentId === "string" && meta.attachmentId.length > 0;
  if (meta?.kind === "extension_request" || meta?.kind === "extension_payment") {
    return Array.isArray(meta.items) && meta.items.length > 0;
  }
  if (meta?.kind === "late_extension_offer") return true;
  if (!admin && meta?.kind === "delivery_quote") return typeof meta.quoteId === "string" && meta.quoteId.length > 0;
  if (!admin && (meta?.kind === "rental_item_swap" || meta?.type === "rental_item_swap")) return typeof meta.swapId === "string" && meta.swapId.length > 0;
  if (!admin && meta?.kind === "active_exchange_estimate") return typeof meta.exchangeId === "string" && meta.exchangeId.length > 0;
  return false;
}

export function LateExtensionOffer({ token, meta, admin, status, statusText, paymentUrl, paymentCardVisible, earlier }: { token: string; meta: any; admin: boolean; status?: string; statusText?: string; paymentUrl?: string | null; paymentCardVisible?: boolean; earlier?: boolean }) {
  const validAmount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
  const validCustom = meta.customFee == null || typeof meta.customFee.description === "string" && validAmount(meta.customFee.amountPence);
  const valid = typeof meta.requestId === "string" && meta.requestId.length > 0 && typeof meta.fingerprint === "string" && /^[a-f0-9]{64}$/.test(meta.fingerprint) && typeof meta.amount === "number" && Number.isFinite(meta.amount) && meta.amount > 0 && [meta.latePence, meta.extensionPence, meta.discountPence].every(validAmount) && validCustom && meta.discountPence <= meta.extensionPence && Math.round(meta.amount * 100) === meta.latePence + meta.extensionPence - meta.discountPence + (meta.customFee?.amountPence ?? 0) && Number.isSafeInteger(meta.targetEnd) && Number.isFinite(new Date(meta.targetEnd).getTime()) && typeof meta.returnTime === "string" && Array.isArray(meta.items) && meta.items.length > 0 && meta.items.every((item: any) => typeof item?.title === "string" && Number.isSafeInteger(item.qty) && item.qty > 0 && (item.imageSources == null || Array.isArray(item.imageSources)));
  return <section data-testid="late-extension-offer" aria-label="Late rental extension offer" className="mt-3 max-w-3xl overflow-hidden rounded-[26px] border border-white/20 bg-[radial-gradient(ellipse_at_100%_100%,rgba(169,111,49,.2),transparent_42%),linear-gradient(145deg,#292a2c,#17181b_48%,#1c1b1b)] p-4 shadow-[inset_0_1px_rgba(255,255,255,.1),0_16px_40px_rgba(0,0,0,.25)] sm:p-6">
    <div className="text-center"><ChatAperture /><p className="mt-1 text-[10px] font-semibold uppercase tracking-[.15em] text-amber-100/70">{earlier ? "Earlier extension" : "Rental update"}</p><h4 className="mt-2 text-xl font-semibold tracking-tight text-white">Extra time for your kit</h4></div>
    {valid ? <>
      <div className={`mt-4 grid gap-2 ${meta.items.length > 1 ? "sm:grid-cols-2" : "grid-cols-1"}`}>{meta.items.map((item: any, index: number) => <article key={`${item.lineIndex ?? index}`} className="flex min-w-0 items-center gap-3 rounded-2xl border border-white/10 bg-black/20 p-3">
        <SmartImage fit="contain" src={item.imageSources?.[0]} fallbackSources={item.imageSources?.slice(1)} alt={`${rentalTitle(item.title)} listing photo`} className="h-16 w-[68px] shrink-0 rounded-xl bg-white/[0.025]" /><div className="min-w-0"><p className="break-words text-xs font-semibold text-white/90">{item.qty}× {rentalTitle(item.title)}</p>{Number.isSafeInteger(item.coveredEnd) && Number.isFinite(new Date(item.coveredEnd).getTime()) && item.coveredEnd <= meta.targetEnd && typeof item.coveredTime === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(item.coveredTime) && <p data-testid="late-covered-until" className="mt-1 text-[11px] text-white/65">{status === "applied" ? "Late time covered until" : "Proposed late time covers until"} {new Date(item.coveredEnd).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })} · {item.coveredTime} London</p>}<p className="mt-1 text-[11px] text-white/65">{status === "applied" ? "Extension return" : "Proposed return"} {new Date(meta.targetEnd).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })} · {meta.returnTime} London</p></div>
      </article>)}</div>
      <dl className="mt-4 space-y-2.5 rounded-2xl border border-white/10 bg-gradient-to-br from-white/[.06] to-black/20 p-4 text-xs leading-relaxed text-white/75 shadow-[inset_0_1px_rgba(255,255,255,.04)]"><div className="flex justify-between gap-3"><dt className="min-w-0 [overflow-wrap:anywhere]">Overdue rental time{Number.isSafeInteger(meta.lateDays) && meta.lateDays > 0 && meta.lateDays <= 30 ? ` · ${meta.lateDays} day${meta.lateDays === 1 ? "" : "s"}` : ""}</dt><dd className="shrink-0 font-medium text-white/90">£{(meta.latePence / 100).toFixed(2)}</dd></div><div className="flex justify-between gap-3"><dt className="min-w-0 [overflow-wrap:anywhere]">Additional extension</dt><dd className="shrink-0 font-medium text-white/90">£{(meta.extensionPence / 100).toFixed(2)}</dd></div>{meta.discountPence > 0 && <div className="flex justify-between gap-3 text-emerald-200"><dt className="min-w-0 [overflow-wrap:anywhere]">Extension savings</dt><dd className="shrink-0 font-medium">−£{(meta.discountPence / 100).toFixed(2)}</dd></div>}{typeof meta.customFee?.description === "string" && validAmount(meta.customFee.amountPence) && meta.customFee.amountPence > 0 && <div className="flex justify-between gap-3"><dt className="min-w-0 [overflow-wrap:anywhere]">{meta.customFee.description}</dt><dd className="shrink-0 font-medium text-white/90">£{(meta.customFee.amountPence / 100).toFixed(2)}</dd></div>}</dl>
      <div className="mt-4 flex items-center justify-between gap-3 rounded-2xl border border-amber-100/20 bg-white/[.05] px-4 py-3"><span className="text-xs text-white/75">Offer total</span><strong className="text-xl font-semibold text-amber-100">£{meta.amount.toFixed(2)}</strong></div>
      <p data-testid="late-extension-status" role="status" className="mt-3 text-xs leading-relaxed text-white/70">{status === "applied" ? earlier ? "Earlier extension: Your extension is confirmed. Check the current request above for newer changes." : "Your extension is confirmed." : status === "pending" || status === "approved" || status === "awaiting_payment" ? "The original return time remains in place until the extension is confirmed." : statusText ?? "Checking offer status…"}</p>
      {!admin && (status === "pending" || status === "approved") && <LateExtensionAccept token={token} requestId={meta.requestId} fingerprint={meta.fingerprint} />}
      {!admin && status === "awaiting_payment" && paymentUrl && !paymentCardVisible && <a data-testid="late-extension-payment-link" href={paymentUrl} target="_blank" rel="noopener noreferrer" className="mt-4 inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 py-2 text-sm font-semibold text-[#17120d] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Continue to secure payment</a>}
      {!admin && status === "awaiting_payment" && !paymentUrl && <p className="mt-3 text-xs text-amber-100/75">Payment link unavailable · ask us here for a new link.</p>}
    </> : <p role="status" className="mt-3 text-xs text-amber-100/75">Offer details are unavailable. Please ask the team for an updated offer.</p>}
  </section>;
}

function LateExtensionAccept({ token, requestId, fingerprint }: { token: string; requestId: string; fingerprint: string }) {
  const accept = useAction((api as any).rentalExtensionPayments.acceptLateAndPay);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function pay() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await accept({ token, requestId, expectedFingerprint: fingerprint });
      const url = approvedStripeCheckoutUrl(result?.url);
      if (!url) throw new Error("The secure payment link is unavailable. Please ask the team for help.");
      window.location.assign(url);
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : "";
      setError(/failed to fetch|networkerror|network request failed|timed? ?out|connection (?:was )?lost/i.test(message)
        ? "We couldn't confirm whether the offer was accepted or a payment link was created. Check this chat or ask the team before trying again."
        : renterFacingError(failure, "We couldn't confirm whether the offer was accepted. Check this chat or ask the team before trying again."));
      setBusy(false);
    }
  }
  return <><button type="button" data-testid="late-extension-accept" onClick={() => void pay()} disabled={busy} className="mt-4 inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 py-2 text-sm font-semibold text-[#17120d] disabled:opacity-50">{busy ? "Opening secure payment…" : "Accept and pay securely"}</button>{error && <p role="alert" className="mt-2 text-xs text-amber-100/80">{error}</p>}</>;
}

export function RentalConversation(props: RentalConversationProps) {
  return <ChatErrorBoundary key={`${props.admin ? "admin" : "renter"}:${props.bookingId ?? props.accountId ?? "general"}`}><RentalConversationContent {...props} /></ChatErrorBoundary>;
}

function RentalConversationContent({
  token,
  bookingId,
  accountId,
  admin = false,
  renterDisplayName,
  title,
  stage,
  stageLabel,
  verificationWindowClosed = false,
  escalated = false,
  tools,
  adminActions,
  openRevision = 0,
  historyTarget,
  bookingSummary,
  handoverDetails,
  workspaceIdentity: providedWorkspaceIdentity,
  renterWorkspace = false,
  starred = false,
  starDisabled = false,
  onStar,
}: RentalConversationProps) {
  const workspaceIdentity = admin ? providedWorkspaceIdentity : undefined;
  const thread = useQuery(api.rentalChat.messages, {
    token,
    bookingId: bookingId as any,
    accountId: accountId as any,
    admin,
    paginationOpts: { numItems: 50, cursor: null },
  });
  const latestRenterMessage = admin && thread && "page" in thread
    ? thread.page.find((message: any) => message.sender === "renter")
    : null;
  const emailReplyContext = latestRenterMessage?.meta?.channel === "email" &&
    typeof latestRenterMessage.meta.emailThreadId === "string" &&
    typeof latestRenterMessage.meta.emailMessageId === "string"
    ? {
        threadId: latestRenterMessage.meta.emailThreadId,
        emailMessageId: latestRenterMessage.meta.emailMessageId,
        chatMessageId: latestRenterMessage._id,
      }
    : null;
  const emailThreadStatus = useQuery(api.emailInbox.adminThread, admin && emailReplyContext
    ? { token, threadId: emailReplyContext.threadId as any }
    : "skip");
  const emailReplyDeliveryStatus = admin && emailReplyContext && emailThreadStatus?.authorized
    ? emailThreadStatus.replyDeliveryStatus
    : null;
  const emailReplyStatusLoading = !!(admin && emailReplyContext && emailThreadStatus === undefined);
  const emailReplyPaused = !!(admin && emailReplyContext && (emailReplyStatusLoading || emailReplyDeliveryStatus));
  const extensionState = useQuery(api.rentalExtensions.state, bookingId
    ? { token, bookingId: bookingId as any, admin }
    : "skip");
  const extensionClock = useConservativeServerClock(extensionState?.requests.some(request => ["pending", "approved", "awaiting_payment"].includes(request.status) && request.expiresAt) ? extensionState.serverNow : undefined, JSON.stringify([token, bookingId, admin]));
  const extensionPaymentRequestIdsInChat = thread && "page" in thread
    ? thread.page.flatMap((message: any) => message.meta?.kind === "extension_payment" && Array.isArray(message.meta.items) && message.meta.items.length > 0 && typeof message.meta.requestId === "string" ? [message.meta.requestId] : [])
    : [];
  const renterPhone = admin ? workspaceIdentity?.phone ?? (thread && "renter" in thread ? thread.renter?.phone : null) : null;
  const dialablePhone = renterPhone?.replace(/[^\d+]/g, "");
  const [before, setBefore] = useState<string | undefined>();
  const older = useQuery(
    api.rentalChat.messages,
    before
      ? {
          token,
          bookingId: bookingId as any,
          accountId: accountId as any,
          admin,
          paginationOpts: { numItems: 50, cursor: before },
        }
      : "skip",
  );
  const [history, setHistory] = useState<any[]>([]);
  const [text, setText] = useState("");
  const draftText = useRef(text);
  draftText.current = text;
  const [handoverExpanded, setHandoverExpanded] = useState(false);
  const [draftReadyKey, setDraftReadyKey] = useState<string | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [emojiError, setEmojiError] = useState(false);
  const [busy, setBusy] = useState(false);
  const checkAttachmentsAvailability = useAction(api.chatAttachments.availability);
  const [attachmentsAvailable, setAttachmentsAvailable] = useState(false);
  const [attachmentsAvailabilityChecked, setAttachmentsAvailabilityChecked] = useState(false);
  const [attachmentBusy, setAttachmentBusy] = useState(false);
  const attachmentOperation = useRef<object | null>(null);
  const [attachmentFeedback, setAttachmentFeedback] = useState<"checking" | "pending" | "rejected" | "unavailable" | "mismatch" | null>(null);
  const [attachmentRetry, setAttachmentRetry] = useState<{ file: File; clean: boolean; prepared?: File } | null>(null);
  const [cleanCandidate, setCleanCandidate] = useState<File | null>(null);
  const [phoneCandidate, setPhoneCandidate] = useState<{file: File; scope: string} | null>(null);
  const [switchBlocked, setSwitchBlocked] = useState(false);
  useEffect(() => {
    if (admin) return;
    const showWarning = () => setSwitchBlocked(true);
    window.addEventListener("dbc:chat-switch-blocked", showWarning);
    return () => window.removeEventListener("dbc:chat-switch-blocked", showWarning);
  }, [admin]);
  useEffect(() => {
    if (!busy && !attachmentBusy && !attachmentRetry && !cleanCandidate && !phoneCandidate) setSwitchBlocked(false);
  }, [busy, attachmentBusy, attachmentRetry, cleanCandidate, phoneCandidate]);
  useEffect(() => {
    if (admin) return;
    const checkUnsaved = (event: Event) => {
      const detail = (event as CustomEvent<{ blocked: boolean; attachmentsOnly?: boolean }>).detail;
      if (detail && ((!detail.attachmentsOnly && text.length > 0) || busy || attachmentBusy || attachmentOperation.current || attachmentRetry || cleanCandidate || phoneCandidate)) detail.blocked = true;
    };
    window.addEventListener("dbc:check-unsaved-chat", checkUnsaved);
    return () => window.removeEventListener("dbc:check-unsaved-chat", checkUnsaved);
  }, [admin, text, busy, attachmentBusy, attachmentRetry, cleanCandidate, phoneCandidate]);
  useEffect(() => {
    if (admin || !(busy || attachmentBusy || attachmentRetry || cleanCandidate || phoneCandidate)) return;
    const protectUpload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", protectUpload);
    return () => window.removeEventListener("beforeunload", protectUpload);
  }, [admin, busy, attachmentBusy, attachmentRetry, cleanCandidate, phoneCandidate]);
  const composer = useRef<HTMLElement>(null);
  const attachmentInput = useRef<HTMLInputElement>(null);
  const attachmentKeys = useRef(new Map<string, string>());
  useEffect(() => {
    let active = true;
    let pending = false;
    setAttachmentsAvailable(false);
    setAttachmentsAvailabilityChecked(false);
    const refresh = () => {
      if (pending || document.visibilityState === "hidden") return;
      pending = true;
      void checkAttachmentsAvailability({ token, admin, bookingId: bookingId as any, accountId: accountId as any })
        .then(ready => { if (active) { setAttachmentsAvailable(ready === true); setAttachmentsAvailabilityChecked(true); } })
        .catch(() => { if (active) { setAttachmentsAvailable(false); setAttachmentsAvailabilityChecked(true); } })
        .finally(() => { pending = false; });
    };
    refresh();
    const interval = window.setInterval(refresh, 5 * 60_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [checkAttachmentsAvailability, token, admin, bookingId, accountId]);
  useEffect(() => {
    const prefill = (event: Event) => {
      const detail = (event as CustomEvent<{ text?: string; bookingId?: string }>).detail;
      const nextText = detail?.text?.trim();
      if (admin || !bookingId || detail?.bookingId !== bookingId || !nextText) return;
      const previous = draftText.current;
      const combined = previous.endsWith(nextText) ? previous : previous.trim() ? `${previous.trimEnd()}\n\n${nextText}` : nextText;
      if (combined.length > 2000) {
        setError("Your draft is too long to add this request. Shorten it first; nothing was lost.");
        return;
      }
      draftText.current = combined;
      setText(combined);
      setError(null);
      requestAnimationFrame(() => { composer.current?.scrollIntoView({ behavior: "smooth", block: "end" }); composerInput.current?.focus(); });
    };
    window.addEventListener("dbc:prefill-rental-message", prefill);
    return () => window.removeEventListener("dbc:prefill-rental-message", prefill);
  }, [admin, bookingId]);
  useEffect(() => { if (cleanCandidate || phoneCandidate) composer.current?.scrollIntoView({ block: "end" }); }, [cleanCandidate, phoneCandidate]);
  const [error, setError] = useState<string | null>(null);
  const draftReplies = useAction(api.gaffer.ownerDrafts);
  const sendEmailOwnerReply = useAction(api.emailInbox.sendChatOwnerReply);
  const [drafting, setDrafting] = useState(false);
  const [drafts, setDrafts] = useState<{ messageId: string | null; drafts: { label: string; text: string }[] } | null>(null);
  const emailReplyAttempt = useRef<{ key: string; context: string; text: string; forceRepeat: boolean } | null>(null);
  const [repeatEmail, setRepeatEmail] = useState<{ scope: string; context: string; text: string } | null>(null);
  const [separateSend, setSeparateSend] = useState<{ scope: string; context: string; text: string; channel: "chat" | "email"; id: string; forceRepeat: boolean } | null>(null);
  const locallyConfirmedSend = useRef<string | null>(null);
  const scopeKey = JSON.stringify([token, admin, bookingId ?? null, accountId ?? null]);
  const draftStorageKey = accountId
    ? `dbc-chat-draft-v1:${admin ? "admin" : "renter"}:${encodeURIComponent(accountId)}:${encodeURIComponent(bookingId ?? "support")}`
    : bookingId
      ? `dbc-chat-draft-v1:${admin ? "admin" : "renter"}:booking:${encodeURIComponent(bookingId)}`
      : null;
  const gafferAddonDraftStorageKey = !admin && accountId && bookingId
    ? gafferAddonRequestDraftKey(accountId, bookingId)
    : null;
  const scope = useRef({ key: scopeKey });
  if (scope.current.key !== scopeKey) scope.current = { key: scopeKey };
  useLayoutEffect(() => {
    const invalidate = () => { scope.current = { key: scope.current.key }; };
    const changeScope = () => {
      invalidate();
      attachmentOperation.current = null;
      setAttachmentBusy(false);
      setAttachmentRetry(null);
      setCleanCandidate(null);
      setPhoneCandidate(null);
      setAttachmentFeedback(null);
    };
    window.addEventListener("dbc:chat-scope-changing", changeScope);
    return () => {
      window.removeEventListener("dbc:chat-scope-changing", changeScope);
      invalidate();
    };
  }, [admin]);
  const sendContext = emailReplyContext ? `${emailReplyContext.threadId}:${emailReplyContext.emailMessageId}:${emailReplyContext.chatMessageId}` : "direct";
  const crossPending = !!separateSend && separateSend.scope === scopeKey && separateSend.context === sendContext && separateSend.text === text.trim();
  const sendRenter = useMutation(api.chat.send),
    sendOwner = useMutation(api.rentalChat.sendOwner),
    read = useMutation(api.rentalChat.markRead);
  const directSendScope = accountId ? { token, accountId: accountId as any, bookingId: bookingId as any, admin } : "skip";
  const directAttempt = useQuery(api.rentalChat.getSendAttempt, directSendScope);
  const beginDirectSend = useMutation(api.rentalChat.beginSendAttempt);
  const reconcileDirectSend = useMutation(api.rentalChat.reconcileScopeSendAttempt);
  const acknowledgeDirectSend = useMutation(api.rentalChat.ackSendAttempt);
  const human = useMutation(api.chat.requestHuman),
    resume = useMutation(api.chat.resumeGaffer),
    handler = useMutation(api.rentalChat.setHandler);
  const [handoffBusy, setHandoffBusy] = useState(false);
  useEffect(() => { setHandoffBusy(false); }, [bookingId, accountId]);
  const [visible, setVisible] = useState<string | null>(null);
  const container = useRef<HTMLElement>(null);
  useEffect(() => {
    const latest = thread?.page[0]?._id;
    let inView = false;
    const refresh = () =>
      setVisible(
        inView && document.visibilityState === "visible"
          ? (latest ?? null)
          : null,
      );
    const observer = new IntersectionObserver(
      (entries) => {
        inView = !!entries[0]?.isIntersecting;
        refresh();
      },
      { threshold: 0.1 },
    );
    const element = latest
      ? container.current?.querySelector(`[data-message-id="${latest}"]`)
      : null;
    if (element) observer.observe(element);
    else setVisible(null);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [thread?.page[0]?._id, scopeKey]);
  const body = useRef<HTMLDivElement>(null);
  const pinnedToLatest = useRef(true);
  const composerInput = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const input = composerInput.current;
    if (!input) return;
    const resize = () => {
      input.style.height = "0px";
      const limit = Math.max(52, Math.min(144, window.innerHeight * 0.2));
      const desiredHeight = input.scrollHeight + input.offsetHeight - input.clientHeight;
      input.style.height = `${Math.min(desiredHeight, limit)}px`;
      input.style.overflowY = desiredHeight > limit ? "auto" : "hidden";
    };
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [text, scopeKey]);
  const useReply = (value: string) => {
    const previous = draftText.current;
    const suggestion = value.trim();
    if (!suggestion) return;
    if (previous.trim() === suggestion || previous.trimEnd().endsWith(`\n\n${suggestion}`)) {
      composerInput.current?.focus();
      return;
    }
    const combined = previous.trim() ? `${previous}\n\n${suggestion}` : suggestion;
    if (combined.length > 2000) {
      setError("This suggestion won't fit in your draft. Shorten the draft first; nothing was removed.");
      return;
    }
    setSeparateSend(null);
    draftText.current = combined;
    setText(combined);
    setError(null);
    composerInput.current?.focus();
  };
  useEffect(() => {
    if (!openRevision || !thread || admin && historyTarget) return;
    const frame = requestAnimationFrame(() => {
      container.current?.scrollIntoView({ block: "start", behavior: "auto" });
      if (body.current) body.current.scrollTop = body.current.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, [openRevision, bookingId, accountId, thread !== undefined, admin, historyTarget]);
  const lastRead = useRef<string>("");
  useEffect(() => {
    setHistory([]);
    setBefore(undefined);
    let restoredDraft = "";
    let restoredDraftError: string | null = null;
    if (draftStorageKey) {
      try {
        restoredDraft = window.sessionStorage.getItem(draftStorageKey) ?? "";
      } catch {}
    }
    if (gafferAddonDraftStorageKey) {
      try {
        const pendingValue = window.sessionStorage.getItem(gafferAddonDraftStorageKey);
        if (pendingValue) {
          window.sessionStorage.removeItem(gafferAddonDraftStorageKey);
          const pending = JSON.parse(pendingValue);
          const age = Date.now() - pending?.createdAt;
          const pendingText = typeof pending?.text === "string" ? pending.text.trim() : "";
          if (pending?.version === 1 && pending.accountId === accountId && pending.bookingId === bookingId && Number.isSafeInteger(pending.createdAt) && age >= 0 && age <= 10 * 60_000 && pendingText) {
            const combined = restoredDraft.trim() ? `${restoredDraft.trimEnd()}\n\n${pendingText}` : pendingText;
            if (combined.length <= 2000) restoredDraft = combined;
            else restoredDraftError = "Your existing draft is too long to add this rental request. Shorten it, then choose the request button again.";
          }
        }
      } catch {
        try { window.sessionStorage.removeItem(gafferAddonDraftStorageKey); }
        catch {}
      }
    }
    setText(restoredDraft.slice(0, 2000));
    setDraftReadyKey(draftStorageKey);
    setEmojiOpen(false);
    setEmojiError(false);
    setError(restoredDraftError);
    setDrafts(null);
    setRepeatEmail(null);
    setSeparateSend(null);
    setBusy(false);
    setAttachmentBusy(false);
    attachmentOperation.current = null;
    setAttachmentFeedback(null);
    setAttachmentRetry(null);
    setCleanCandidate(null);
    setPhoneCandidate(null);
    attachmentKeys.current.clear();
    setDrafting(false);
    setVisible(null);
    pinnedToLatest.current = true;
    lastRead.current = "";
  }, [scopeKey, draftStorageKey, gafferAddonDraftStorageKey, accountId, bookingId]);
  useEffect(() => {
    if (!draftStorageKey || draftReadyKey !== draftStorageKey) return;
    try {
      if (text) window.sessionStorage.setItem(draftStorageKey, text.slice(0, 2000));
      else window.sessionStorage.removeItem(draftStorageKey);
    } catch {}
  }, [text, draftStorageKey, draftReadyKey]);
  useEffect(() => () => { scope.current = { key: scope.current.key }; }, []);
  useEffect(() => {
    if (older?.page)
      setHistory((h) =>
        [
          ...new Map([...older.page, ...h].map((m) => [m._id, m])).values(),
        ].sort((a, b) => a.at - b.at),
      );
  }, [older]);
  useEffect(() => {
    const last = thread?.page[0]?._id;
    if (last && visible === last && last !== lastRead.current) {
      const requestedScope = scope.current;
      return retryVisibleChatRead(() => read({
        token,
        bookingId: bookingId as any,
        accountId: accountId as any,
        admin,
        through: last,
      }), () => {
        if (scope.current === requestedScope) lastRead.current = last;
      });
    }
  }, [thread?.page[0]?._id, bookingId, accountId, token, admin, read, visible]);
  async function submit(forceRepeat = false, separateId?: string) {
    if (!text.trim() || busy || emailReplyPaused) return;
    if (separateId ? !crossPending || separateSend?.id !== separateId || separateSend.forceRepeat !== forceRepeat : crossPending) return;
    const requestedScope = scope.current;
    const submitted = text.trim();
    setBusy(true);
    setError(null);
    try {
      if (admin) {
        if (emailReplyContext) {
          if (!accountId || directAttempt === undefined) throw Error("Check the previous direct chat message before replying by email.");
          const contextKey = `${emailReplyContext.threadId}:${emailReplyContext.emailMessageId}:${emailReplyContext.chatMessageId}`;
          if (forceRepeat && (!repeatEmail || repeatEmail.scope !== scopeKey || repeatEmail.context !== contextKey || repeatEmail.text !== submitted)) throw Error("The email or reply changed. Review it before sending again.");
          let attempt = emailReplyAttempt.current;
          if (!attempt || attempt.context !== contextKey || attempt.text !== submitted || attempt.forceRepeat !== forceRepeat) {
            attempt = { key: createClientRequestId(), context: contextKey, text: submitted, forceRepeat };
            emailReplyAttempt.current = attempt;
          }
          const result = await sendEmailOwnerReply({
            token,
            threadId: emailReplyContext.threadId as any,
            emailMessageId: emailReplyContext.emailMessageId as any,
            chatMessageId: emailReplyContext.chatMessageId as any,
            replyId: attempt.key,
            text: submitted,
            ...(forceRepeat ? { forceRepeat: true } : {}),
            ...(separateId ? { separateFromChatRequestId: separateId } : {}),
          });
          if (result.uncertain) throw new Error("Delivery unclear — check before sending again.");
          if (result.alreadySent) {
            if (scope.current === requestedScope) { setSeparateSend(null); setRepeatEmail({ scope: scopeKey, context: contextKey, text: submitted }); setError("An identical reply was already accepted. No new email was sent."); }
            clearCompletedChatAttempt(emailReplyAttempt, attempt);
            return;
          }
          if (!result.ok) throw new Error(result.busy ? "This email reply is already being sent. Wait a moment, then refresh." : "The email reply could not be confirmed.");
          if (result.duplicate && scope.current === requestedScope) setError("An identical reply was already accepted for this email. No new email was sent; acceptance does not confirm delivery.");
          clearCompletedChatAttempt(emailReplyAttempt, attempt);
          if (scope.current === requestedScope) setRepeatEmail(null);
        } else {
          if (!accountId) throw Error("Conversation identity is unavailable.");
          if (directAttempt === undefined) throw Error("Message recovery is still loading.");
          const result = await sendDirectChat(submitted, textDigest => beginDirectSend({ token, bookingId: bookingId as any, accountId: accountId as any, admin: true, textDigest, proposedRequestId: createClientRequestId(), ...(separateId ? { separateFromEmailMessageId: separateId as any } : {}) }), requestId => sendOwner({ token, bookingId: bookingId as any, accountId: accountId as any, text: submitted, requestId }), () => scope.current === requestedScope);
          if (result.state === "scope_changed") return;
          if (result.state === "already_sent") { if (scope.current === requestedScope) setError("This message was already sent. Check the conversation before sending the same text again."); return; }
          locallyConfirmedSend.current = result.requestId;
        }
      } else {
        if (!accountId) throw Error("Conversation identity is unavailable.");
        if (directAttempt === undefined) throw Error("Message recovery is still loading.");
        const result = await sendDirectChat(submitted, textDigest => beginDirectSend({ token, bookingId: bookingId as any, accountId: accountId as any, admin: false, textDigest, proposedRequestId: createClientRequestId() }), requestId => sendRenter({ token, bookingId: bookingId as any, text: submitted, requestId }), () => scope.current === requestedScope);
        if (result.state === "scope_changed") return;
        if (result.state === "already_sent") { if (scope.current === requestedScope) setError("This message was already sent. Check the conversation before sending the same text again."); return; }
        locallyConfirmedSend.current = result.requestId;
      }
      if (scope.current === requestedScope) { setSeparateSend(null); setText(current => current.trim() === submitted ? "" : current); }
    } catch (e: any) {
      const data = e?.data;
      if (scope.current === requestedScope && admin && data?.code === "OWNER_CROSS_CHANNEL_REVIEW" && ((emailReplyContext && data.channel === "chat" && typeof data.requestId === "string" && data.requestId) || (!emailReplyContext && data.channel === "email" && typeof data.messageId === "string" && data.messageId))) {
        setSeparateSend({ scope: scopeKey, context: sendContext, text: submitted, channel: data.channel, id: data.channel === "chat" ? data.requestId : data.messageId, forceRepeat });
        setError(null);
      } else if (scope.current === requestedScope) setError(admin && emailReplyContext ? e.message ?? "The email reply could not be confirmed. Check before sending again." : "We couldn’t confirm whether your message was sent. Check the conversation before sending again.");
    } finally {
      if (scope.current === requestedScope) setBusy(false);
    }
  }
  async function checkPendingDirectSend() {
    if (!accountId || !directAttempt || busy) return;
    const requestedScope = scope.current; setBusy(true); setError(null);
    try {
      const submitted = text.trim();
      const result = await reconcileDirectSend({ token, bookingId: bookingId as any, accountId: accountId as any, admin, requestId: directAttempt.requestId });
      if (!result) throw Error("Message recovery could not be confirmed.");
      if (scope.current !== requestedScope) return;
      if (result.state === "sent") {
        const matches = await recoveredDraftMatches(submitted, directAttempt.textDigest, () => scope.current === requestedScope);
        if (matches === null) return;
        if (matches) setText(current => current.trim() === submitted ? "" : current);
      }
      setError(result.state === "sent" ? "The earlier message was sent. Check the conversation before sending another." : result.state === "abandoned" ? "The earlier message was not sent. You can review your draft and send it." : "No earlier message needs checking.");
    } catch { if (scope.current === requestedScope) setError("Couldn’t check the earlier message. Keep this conversation open and try checking again."); }
    finally { if (scope.current === requestedScope) setBusy(false); }
  }
  async function clearConfirmedDirectSend() {
    if (!accountId || !directAttempt || directAttempt.state !== "sent" || busy) return;
    const requestedScope = scope.current; setBusy(true); setError(null);
    try {
      const result = await acknowledgeDirectSend({ token, bookingId: bookingId as any, accountId: accountId as any, admin, requestId: directAttempt.requestId });
      if (scope.current === requestedScope && !result.cleared) setError("The message status changed. Check the conversation again.");
    } catch { if (scope.current === requestedScope) setError("Couldn’t clear the message check. Check the conversation and try again."); }
    finally { if (scope.current === requestedScope) setBusy(false); }
  }
  function attachmentUrl(extra: Record<string, string>) {
    const origin = process.env.NEXT_PUBLIC_CONVEX_URL?.replace(".convex.cloud", ".convex.site");
    if (!origin) throw Error("Attachments are unavailable.");
    const params = new URLSearchParams({ ...(bookingId ? { bookingId } : {}), ...(accountId ? { accountId } : {}), ...(admin ? { admin: "1" } : {}), ...extra });
    return `${origin}/chat-attachment?${params}`;
  }
  async function uploadAttachment(file?: File, clean = false, prepared?: File) {
    if (!file || attachmentBusy || attachmentOperation.current || !attachmentsAvailable) return;
    const requestedScope = scope.current;
    const operation = {};
    attachmentOperation.current = operation;
    setAttachmentBusy(true); setError(null); setCleanCandidate(null); setAttachmentFeedback("checking"); setAttachmentRetry(null);
    let upload = prepared ?? file;
    let retryPrepared = prepared;
    try {
      const phoneImage = isConvertiblePhoneImage(file.type, file.name);
      const supportedType = isChatAttachmentType(file.type) || phoneImage;
      const matchingExtension = phoneImage || isChatAttachmentNameMatched(file.name, file.type);
      if (!file.size || file.size > (phoneImage ? CHAT_PHONE_IMAGE_SOURCE_LIMIT : CHAT_ATTACHMENT_LIMIT) || !supportedType || !matchingExtension || file.type === "text/plain" && file.size > CHAT_TEXT_LIMIT || clean && !isChatImageType(file.type)) {
        if (scope.current === requestedScope) { setAttachmentFeedback(null); setError(CHAT_ATTACHMENT_HELP); }
        return;
      }
      const fileDigest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()))).map(part => part.toString(16).padStart(2, "0")).join("");
      const sourceDigest = await attachmentSourceIdentity(fileDigest, file.name, file.type);
      const scopeDigest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(requestedScope.key)))).map(part => part.toString(16).padStart(2, "0")).join("");
      if (scope.current !== requestedScope) return;
      if (!prepared && (clean || phoneImage)) {
        try {
          upload = await createCleanChatImage(file, phoneImage ? "converted" : "cleaned");
        } catch {
          if (scope.current === requestedScope) {
            setAttachmentFeedback(null);
            setAttachmentRetry(null);
            setError(phoneImage ? "Your browser could not read this phone photo. Save or share it as a JPG or PNG and try again." : "The clean image copy could not be prepared. Choose another photo and try again.");
          }
          return;
        }
      }
      if (scope.current !== requestedScope) return;
      retryPrepared = upload;
      const fingerprint = JSON.stringify([sourceDigest, clean]);
      let storage: Storage | null = null;
      try { storage = window.sessionStorage; } catch {}
      const key = attachmentKeys.current.get(fingerprint) ?? attachmentRetryKey(storage, scopeDigest, sourceDigest, clean, () => Array.from(crypto.getRandomValues(new Uint8Array(16))).map(byte => byte.toString(16).padStart(2, "0")).join(""), fileDigest);
      attachmentKeys.current.set(fingerprint, key);
      const response = await fetch(attachmentUrl({ key }), { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": upload.type, "X-Chat-Filename": encodeURIComponent(upload.name.slice(0, 120)) }, body: upload });
      if (!response.ok) {
        if (scope.current !== requestedScope) return;
        if (response.status === 409) {
          const mismatch = await isPublishedUploadMismatch(response);
          if (scope.current !== requestedScope) return;
          if (mismatch) {
            attachmentKeys.current.delete(fingerprint);
            clearAttachmentRetryKey(storage, scopeDigest, sourceDigest, clean, key, fileDigest);
          }
          setAttachmentFeedback(mismatch ? "mismatch" : "pending");
          setAttachmentRetry({ file, clean, prepared: upload }); return;
        }
        if (response.status === 422) { setAttachmentFeedback("rejected"); if (!clean && isChatImageType(file.type)) setCleanCandidate(file); return; }
        if (response.status === 503) { setAttachmentFeedback("unavailable"); setAttachmentRetry({ file, clean, prepared: upload }); return; }
        if (response.status === 410) { setAttachmentFeedback(null); setError("This rental's attachment retention period has ended. Please contact the team in account support instead."); return; }
        if (response.status === 413 || response.status === 415) { setAttachmentFeedback(null); setError(CHAT_ATTACHMENT_HELP); return; }
        setAttachmentFeedback("unavailable");
        setAttachmentRetry({ file, clean, prepared: upload });
        setError("We couldn’t confirm whether the file was shared. Check the chat before retrying, or ask the team for help.");
        return;
      }
      if (scope.current === requestedScope) { attachmentKeys.current.delete(fingerprint); clearAttachmentRetryKey(storage, scopeDigest, sourceDigest, clean, key, fileDigest); setAttachmentFeedback(null); }
    } catch (e) { if (scope.current === requestedScope) { setAttachmentFeedback("unavailable"); setAttachmentRetry({ file, clean, prepared: retryPrepared }); setError(admin ? e instanceof Error ? e.message : "The attachment result could not be confirmed." : "We couldn’t confirm whether the file was shared. Check the chat before retrying."); } }
    finally {
      if (attachmentOperation.current === operation) attachmentOperation.current = null;
      if (scope.current === requestedScope) setAttachmentBusy(false);
    }
  }
  async function handoff() {
    if (handoffBusy) return;
    const requestedScope = scope.current;
    setHandoffBusy(true);
    setError(null);
    try {
      if (admin)
        await handler({
          token,
          bookingId: bookingId as any,
          accountId: accountId as any,
          gaffer: thread?.escalated ?? escalated,
        });
      else if (thread?.escalated ?? escalated) await resume({ token, bookingId: bookingId as any });
      else throw Error("Gaffer must offer a team handoff before it can be requested.");
    } catch (e: any) {
      if (scope.current === requestedScope) setError(admin ? e.message : renterFacingError(e, "The team request could not be updated. Please try again."));
    } finally {
      if (scope.current === requestedScope) setHandoffBusy(false);
    }
  }
  async function suggest() {
    const requestedScope = scope.current;
    setDrafting(true);
    setError(null);
    try {
      const result = await draftReplies({ token, bookingId: bookingId as any, accountId: accountId as any });
      if (scope.current === requestedScope) setDrafts(result);
    } catch (e: any) {
      if (scope.current === requestedScope) setError(admin ? e.message ?? "Drafts unavailable." : renterFacingError(e, "Gaffer suggestions are unavailable. Please try again."));
    } finally { if (scope.current === requestedScope) setDrafting(false); }
  }
  const messages = [
    ...new Map(
      [...history, ...(thread?.page ?? [])].map((m) => [m._id, m]),
    ).values(),
  ].sort((a, b) => a.at - b.at);
  const historyNavigation = useRef<{ key: string; cursors: Set<string>; done: boolean; batch: number }>({ key: "", cursors: new Set(), done: false, batch: 0 });
  const [historyFindBatch, setHistoryFindBatch] = useState(0);
  const [historyFindStatus, setHistoryFindStatus] = useState<"searching" | "paused" | "unavailable" | "found">("searching");
  useEffect(() => {
    if (!admin || !historyTarget || !thread) return;
    const key = `${scopeKey}:${historyTarget.id}:${historyTarget.revision}`;
    if (historyNavigation.current.key !== key) historyNavigation.current = { key, cursors: new Set(), done: false, batch: historyFindBatch };
    const navigation = historyNavigation.current;
    if (navigation.done) return;
    pinnedToLatest.current = false;
    if (messages.some(message => String(message._id) === historyTarget.id)) {
      navigation.done = true;
      setHistoryFindStatus("found");
      requestAnimationFrame(() => {
        if (historyNavigation.current.key !== key) return;
        const element = [...(body.current?.querySelectorAll<HTMLElement>("[data-message-id]") ?? [])]
          .find(node => node.dataset.messageId === historyTarget.id);
        element?.scrollIntoView({ block: "center", behavior: "auto" });
      });
      return;
    }
    if (before && !older) return;
    if (older?.page.some((message: any) => String(message._id) === historyTarget.id)) return;
    const page = before ? older : thread;
    const cursor = page?.continueCursor;
    if (!page || page.isDone || !cursor || navigation.cursors.has(cursor)) {
      navigation.done = true;
      setHistoryFindStatus("unavailable");
      return;
    }
    if (navigation.batch !== historyFindBatch) {
      navigation.batch = historyFindBatch;
      navigation.cursors.clear();
    }
    if (navigation.cursors.size >= 5) {
      setHistoryFindStatus("paused");
      return;
    }
    setHistoryFindStatus("searching");
    navigation.cursors.add(cursor);
    setBefore(cursor);
  }, [admin, historyTarget, scopeKey, thread, older, before, messages, historyFindBatch]);
  const invitationId = !admin && thread?.notificationPromptMessageId
    ? String(thread.notificationPromptMessageId)
    : null;
  const visibleInvitationId = visibleChatNotificationOfferAnchor(messages, invitationId);
  const invitationAccount = !admin && thread && "notificationScope" in thread ? thread.notificationScope : null;
  const [notificationDeviceStatus, setNotificationDeviceStatus] = useState<"unknown" | "active" | "inactive" | "unavailable">("unknown");
  const [notificationPlatform, setNotificationPlatform] = useState<"ios" | "browser">("browser");
  useEffect(() => {
    const agent = navigator.userAgent;
    const isIPad = navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
    const installed = window.matchMedia("(display-mode: standalone)").matches || !!(navigator as Navigator & { standalone?: boolean }).standalone;
    setNotificationPlatform((/iPhone|iPad|iPod/i.test(agent) || isIPad) && !installed ? "ios" : "browser");
  }, []);
  useEffect(() => {
    if (admin) return;
    setNotificationDeviceStatus("unknown");
    const receive = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (!invitationAccount || detail?.accountId !== String(invitationAccount)) return;
      const status = detail.status;
      if (status === "active" || status === "inactive" || status === "unknown" || status === "unavailable") setNotificationDeviceStatus(status);
      if (status === "active" && invitationAccount) {
        setNotificationInvitation(current => current ? { ...current, visible: false } : current);
      }
    };
    const resetOffer = (event: Event) => {
      if (invitationAccount && (event as CustomEvent).detail === String(invitationAccount)) setNotificationInvitation(current => current ? { ...current, visible: !isChatNotificationOfferDismissed(String(invitationAccount)) } : current);
    };
    window.addEventListener("dbc:renter-notification-status", receive);
    window.addEventListener("dbc:chat-notification-offer-reset", resetOffer);
    window.dispatchEvent(new Event("dbc:request-renter-notification-status"));
    return () => { window.removeEventListener("dbc:renter-notification-status", receive); window.removeEventListener("dbc:chat-notification-offer-reset", resetOffer); };
  }, [admin, token, invitationAccount]);
  const [notificationInvitation, setNotificationInvitation] = useState<{ id: string; visible: boolean } | null>(null);
  useEffect(() => {
    if (!invitationId || !invitationAccount || notificationDeviceStatus !== "inactive") { setNotificationInvitation(null); return; }
    const dismissed = isChatNotificationOfferDismissed(String(invitationAccount));
    setNotificationInvitation({ id: invitationId, visible: !dismissed });
  }, [invitationId, invitationAccount, notificationDeviceStatus]);
  function scrollLatestAndNotificationIntoView() {
    const scroller = body.current;
    if (!scroller || !pinnedToLatest.current) return;
    if (scroller.querySelector('[data-testid="renter-rental-tools"] form')) return;
    const renderedMessages = scroller.querySelectorAll<HTMLElement>("[data-message-id]");
    const latestMessage = renderedMessages.item(renderedMessages.length - 1);
    if (!latestMessage) {
      scroller.scrollTop = scroller.scrollHeight;
      return;
    }
    const viewport = scroller.getBoundingClientRect();
    const latestBounds = latestMessage.getBoundingClientRect();
    const invitation = scroller.querySelector<HTMLElement>('[aria-label="Chat notifications"]');
    const rentalItems = scroller.querySelector<HTMLElement>('[data-testid="rental-items-in-chat"]');
    const renterActions = !admin ? scroller.querySelector<HTMLElement>('[data-testid="renter-chat-controls"]') : null;
    const invitationBounds = invitation?.getBoundingClientRect();
    const targetBottom = invitationBounds ? invitationBounds.bottom + 3 : renterActions?.getBoundingClientRect().bottom ?? rentalItems?.getBoundingClientRect().bottom ?? latestBounds.bottom;
    const needed = invitationBounds
      ? invitationBounds.top < viewport.top + 2
        ? invitationBounds.top - viewport.top - 2
        : Math.max(0, targetBottom - viewport.bottom)
      : Math.max(0, targetBottom - viewport.bottom);
    const keepLatestVisible = Math.max(0, latestBounds.top - viewport.top);
    scroller.scrollTop += invitation ? needed : renterActions || rentalItems ? needed : Math.min(needed, keepLatestVisible);
    if (!admin && workspacePresentation) {
      const contentScroller = scroller.parentElement;
      const contentBounds = contentScroller?.getBoundingClientRect();
      const composerTop = composer.current?.getBoundingClientRect().top;
      const messagesBottom = scroller.getBoundingClientRect().bottom;
      const safeBottom = Math.min(contentBounds?.bottom ?? composerTop ?? messagesBottom, composerTop ?? messagesBottom) - 2;
      if (contentScroller && getComputedStyle(contentScroller).overflowY !== "visible" && messagesBottom > safeBottom) {
        contentScroller.scrollTop += messagesBottom - safeBottom;
      }
    }

    // On narrow account workspaces, the latest rental card can pin the scroll
    // position while leaving the oldest bubble only partly visible under the
    // profile header. Keep the newest content in view, but snap that clipped
    // bubble fully above the scrollport so it never reads as header overlap.
    if (admin && workspaceIdentity && window.matchMedia("(max-width: 600px)").matches) {
      const oldestMessage = renderedMessages.item(0);
      if (oldestMessage) {
        const scrollportTop = scroller.getBoundingClientRect().top;
        const oldestBounds = oldestMessage.getBoundingClientRect();
        if (oldestBounds.top < scrollportTop && oldestBounds.bottom > scrollportTop) {
          scroller.dataset.chatClearance = "true";
          const scrollClearance = oldestBounds.bottom - scrollportTop + 4;
          scroller.scrollTop += scrollClearance;
        }
      }
    }
  }
  useEffect(() => {
    const scroller = body.current;
    if (!scroller) return;
    let frame = 0;
    const keepLatestVisible = () => {
      if (!pinnedToLatest.current) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(scrollLatestAndNotificationIntoView);
    };
    const observer = new ResizeObserver(keepLatestVisible);
    const observedMessages = new WeakSet<Element>();
    const observeMessages = () => {
      for (const child of Array.from(scroller.children)) {
        if (observedMessages.has(child)) continue;
        observedMessages.add(child);
        observer.observe(child);
      }
    };
    const contentObserver = new MutationObserver(() => {
      observeMessages();
      keepLatestVisible();
    });
    contentObserver.observe(scroller, { childList: true });
    observer.observe(scroller);
    if (scroller.parentElement) observer.observe(scroller.parentElement);
    observeMessages();
    if (!admin) {
      const renterControls = scroller.parentElement?.querySelector<HTMLElement>('[data-testid="renter-chat-controls"]');
      if (renterControls) observer.observe(renterControls);
    }
    keepLatestVisible();
    return () => {
      cancelAnimationFrame(frame);
      contentObserver.disconnect();
      observer.disconnect();
    };
  }, [thread?.page[0]?._id, scopeKey, notificationInvitation?.id, notificationInvitation?.visible]);
  useEffect(() => {
    if (notificationInvitation?.visible) scrollLatestAndNotificationIntoView();
  }, [notificationInvitation]);
  function dismissNotificationInvitation(openSettings: boolean) {
    if (!invitationId || !invitationAccount) return;
    if (openSettings) {
      window.dispatchEvent(new Event("dbc:open-renter-notifications"));
      return;
    }
    dismissChatNotificationOffer(String(invitationAccount));
    pinnedToLatest.current = true;
    setNotificationInvitation({ id: invitationId, visible: false });
  }
  function scrollToConversationEnd() {
    requestAnimationFrame(() => {
      const scroller = body.current;
      if (scroller) scroller.scrollTop = scroller.scrollHeight;
    });
  }
  function openGafferGearHelp() {
    const rental = bookingId
      ? `About my rental: ${title.slice(0, 48)}${bookingSummary?.dates ? ` (${bookingSummary.dates.slice(0, 32)})` : ""}.`
      : "I'm in my account support chat.";
    const prompt = `${rental} Help me choose extra gear or answer booking questions from my account. For gear: live item cards, a quote and availability check. Ask for missing dates and pickup/return times. Don’t change a booking; a basket is not a reservation.`;
    window.dispatchEvent(new CustomEvent("dbc:open-gaffer-chat", { detail: { prompt, bookingId } }));
  }
  const teamHandling = thread?.escalated ?? escalated;
  const latestConversationMessage = [...messages].reverse().find(message => message.sender === "renter" || message.sender === "bot" || message.sender === "owner");
  const latestHumanOfferMessage = [...messages].reverse().find(message => !(message.sender === "system" && message.meta?.kind === "rental_chat_reminder"));
  const latestExtensionOffer = latestConversationMessage?.meta?.extensionOffer;
  const hasExtensionOffer = !admin && latestConversationMessage?.sender === "bot" && !!latestExtensionOffer && [latestExtensionOffer.items, latestExtensionOffer.availableItems, latestExtensionOffer.unavailableItems].some((items: any) => Array.isArray(items) && items.length > 0);
  const workspacePresentation = !!workspaceIdentity || (!admin && renterWorkspace);
  const pickupDirectionsHref = mapsDirectionsHref(handoverDetails?.pickupAddress);
  const returnDirectionsHref = mapsDirectionsHref(handoverDetails?.returnAddress);
  const replyState = thread && "replyState" in thread ? thread.replyState : null;
  return (
    <section
      ref={container}
      data-conversation-scope={bookingId ? `rental:${bookingId}` : `support:${accountId ?? "self"}`}
      data-role={admin ? "admin" : "renter"}
      className={`${styles.conversation} ${tools && admin ? styles.withTools : ""} ${workspacePresentation ? styles.workspace : ""}`}
    >
      <header className={styles.header}>
        <div className={styles.identity}>
          {workspaceIdentity ? <div className={styles.workspaceAvatar} data-testid={admin ? "admin-chat-avatar" : undefined} data-verified={workspaceIdentity.verified === true}>
            <ChatAvatar sender={admin ? "renter" : "owner"} name={workspaceIdentity.name ?? (thread && "renter" in thread ? thread.renter?.name : null)} photo={workspaceIdentity.photo ?? (thread && "renter" in thread ? thread.renter?.photo : null)} />
            {!workspaceIdentity.photo && !(thread && "renter" in thread && thread.renter?.photo) && workspaceIdentity.privatePortrait}
            {workspaceIdentity.verified && <span className={styles.verifiedCheck} role="img" aria-label="Verification current"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m4 8 2.5 2.5L12 5"/></svg></span>}
          </div> : admin ? <ChatAvatar sender="renter" name={thread && "renter" in thread ? thread.renter?.name ?? renterDisplayName : renterDisplayName} photo={thread && "renter" in thread ? thread.renter?.photo : null} /> : <ChatAvatar sender="owner" />}
          <div><p className={styles.eyebrow}>{admin ? "Rental conversation" : "Your rental team"}</p>
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
              <h3 data-testid={workspaceIdentity ? "admin-chat-profile-name" : undefined}>{workspaceIdentity?.name || (admin ? (thread && "renter" in thread ? thread.renter?.name : null) || renterDisplayName || "Guest renter" : "DB Cinema Rentals")}</h3>
              {admin && thread && "caseArchivedAt" in thread && thread.caseArchivedAt && <span data-testid="case-chat-archive" className="rounded-full border border-amber-200/20 bg-amber-100/[.06] px-2 py-0.5 text-[10px] font-medium tracking-wide text-amber-100/80">Case archive</span>}
              {workspaceIdentity?.phone && <span data-testid="admin-chat-phone" className={styles.workspacePhone}>{workspaceIdentity.phone}</span>}
            </div>
            {workspaceIdentity && <div className={styles.identityBadges}>{workspaceIdentity.membershipLabel && <span>{workspaceIdentity.membershipLabel}</span>}{workspaceIdentity.encoreLabel && <span>{workspaceIdentity.encoreLabel}</span>}</div>}
            {!workspaceIdentity && <p className={styles.supportStatus}><span />{teamHandling ? "Team handling your conversation" : "Gaffer available · team can join"}</p>}
            {!admin && teamHandling && <p className="mt-1 max-w-sm text-xs leading-relaxed text-white/45">The team has your enquiry. Add any other details here; replies will appear in this conversation.</p>}
          </div>
        </div>
        <div className={styles.headerActions}>
          {workspaceIdentity && adminActions}
          {!admin && <div className={styles.renterHeaderShortcuts}>
            {!teamHandling && <button type="button" data-testid="rental-gaffer-gear-help" aria-label="Ask Gaffer about gear, dates or a quote" title="Ask Gaffer about gear, dates or a quote" onClick={openGafferGearHelp} className={styles.renterHeaderShortcut}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m12 3 1.2 5.8L19 10l-5.8 1.2L12 17l-1.2-5.8L5 10l5.8-1.2L12 3Z"/><path d="m19 15 .6 2.4L22 18l-2.4.6L19 21l-.6-2.4L16 18l2.4-.6L19 15Z"/></svg><span className={styles.renterHeaderShortcutText}>Ask Gaffer</span>
            </button>}
            {!notificationInvitation?.visible && <button type="button" data-testid="renter-notification-settings" aria-label="Notification settings" title="Notification settings" onClick={() => window.dispatchEvent(new Event("dbc:open-renter-notifications"))} className={styles.renterHeaderShortcut}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0v5l-2 3v1h16v-1l-2-3V8ZM9 20h6"/></svg><span className={styles.renterHeaderShortcutText}>Alerts</span>
            </button>}
          </div>}
          {workspaceIdentity && onStar && <button type="button" onClick={onStar} disabled={starDisabled} aria-pressed={starred} aria-label={starred ? "Remove customer from starred" : "Star customer"} className={styles.starButton}><svg viewBox="0 0 24 24" fill={starred ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="m12 2.5 2.9 5.9 6.5.9-4.7 4.6 1.1 6.5-5.8-3.1-5.8 3.1 1.1-6.5-4.7-4.6 6.5-.9L12 2.5Z"/></svg></button>}{renterPhone && dialablePhone && /^\+?\d+$/.test(dialablePhone) && <a className={workspaceIdentity ? styles.workspaceCall : styles.phone} href={`tel:${dialablePhone}`} aria-label={`Call ${workspaceIdentity?.name || (thread && "renter" in thread ? thread.renter?.name : null) || "renter"} at ${renterPhone}`} title={renterPhone}>{workspaceIdentity ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M5 3h3l2 5-2 1.5a14 14 0 0 0 6.5 6.5l1.5-2 5 2v3a2 2 0 0 1-2 2C10.2 20.5 3.5 13.8 3 5a2 2 0 0 1 2-2Z" /></svg> : <>{renterPhone} <span aria-hidden="true">·</span></>}<span className={workspaceIdentity ? styles.workspaceCallLabel : undefined}>Call</span></a>}
        {workspaceIdentity ? <details className={styles.headerMenu}><summary aria-label="Conversation actions" title="Conversation actions">•••</summary><div><p>{teamHandling ? "Gaffer is paused; this chat is with the team." : "Gaffer can reply to this chat."}</p><p>Switching posts a status update, not a reply. Gaffer may resume after four hours without team activity.</p><button type="button" onClick={handoff} disabled={handoffBusy} className={styles.handoff}>{handoffBusy ? "Updating…" : teamHandling ? "Resume Gaffer replies" : "Pause Gaffer for the team"}</button></div></details> : (admin || teamHandling) && <button onClick={handoff} disabled={handoffBusy} className={styles.handoff}>
          {handoffBusy ? "Updating…" : admin ? teamHandling ? "Resume Gaffer replies" : "Pause Gaffer for the team" : "Return chat to Gaffer"}
        </button>}</div>
      </header>
      {!admin && handoverDetails && <section className={styles.handoverDetails} data-testid="renter-handover-details" data-expanded={handoverExpanded} aria-label="Confirmed collection and contact details">
        <button type="button" className={styles.handoverToggle} aria-expanded={handoverExpanded} onClick={() => setHandoverExpanded(value => !value)}>
          <span><strong>{handoverDetails.fulfilment === "delivery" ? "Delivery & return" : "Pickup & return"}</strong><small>{handoverDetails.pickupAddress || handoverDetails.returnAddress || "Contact details"}</small></span><span aria-hidden="true">{handoverExpanded ? "Close" : "Details"}</span>
        </button>
        <div className={styles.handoverLocations}>
          {handoverDetails.pickupAddress && handoverDetails.returnAddress && handoverDetails.pickupAddress === handoverDetails.returnAddress
            ? <div data-same-location="true"><span>{handoverDetails.fulfilment === "delivery" ? "Delivery & return" : "Pickup & return"}</span><strong>{handoverDetails.pickupAddress}</strong>{pickupDirectionsHref && <a data-testid="renter-handover-map-link" href={pickupDirectionsHref} target="_blank" rel="noopener noreferrer" aria-label="Directions to pickup and return in Google Maps">Directions ↗</a>}</div>
            : <>{handoverDetails.pickupAddress && <div><span>{handoverDetails.fulfilment === "delivery" ? "Delivery to" : "Pickup"}</span><strong>{handoverDetails.pickupAddress}</strong>{pickupDirectionsHref && <a data-testid="renter-handover-map-link" href={pickupDirectionsHref} target="_blank" rel="noopener noreferrer" aria-label={`Directions to ${handoverDetails.fulfilment === "delivery" ? "delivery" : "pickup"} in Google Maps`}>Directions ↗</a>}</div>}{handoverDetails.returnAddress && <div><span>Return / drop-off</span><strong>{handoverDetails.returnAddress}</strong>{returnDirectionsHref && <a data-testid="renter-handover-return-map-link" href={returnDirectionsHref} target="_blank" rel="noopener noreferrer" aria-label="Directions to the return location in Google Maps">Directions ↗</a>}</div>}</>}
          {handoverDetails.pickupInstructions && <p>{handoverDetails.pickupInstructions}</p>}
          {handoverDetails.fulfilment === "delivery" && !handoverDetails.returnAddress && <p>Return location to be confirmed. Please ask the team in this chat.</p>}
        </div>
        <a href={`tel:${handoverDetails.phone.replace(/[^\d+]/g, "")}`} aria-label={`Call Leo at ${handoverDetails.phone}`}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M5 3h3l2 5-2 1.5a14 14 0 0 0 6.5 6.5l1.5-2 5 2v3a2 2 0 0 1-2 2C10.2 20.5 3.5 13.8 3 5a2 2 0 0 1 2-2Z" /></svg><span>Call Leo</span><strong>{handoverDetails.phone}</strong></a>
      </section>}
      <div className={`management-conversation-main ${styles.main}`}>
      <div className={styles.mainContent}>
      {(!workspaceIdentity || bookingId) && <div className={styles.bookingStrip}>
        <div>{!workspaceIdentity && <h4 title={title}>{title}</h4>}<p>{bookingSummary ? `${bookingSummary.dates} · ${bookingSummary.count} ${bookingSummary.count === 1 ? "listing" : "listings"}` : bookingId ? "Messages, collection and return" : "Account support and enquiries"}</p>{bookingSummary?.handover && <p>{bookingSummary.handover}</p>}</div>
        <span className={styles.stage} data-testid="rental-stage" data-tone={stageTone(stageLabel ?? RENTAL_STAGE_LABELS[stage] ?? stage)}>{stageLabel ?? RENTAL_STAGE_LABELS[stage] ?? stage}</span>
        {bookingId && admin && workspaceIdentity && !tools && <details className={styles.workspaceRentalDetails}><summary aria-label="Manage extension and rental price">Extension &amp; price</summary><div><RentalExtensionPanel key={bookingId} token={token} bookingId={bookingId} admin /><RentalPricePanel key={`price-${bookingId}`} token={token} bookingId={bookingId} admin /></div></details>}
      </div>}
      {bookingId && (!admin || !tools) && !workspaceIdentity && <RentalVerificationSummary bookingId={bookingId} token={token} admin={admin}/>}
      {!admin && bookingId && (
        <RentalAdditionApproval token={token} bookingId={bookingId} />
      )}
      {bookingId && (!admin || !tools) && !workspaceIdentity && <RentalExtensionPanel key={bookingId} token={token} bookingId={bookingId} admin={admin} showTrigger={!hasExtensionOffer} paymentRequestsInChat={extensionPaymentRequestIdsInChat} />}
      {bookingId && (!admin || !tools) && !workspaceIdentity && <RentalPricePanel key={`price-${bookingId}`} token={token} bookingId={bookingId} admin={admin}/>}
      {!admin && bookingId && <SavedCardCharges token={token} bookingId={bookingId} />}
      <div
        ref={body}
        className={`management-conversation-messages ${styles.messages}`}
        onScroll={(event) => {
          const element = event.currentTarget;
          pinnedToLatest.current = element.scrollHeight - element.clientHeight - element.scrollTop < 64;
        }}
        aria-live="polite"
        aria-label="Rental conversation"
      >
        {admin && historyTarget && historyFindStatus === "paused" && <button type="button" onClick={() => setHistoryFindBatch(value => value + 1)} className="self-center rounded-full border border-amber-200/30 px-4 py-2 text-xs text-amber-100">Search more older messages</button>}
        {admin && historyTarget && historyFindStatus === "unavailable" && <p role="status" className="self-center text-xs text-white/50">This message is no longer available in this conversation.</p>}
        {!admin && notificationDeviceStatus === "inactive" && invitationId && !visibleInvitationId && notificationInvitation?.id === invitationId && notificationInvitation.visible && <div className={styles.notificationCard} aria-label="Chat notifications"><span className={styles.notificationIcon} aria-hidden="true">✦</span><div className={styles.notificationCopy}><strong>Chat alerts</strong><p>Open setup to enable chat alerts. On iPhone or iPad, add this site to your Home Screen first.</p><div><button type="button" onClick={() => dismissNotificationInvitation(true)}>Set up chat alerts</button><button type="button" onClick={() => dismissNotificationInvitation(false)}>Not now</button></div></div></div>}
        {!(older?.isDone ?? thread?.isDone ?? true) && (
          <button
            onClick={() =>
              setBefore(older?.continueCursor ?? thread?.continueCursor)
            }
            className="self-center rounded-full border border-white/10 px-4 py-2 text-xs text-white/50"
          >
            Earlier messages
          </button>
        )}
        {thread === undefined ? (
          <p className="m-auto text-sm text-white/30">Loading conversation…</p>
        ) : !messages.length ? (
          <div className="m-auto max-w-xs text-center">
            <p className="font-display text-lg text-white/85">
              {admin ? "No messages yet." : "A home for your rental."}
            </p>
            <p className="mt-2 text-sm leading-relaxed text-white/40">
              {admin
                ? "Send a reply to start the conversation. Replies here stay with this renter’s account or selected rental."
                : "Ask about your kit, collection or return. Gaffer knows this order, and the team can join when needed."}
            </p>
          </div>
        ) : (
          <>
          {messages.map((m, index) => {
            const date = new Date(m.at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
            const previousDate = index ? new Date(messages[index - 1].at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : null;
            const mine = admin ? m.sender === "owner" : m.sender === "renter";
            const label =
              m.sender === "bot"
                ? "Gaffer"
                : m.sender === "owner"
                  ? "DB Cinema team"
                  : m.sender === "system"
                  ? "Automatic rental update"
                    : admin
                      ? (thread && "renter" in thread ? thread.renter?.name || "Renter" : "Renter")
                      : "You";
            const verificationCard = m.sender === "system" && !admin && Boolean(bookingId) && m.meta?.kind === "verification_update" && ["processing", "verified", "manual_review", "requires_input", "rejected"].includes(m.meta?.status);
            const verificationPickupAttention = m.meta?.status === "verified" && ["unknown", "expires"].includes(m.meta?.pickupIssue);
            const standaloneHandoffMessage = !admin && m.sender === "bot" && m.meta?.offerHuman === true && /^\s*(?:i can ask (?:the )?team to help|would you like (?:me to )?ask (?:the )?team to help|would you like (?:our )?team to join(?: the conversation)?|want (?:our )?team to join)[?.!\s]*$/i.test(m.text);
            const confirmationCard = m.sender === "system" && m.meta?.kind === "booking_confirmation" && (m.meta.stage === "confirmed" || m.meta.stage === "active");
            const reminderCard = m.sender === "system" && m.meta?.kind === "rental_chat_reminder" && ["pickup", "return", "halfway"].includes(m.meta.reminderKind);
            const decisionCard = m.sender === "system" && m.meta?.type === "rental_change_decision" && ["dates", "items", "delivery", "handover", "cancel", "refund", "extension"].includes(m.meta.requestKind) && ["approved", "declined", "closed"].includes(m.meta.outcome ?? m.meta.decision);
            const dedicatedMessageCard = verificationCard || confirmationCard || decisionCard || reminderCard || hasDedicatedMessageCard(m.meta, admin);
            const decisionRequestNames: Record<string, string> = { dates: "Date change", items: "Kit change", delivery: "Delivery", handover: "Pickup / return time", cancel: "Cancellation", refund: "Refund request", extension: "Extension" };
            const decisionOutcome = m.meta?.outcome ?? m.meta?.decision;
            const decisionStatus = decisionOutcome === "closed" ? "Closed · unchanged" : decisionOutcome === "declined" ? "Declined" : m.meta?.requestKind === "refund" ? "Follow-up only" : ["delivery", "items"].includes(m.meta?.requestKind) ? "Quote next" : "Arrange next";
            const decisionTone = decisionOutcome === "declined" || decisionOutcome === "closed" ? "attention" : "neutral";
            const paymentUrl = approvedStripeCheckoutUrl(m.meta?.url);
            const extensionRequest = typeof m.meta?.requestId === "string" ? extensionState?.requests.find(request => request.id === m.meta.requestId) : undefined;
            const extensionDeadline = stripeCheckoutDeadline(extensionRequest?.expiresAt);
            const extensionExpired = extensionRequest?.status === "awaiting_payment" && extensionDeadline !== null && extensionClock !== null && extensionDeadline <= extensionClock;
            const extensionStatus = extensionExpired ? "expired" : extensionRequest?.status === "awaiting_payment" && (extensionDeadline === null || extensionClock === null) ? undefined : extensionRequest?.status;
            const extensionStatusLabel: Record<string, string> = { pending: "Awaiting approval", approved: "Preparing payment", awaiting_payment: "Payment needed", applied: "Confirmed", declined: "Declined", expired: "Expired", withdrawn: "Withdrawn", refund_pending: "Refund processing", refunded: "Refunded" };
            const extensionStatusText = extensionExpired ? "Payment link expired" : extensionStatus ? extensionStatusLabel[extensionStatus] ?? "Status unavailable" : extensionState === undefined || extensionRequest?.status === "awaiting_payment" && extensionDeadline !== null && extensionClock === null ? "Checking status" : "Status unavailable";
            const currentExtensionPaymentUrl = extensionStatus === "awaiting_payment" ? approvedStripeCheckoutUrl(extensionRequest?.url) : null;
            const checkoutCartPath = approvedCheckoutCartPath(m.meta?.path);
            return (<Fragment key={m._id}>
              {date !== previousDate && <p className="management-conversation-date self-stretch text-center text-[10px] text-white/40"><span>{date}</span></p>}
              <div
                data-message-id={m._id}
                data-sender={m.sender}
                data-mine={mine}
                data-catalogue={m.sender === "bot" && Array.isArray(m.meta?.catalogueItems) && m.meta.catalogueItems.length > 0 ? "true" : undefined}
                className={`management-conversation-message ${styles.message} ${admin && historyTarget?.id === String(m._id) ? "rounded-2xl ring-2 ring-amber-300/70" : ""}`}
              >
                <div className={`management-conversation-message-row flex max-w-full items-start gap-2 ${mine ? "flex-row-reverse" : ""}`}>
                {!(m.sender === "system" && !admin) && <ChatAvatar key={`${m.sender}-${thread && "renter" in thread ? thread.renter?.photo : ""}`} sender={m.sender} name={thread && "renter" in thread ? thread.renter?.name : null} photo={thread && "renter" in thread ? thread.renter?.photo : null} />}
                <div className={styles.messageContent}>
                  <div className={styles.messageMeta}><strong>{label}</strong><time dateTime={new Date(m.at).toISOString()}>{new Date(m.at).toLocaleTimeString("en-GB", {hour:"2-digit",minute:"2-digit"})}</time></div>
                <div
                  className={`management-conversation-message-copy min-w-0 max-w-full rounded-2xl border px-4 py-3 text-sm leading-relaxed ${m.sender === "bot" ? "border-emerald-300/15 bg-emerald-300/[0.07] text-emerald-50" : m.sender === "owner" ? "border-accent-300/25 bg-accent-500/15 text-orange-50" : m.sender === "system" ? "border-dashed border-sky-200/20 bg-sky-300/[0.04] text-sky-100/70" : "border-violet-300/20 bg-violet-300/10 text-violet-50"}`}
                  style={dedicatedMessageCard ? { border: 0, background: "transparent", padding: 0 } : undefined}
                >
                  {!verificationCard && !standaloneHandoffMessage && !dedicatedMessageCard && (m.sender === "bot" && Array.isArray(m.meta?.catalogueItems) && m.meta.catalogueItems.length > 0 ? <div data-testid="gaffer-catalogue-intro" className={styles.catalogueIntro}><ChatMessageText text={m.text} /></div> : <ChatMessageText text={m.meta?.kind === "review_invitation" ? m.text.replace(/\s*\[Leave your rental review\]\([^)]*\)/, "") : m.text} allowAdminNavigation={admin && m.sender === "owner"} />)}
                  {m.sender === "bot" && !admin && bookingId && m.meta?.renterAction?.kind === "verification" && <section data-testid="gaffer-verification-action" aria-label="Verification" className="mt-3 rounded-2xl border border-amber-100/20 bg-gradient-to-br from-white/[.08] to-amber-100/[.04] p-4 text-white shadow-[inset_0_1px_rgba(255,255,255,.08)]"><p className="text-[10px] font-semibold uppercase tracking-[.14em] text-amber-100/70">Your rental</p><p className="mt-1 text-sm font-semibold">Verification and uploads</p><p className="mt-1 text-xs leading-relaxed text-white/65">Check the latest status and available next steps.</p><a data-testid="gaffer-verification-open" href={`/account/verification/${encodeURIComponent(bookingId)}`} className="mt-3 inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 py-2 text-xs font-semibold text-[#17120d] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">View verification ↗</a></section>}
                  {m.sender === "bot" && !admin && bookingId && tools && m.meta?.renterAction?.kind === "items" && <section data-testid="gaffer-items-action" aria-label="Equipment change" className="mt-3 rounded-2xl border border-amber-100/20 bg-gradient-to-br from-white/[.08] to-amber-100/[.04] p-4 text-white shadow-[inset_0_1px_rgba(255,255,255,.08)]"><p className="text-[10px] font-semibold uppercase tracking-[.14em] text-amber-100/70">Your rental</p><p className="mt-1 text-sm font-semibold">Request an equipment change</p><p className="mt-1 text-xs leading-relaxed text-white/65">Choose the items and tell us what you need. The team will review your request.</p><button type="button" data-testid="gaffer-items-open" onClick={() => window.dispatchEvent(new CustomEvent("dbc:open-renter-request", { detail: { bookingId, kind: "items" } }))} className="mt-3 min-h-11 w-full rounded-xl bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 py-2 text-xs font-semibold text-[#17120d] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Choose items</button></section>}
                  {m.sender === "bot" && !admin && bookingId && tools && ["handover", "dates", "delivery", "cancel", "refund", "extension"].includes(m.meta?.renterAction?.kind) && <section data-testid="gaffer-renter-action" aria-label="Rental request" className="mt-3 rounded-2xl border border-amber-100/20 bg-gradient-to-br from-white/[.08] to-amber-100/[.04] p-4 text-white shadow-[inset_0_1px_rgba(255,255,255,.08)]"><p className="text-[10px] font-semibold uppercase tracking-[.14em] text-amber-100/70">Your rental</p><p className="mt-1 text-sm font-semibold">{m.meta.renterAction.kind === "handover" ? m.meta.renterAction.handoverKind === "return" ? "Change return time" : m.meta.renterAction.handoverKind === "pickup" ? "Change pickup time" : "Change pickup or return time" : m.meta.renterAction.kind === "extension" ? "Extend your rental" : m.meta.renterAction.kind === "dates" ? "Change rental dates" : m.meta.renterAction.kind === "delivery" ? "Request delivery" : m.meta.renterAction.kind === "cancel" ? "Review cancellation options" : "Request a refund review"}</p><p className="mt-1 text-xs leading-relaxed text-white/65">Review your options before sending. Nothing changes automatically.</p><button type="button" data-testid="gaffer-renter-action-open" onClick={() => window.dispatchEvent(new CustomEvent(m.meta.renterAction.kind === "extension" ? "dbc:open-rental-extension" : "dbc:open-renter-request", { detail: { bookingId, kind: m.meta.renterAction.kind, handoverKind: m.meta.renterAction.handoverKind } }))} className="mt-3 min-h-11 w-full rounded-xl bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 py-2 text-xs font-semibold text-[#17120d] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">{renterActionButtonLabel(m.meta.renterAction.kind, m.meta.renterAction.handoverKind)}</button></section>}
                  {confirmationCard && m.confirmationSuperseded ? <section data-testid="confirmation-history-card" aria-label="Past booking update" className="mt-1 rounded-2xl border border-white/10 bg-white/[.04] p-4 text-xs leading-relaxed text-white/65"><p className="font-semibold text-white/85">Past booking update</p><p className="mt-1">Your rental status may have changed. Check your current booking for the latest details.</p><details className="mt-2"><summary className="cursor-pointer text-white/75">Read previous update</summary><div className="mt-2"><ChatMessageText text={m.text} /></div></details></section> : confirmationCard && <AutomatedRentalMessageCard eyebrow="Rental update" title={m.meta.stage === "active" ? "Your rental is on hire" : "Your booking is confirmed"} status={m.meta.stage === "active" ? "On hire" : "Confirmed"} tone="success" kind="confirmation" items={Array.isArray(m.meta.items) ? m.meta.items : []} itemCount={m.meta.itemCount}><ChatMessageText text={m.text} allowAdminNavigation={admin} /></AutomatedRentalMessageCard>}
                  {reminderCard && <AutomatedRentalMessageCard eyebrow="Rental reminder" title={m.meta.reminderKind === "pickup" ? "Scheduled handover" : m.meta.reminderKind === "return" ? "Scheduled return" : "Rental check-in"} status={m.reminderNeedsChecking ? "Check latest details" : m.meta.reminderKind === "halfway" ? "Check-in" : "Scheduled"} tone="neutral" kind="reminder" onReply={admin ? undefined : () => { composerInput.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest" }); composerInput.current?.focus(); }}>{m.reminderNeedsChecking && <p data-testid="reminder-history-warning" className="mb-2 text-sm font-medium text-amber-200">Details may have changed since this reminder. Check your booking for the latest.</p>}<ChatMessageText text={m.text} /></AutomatedRentalMessageCard>}
                  {decisionCard && <AutomatedRentalMessageCard eyebrow="Request update" title={decisionRequestNames[m.meta.requestKind] ?? "Rental request"} status={decisionStatus} tone={decisionTone} kind="decision" detailKind={m.meta.requestKind === "refund" ? "refund" : ["dates", "handover"].includes(m.meta.requestKind) ? "reschedule" : undefined}><ChatMessageText text={m.text} allowAdminNavigation={admin} /></AutomatedRentalMessageCard>}
                  {verificationCard && m.verificationSuperseded && <section data-testid="verification-history-card" aria-label="Past verification update" className="mt-1 rounded-2xl border border-white/10 bg-white/[.04] p-4 text-xs leading-relaxed text-white/65"><p className="font-semibold text-white/85">Past verification update</p><p className="mt-1">The status has changed since this update. Check your current verification for the latest details.</p><details className="mt-2"><summary className="cursor-pointer text-white/75">Read previous update</summary><div className="mt-2"><ChatMessageText text={m.text} /></div></details><a href={`/account/verification/${encodeURIComponent(bookingId!)}`} className="mt-3 inline-flex min-h-11 items-center rounded-xl border border-white/15 px-3 font-semibold text-amber-100">View current verification ↗</a></section>}
                  {m.sender === "system" && !admin && bookingId && !m.verificationSuperseded && m.meta?.kind === "verification_update" && m.meta?.status === "processing" && (verificationWindowClosed ? <section data-testid="verification-window-closed-card" aria-label="Verification window passed" className="mt-1 overflow-hidden rounded-2xl border border-amber-200/20 bg-[radial-gradient(ellipse_at_top_left,rgba(252,211,77,.12),transparent_62%),linear-gradient(135deg,rgba(255,255,255,.07),rgba(255,255,255,.025))] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,.08),0_16px_36px_rgba(0,0,0,.2)] backdrop-blur-2xl">
                    <div className="flex items-center gap-3"><span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-amber-200/20 bg-amber-200/[.07] text-amber-100" aria-hidden="true"><svg viewBox="0 0 24 24" className="h-6 w-6" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.6"/><path d="M12 7v5l3 2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/></svg></span><div className="min-w-0 flex-1"><p className="text-[10px] font-semibold uppercase tracking-[.16em] text-amber-100/65">Verification</p><h4 className="mt-1 text-sm font-semibold text-white/90">Window passed</h4><p className="mt-1 text-xs leading-relaxed text-white/55">Online verification is closed for this rental. Message the team for next steps.</p></div></div>
                    <button type="button" data-testid="verification-window-closed-reply" onClick={() => { composerInput.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest" }); composerInput.current?.focus(); }} className="mt-3 inline-flex min-h-[45px] w-full items-center justify-center rounded-xl border border-amber-100/20 bg-gradient-to-r from-amber-100/[.12] to-amber-100/[.05] px-3 py-2 text-xs font-semibold text-amber-50 shadow-[inset_0_1px_rgba(255,255,255,.06)] hover:border-amber-100/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Message the team</button>
                  </section> : <section data-testid="verification-continue-card" aria-label="Continue rental verification" className="mt-1 overflow-hidden rounded-2xl border border-[#dfbd91]/20 bg-[radial-gradient(ellipse_at_top_left,rgba(219,174,122,.16),transparent_62%),linear-gradient(135deg,rgba(255,255,255,.07),rgba(255,255,255,.025))] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,.08),0_16px_36px_rgba(0,0,0,.2)] backdrop-blur-2xl">
                    <div className="flex items-center gap-3">
                      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-[#e5c69f]/20 bg-[#e5c69f]/[.07] text-[#e7c59c]" aria-hidden="true">
                        <svg viewBox="0 0 40 40" className="h-7 w-7 overflow-visible" fill="none">
                          <path d="M4 20s5.7-10 16-10 16 10 16 10-5.7 10-16 10S4 20 4 20Z" stroke="currentColor" strokeWidth="1.7" />
                          <circle cx="20" cy="20" r="6.2" stroke="currentColor" strokeWidth="1.5" />
                          <circle cx="20" cy="20" r="2.4" fill="currentColor" className={styles.verificationEyeIris} />
                          <circle cx="22.4" cy="17.6" r="1" fill="white" fillOpacity=".9" />
                        </svg>
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-[10px] font-semibold uppercase tracking-[.16em] text-[#e7c59c]/65">Verification</p>
                        <h4 className="mt-1 text-sm font-semibold text-white/90">Continue with Didit</h4>
                        <p className="mt-1 text-xs leading-relaxed text-white/55">Your rental is paid, but not confirmed yet.</p>
                      </div>
                    </div>
                    <a data-testid="verification-continue-link" href={`/account/verification/${encodeURIComponent(bookingId)}`} className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-[#f1d0a5]/20 bg-gradient-to-r from-[#e8c39a] to-[#c99769] px-4 py-2 text-xs font-semibold text-[#21170e] shadow-[0_8px_20px_rgba(201,151,105,.16)] transition hover:brightness-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#e8c39a]">
                      Open verification <span aria-hidden="true">↗</span>
                    </a>
                  </section>)}
                  {m.sender === "system" && !admin && bookingId && !m.verificationSuperseded && m.meta?.kind === "verification_update" && ["verified", "manual_review", "requires_input", "rejected"].includes(m.meta?.status) && <section data-testid={`verification-${m.meta.status}-card`} aria-label="Verification update" className={`mt-1 overflow-hidden rounded-2xl border p-4 shadow-[inset_0_1px_0_rgba(255,255,255,.08),0_16px_36px_rgba(0,0,0,.2)] backdrop-blur-2xl ${m.meta.status === "verified" && !verificationPickupAttention ? "border-emerald-200/20 bg-[radial-gradient(ellipse_at_top_left,rgba(110,231,183,.14),transparent_62%),linear-gradient(135deg,rgba(255,255,255,.07),rgba(255,255,255,.025))]" : "border-amber-200/20 bg-[radial-gradient(ellipse_at_top_left,rgba(252,211,77,.12),transparent_62%),linear-gradient(135deg,rgba(255,255,255,.07),rgba(255,255,255,.025))]"}`}>
                    <div className="min-w-0 text-center">
                      <div className="mx-auto flex h-20 items-center justify-center sm:h-24"><div className="scale-[.78] sm:scale-95"><ChatAperture /></div></div>
                      <p className="mt-1 text-[10px] font-semibold uppercase tracking-[.16em] text-white/55">Verification</p>
                      <h4 className="mt-1 break-words text-lg font-semibold leading-snug tracking-tight text-white/90 sm:text-xl">{verificationPickupAttention ? "Verification needs attention" : m.meta.status === "verified" ? "Approved" : m.meta.status === "manual_review" ? "Team review" : m.meta.status === "rejected" ? "Not approved" : verificationWindowClosed ? "Window passed" : "One more step"}</h4>
                      <p className="mt-2 break-words text-sm leading-relaxed text-white/70">{verificationPickupAttention ? m.text : m.meta.status === "verified" ? m.meta.supportPhone && handoverDetails ? m.meta.handoverMode === "pickup" ? "Your collection details are in the booking." : "Your delivery details are in the booking." : "Approval passed. We’re confirming your rental." : m.meta.status === "manual_review" ? "We’ll update you here." : m.meta.status === "rejected" ? "Message the team in this chat to discuss next steps." : verificationWindowClosed ? "Online verification is closed for this rental. Message the team for next steps." : m.text || "Didit needs updated information."}</p>
                    </div>
                    {m.currentVerificationChecks && <div role="list" aria-label="Current document checks" data-testid="chat-verification-checks" className="mt-4 overflow-hidden rounded-2xl border border-white/10 bg-black/15 px-3">
                      {([['identity','Photo ID'],['selfie','Selfie & face match'],['address','Proof of address']] as const).map(([key,label]) => {
                        const state = m.currentVerificationChecks[key];
                        const labelByState: Record<string,string> = { waiting:'Waiting', processing:'Checking', approved:'Passed', requires_input:'Upload needed', review:'Needs review', rejected:'Failed' };
                        return <div key={key} role="listitem" className="flex min-w-0 items-center gap-2 border-b border-white/10 py-3 last:border-b-0"><span aria-hidden="true" className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-amber-200/25 text-amber-100">{state === 'approved' ? '✓' : '·'}</span><span className="min-w-0 flex-1 text-xs text-white/90">{label}</span><span className="rounded-full border border-amber-100/20 bg-amber-100/[.06] px-2 py-1 text-[10px] font-semibold text-amber-100">{labelByState[state] ?? 'Not recorded'}</span></div>;
                      })}
                    </div>}
                    {(m.meta.status === "verified" || m.meta.status === "requires_input" || m.meta.status === "rejected") && <div className="mt-3 flex flex-wrap gap-2">
                      {verificationPickupAttention && <a data-testid="verification-pickup-attention-link" href={`/account/verification/${encodeURIComponent(bookingId)}`} className="inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-[#f1d0a5]/20 bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 py-2 text-xs font-semibold text-[#21170e] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">View verification ↗</a>}
                      {m.meta.status === "verified" && handoverDetails?.fulfilment === "pickup" && !!handoverDetails.pickupAddress && typeof m.meta.pickupMapUrl === "string" && /^https:\/\/www\.google\.com\/maps\/search\//.test(m.meta.pickupMapUrl) && <a href={m.meta.pickupMapUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-10 items-center justify-center rounded-xl border border-emerald-100/20 bg-emerald-100/[.08] px-3 py-2 text-xs font-medium text-emerald-50">Open pickup map ↗</a>}
                      {m.meta.status === "verified" && typeof m.meta.supportPhone === "string" && m.meta.supportPhone === handoverDetails?.phone && /^\+[\d ()-]{8,20}$/.test(m.meta.supportPhone) && <a href={`tel:${m.meta.supportPhone.replace(/[^+\d]/g, "")}`} aria-label={`Call Leo at ${m.meta.supportPhone}`} className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/[.05] px-3 py-2 text-xs font-medium text-white/80"><span>Call Leo</span><span className="text-[10px] text-white/55">{m.meta.supportPhone}</span></a>}
                      {m.meta.status === "requires_input" && (verificationWindowClosed
                        ? <button type="button" data-testid="verification-expired-reply" onClick={() => { composerInput.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest" }); composerInput.current?.focus(); }} className="inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-amber-100/20 bg-gradient-to-r from-amber-100/[.12] to-amber-100/[.05] px-3 py-2 text-xs font-semibold text-amber-50 shadow-[inset_0_1px_rgba(255,255,255,.06)] hover:border-amber-100/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Message the team</button>
                        : <a data-testid="verification-resubmit-link" href={`/account/verification/${encodeURIComponent(bookingId)}`} className="inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-[#f1d0a5]/20 bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 py-2 text-xs font-semibold text-[#21170e] shadow-[inset_0_1px_rgba(255,255,255,.35)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Continue verification ↗</a>)}
                      {m.meta.status === "rejected" && <button type="button" data-testid="verification-rejected-reply" onClick={() => { composerInput.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest" }); composerInput.current?.focus(); }} className="inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-amber-100/20 bg-gradient-to-r from-amber-100/[.12] to-amber-100/[.05] px-3 py-2 text-xs font-semibold text-amber-50 shadow-[inset_0_1px_rgba(255,255,255,.06)] hover:border-amber-100/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Reply in this chat</button>}
                    </div>}
                    {m.meta.status === "rejected" && <details data-testid="verification-rejected-details" className="mt-3 rounded-xl border border-white/10 bg-black/15 px-3 py-2 text-xs text-white/55"><summary className="cursor-pointer font-medium text-white/75">Read full message</summary><p className="mt-2 whitespace-pre-wrap leading-relaxed">{m.text}</p></details>}
                    {m.meta.status === "manual_review" && !verificationWindowClosed && <details data-testid="verification-update-details" className="mt-3 rounded-xl border border-white/10 bg-black/15 px-3 py-2 text-xs text-white/65"><summary className="cursor-pointer font-medium text-white/80">Read update</summary><div className="mt-2 leading-relaxed"><ChatMessageText text={m.text} /></div></details>}
                  </section>}
                  {m.meta?.kind === "extension_request" && Array.isArray(m.meta.items) && m.meta.items.length > 0 && <section data-testid="extension-request-chat-card" aria-label="Rental extension request" className="mt-3 overflow-hidden rounded-[26px] border border-white/20 bg-[radial-gradient(ellipse_at_100%_100%,rgba(169,111,49,.2),transparent_42%),linear-gradient(145deg,#292a2c,#17181b_48%,#1c1b1b)] p-4 shadow-[inset_0_1px_rgba(255,255,255,.1),0_16px_40px_rgba(0,0,0,.25)] sm:p-6">
                    <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><p className="text-[10px] font-medium uppercase tracking-[0.16em] text-amber-100/65">Rental change</p><h4 className="mt-1 text-base font-semibold text-white/90">Extension request</h4></div><span data-testid="extension-request-status" className="max-w-full rounded-full border border-amber-200/15 bg-amber-200/[0.06] px-2.5 py-1 text-[10px] leading-relaxed text-amber-100/80 [overflow-wrap:anywhere]">{extensionStatusText}</span></div>
                    <div className={`mt-4 grid gap-2 ${m.meta.items.length > 1 ? "sm:grid-cols-2" : "grid-cols-1"}`}>{m.meta.items.map((item: any, itemIndex: number) => <article key={`${m._id}-extension-request-${item.lineIndex ?? itemIndex}`} className="flex min-w-0 items-center gap-3 rounded-2xl border border-white/10 bg-gradient-to-br from-white/[.06] to-black/20 p-2.5 shadow-[inset_0_1px_rgba(255,255,255,.04)]">
                      <SmartImage fit="contain" src={item.imageSources?.[0]} fallbackSources={item.imageSources?.slice(1)} alt={`${rentalTitle(item.title)} listing photo`} className="h-16 w-[68px] shrink-0 rounded-xl bg-white/[0.025]" />
                      <div className="min-w-0 flex-1"><p className="text-xs font-semibold leading-relaxed text-white/90 [overflow-wrap:anywhere]">{item.qty}× {rentalTitle(item.title)}</p><p className="mt-1 text-[11px] leading-relaxed text-white/60">Proposed return {new Date(item.end).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })} · {m.meta.returnTime} London</p></div>
                    </article>)}</div>
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-100/15 bg-amber-100/[.045] px-3 py-2.5"><span className="min-w-0 text-xs leading-relaxed text-white/65 [overflow-wrap:anywhere]">{m.meta.extraDays} extra day{m.meta.extraDays === 1 ? "" : "s"}{m.meta.benefitSaving > 0 ? ` · ${m.meta.benefitLabel} saves £${Number(m.meta.benefitSaving).toFixed(2)}` : ""}</span><strong className="shrink-0 text-lg font-semibold text-amber-100">£{Number(m.meta.amount).toFixed(2)}</strong></div>
                    <p className="mt-2 text-[10px] leading-relaxed text-white/55">{extensionStatus === "applied" ? "The extension has been confirmed." : !extensionExpired && (extensionStatus === "declined" || extensionStatus === "expired" || extensionStatus === "withdrawn") ? "This request is closed; check your booking for current return times." : "Check your booking for current return times. Changes apply only after approval and any payment due."}</p>
                  </section>}
                  {m.meta?.kind === "extension_payment" && Array.isArray(m.meta.items) && m.meta.items.length > 0 && <section data-testid="extension-payment-chat-card" aria-label="Approved rental extension payment" className="mt-3 max-w-3xl overflow-hidden rounded-[26px] border border-[#e9c28c]/25 bg-[radial-gradient(ellipse_at_90%_105%,rgba(183,125,61,.26),transparent_46%),linear-gradient(145deg,rgba(54,55,59,.96),rgba(22,23,27,.98)_52%,rgba(30,27,25,.98))] p-4 shadow-[inset_0_1px_rgba(255,255,255,.14),0_18px_44px_rgba(0,0,0,.3)] backdrop-blur-xl sm:p-6">
                    <div className="text-center"><ChatAperture /><p className="mt-1 text-[10px] font-semibold uppercase tracking-[.18em] text-[#e7c28f]/80">{extensionStatus === "applied" && extensionState?.requests.some(request => request.id !== extensionRequest?.id && ["pending", "approved", "awaiting_payment", "refund_pending"].includes(request.status)) ? "Earlier extension" : "Rental change"}</p><h4 className="mt-2 text-2xl font-semibold tracking-tight text-white">Extra time</h4><span data-testid="extension-payment-status" className="mt-2 inline-flex rounded-full border border-[#eac58e]/25 bg-[#eac58e]/[.08] px-3 py-1 text-[11px] font-medium text-[#f9deb3]">{extensionStatusText}</span></div>
                    <div className={`mt-5 grid gap-2 ${m.meta.items.length > 1 ? "sm:grid-cols-2" : "grid-cols-1"}`}>{m.meta.items.map((item: any, itemIndex: number) => <article key={`${m._id}-extension-payment-${item.lineIndex ?? itemIndex}`} className="flex min-w-0 items-center gap-3 rounded-[18px] border border-[#e4c5a3]/20 bg-gradient-to-br from-white/[.09] via-white/[.035] to-[#d3a167]/[.07] p-2.5 shadow-[inset_0_1px_rgba(255,255,255,.08)]">
                      <SmartImage fit="contain" src={item.imageSources?.[0]} fallbackSources={item.imageSources?.slice(1)} alt={`${rentalTitle(item.title)} listing photo`} className="h-[80px] w-[80px] shrink-0 rounded-xl bg-black/20 sm:h-[90px] sm:w-[120px]" />
                      <div className="min-w-0 flex-1"><p className="text-sm font-semibold leading-snug text-white/90 [overflow-wrap:anywhere]">{item.qty}× {rentalTitle(item.title)}</p><p className="mt-2 flex items-start gap-1.5 text-[11px] leading-relaxed text-white/70"><svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" className="mt-0.5 h-4 w-4 shrink-0 text-[#e9c38e]"><rect x="3" y="4.5" width="14" height="12.5" rx="2"/><path d="M6.5 2.5v4m7-4v4M3 8.5h14"/></svg><span>{extensionStatus === "applied" ? "Extension return" : "Proposed return"} {new Date(item.end).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })} · {m.meta.returnTime} London</span></p></div>
                    </article>)}</div>
                    {m.meta.lateBreakdown && [m.meta.lateBreakdown.latePence, m.meta.lateBreakdown.extensionPence, m.meta.lateBreakdown.discountPence].every((value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0) && <dl data-testid="late-extension-payment-breakdown" className="mt-4 space-y-2 rounded-2xl border border-white/10 bg-black/20 p-4 text-xs text-white/75">
                      <div className="flex justify-between gap-3"><dt>Overdue rental time</dt><dd>£{(m.meta.lateBreakdown.latePence / 100).toFixed(2)}</dd></div>
                      <div className="flex justify-between gap-3"><dt>Additional extension</dt><dd>£{(m.meta.lateBreakdown.extensionPence / 100).toFixed(2)}</dd></div>
                      {m.meta.lateBreakdown.discountPence > 0 && <div className="flex justify-between gap-3 text-emerald-200"><dt>Extension savings</dt><dd>−£{(m.meta.lateBreakdown.discountPence / 100).toFixed(2)}</dd></div>}
                      {typeof m.meta.lateBreakdown.customFee?.description === "string" && Number.isSafeInteger(m.meta.lateBreakdown.customFee?.amountPence) && m.meta.lateBreakdown.customFee.amountPence > 0 && <div className="flex justify-between gap-3"><dt className="min-w-0 [overflow-wrap:anywhere]">{m.meta.lateBreakdown.customFee.description}</dt><dd className="shrink-0">£{(m.meta.lateBreakdown.customFee.amountPence / 100).toFixed(2)}</dd></div>}
                    </dl>}
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#edc98f]/25 bg-gradient-to-r from-[#e7b97e]/[.12] via-white/[.045] to-[#e7b97e]/[.07] px-4 py-3 shadow-[inset_0_1px_rgba(255,255,255,.06)]"><span className="text-xs font-medium leading-relaxed text-[#f1dfc9]">{m.meta.lateBreakdown ? "Offer total" : <>{m.meta.extraDays} extra day{m.meta.extraDays === 1 ? "" : "s"}{m.meta.benefitSaving > 0 ? ` · ${m.meta.benefitLabel} saves £${Number(m.meta.benefitSaving).toFixed(2)}` : ""}</>}</span><strong className="text-2xl font-semibold tabular-nums text-[#ffe2a9]">£{Number(m.meta.amount).toFixed(2)}</strong></div>
                    <p className="mt-3 text-xs leading-relaxed text-white/70">{extensionStatus === "applied" ? "The extension has been confirmed." : extensionStatus === "awaiting_payment" ? "Your original return time stays in place until the extension is confirmed." : "Check your booking for current return times."}</p>
                    {currentExtensionPaymentUrl ? <a data-testid="extension-payment-chat-link" href={currentExtensionPaymentUrl} target="_blank" rel="noopener noreferrer" className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#ffda90] to-[#c99452] px-3 py-2 text-xs font-semibold text-[#17120d] shadow-[inset_0_1px_rgba(255,255,255,.35)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 sm:px-4 sm:text-sm"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-5 w-5 shrink-0"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 9h18"/></svg>Continue to secure payment</a> : extensionStatus === "awaiting_payment" && <p role="status" className="mt-3 text-[11px] text-amber-100/75">Payment link unavailable · ask us here for a new link.</p>}
                  </section>}
                  {m.meta?.kind === "late_extension_offer" && <LateExtensionOffer token={token} meta={m.meta} admin={admin} status={extensionRequest && ["pending", "approved"].includes(extensionRequest.status) ? typeof extensionRequest.expiresAt === "number" && Number.isFinite(extensionRequest.expiresAt) && extensionClock !== null && extensionRequest.expiresAt > extensionClock ? extensionRequest.status : undefined : extensionStatus} statusText={extensionRequest && ["pending", "approved"].includes(extensionRequest.status) ? extensionClock === null && typeof extensionRequest.expiresAt === "number" && Number.isFinite(extensionRequest.expiresAt) ? "Checking offer status…" : "This offer has expired or its expiry is unavailable. Ask the team for a new offer." : extensionStatusText} paymentUrl={currentExtensionPaymentUrl} paymentCardVisible={extensionPaymentRequestIdsInChat.includes(m.meta.requestId)} earlier={extensionRequest?.status === "applied" && !!extensionState?.requests.some(request => request.id !== extensionRequest.id && ["pending", "approved", "awaiting_payment", "refund_pending"].includes(request.status))} />}
                  {m.sender === "bot" && Array.isArray(m.meta?.catalogueItems) && <GafferCatalogueCards items={m.meta.catalogueItems} messageId={String(m._id)} token={!admin ? token : undefined} bookingId={bookingId} />}
                  {m.meta?.kind === "checkout_cart" && checkoutCartPath && Array.isArray(m.meta.items) && m.meta.items.length > 0 && <section data-testid="customer-checkout-cart-card" aria-label="Rental kit checkout link" className="mt-3 w-full max-w-xl overflow-hidden rounded-[24px] border border-white/20 bg-[radial-gradient(ellipse_at_100%_100%,rgba(184,126,66,.19),transparent_45%),linear-gradient(145deg,rgba(52,53,56,.95),rgba(22,23,26,.98)_55%)] p-4 shadow-[inset_0_1px_rgba(255,255,255,.12),0_16px_36px_rgba(0,0,0,.25)] backdrop-blur-xl sm:p-5">
                    <div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="text-[10px] font-semibold uppercase tracking-[.16em] text-[#efc993]/80">Your gear selection</p><h4 className="mt-1 text-lg font-semibold tracking-tight text-white">Ready to review</h4></div><span className="shrink-0 rounded-full border border-[#ebc58e]/25 bg-[#ebc58e]/[.08] px-2.5 py-1 text-[11px] text-[#f4d8ac]">{m.meta.items.length} item{m.meta.items.length === 1 ? "" : "s"}</span></div>
                    <div className={`mt-3 grid gap-2 ${m.meta.items.length === 1 ? "grid-cols-1" : "grid-cols-2 sm:grid-cols-4"}`}>{m.meta.items.slice(0, 4).map((item: any, index: number) => <article key={`${m._id}-checkout-item-${index}`} className={`${m.meta.items.length === 1 ? "flex items-center gap-3 p-2" : ""} min-w-0 overflow-hidden rounded-xl border border-white/10 bg-white/[.035] shadow-[inset_0_1px_rgba(255,255,255,.04)]`}>
                      <SmartImage fit="contain" src={item.heroImage ?? item.imageSources?.[0]} fallbackSources={item.imageSources} alt={rentalTitle(item.title ?? "Rental listing")} className={`${m.meta.items.length === 1 ? "h-20 w-24 shrink-0 rounded-lg max-[350px]:h-16 max-[350px]:w-14" : "aspect-[4/3] w-full"} bg-black/20`} />
                      <p className={`${m.meta.items.length === 1 ? "px-1" : "px-2 py-2"} min-w-0 break-words text-xs font-medium leading-snug text-white/85`}>{rentalTitle(item.title)}</p>
                    </article>)}</div>
                    {m.meta.items.length > 4 && <p className="mt-2 text-[10px] text-white/45">+{m.meta.items.length - 4} more listing{m.meta.items.length - 4 === 1 ? "" : "s"}</p>}
                    <div className="mt-4 grid gap-3 border-t border-white/15 pt-3">{typeof m.meta.total === "number" && Number.isFinite(m.meta.total) ? <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs text-white/70">Indicative gear total <strong className="text-lg font-semibold tabular-nums text-[#ffe1ad]">£{m.meta.total.toFixed(2)}</strong></p> : <p className="text-xs text-white/70">Add dates for a price</p>}<a data-testid="customer-checkout-cart-link" href={checkoutCartPath} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 py-2 text-sm font-semibold text-[#17120d] shadow-[inset_0_1px_rgba(255,255,255,.35),0_8px_20px_rgba(201,151,105,.16)] transition hover:brightness-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f4d39f]">Review kit &amp; checkout <span aria-hidden="true">↗</span></a></div>
                    <p className="mt-3 text-[11px] leading-relaxed text-white/60">Times and delivery are confirmed at checkout. This link does not reserve stock.</p>
                  </section>}
                  {m.sender === "bot" && m.meta?.extensionOffer && (m.meta.extensionOffer.quoteStatus === "unavailable" || [m.meta.extensionOffer.items, m.meta.extensionOffer.availableItems, m.meta.extensionOffer.unavailableItems].some((items: any) => Array.isArray(items) && items.length > 0)) && <GafferExtensionOfferCard offer={m.meta.extensionOffer} bookingId={bookingId} bookingItems={bookingSummary?.items?.map((item,index)=>({...item,index:item.index??index}))} legacy={!m.meta.extensionOffer.quoteStatus && !m.meta.extensionOffer.availableIndexes && !m.meta.extensionOffer.unavailableItems} interactive={!admin} />}
                  {!admin && !teamHandling && m.sender === "bot" && m._id === latestHumanOfferMessage?._id && m.meta?.offerHuman === true && <HumanHandoffOffer key={`${scopeKey}:${m._id}`} onRequest={async () => { await human({ token, bookingId: bookingId as any, offerMessageId: m._id as any }); }} />}
                  {m.meta?.kind === "attachment" && m.meta.attachmentId && <ChatAttachmentPreview key={`${scopeKey}:${m.meta.attachmentId}`} token={token} id={m.meta.attachmentId} name={m.meta.name || "attachment"} contentType={typeof m.meta.contentType === "string" ? m.meta.contentType : undefined} bookingId={bookingId} accountId={accountId} admin={admin} />}
                  {admin && m.meta?.kind === "attachment" && m.meta.attachmentId && <AttachmentAdminControls key={m.meta.attachmentId} token={token} id={m.meta.attachmentId}/>}
                  {m.meta?.kind === "full_credit_offer" && !admin && <RentalCreditOffer token={token} offerId={m.meta.offerId} />}
                  {m.meta?.kind === "review_invitation" && !admin && bookingId && <BookingReview key={bookingId} bookingId={bookingId} token={token} inline />}
                  {m.meta?.kind === "delivery_quote" && !admin && m.meta.quoteId && <RentalDeliveryQuoteApproval token={token} quoteId={m.meta.quoteId} />}
                  {!admin && bookingId && (m.meta?.kind === "rental_item_swap" || m.meta?.type === "rental_item_swap") && m.meta.swapId && <RentalSwapApproval key={m.meta.swapId} token={token} bookingId={bookingId} swapId={m.meta.swapId}/>}
                  {dedicatedMessageCard && m.sender === "system" && (m.meta?.kind === "delivery_quote" || m.meta?.kind === "rental_item_swap" || m.meta?.type === "rental_item_swap") && <details data-testid="structured-message-details" className="mt-2 rounded-xl border border-white/[0.08] bg-black/15 px-3 py-2 text-[10px] text-white/55"><summary className="cursor-pointer font-medium text-white/75">Message details</summary><div className="mt-2 leading-relaxed"><ChatMessageText text={m.text} /></div></details>}
                  {!admin && bookingId && m.meta?.kind === "active_exchange_estimate" && m.meta.exchangeId && <ActiveExchangeEstimate key={m.meta.exchangeId} token={token} bookingId={bookingId} exchangeId={m.meta.exchangeId}/>}
                  {m.meta?.kind === "paylink" && paymentUrl && (
                    <a
                      href={paymentUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="chat-paylink-button"
                      className="mt-3 inline-flex min-h-11 items-center justify-center rounded-xl border border-emerald-100/20 bg-emerald-100/[.08] px-4 py-2 text-xs font-semibold text-emerald-50"
                    >
                      Review payment · £{m.meta.amount}
                    </a>
                  )}
                  {m.meta?.kind === "paylink" && !paymentUrl && !m.meta?.deliveryPaymentCard && !m.meta?.additionPaymentCard && !m.meta?.additionPaymentClosed && <p role="alert" className="mt-2 text-[11px] text-amber-100/75">Secure payment link unavailable · ask us here for a new link.</p>}
                  {workspacePresentation && <time className={styles.bubbleTime} dateTime={new Date(m.at).toISOString()}>{new Date(m.at).toLocaleTimeString("en-GB", {hour:"2-digit",minute:"2-digit"})}</time>}
                </div>
                </div>
                </div>
              </div>
              {!admin && notificationDeviceStatus === "inactive" && visibleInvitationId === String(m._id) && notificationInvitation?.id === invitationId && notificationInvitation?.visible && <div className={styles.notificationCard} aria-label="Chat notifications">
                <span className={styles.notificationIcon} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M18 8a6 6 0 0 0-12 0v5l-2 3v1h16v-1l-2-3V8ZM9 20h6"/><path d="M18.5 3v3m-1.5-1.5h3"/></svg></span>
                <div className={styles.notificationCopy}><strong>Chat alerts</strong><p><span className={styles.notificationDesktop}>Turn on chat alerts to get replies here. Installing the app is optional.</span><span className={styles.notificationMobile}>{notificationPlatform === "ios" ? <>iPhone: Safari → <svg className={styles.notificationShareIcon} aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M12 15V3m-4 4 4-4 4 4M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg> Share → <svg className={styles.notificationAddIcon} aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M12 8v8M8 12h8"/></svg> Add to Home Screen</> : "Turn on chat alerts to get replies here. Installing the app is optional."}</span></p><div><button type="button" onClick={() => dismissNotificationInvitation(true)}>Set up chat alerts</button><button type="button" onClick={() => dismissNotificationInvitation(false)}>Not now</button></div></div>
              </div>}
              </Fragment>
            );
          })}
          {!admin && token && messages.some(m => m.sender === "bot" && Array.isArray(m.meta?.catalogueItems)) && <GafferSelectionSummary token={token} bookingId={bookingId} />}
          </>
        )}
        {bookingSummary?.items?.length ? <section className={styles.rentalItemsCard} data-testid="rental-items-in-chat" aria-label="Items in this rental">
          <div className={styles.rentalItemsHeading}><strong>{renterWorkspace ? "Your kit" : bookingSummary.heading ?? "Items in this rental"}</strong><span>{`${bookingSummary.items.length} ${bookingSummary.items.length === 1 ? "listing" : "listings"}`}{renterWorkspace && bookingSummary.items.length > 1 && <svg className={styles.rentalItemsScrollCue} data-testid="rental-items-scroll-cue" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M2 10h16M6 6l-4 4 4 4m8-8 4 4-4 4" strokeLinecap="round" strokeLinejoin="round"/></svg>}</span></div>
          <div className={styles.rentalItemsGrid} data-count={bookingSummary.items.length} {...(renterWorkspace && bookingSummary.items.length > 1 ? { tabIndex: 0, role: "region", "aria-label": "Rental items, scroll for more" } : {})}>
            {bookingSummary.items.map((item, index) => {
              const imageSources = item.imageSources?.length
                ? item.imageSources
                : item.heroImage
                  ? [item.heroImage]
                  : [];
              return <article className={styles.rentalItem} key={`${item.title}-${index}`} data-rental-item-title={item.title}>
              {imageSources.length ? <SmartImage fit="contain" src={imageSources[0]} fallbackSources={imageSources.slice(1)} alt={`${rentalTitle(item.title)} listing photo`} className={styles.rentalItemPhoto} /> : <div className={styles.rentalItemPhotoUnavailable}>Listing photo unavailable</div>}
              <div className={styles.rentalItemCopy}><strong>{rentalTitle(item.title)}</strong><span>Qty {item.qty}</span></div>
            </article>;
            })}
          </div>
        </section> : null}
        {tools && !admin && <details className={styles.renterControls} data-testid="renter-chat-controls" aria-label="Rental actions" onToggle={(event) => { if (event.currentTarget.open && !event.currentTarget.querySelector("form")) scrollToConversationEnd(); }}>
          <summary data-testid="renter-chat-controls-summary">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/><circle cx="8" cy="6" r="1" fill="currentColor"/><circle cx="15" cy="12" r="1" fill="currentColor"/><circle cx="11" cy="18" r="1" fill="currentColor"/></svg>
            <span>Change dates or kit · delivery, refunds &amp; cancellation</span>
            <svg className={styles.renterControlsChevron} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>
          </summary>
          <div className={styles.renterControlsContent}>{tools}</div>
        </details>}
      </div>
      </div>
      <footer ref={composer} data-testid={!admin ? "renter-chat-composer" : undefined} className={styles.composer}>
        {admin && replyState && <p className={styles.replyStatus} data-waiting={replyState.awaitingTeam || replyState.awaitingReply} role="status">{replyState.awaitingTeam ? "Renter is waiting for the team" : replyState.awaitingReply ? "Renter is waiting for a reply" : "No unanswered renter message"}{(replyState.awaitingTeam || replyState.awaitingReply) && replyState.renterAt && <span>Since {new Date(replyState.renterAt).toLocaleString("en-GB", {timeZone:"Europe/London",day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"})} · London time</span>}</p>}
        {admin && <div className="mb-3 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={suggest} disabled={drafting} title="Generate suggestions to review; nothing is sent" className="flex items-center gap-2 rounded-full border border-emerald-300/20 bg-emerald-300/10 px-3 py-1.5 text-xs text-emerald-200 disabled:opacity-50"><GafferIcon className="h-4 w-4" />{drafting ? "Preparing suggestions…" : "Get reply suggestions"}</button>
            {thread && "quickReplies" in thread && thread.quickReplies?.map((reply) => <button key={reply.label} type="button" onClick={() => useReply(reply.text)} title="Add this reply to your draft; nothing is sent" className="rounded-full border border-white/10 px-3 py-1.5 text-xs text-white/60">{reply.label}</button>)}
          </div>
          {text.trim() && (drafts?.drafts.length || (thread && "quickReplies" in thread && thread.quickReplies?.length)) ? <p className="text-[11px] text-white/60">Suggestions are added to your draft. Nothing is sent until you press Send.</p> : null}
          {drafts && drafts.messageId === (thread?.page[0]?._id ?? null) && <div className="flex snap-x gap-2 overflow-x-auto pb-1 sm:grid sm:grid-cols-3 sm:overflow-visible" aria-label="Suggested replies">
            {drafts.drafts.map((draft, index) => <button key={index} type="button" onClick={() => useReply(draft.text)} title="Add this suggestion to your draft; nothing is sent" className="w-[85%] shrink-0 snap-start rounded-xl border border-emerald-300/15 bg-emerald-300/[0.04] p-3 text-left sm:w-auto">
              <span className="text-xs font-medium text-emerald-200">{draft.label}</span><p className="mt-1 line-clamp-4 text-xs leading-relaxed text-white/60">{draft.text}</p><span className="mt-2 block text-[10px] text-white/40">Add to draft · review before sending</span>
            </button>)}
          </div>}
        </div>}
        {error && (
          <div role="alert" data-testid="renter-chat-error" className="mb-3 grid gap-2 rounded-xl border border-rose-200/15 bg-rose-200/[0.045] px-3 py-2.5 text-xs text-rose-100/90">
            <span>{error}</span>
            {!admin && <div className="flex flex-wrap gap-2"><a href="/contact" className="inline-flex min-h-11 items-center justify-center rounded-full border border-white/15 bg-white/[0.04] px-3 text-[11px] font-medium text-white/80 transition hover:bg-white/[0.08]">Contact form</a><EmailLink label="Email support" subject="DB Cinema support request" className="inline-flex min-h-11 items-center justify-center rounded-full border border-white/15 bg-white/[0.04] px-3 text-[11px] font-medium text-white/80 transition hover:bg-white/[0.08]" /></div>}
          </div>
        )}
        {repeatEmail?.scope === scopeKey && !crossPending && emailReplyContext && repeatEmail.context === `${emailReplyContext.threadId}:${emailReplyContext.emailMessageId}:${emailReplyContext.chatMessageId}` && repeatEmail.text === text.trim() && <div role="group" aria-label="Repeat email confirmation" className="mb-3 rounded-xl border border-amber-200/20 bg-amber-100/[.05] p-3 text-xs text-amber-100"><p>The earlier reply was accepted; delivery is not confirmed. Send the same reply again only if you intend a second email.</p><button type="button" disabled={busy || emailReplyPaused} onClick={() => void submit(true)} className="mt-2 min-h-11 rounded-lg border border-amber-200/30 px-3 disabled:opacity-50">Send this email again</button></div>}
        {crossPending && separateSend && <div role="alert" data-testid="chat-cross-channel-confirmation" className="mb-3 rounded-xl border border-amber-200/20 bg-amber-100/[.05] p-3 text-xs text-amber-100"><p>{separateSend.channel === "chat" ? "A chat message is still being checked. It may have reached the renter, and this separate email may also reach them." : "An email is still being checked. It may still reach the renter, and this separate chat message may also reach them."} Review before sending.</p><div className="mt-2 flex flex-wrap gap-2"><button type="button" disabled={busy || emailReplyPaused} onClick={() => void submit(separateSend.forceRepeat, separateSend.id)} className="min-h-11 rounded-lg border border-amber-200/30 px-3 disabled:opacity-50">{separateSend.channel === "chat" ? "Send separate email" : "Send separate chat message"}</button><button type="button" disabled={busy} onClick={() => setSeparateSend(null)} className="min-h-11 px-3 text-white/70">Keep draft without sending</button></div></div>}
        {directAttempt && (directAttempt.state === "pending" || locallyConfirmedSend.current !== directAttempt.requestId) && <div role="status" className="mb-3 rounded-xl border border-amber-200/20 bg-amber-100/[.05] p-3 text-xs text-amber-100"><p>{directAttempt.state === "pending" ? "An earlier message needs checking before a different message can be sent." : "The earlier message was sent. Check the conversation before sending the same text again."}</p><button type="button" disabled={busy} onClick={() => void (directAttempt.state === "pending" ? checkPendingDirectSend() : clearConfirmedDirectSend())} className="mt-2 min-h-11 rounded-lg border border-amber-200/30 px-3 disabled:opacity-50">{directAttempt.state === "pending" ? "Check earlier message" : "Continue messaging"}</button></div>}
        {attachmentsAvailabilityChecked && !attachmentsAvailable && <p role="status" data-testid="chat-attachments-unavailable" className="mb-2 rounded-xl border border-white/10 bg-white/[.035] px-3 py-2 text-xs text-white/55">File sharing is temporarily unavailable.</p>}
        {attachmentFeedback && <div role={attachmentFeedback === "rejected" ? "alert" : "status"} aria-live={attachmentFeedback === "rejected" ? "assertive" : "polite"} data-testid="chat-attachment-upload-status" className={`mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${attachmentFeedback === "rejected" ? "border-rose-200/20 bg-rose-200/[.05] text-rose-100/85" : "border-white/10 bg-white/[.035] text-white/65"}`}>
          <span>{attachmentFeedback === "checking" ? "Checking this file securely…" : attachmentFeedback === "pending" ? "The upload is still being checked. Check the chat before retrying." : attachmentFeedback === "mismatch" ? "A previous upload differs. Check the chat before sending this file again." : attachmentFeedback === "rejected" ? "This file could not pass security checks. It was not shared." : "Security checks may be temporarily unavailable. The file may already be in the chat; check before retrying."}</span>
          {attachmentRetry && <button type="button" data-testid="chat-attachment-retry" disabled={attachmentBusy} onClick={() => void uploadAttachment(attachmentRetry.file, attachmentRetry.clean, attachmentRetry.prepared)} className="min-h-9 rounded-full border border-white/15 px-3 font-medium text-white/80 transition hover:bg-white/[.08] disabled:opacity-50">{attachmentFeedback === "pending" ? "Check and send file" : "Retry sending file"}</button>}
          {attachmentRetry && !admin && <button type="button" disabled={attachmentBusy} onClick={() => { setAttachmentRetry(null); setAttachmentFeedback(null); setError(null); }} className="min-h-9 rounded-full px-3 text-white/70 disabled:opacity-40">Stop retrying</button>}
          {attachmentRetry && !admin && <p className="w-full text-white/55">Stopping retries won’t remove a file already shared in this chat.</p>}
        </div>}
        {admin && emailReplyContext && <p data-testid="email-chat-reply-routing" role="status" className="mb-2 text-[11px] text-sky-200/80">Email thread · your reply will be emailed and saved here.</p>}
        {admin && emailReplyContext && emailReplyStatusLoading && <p role="status" className="mb-2 rounded-xl border border-sky-200/20 bg-sky-200/[0.06] px-3 py-2 text-xs text-sky-100/80">Checking the last email delivery…</p>}
        {admin && emailReplyContext && emailReplyDeliveryStatus && <p role="alert" data-testid="email-delivery-unclear" className="mb-2 rounded-xl border border-amber-200/25 bg-amber-200/[0.08] px-3 py-2 text-xs leading-5 text-amber-50">{emailReplyDeliveryStatus === "uncertain" ? "Delivery unclear — check before sending again. The earlier email may have reached the renter, so this email reply is paused." : "An email reply is already sending. Wait before trying again."}</p>}
        {switchBlocked && <p role="status" data-testid="chat-switch-blocked" className="mb-2 rounded-xl border border-amber-200/25 bg-amber-100/[.06] px-3 py-2 text-xs leading-5 text-amber-100">{busy && !attachmentBusy && !attachmentRetry && !cleanCandidate && !phoneCandidate ? "Wait for your message to finish sending before switching conversations." : "Finish or cancel your upload before switching conversations."}</p>}
        {cleanCandidate && attachmentsAvailable && <div className={styles.cleanOption} data-testid="clean-copy-option"><div className={styles.cleanOptionHeader}><span className={styles.cleanOptionIcon} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M12 3 4.5 6v5.5c0 4.4 2.8 7.7 7.5 9.5 4.7-1.8 7.5-5.1 7.5-9.5V6L12 3Z"/><path d="m8.8 12 2.1 2.1 4.4-4.4"/><path d="M18.2 2.7v3m-1.5-1.5h3"/></svg></span><strong>Try a clean copy</strong><button type="button" aria-label="Dismiss cleaned image option" onClick={() => setCleanCandidate(null)}>×</button></div><p>Removes metadata and may resize the image or shift colours. Your original stays unchanged.</p><button data-testid="clean-copy-send" type="button" disabled={attachmentBusy} onClick={() => void uploadAttachment(cleanCandidate, true)} className={styles.cleanOptionAction}>Send clean PNG</button></div>}
        {phoneCandidate?.scope === scopeKey && attachmentsAvailable && <div className={styles.cleanOption} data-testid="phone-photo-option"><div className={styles.cleanOptionHeader}><strong>Prepare phone photo</strong><button type="button" aria-label="Cancel phone photo" onClick={() => setPhoneCandidate(null)}>×</button></div><p>We’ll remove metadata and may resize or compress the photo, which can change its quality. Your original stays unchanged.</p><button data-testid="phone-photo-send" type="button" disabled={attachmentBusy} onClick={() => { const file = phoneCandidate.file; setPhoneCandidate(null); void uploadAttachment(file); }} className={styles.cleanOptionAction}>Prepare and send</button></div>}
        {emojiError && <p role="status" className="mb-2 text-xs text-amber-100/80">This message is full. Shorten it to add an emoji.</p>}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
          className={styles.composeForm}
        >
          {attachmentsAvailable && <>
            <input ref={attachmentInput} type="file" accept={CHAT_ATTACHMENT_ACCEPT} aria-label="Choose a supported chat image or TXT file" aria-hidden="true" tabIndex={-1} className="sr-only" onChange={event => { const file = event.target.files?.[0]; event.currentTarget.value = ""; setPhoneCandidate(null); if (file && isConvertiblePhoneImage(file.type, file.name) && file.size > 0 && file.size <= CHAT_PHONE_IMAGE_SOURCE_LIMIT) { setError(null); setPhoneCandidate({file, scope: scopeKey}); } else void uploadAttachment(file); }} />
            <button data-testid="chat-attachment-button" type="button" disabled={attachmentBusy} onClick={() => attachmentInput.current?.click()} aria-label={CHAT_ATTACHMENT_HELP} title={CHAT_ATTACHMENT_HELP} className={`rounded-2xl border border-white/15 px-3 text-sm text-white/70 disabled:opacity-40 ${styles.attachButton}`}>{attachmentBusy ? "…" : <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="m8 12.5 6.8-6.8a3.5 3.5 0 0 1 5 5l-8.3 8.3a5 5 0 0 1-7-7l8-8"/><path d="m7.5 15 8-8"/></svg>}</button>
          </>}
          <textarea
            ref={composerInput}
            aria-label="Message"
            value={text}
            maxLength={2000}
            rows={1}
            onChange={(e) => { setSeparateSend(null); setEmojiError(false); draftText.current = e.target.value; setText(e.target.value); }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229 && !window.matchMedia("(hover: none) and (pointer: coarse)").matches) {
                e.preventDefault();
                void submit();
              }
            }}
            placeholder="Message…"
            className="min-h-11 flex-1 resize-none rounded-2xl bg-white/[0.04] px-4 py-3 text-sm text-white outline-none focus:ring-1 focus:ring-accent-400/50"
          />
          {workspacePresentation && <div className={styles.emojiControl} onKeyDown={event => { if (event.key === "Escape") { setEmojiOpen(false); composerInput.current?.focus(); } }}>
            <button type="button" className={styles.emojiToggle} aria-label="Add an emoji" aria-expanded={emojiOpen} onClick={() => setEmojiOpen(open => !open)}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 14c.7 1.6 2 2.4 4 2.4s3.3-.8 4-2.4M8.5 9h.01M15.5 9h.01" strokeLinecap="round" strokeWidth="2"/></svg></button>
            {emojiOpen && <div className={styles.emojiPicker} role="group" aria-label="Choose an emoji">{["😊", "👍", "🎬", "❤️", "🙏", "✨"].map(emoji => <button type="button" key={emoji} aria-label={`Insert ${emoji}`} onClick={() => { const input = composerInput.current; const previous = draftText.current; const start = input?.selectionStart ?? previous.length; const end = input?.selectionEnd ?? start; const fits = previous.length - (end - start) + emoji.length <= 2000; if (fits) { const next = previous.slice(0, start) + emoji + previous.slice(end); draftText.current = next; setText(next); setSeparateSend(null); } setEmojiError(!fits); setEmojiOpen(false); requestAnimationFrame(() => { input?.focus(); input?.setSelectionRange(fits ? start + emoji.length : start, fits ? start + emoji.length : end); }); }}>{emoji}</button>)}</div>}
          </div>}
          <button
            disabled={busy || !text.trim() || emailReplyPaused || crossPending}
            aria-label={admin && emailReplyContext ? "Send email reply" : "Send message"}
            className={`rounded-2xl bg-accent-500 px-4 py-3 text-sm font-medium text-white disabled:opacity-40 ${styles.sendButton}`}
          >
            {busy ? "…" : workspacePresentation ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M21 3 3 10l7 3 3 8 8-18ZM10 13l11-10"/></svg> : "Send"}
          </button>
        </form>
      </footer>
      </div>
      {tools && admin && (
        <aside aria-label="Rental management controls" className={`management-conversation-tools ${styles.tools}`}><div className={styles.toolsHeading}><p className={styles.eyebrow}>Operations</p><h4>Booking details</h4></div>{tools}{bookingId && <><details className={styles.operationDetails}><summary>Verification progress</summary><RentalVerificationSummary bookingId={bookingId} token={token} admin /></details><details className={styles.operationDetails}><summary>Rental price</summary><RentalPricePanel token={token} bookingId={bookingId} admin /></details><details className={styles.operationDetails}><summary>Extension requests</summary><RentalExtensionPanel token={token} bookingId={bookingId} admin /></details></>}</aside>
      )}
    </section>
  );
}
