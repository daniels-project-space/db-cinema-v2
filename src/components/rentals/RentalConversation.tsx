"use client";
import { useChatPresence } from "@/components/chat/useChatPresence";
import { RenterChatPresencePill } from "@/components/admin/CustomerConversations";
import { firstDialablePhone, phoneDialTarget } from "../../../shared/checkoutPhone";
import { emailDeliveryStatusLabel, ownerReplyFailureTitle, RESEND_DELIVERY_STATUSES, type ResendDeliveryStatus } from "../../../shared/emailDeliveryStatus";
import { ChatAttachmentPreview } from "./ChatAttachmentPreview";
import styles from "./RentalConversation.module.css";
import lateStyles from "./RentalLateOffer.module.css";
import { CHAT_ATTACHMENT_ACCEPT, CHAT_ATTACHMENT_HELP, CHAT_ATTACHMENT_PDF_ACCEPT, CHAT_ATTACHMENT_PDF_HELP, CHAT_PDF_TYPE, CHAT_PHONE_IMAGE_SOURCE_LIMIT, chatAttachmentSizeLimit, isChatAttachmentNameMatched, isChatAttachmentType, isChatImageType, isConvertiblePhoneImage } from "../../../shared/chatAttachmentPolicy";
import { SmartImage } from "@/components/SmartImage";
import { formatGbp } from "@/lib/pricing";
import { activeChatKeyboardViewport, useChatVisualViewport } from "@/lib/useChatVisualViewport";
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useAction, useConvex } from "convex/react";
import { api } from "@cvx/_generated/api";
import { equipmentAdditionId } from "../../../shared/rentalAdditionChatMessage";
import { RentalAdditionApprovalCard, useRentalAdditionRead } from "./RentalAdditionApproval";
import { AuthenticatedBookingDownload } from "@/components/account/AuthenticatedBookingDownload";
import {RentalPricePanel} from "./RentalPricePanel";
import { CheckoutKitMessageCard } from "./CheckoutKitMessageCard";
import { RentalReturnStatementCard } from "./RentalReturnStatementCard";
import { RentalChangeReceiptCard } from "./RentalChangeReceiptCard";
import { RentalDateUpdateCard } from "./RentalDateUpdateCard";
import { RentalSwapConfirmationCard } from "./RentalSwapConfirmationCard";
import { RentalDeliveryOutcomeCard } from "./RentalDeliveryOutcomeCard";
import { rentalTitle } from "@/lib/rentalPresentation";
import { convexHttpSiteUrl } from "@/lib/convexHttpSite";
import { SavedCardCharges } from "./SavedCardCharges";
import { MediationCaseStatus } from "./MediationCaseStatus";
import { RENTAL_STAGE_LABELS } from "@/lib/rentalPresentation";
import { ChatAvatar, GafferIcon } from "./ChatIdentity";
import { RentalCreditOffer } from "./RentalCreditOffer";
import { BookingReview } from "@/components/account/BookingReview";
import { RentalExtensionPanel } from "./RentalExtensionPanel";
import { RentalVerificationSummary } from "./RentalVerificationSummary";
import { needsDiditSessionRestart } from "../../../shared/diditFailureReason";
import { GafferVerificationShortcut, RentalVerificationHistoryCard, RentalVerificationMessageCard } from "./RentalVerificationMessageCard";
import { EquipmentAdditionEnquiryCard, RentalChangeMessageCard, RentalKitRequestCard, RentalChangeRequestCard, rentalChangeMessageDecision, rentalChangeMessageOutcome, rentalChangeUpdateKey, rentalKitRequest, rentalChangeRequestSummary } from "./RentalChangeMessageCard";
import { RentalDeliveryQuoteApproval } from "./RentalDeliveryQuoteApproval";
import { AttachmentAdminControls } from "./AttachmentAdminControls";
import { CancellationSettlementText } from "./CancellationSettlementText";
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
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { GafferCatalogueCards } from "./GafferCatalogueCards";
import { GafferSelectionSummary } from "./GafferSelectionControls";
import { BUSINESS_CONTACT_EMAIL } from "../../../shared/businessEmail";
import { renterFacingChatSendError, renterFacingError } from "@/lib/renterFacingError";
import { EmailLink } from "@/components/EmailLink";
import { FormattedChatMessage, withoutReplacedVerificationActions, type FormattedChatLinkResolver } from "@/components/chat/FormattedChatMessage";
import { ownerConversationUrl } from "../../../shared/ownerConversationRoute";
import { chatNotificationOfferKey, dismissChatNotificationOffer, isChatNotificationOfferDismissed, visibleChatNotificationOfferAnchor } from "@/lib/chatNotificationOffer";
import { notificationDeniedHelp } from "@/lib/renterNotificationStatus";
import { AutomatedRentalMessageCard, BookingConfirmationMessageCard, ReturnCareGuidanceCard } from "./AutomatedRentalMessageCard";
import { RentalChatReminderCard } from "./RentalChatReminderCard";
import { retryVisibleChatRead } from "@/lib/chatReadRetry";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import { withActionDeadline } from "@/lib/withActionDeadline";
import { laterPickupBlocked, type LaterPickupStatus } from "../../../shared/rentalHandover";
import { gafferAddonRequestDraftKey } from "../../../shared/gafferAddonRequestDraft";
import { availableRenterRequestActions, isRenterVerificationChatAction, normalizeRenterChatAction, renterChatActionFromChoice, renterChatActionMessage, renterRequestActionAvailable, sameRenterChatAction, RENTER_CHAT_ACTIONS, type RenterChatAction } from "../../../shared/renterChatAction";

type RentalConversationProps = {
  token: string;
  bookingId?: string;
  accountId?: string;
  admin?: boolean;
  renterDisplayName?: string | null;
  title: string;
  stage: string;
  returnStatementAvailable?: boolean;
  stageLabel?: string;
  verificationWindowClosed?: boolean;
  verificationProviderChecking?: boolean;
  paidPendingVerification?: boolean;
  verificationApproval?: { approvedAt: number; expiresAt: number };
  escalated?: boolean;
  tools?: React.ReactNode;
  showSeparateAdminPriceTools?: boolean;
  adminActions?: React.ReactNode;
  onReviewExtensions?: () => void;
  onReviewEquipmentEnquiry?: (messageId: string, replacement?: boolean) => void;
  onOpenRentalEmailThread?: (email: string, bookingId: string) => void;
  openRevision?: number;
  historyTarget?: { id: string; revision: number } | null;
  bookingSummary?: { heading?: string; items?: { index?: number; listingId?: string; title: string; qty: number; heroImage?: string | null; imageSources?: string[] }[]; dates: string; count: number; handover?: string };
  handoverDetails?: { phone: string; pickupAddress?: string | null; returnAddress?: string | null; pickupInstructions?: string | null; returnInstructions?: string | null; fulfilment: "pickup" | "delivery"; deliveryLegs?: "one_way" | "round_trip" };
  laterPickupStatus?: LaterPickupStatus;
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

function HandoverAddress({ address, label, children }: { address: string; label: string; children?: React.ReactNode }) {
  const [notice, setNotice] = useState("");
  const addressText = useRef<HTMLElement>(null);

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(address);
      setNotice(`${label} address copied.`);
    } catch {
      const element = addressText.current;
      const selection = window.getSelection();
      if (element && selection) {
        selection.selectAllChildren(element);
        setNotice("Address selected. Use your device’s copy command.");
      } else {
        setNotice("Select the address to copy it.");
      }
    }
  }

  return <><strong ref={addressText} className="select-text">{address}</strong>{children}<div className="col-span-full flex min-w-0 flex-wrap items-center gap-x-2">
    <button type="button" aria-label={`Copy ${label.toLowerCase()} address`} onClick={() => void copyAddress()} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-[11px] font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></svg>
      Copy address
    </button>
    <p role="status">{notice}</p>
  </div></>;
}

function renterActionButtonLabel(kind: string, handoverKind?: string) {
  if (kind === "items") return "Choose items";
  if (kind === "replacement") return "Choose equipment";
  if (kind === "handover") return handoverKind === "return" ? "Choose a return time" : handoverKind === "pickup" ? "Choose a pickup time" : "Choose a time to change";
  if (kind === "extension") return "Choose extension dates";
  if (kind === "dates") return "Choose rental dates";
  if (kind === "delivery") return "Request delivery quote";
  if (kind === "cancel") return "View cancellation options";
  return "Review refund options";
}

function renterActionTitle(action: RenterChatAction) {
  if (action.kind === "handover") return action.handoverKind === "return" ? "Change return time" : action.handoverKind === "pickup" ? "Change pickup time" : "Change handover time";
  return RENTER_CHAT_ACTIONS.find(choice => choice.value === action.kind)?.title ?? "Rental request";
}

function messageDate(value: unknown): Date | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function stageTone(label: string): "positive" | "attention" | "neutral" {
  if (["Verification approved", "On hire", "Returned"].includes(label)) return "positive";
  if (/verification|documents|awaiting|cancelled/i.test(label)) return "attention";
  return "neutral";
}

function emailReceiptCopy(status: ResendDeliveryStatus | undefined, hasDraft: boolean, replay: boolean) {
  if (status === "delivered") return "Email delivered. A copy is saved in this chat.";
  if (status === "delivery_delayed") return "Email delivery delayed. A copy is saved in this chat.";
  if (status) {
    const outcome = status === "bounced" ? "Email bounced" : `Email: ${emailDeliveryStatusLabel(status).toLowerCase()}`;
    return `${outcome}. The message is still available in this chat.`;
  }
  if (hasDraft) return "Earlier email accepted by provider. Delivery unconfirmed. Your current draft is unsent.";
  return replay ? "This email was already accepted by the provider. Delivery unconfirmed." : "Email accepted by provider. Delivery unconfirmed.";
}

function ChatMessageText({ text, allowAdminNavigation = false, suppressInternalRouteDiagnostics = true, suppressActionUrls, quoteSummary = false }: { text: string; allowAdminNavigation?: boolean; suppressInternalRouteDiagnostics?: boolean; suppressActionUrls?: string[]; quoteSummary?: boolean }) {
  const displayText = removeRedundantBusinessEmailLines(text, BUSINESS_CONTACT_EMAIL);
  const resolveLink: FormattedChatLinkResolver = (rawUrl, suppliedLabel) =>
    resolveRentalChatLink(rawUrl, suppliedLabel, { allowAdminNavigation });
  return <FormattedChatMessage text={displayText} resolveLink={resolveLink} tone="rental" quoteSummary={quoteSummary} suppressInternalRouteDiagnostics={suppressInternalRouteDiagnostics} suppressActionUrls={suppressActionUrls} />;
}

function ChatNotificationInvitation({ platform, onSetup, onDismiss }: {
  platform: "ios" | "ios_installed" | "browser";
  onSetup: () => void;
  onDismiss: () => void;
}) {
  return (
    <div className={styles.notificationCard} aria-label="Chat notifications">
      <span className={styles.notificationIcon} aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
          <path d="M18 8a6 6 0 0 0-12 0v5l-2 3v1h16v-1l-2-3V8ZM9 20h6"/>
          <path d="M18.5 3v3m-1.5-1.5h3"/>
        </svg>
      </span>
      <div className={styles.notificationCopy}>
        <strong>Chat alerts</strong>
        <p>{platform === "ios" ? <>
          In Safari, tap <svg className={styles.notificationShareIcon} aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M12 15V3m-4 4 4-4 4 4M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg> Share, then <svg className={styles.notificationAddIcon} aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M12 8v8M8 12h8"/></svg> Add to Home Screen. Open DB Cinema from there to enable alerts.
        </> : typeof Notification !== "undefined" && Notification.permission === "denied"
          ? notificationDeniedHelp(platform === "ios_installed", platform === "ios_installed")
          : "Turn on chat alerts to get replies here. Installing the app is optional."}</p>
        <div>
          <button type="button" onClick={onSetup}>Set up chat alerts</button>
          <button type="button" onClick={onDismiss}>Not now</button>
        </div>
      </div>
    </div>
  );
}

function safeDeliveryPaymentQuoteId(message: { sender: string; meta?: any }) {
  const { sender, meta } = message;
  return sender === "system" && meta?.kind === "paylink" && meta.deliveryPaymentCard === true &&
    typeof meta.deliveryPaymentActionQuoteId === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(meta.deliveryPaymentActionQuoteId)
    ? meta.deliveryPaymentActionQuoteId as string : null;
}

function hasDedicatedMessageCard(meta: any, admin: boolean) {
  if (meta?.kind === "attachment") return typeof meta.attachmentId === "string" && meta.attachmentId.length > 0;
  // Even an incomplete payment message must not fall through to linkifying its
  // historical text. It gets a non-actionable recovery card below.
  if (meta?.kind === "extension_payment") return true;
  if (meta?.kind === "extension_request") {
    return Array.isArray(meta.items) && meta.items.length > 0;
  }
  if (meta?.kind === "late_extension_offer") return true;
  if (!admin && meta?.kind === "delivery_quote") return typeof meta.quoteId === "string" && meta.quoteId.length > 0;
  if (!admin && (meta?.kind === "rental_item_swap" || meta?.type === "rental_item_swap")) return typeof meta.swapId === "string" && meta.swapId.length > 0;
  if (!admin && meta?.kind === "active_exchange_estimate") return typeof meta.exchangeId === "string" && meta.exchangeId.length > 0;
  return false;
}

function validExtensionPaymentDetails(meta: any): boolean {
  const validDate = (value: unknown) => {
    if (typeof value !== "number" && typeof value !== "string") return false;
    const time = (typeof value === "number" ? new Date(value) : new Date(value)).getTime();
    return Number.isFinite(time) && time > 0;
  };
  if (!Array.isArray(meta?.items) || meta.items.length === 0 ||
      !(meta.extraDays == null || Number.isSafeInteger(meta.extraDays) && meta.extraDays > 0) ||
      !(meta.returnTime == null || typeof meta.returnTime === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(meta.returnTime)) ||
      !(meta.benefitSaving == null || typeof meta.benefitSaving === "number" && Number.isFinite(meta.benefitSaving) && meta.benefitSaving >= 0) ||
      !(meta.benefitLabel == null || typeof meta.benefitLabel === "string")) return false;
  return meta.items.every((item: any) => item && typeof item === "object" && !Array.isArray(item) &&
    typeof item.title === "string" && !!item.title.trim() && Number.isSafeInteger(item.qty) && item.qty > 0 && validDate(item.end) &&
    (item.originalEnd == null || validDate(item.originalEnd)) &&
    (item.originalReturnTime == null || typeof item.originalReturnTime === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(item.originalReturnTime)) &&
    (item.lineIndex == null || Number.isSafeInteger(item.lineIndex) && item.lineIndex >= 0) &&
    (item.imageSources == null || Array.isArray(item.imageSources) && item.imageSources.every((source: unknown) => typeof source === "string")));
}

type ExtensionMessageItem = { title: string; imageSources?: string[]; originalEnd?: number; originalReturnTime?: string | null };

function ExtensionListingHero({ item }: { item: ExtensionMessageItem | undefined }) {
  if (!item?.imageSources?.some(source => typeof source === "string" && source.trim())) return null;
  return <SmartImage
    src={item.imageSources[0]}
    fallbackSources={item.imageSources.slice(1)}
    alt={`${rentalTitle(item.title)} listing photo`}
    className="mb-3 h-28 w-full rounded-[15px] border border-white/10 bg-[radial-gradient(ellipse_at_50%_80%,#34302a,#111214_75%)] sm:h-40"
    fit="contain"
  />;
}

function ExtensionOriginalReturn({ item }: { item: ExtensionMessageItem }) {
  if (typeof item.originalEnd !== "number" || !Number.isFinite(item.originalEnd)) return null;
  const day = new Date(item.originalEnd).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return <p className="mt-1 text-[11px] leading-relaxed text-white/65">Original return {day}{item.originalReturnTime ? ` · ${item.originalReturnTime} London` : ""}</p>;
}

export function LateExtensionOffer({ token, meta, admin, status, statusText, paymentUrl, paymentCardVisible, earlier, onReply, onPaymentClick }: { token: string; meta: any; admin: boolean; status?: string; statusText?: string; paymentUrl?: string | null; paymentCardVisible?: boolean; earlier?: boolean; onReply?: () => void; onPaymentClick?: (event: MouseEvent<HTMLAnchorElement>) => void }) {
  const validAmount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
  const validCustom = meta.customFee == null || typeof meta.customFee.description === "string" && validAmount(meta.customFee.amountPence);
  const valid = typeof meta.requestId === "string" && meta.requestId.length > 0 && typeof meta.fingerprint === "string" && /^[a-f0-9]{64}$/.test(meta.fingerprint) && typeof meta.amount === "number" && Number.isFinite(meta.amount) && meta.amount > 0 && [meta.latePence, meta.extensionPence, meta.discountPence].every(validAmount) && validCustom && meta.discountPence <= meta.extensionPence && Math.round(meta.amount * 100) === meta.latePence + meta.extensionPence - meta.discountPence + (meta.customFee?.amountPence ?? 0) && Number.isSafeInteger(meta.targetEnd) && Number.isFinite(new Date(meta.targetEnd).getTime()) && typeof meta.returnTime === "string" && Array.isArray(meta.items) && meta.items.length > 0 && meta.items.every((item: any) => typeof item?.title === "string" && Number.isSafeInteger(item.qty) && item.qty > 0 && (item.imageSources == null || Array.isArray(item.imageSources)));
  const badge = status === "pending" || status === "approved" ? "Sent for your review"
    : status === "awaiting_payment" ? "Payment needed" : undefined;
  const showDetails = valid && (admin || !!status && ["pending", "approved", "awaiting_payment", "applied", "refund_pending", "refunded"].includes(status));
  const checking = valid && !status && (!statusText || /^checking\b/i.test(statusText));
  const offerStatus = valid ? statusText ?? "Checking offer status…" : "Offer details are unavailable.";
  return <section data-testid="late-extension-offer" aria-label="Late rental extension offer" tabIndex={admin ? undefined : -1} data-layout={showDetails ? "quote" : undefined} className={lateStyles.card}>
    <header className={lateStyles.header}>
      <div><p>{earlier ? "Earlier extension" : "Late payment offer"}</p><h4>Late charge &amp; extension</h4>{valid && badge && <span className={lateStyles.badge}>{badge}</span>}</div>
      <div className={lateStyles.aperture} aria-hidden="true"><ChatAperture compact={showDetails} /></div>
    </header>
    {showDetails ? <>
      <div className={lateStyles.items}>{meta.items.map((item: any, index: number) => <article key={`${item.lineIndex ?? index}`} className={lateStyles.item}>
        {item.imageSources?.[0] && <SmartImage fit="contain" src={item.imageSources[0]} fallbackSources={item.imageSources.slice(1)} alt={`${rentalTitle(item.title)} listing photo`} className={lateStyles.photo} />}
        <div className="min-w-0"><p className={lateStyles.itemName}>{item.qty}× {rentalTitle(item.title)}</p>{Number.isSafeInteger(item.coveredEnd) && Number.isFinite(new Date(item.coveredEnd).getTime()) && item.coveredEnd <= meta.targetEnd && typeof item.coveredTime === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(item.coveredTime) && <p data-testid="late-covered-until" className={lateStyles.time}>{status === "applied" ? "Late time covered until" : "Late charge covers through"} {new Date(item.coveredEnd).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })} · {item.coveredTime} London</p>}<p className={lateStyles.time}>{status === "applied" ? "Extension return" : "Proposed return"} {new Date(meta.targetEnd).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })} · {meta.returnTime} London</p></div>
      </article>)}</div>
      <dl className={lateStyles.breakdown}><div><dt className="min-w-0 [overflow-wrap:anywhere]"><svg aria-hidden="true" viewBox="0 0 24 24"><rect x="4" y="6" width="16" height="14" rx="3"/><path d="M4 10h16M8 4v4m8-4v4m-7 6h2m2 0h2m-6 3h2"/></svg><span>Overdue rental time{Number.isSafeInteger(meta.lateDays) && meta.lateDays > 0 && meta.lateDays <= 30 ? ` · ${meta.lateDays} day${meta.lateDays === 1 ? "" : "s"}` : ""}</span></dt><dd className="shrink-0 font-medium text-white/90">£{(meta.latePence / 100).toFixed(2)}</dd></div><div><dt className="min-w-0 [overflow-wrap:anywhere]"><svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/></svg><span>Additional extension</span></dt><dd className="shrink-0 font-medium text-white/90">£{(meta.extensionPence / 100).toFixed(2)}</dd></div>{meta.discountPence > 0 && <div data-savings="true"><dt className="min-w-0 [overflow-wrap:anywhere]">Extension savings</dt><dd className="shrink-0 font-medium">−£{(meta.discountPence / 100).toFixed(2)}</dd></div>}{typeof meta.customFee?.description === "string" && validAmount(meta.customFee.amountPence) && meta.customFee.amountPence > 0 && <div><dt className="min-w-0 [overflow-wrap:anywhere]">{meta.customFee.description}</dt><dd className="shrink-0 font-medium text-white/90">£{(meta.customFee.amountPence / 100).toFixed(2)}</dd></div>}</dl>
      <div className={lateStyles.footer}>
        <div className={lateStyles.total}><span>Offer total</span><strong>£{meta.amount.toFixed(2)}</strong></div>
        <p data-testid="late-extension-status" role="status" className={lateStyles.status}>{status === "applied" ? earlier ? "Earlier extension: Your extension is confirmed. Check the current request above for newer changes." : "Your extension is confirmed." : status === "pending" || status === "approved" || status === "awaiting_payment" ? "The original return time remains in place until the extension is confirmed." : statusText ?? "Checking offer status…"}</p>
        {!admin && (status === "pending" || status === "approved" || (status === "awaiting_payment" && paymentUrl && !paymentCardVisible)) && <div className={lateStyles.payment}>
          {(status === "pending" || status === "approved") && <LateExtensionAccept key={JSON.stringify([token, meta.requestId, meta.fingerprint])} token={token} requestId={meta.requestId} fingerprint={meta.fingerprint} onReply={onReply} />}
          {status === "awaiting_payment" && paymentUrl && !paymentCardVisible && <a data-testid="late-extension-payment-link" href={paymentUrl} target="_blank" rel="noopener noreferrer" onClick={onPaymentClick} className="mt-4 inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 py-2 text-sm font-semibold text-[#17120d] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Continue to secure payment</a>}
        </div>}
      </div>
      {!admin && status === "awaiting_payment" && !paymentUrl && <p className={lateStyles.status}>Payment link unavailable.</p>}
    </> : <p data-testid="late-extension-status" role="status" className={lateStyles.status}>{offerStatus}</p>}
    {!admin && onReply && ((!showDetails && !checking) || status === "awaiting_payment" && !paymentUrl) && (
      <button type="button" onClick={onReply} className="mt-3 inline-flex min-h-11 items-center rounded-xl border border-amber-200/30 bg-amber-200/10 px-4 py-2 text-sm font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Message the team</button>
    )}
  </section>;
}

function LateExtensionAccept({ token, requestId, fingerprint, onReply }: { token: string; requestId: string; fingerprint: string; onReply?: () => void }) {
  const accept = useAction((api as any).rentalExtensionPayments.acceptLateAndPay);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [paymentReview, setPaymentReview] = useState(false);
  const active = useRef(false);
  const paying = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  async function pay() {
    if (paying.current || paymentReview) return;
    paying.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await withActionDeadline(
        accept({ token, requestId, expectedFingerprint: fingerprint }),
        "Late rental payment acknowledgement timed out",
      );
      if (!active.current) return;
      if (result?.paymentReviewRequired) {
        setPaymentReview(true);
        return;
      }
      const url = approvedStripeCheckoutUrl(result?.url);
      if (!url) throw new Error("The secure payment link is unavailable. Please ask the team for help.");
      window.location.assign(url);
    } catch (failure) {
      if (!active.current) return;
      const message = failure instanceof Error ? failure.message : "";
      const uncertain = /failed to fetch|networkerror|network request failed|timed? ?out|connection (?:was )?lost/i.test(message);
      setUnconfirmed(uncertain || unconfirmed);
      setError(uncertain
        ? "We couldn't confirm whether the offer was accepted or a payment link was created. Check this chat or retry the same offer."
        : renterFacingError(failure, "We couldn't confirm whether the offer was accepted. Check this chat or ask the team before trying again."));
    } finally {
      paying.current = false;
      if (active.current) setBusy(false);
    }
  }
  if (paymentReview) return <div className="mt-3 space-y-2">
    <p role="status" className="text-xs text-amber-100/80">The team is checking your extension payment. Your original return time still applies.</p>
    {onReply && <button type="button" onClick={onReply} className="min-h-11 rounded-xl border border-amber-200/30 px-3 text-xs font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">Message the team</button>}
  </div>;
  return <><button type="button" data-testid="late-extension-accept" onClick={() => void pay()} disabled={busy} className="mt-4 inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 py-2 text-sm font-semibold text-[#17120d] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:opacity-50">{busy ? "Checking secure payment…" : unconfirmed ? "Retry the same offer" : "Accept & continue to payment"}</button>{error && <><p role="alert" className="mt-2 text-xs text-amber-100/80">{error}</p>{onReply && <button type="button" onClick={onReply} className="mt-2 min-h-11 rounded-xl border border-amber-200/30 px-3 text-xs font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">Message the team</button>}</>}</>;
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
  returnStatementAvailable = false,
  stageLabel,
  verificationWindowClosed = false,
  verificationProviderChecking = false,
  paidPendingVerification = false,
  verificationApproval,
  escalated = false,
  tools,
  showSeparateAdminPriceTools = true,
  adminActions,
  onReviewExtensions,
  onReviewEquipmentEnquiry,
  onOpenRentalEmailThread,
  openRevision = 0,
  historyTarget,
  bookingSummary,
  handoverDetails,
  laterPickupStatus,
  workspaceIdentity: providedWorkspaceIdentity,
  renterWorkspace = false,
  starred = false,
  starDisabled = false,
  onStar,
}: RentalConversationProps) {
  const workspaceIdentity = admin ? providedWorkspaceIdentity : undefined;
  const adminRentalChatUnlinked = admin && !!bookingId && !accountId;
  const [threadReadAttempt, setThreadReadAttempt] = useState(0);
  const { data: thread, failed: threadQueryFailed } = useOptionalConvexQuery(api.rentalChat.messages, {
    token,
    bookingId: bookingId as any,
    accountId: accountId as any,
    admin,
    paginationOpts: { numItems: 50, cursor: null },
    ...(threadReadAttempt ? { historyReadAttempt: threadReadAttempt } : {}),
  });
  const firstPageTimedOut = useChatReadTimeout(thread === undefined && !threadQueryFailed
    ? JSON.stringify([token, bookingId, accountId, admin, threadReadAttempt])
    : null);
  const threadReadFailed = threadQueryFailed || firstPageTimedOut;
  const threadReady = !!thread;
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
  const directAdminRentalChat = admin && threadReady && !!bookingId && !!accountId && !emailReplyContext;
  const directAdminEmailChat = admin && threadReady && !!accountId && !emailReplyContext;
  const [linkedEmailReadAttempt, setLinkedEmailReadAttempt] = useState(0);
  const { data: emailThreadStatus, failed: emailThreadQueryFailed } = useOptionalConvexQuery(api.emailInbox.adminThread, admin && emailReplyContext
    ? { token, threadId: emailReplyContext.threadId as any, ...(linkedEmailReadAttempt ? { readAttempt: linkedEmailReadAttempt } : {}) }
    : "skip");
  const emailThreadReadTimedOut = useChatReadTimeout(admin && emailReplyContext && emailThreadStatus === undefined && !emailThreadQueryFailed
    ? JSON.stringify([token, emailReplyContext.threadId, linkedEmailReadAttempt])
    : null);
  const emailThreadReadFailed = emailThreadQueryFailed || emailThreadReadTimedOut;
  const emailReplyDeliveryStatus = admin && emailReplyContext && emailThreadStatus?.authorized
    ? emailThreadStatus.replyDeliveryStatus
    : null;
  const emailReplyStatusLoading = !!(admin && emailReplyContext && emailThreadStatus === undefined && !emailThreadReadFailed);
  const emailReplyUnavailable = !!(emailReplyContext && !emailReplyStatusLoading &&
    (!emailThreadStatus?.authorized || !emailThreadStatus.thread || !emailThreadStatus.replyConfigured));
  const emailReplyPaused = !threadReady || !!(emailReplyStatusLoading || emailReplyDeliveryStatus || emailReplyUnavailable);
  const [rentalEmailReadAttempt, setRentalEmailReadAttempt] = useState(0);
  const { data: rentalEmailTarget, failed: rentalEmailTargetQueryFailed } = useOptionalConvexQuery(api.emailInbox.rentalOwnerEmailTarget,
    directAdminEmailChat ? { token, ...(bookingId ? { bookingId: bookingId as any } : {}), accountId: accountId as any, ...(rentalEmailReadAttempt ? { readAttempt: rentalEmailReadAttempt } : {}) } : "skip");
  const rentalEmailTargetTimedOut = useChatReadTimeout(directAdminEmailChat && rentalEmailTarget === undefined && !rentalEmailTargetQueryFailed
    ? JSON.stringify([token, bookingId, accountId, rentalEmailReadAttempt])
    : null);
  const rentalEmailTargetFailed = rentalEmailTargetQueryFailed || rentalEmailTargetTimedOut;
  const retryRentalEmailTarget = () => setRentalEmailReadAttempt(attempt => attempt + 1);
  const [extensionStateRefreshKey, setExtensionStateRefreshKey] = useState(0);
  const retryExtensionState = () => setExtensionStateRefreshKey(key => Math.max(Date.now(), key + 1));
  const { data: extensionState, failed: extensionStateQueryFailed } = useOptionalConvexQuery(api.rentalExtensions.state, bookingId
    ? { token, bookingId: bookingId as any, admin, ...(extensionStateRefreshKey ? { refreshKey: extensionStateRefreshKey } : {}) }
    : "skip");
  const extensionStateTimedOut = useChatReadTimeout(bookingId && extensionState === undefined && !extensionStateQueryFailed
    ? JSON.stringify([token, bookingId, admin, extensionStateRefreshKey])
    : null);
  const extensionStateFailed = extensionStateQueryFailed || extensionStateTimedOut;
  const [actionRefreshKey, setActionRefreshKey] = useState(0);
  const requestRecoveryFocus = useRef<{ trigger: HTMLButtonElement; messageId: string; kind: string; token: string } | null>(null);
  useEffect(() => {
    if (!bookingId) return;
    const interval = window.setInterval(() => setActionRefreshKey(Date.now()), 60_000);
    return () => window.clearInterval(interval);
  }, [bookingId]);
  const { data: renterActionContext, failed: renterActionContextQueryFailed } = useOptionalConvexQuery(api.rentalRequests.context, !admin && bookingId && tools
    ? { token, bookingId: bookingId as any, refreshKey: actionRefreshKey }
    : "skip");
  const renterActionContextTimedOut = useChatReadTimeout(!admin && bookingId && tools && renterActionContext === undefined && !renterActionContextQueryFailed
    ? JSON.stringify([token, bookingId, actionRefreshKey])
    : null);
  const renterActionContextFailed = renterActionContextQueryFailed || renterActionContextTimedOut;
  useLayoutEffect(() => {
    const recovery = requestRecoveryFocus.current;
    if (!recovery) return;
    if (recovery.token !== token) {
      requestRecoveryFocus.current = null;
      return;
    }
    const ready = recovery.kind === "extension"
      ? extensionState !== undefined || extensionStateFailed
      : renterActionContext !== undefined || renterActionContextFailed;
    if (!ready) return;
    requestRecoveryFocus.current = null;
    if (document.activeElement !== document.body && document.activeElement !== recovery.trigger) return;
    const row = Array.from(container.current?.querySelectorAll<HTMLElement>("[data-message-id]") ?? [])
      .find(element => element.dataset.messageId === recovery.messageId);
    const next = row?.querySelector<HTMLButtonElement>('[data-testid="renter-action-retry-status"], [data-testid="gaffer-renter-action-open"], [data-testid="owner-renter-action-open"], [data-testid="gaffer-items-open"]');
    (next ?? row)?.focus({ preventScroll: true });
  }, [extensionState, extensionStateFailed, renterActionContext, renterActionContextFailed, token]);
  const [cancellationReadAttempt, setCancellationReadAttempt] = useState(0);
  const restoreCancellationStatusFocus = useRef(false);
  const cancellationStatusResult = useRef<HTMLDivElement>(null);
  const { data: cancellationProgress, failed: cancellationQueryFailed } = useOptionalConvexQuery(
    api.cancellationRecovery.renterStatus,
    !admin && bookingId ? {
      token,
      bookingId: bookingId as any,
      ...(cancellationReadAttempt ? { readAttempt: cancellationReadAttempt } : {}),
    } : "skip",
  );
  const cancellationReadWaiting = !admin && !!bookingId && stage === "cancelled" &&
    cancellationProgress === undefined && !cancellationQueryFailed;
  const cancellationReadTimedOut = useChatReadTimeout(cancellationReadWaiting
    ? JSON.stringify([token, bookingId, cancellationReadAttempt])
    : null);
  const cancellationReadFailed = cancellationQueryFailed || cancellationReadTimedOut;
  const showCancellationReadNotice = !admin && stage === "cancelled" &&
    (cancellationReadFailed || cancellationReadWaiting);
  const showCancellationProgress = cancellationProgress &&
    (cancellationProgress.status !== "succeeded" || cancellationProgress.settlement);
  useLayoutEffect(() => {
    if (showCancellationReadNotice || !restoreCancellationStatusFocus.current) return;
    restoreCancellationStatusFocus.current = false;
    if (document.activeElement === document.body) cancellationStatusResult.current?.focus();
  }, [showCancellationReadNotice, showCancellationProgress]);
  const { data: ownerRenterActions, failed: ownerActionsQueryFailed } = useOptionalConvexQuery(api.rentalChat.ownerRenterActions, directAdminRentalChat
    ? { token, bookingId: bookingId as any, accountId: accountId as any, refreshKey: actionRefreshKey }
    : "skip");
  const ownerActionsTimedOut = useChatReadTimeout(directAdminRentalChat && ownerRenterActions === undefined && !ownerActionsQueryFailed
    ? JSON.stringify([token, bookingId, accountId, actionRefreshKey])
    : null);
  const ownerRenterActionsFailed = ownerActionsQueryFailed || ownerActionsTimedOut;
  const renterActions = availableRenterRequestActions(renterActionContext);
  const existingExtensionRequest = extensionState?.requests.some(request => ["pending", "approved", "awaiting_payment", "refund_pending"].includes(request.status));
  const newExtensionAvailable = extensionState?.actionReady === true && !extensionState.locked;
  const extensionRequestStatus = existingExtensionRequest ? "existing" : extensionStateFailed ? "read_failed" : extensionState === undefined ? "checking" : newExtensionAvailable ? "available" : "unavailable";
  if (existingExtensionRequest || newExtensionAvailable) renterActions.push({ kind: "extension" });
  const availableOwnerChoices = RENTER_CHAT_ACTIONS.filter(option => {
    const action = renterChatActionFromChoice(option.value);
    return action && renterRequestActionAvailable(ownerRenterActions ?? [], action);
  });
  const liveExtensionTime = useRef<(() => number | null) | null>(null);
  const extensionClock = useConservativeServerClock(extensionState?.requests.some(request => ["pending", "approved", "awaiting_payment"].includes(request.status) && request.expiresAt) ? extensionState.serverNow : undefined, JSON.stringify([token, bookingId, admin]), liveExtensionTime);
  function checkExtensionPaymentDeadline(event: MouseEvent<HTMLAnchorElement>, deadline: number | null) {
    const currentTime = liveExtensionTime.current?.();
    if (currentTime == null || deadline === null || currentTime >= deadline) {
      event.preventDefault();
      retryExtensionState();
    }
  }
  const renterPhone = admin
    ? firstDialablePhone(workspaceIdentity?.phone, thread && "renter" in thread ? thread.renter?.phone : null)
    : null;
  const dialablePhone = phoneDialTarget(renterPhone);
  const [before, setBefore] = useState<string | undefined>();
  const [historyReadAttempt, setHistoryReadAttempt] = useState(0);
  const { data: older, failed: olderHistoryFailed } = useOptionalConvexQuery(
    api.rentalChat.messages,
    before
      ? {
          token,
          bookingId: bookingId as any,
          accountId: accountId as any,
          admin,
          paginationOpts: { numItems: 50, cursor: before },
          ...(historyReadAttempt ? { historyReadAttempt } : {}),
        }
      : "skip",
  );
  const olderPageTimedOut = useChatReadTimeout(before && older === undefined && !olderHistoryFailed
    ? JSON.stringify([token, bookingId, accountId, admin, before, historyReadAttempt])
    : null);
  const [history, setHistory] = useState<any[]>([]);
  const [text, setText] = useState("");
  const adjustSlotPrefilled = useRef(false);
  useEffect(() => {
    if (adjustSlotPrefilled.current) return;
    adjustSlotPrefilled.current = true;
    if (new URLSearchParams(window.location.search).get("adjustSlot") === "1") {
      setText((prev) => (prev ? prev : "Hi, I'm running late / I'd like to adjust my pickup slot: "));
    }
  }, []);
  const [rentalEmailNotice, setRentalEmailNotice] = useState<{ state: "sent" | "uncertain" | "busy" | "duplicate" | "retryable" | "unavailable" | "recipient_changed"; email: string; scope: string; emailThreadId?: string; matchedPriorAttempt?: boolean; replyId?: string; providerId?: string } | null>(null);
  const [renterRequestOpen, setRenterRequestOpen] = useState(false);
  const [requestPortalRoot, setRequestPortalRoot] = useState<HTMLElement | null>(null);
  const [adminActionChoice, setAdminActionChoice] = useState("");
  const [adminActionReceipt, setAdminActionReceipt] = useState<{ scope: string; title: string } | null>(null);
  const requestDialogCloseButton = useRef<HTMLButtonElement>(null);
  const requestDialogRef = useRef<HTMLDivElement>(null);
  const requestDialogOrigin = useRef<HTMLElement | null>(null);
  const draftText = useRef(text);
  draftText.current = text;
  const [handoverExpanded, setHandoverExpanded] = useState(false);
  const handoverToggle = useRef<HTMLButtonElement>(null);
  const handoverSection = useRef<HTMLElement>(null);
  const [draftReadyKey, setDraftReadyKey] = useState<string | null>(null);
  const [uninsertedGafferRequest, setUninsertedGafferRequest] = useState<{ key: string; text: string; expiresAt: number } | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [emojiLimitDraft, setEmojiLimitDraft] = useState<string | null>(null);
  const emojiControl = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const checkAttachmentsAvailability = useAction(api.chatAttachments.availability);
  const [attachmentsAvailable, setAttachmentsAvailable] = useState(false);
  const [pdfAttachmentsAvailable, setPdfAttachmentsAvailable] = useState(false);
  const attachmentHelp = pdfAttachmentsAvailable ? CHAT_ATTACHMENT_PDF_HELP : CHAT_ATTACHMENT_HELP;
  const [attachmentsAvailabilityChecked, setAttachmentsAvailabilityChecked] = useState(false);
  const [checkingAttachmentAvailability, setCheckingAttachmentAvailability] = useState(false);
  const refreshAttachmentAvailability = useRef<(() => void) | null>(null);
  const attachmentHealthButton = useRef<HTMLButtonElement>(null);
  const restoreAttachmentButtonFocus = useRef(false);
  const [attachmentBusy, setAttachmentBusy] = useState(false);
  const attachmentOperation = useRef<AbortController | null>(null);
  const attachmentRetryButton = useRef<HTMLButtonElement>(null);
  const attachmentUploadFocus = useRef(false);
  const convex = useConvex();
  const attachmentReceiptCheck = useRef(false);
  const [checkingAttachmentReceipt, setCheckingAttachmentReceipt] = useState(false);
  const [attachmentReceiptNotice, setAttachmentReceiptNotice] = useState("");
  const [attachmentFeedback, setAttachmentFeedback] = useState<"checking" | "pending" | "rejected" | "unavailable" | "preparation" | "mismatch" | null>(null);
  const [attachmentSelectionError, setAttachmentSelectionError] = useState<string | null>(null);
  const [attachmentRetry, setAttachmentRetry] = useState<{ file: File; clean: boolean; prepared?: File; newCopy?: boolean; receipt?: { key: string; fingerprint: string; scopeDigest: string; sourceDigest: string; fileDigest: string } } | null>(null);
  const [cleanCandidate, setCleanCandidate] = useState<File | null>(null);
  const [phoneCandidate, setPhoneCandidate] = useState<{file: File; scope: string} | null>(null);
  const [switchBlocked, setSwitchBlocked] = useState(false);
  const [compactToolsViewport, setCompactToolsViewport] = useState(false);
  const [toolsDrawerOpen, setToolsDrawerOpen] = useState(false);
  const toolsDrawerRef = useRef<HTMLElement>(null);
  const toolsDrawerCloseButtonRef = useRef<HTMLButtonElement>(null);
  const conversationActionsRef = useRef<HTMLDetailsElement>(null);
  const toolsDrawerReturnFocusRef = useRef<HTMLElement | null>(null);
  const toolsDrawerId = `rental-management-tools-${bookingId ?? accountId ?? "chat"}`;
  const toolsDrawerHeadingId = `${toolsDrawerId}-heading`;
  const toolsAvailable = Boolean(tools);
  useEffect(() => {
    const compact = window.matchMedia("(max-width: 1600px)");
    const updateViewport = () => {
      setCompactToolsViewport(compact.matches);
      if (!compact.matches) setToolsDrawerOpen(false);
    };
    updateViewport();
    compact.addEventListener("change", updateViewport);
    return () => compact.removeEventListener("change", updateViewport);
  }, []);
  useEffect(() => {
    if (!toolsDrawerOpen || !compactToolsViewport || !toolsAvailable || !admin) return;
    const panel = toolsDrawerRef.current;
    if (!panel) return;
    const inertSiblings = Array.from(panel.parentElement?.children ?? [])
      .filter((child): child is HTMLElement => child instanceof HTMLElement && child !== panel && !child.hasAttribute("aria-hidden") && !child.hasAttribute("inert"));
    for (const sibling of inertSiblings) sibling.setAttribute("inert", "");
    toolsDrawerCloseButtonRef.current?.focus();

    const focusable = () => Array.from(panel.querySelectorAll<HTMLElement>(
      'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),details > summary:first-of-type,[tabindex]:not([tabindex="-1"])',
    )).filter(element => element.tabIndex >= 0 && element.getClientRects().length > 0 &&
      !element.closest("[inert], details:not([open]) > :not(summary:first-of-type)"));
    const handleKeyDown = (event: KeyboardEvent) => {
      // The native dialog owns Escape and Tab while an inspection is open.
      if (panel.querySelector("dialog[open]")) return;
      if (event.key === "Escape") {
        event.preventDefault();
        setToolsDrawerOpen(false);
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusable();
      if (!items.length) {
        event.preventDefault();
        toolsDrawerCloseButtonRef.current?.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || !panel.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !panel.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    };
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel.contains(event.target)) setToolsDrawerOpen(false);
    };
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      for (const sibling of inertSiblings) sibling.removeAttribute("inert");
      if (window.matchMedia("(max-width: 1600px)").matches) {
        const returnFocus = toolsDrawerReturnFocusRef.current;
        if (returnFocus?.isConnected) returnFocus.focus();
      }
    };
  }, [admin, compactToolsViewport, toolsAvailable, toolsDrawerOpen]);
  useEffect(() => {
    if (!emojiOpen) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !emojiControl.current?.contains(event.target)) setEmojiOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [emojiOpen]);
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
  const attachmentButton = useRef<HTMLButtonElement>(null);
  function focusAttachmentPicker() {
    (attachmentButton.current ?? composerInput.current)?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (attachmentBusy || !attachmentUploadFocus.current) return;
    attachmentUploadFocus.current = false;
    if (document.activeElement !== document.body) return;
    const retry = attachmentRetryButton.current;
    if (retry && !retry.disabled) retry.focus({ preventScroll: admin });
    else focusAttachmentPicker();
  }, [admin, attachmentBusy]);
  useLayoutEffect(() => {
    if (!attachmentsAvailable || !restoreAttachmentButtonFocus.current) return;
    restoreAttachmentButtonFocus.current = false;
    if (document.activeElement === document.body) focusAttachmentPicker();
  }, [attachmentsAvailable]);

  const attachmentKeys = useRef(new Map<string, string>());
  useEffect(() => {
    let active = true;
    let pending = false;
    setAttachmentsAvailable(false);
    setPdfAttachmentsAvailable(false);
    setAttachmentsAvailabilityChecked(false);
    setCheckingAttachmentAvailability(false);
    if (adminRentalChatUnlinked) return;
    const refresh = () => {
      if (pending || document.visibilityState === "hidden") return;
      pending = true;
      setCheckingAttachmentAvailability(true);
      void checkAttachmentsAvailability({ token, admin, bookingId: bookingId as any, accountId: accountId as any, includePdfCapability: true })
        .then(ready => {
          if (!active) return;
          const pdf = typeof ready === "object" && ready?.pdf === true;
          const available = ready === true || pdf;
          restoreAttachmentButtonFocus.current = available && document.activeElement === attachmentHealthButton.current;
          setAttachmentsAvailable(available);
          setPdfAttachmentsAvailable(pdf);
          setAttachmentsAvailabilityChecked(true);
        })
        .catch(() => { if (active) { setAttachmentsAvailable(false); setPdfAttachmentsAvailable(false); setAttachmentsAvailabilityChecked(true); } })
        .finally(() => { pending = false; if (active) setCheckingAttachmentAvailability(false); });
    };
    refreshAttachmentAvailability.current = refresh;
    refresh();
    const interval = window.setInterval(refresh, 5 * 60_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      refreshAttachmentAvailability.current = null;
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [checkAttachmentsAvailability, token, admin, bookingId, accountId, adminRentalChatUnlinked]);
  useEffect(() => {
    let focusFrame = 0;
    const prefill = (event: Event) => {
      const detail = (event as CustomEvent<{ text?: string; bookingId?: string }>).detail;
      const nextText = detail?.text?.trim();
      if (admin || !nextText || detail?.bookingId !== bookingId) return;
      cancelAnimationFrame(focusFrame);
      focusFrame = requestAnimationFrame(() => {
        const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        composer.current?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "end" });
        composerInput.current?.focus({ preventScroll: true });
      });
      const previous = draftText.current;
      const draftParagraphs = `\n\n${previous.trim()}\n\n`;
      if (draftParagraphs.includes(`\n\n${nextText}\n\n`)) return;
      const combined = previous.trim() ? `${previous.trimEnd()}\n\n${nextText}` : nextText;
      if (combined.length > 2000) {
        setError("Your draft is too long to add this request. Shorten it first; nothing was lost.");
        return;
      }
      draftText.current = combined;
      setText(combined);
      setRentalEmailNotice(current => current?.state === "sent" ? null : current);
      setError(null);
    };
    window.addEventListener("dbc:prefill-rental-message", prefill);
    return () => {
      cancelAnimationFrame(focusFrame);
      window.removeEventListener("dbc:prefill-rental-message", prefill);
    };
  }, [admin, bookingId]);
  useEffect(() => { if (cleanCandidate || phoneCandidate) composer.current?.scrollIntoView({ block: "end" }); }, [cleanCandidate, phoneCandidate]);
  const [error, setError] = useState<string | null>(null);
  const draftReplies = useAction(api.gaffer.ownerDrafts);
  const sendEmailOwnerReply = useAction(api.emailInbox.sendChatOwnerReply);
  const sendRentalOwnerEmail = useAction(api.emailInbox.sendRentalOwnerEmail);
  const sendSupportOwnerEmail = useAction(api.emailInbox.sendSupportOwnerEmail);
  const [drafting, setDrafting] = useState(false);
  const [suggestionFailed, setSuggestionFailed] = useState(false);
  const [drafts, setDrafts] = useState<{ messageId: string | null; drafts: { label: string; text: string }[] } | null>(null);
  const emailReplyAttempt = useRef<{ key: string; context: string; text: string; forceRepeat: boolean; scope: string } | null>(null);
  const [repeatEmail, setRepeatEmail] = useState<{ scope: string; context: string; text: string } | null>(null);
  const [separateSend, setSeparateSend] = useState<{ scope: string; context: string; text: string; channel: "chat" | "email"; id: string; forceRepeat: boolean; rentalEmail?: string; requestCardChoice?: string } | null>(null);
  const locallyConfirmedSend = useRef<string | null>(null);
  const scopeKey = JSON.stringify([token, admin, bookingId ?? null, accountId ?? null]);
  useChatPresence(admin ? null : token, bookingId ?? null, true);
  const recentEmailNotice = rentalEmailNotice?.scope === scopeKey ? rentalEmailNotice : null;
  const [directReceiptReadAttempt, setDirectReceiptReadAttempt] = useState(0);
  const directReceiptArgs = admin && accountId && recentEmailNotice?.replyId
    ? { token, ...(bookingId ? { bookingId: bookingId as any } : {}), accountId: accountId as any, replyId: recentEmailNotice.replyId,
        ...(directReceiptReadAttempt ? { readAttempt: directReceiptReadAttempt } : {}) }
    : "skip";
  const { data: directRentalEmailReceipt, failed: directReceiptQueryFailed } =
    useOptionalConvexQuery(api.emailInbox.rentalOwnerEmailReceipt, directReceiptArgs);
  const directReceiptTimedOut = useChatReadTimeout(directReceiptArgs !== "skip" &&
    directRentalEmailReceipt === undefined && !directReceiptQueryFailed ? JSON.stringify(directReceiptArgs) : null);
  const directReceiptFailed = directReceiptQueryFailed || directReceiptTimedOut;
  const linkedRentalEmailReceipt = recentEmailNotice?.providerId && emailThreadStatus?.authorized
    ? emailThreadStatus.messages.find(message => message.providerId === recentEmailNotice.providerId && message.direction === "out" && message.state === "sent")
    : undefined;
  const observedDeliveryStatus = directRentalEmailReceipt?.state === "sent" ? directRentalEmailReceipt.deliveryStatus
    : linkedRentalEmailReceipt?.recipientDeliveryStatuses?.find(entry => entry.recipient === linkedRentalEmailReceipt.recipient.trim().toLowerCase())?.status;
  const emailDeliveryStatus = RESEND_DELIVERY_STATUSES.find(status => status === observedDeliveryStatus);
  const deliveryFailureLabel = ownerReplyFailureTitle(emailDeliveryStatus);
  const rentalEmailReceiptSent = recentEmailNotice?.state === "sent" || directRentalEmailReceipt?.state === "sent";
  const observedEmailThreadId = directRentalEmailReceipt?.emailThreadId ?? recentEmailNotice?.emailThreadId;
  const staleRentalEmailTarget = rentalEmailNotice?.scope === scopeKey && rentalEmailNotice.state === "recipient_changed" && rentalEmailNotice.email === rentalEmailTarget?.email;
  const draftStorageKey = accountId
    ? `dbc-chat-draft-v1:${admin ? "admin" : "renter"}:${encodeURIComponent(accountId)}:${encodeURIComponent(bookingId ?? "support")}`
    : bookingId
      ? `dbc-chat-draft-v1:${admin ? "admin" : "renter"}:booking:${encodeURIComponent(bookingId)}`
      : null;
  const gafferAddonDraftStorageKey = !admin && accountId && bookingId
    ? gafferAddonRequestDraftKey(accountId, bookingId)
    : null;
  const scope = useRef({ key: scopeKey });
  const sendInFlight = useRef<typeof scope.current | null>(null);
  if (scope.current.key !== scopeKey) scope.current = { key: scopeKey };
  useLayoutEffect(() => {
    const invalidate = () => {
      scope.current = { key: scope.current.key };
      attachmentOperation.current?.abort();
    };
    const changeScope = () => {
      invalidate();
      attachmentOperation.current = null;
      attachmentReceiptCheck.current = false;
      setCheckingAttachmentReceipt(false);
      setAttachmentReceiptNotice("");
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
  useEffect(() => {
    if (busy || !admin || !emailReplyContext || !emailThreadStatus?.authorized) return;
    const attempt = emailReplyAttempt.current;
    if (!attempt || attempt.scope !== scopeKey || attempt.context !== sendContext) return;
    const threadId = emailReplyContext.threadId;
    const providerId = `out:email-chat:${threadId}:${emailReplyContext.emailMessageId}:${attempt.key}`;
    const confirmed = emailThreadStatus.messages.some(message =>
      message.direction === "out" && message.state === "sent" &&
      message.providerId === providerId && message.text === attempt.text,
    );
    if (!confirmed) return;
    clearCompletedChatAttempt(emailReplyAttempt, attempt);
    setRepeatEmail(null);
    setSeparateSend(null);
    setError(null);
    setRentalEmailNotice({ state: "sent", email: "", scope: scopeKey, emailThreadId: threadId, providerId });
    setText(current => current.trim() === attempt.text ? "" : current);
  }, [admin, busy, emailReplyContext, emailThreadStatus, scopeKey, sendContext]);
  useEffect(() => {
    if (busy || !recentEmailNotice?.replyId || directRentalEmailReceipt?.state !== "sent" ||
        recentEmailNotice.state !== "uncertain" && recentEmailNotice.state !== "busy") return;
    const attempt = emailReplyAttempt.current;
    if (!attempt || attempt.scope !== scopeKey || attempt.key !== recentEmailNotice.replyId) return;
    clearCompletedChatAttempt(emailReplyAttempt, attempt);
    setRentalEmailNotice({ ...recentEmailNotice, state: "sent", emailThreadId: directRentalEmailReceipt.emailThreadId });
    setText(current => current.trim() === attempt.text ? "" : current);
  }, [busy, directRentalEmailReceipt, recentEmailNotice, scopeKey]);
  const crossPending = !!separateSend && separateSend.scope === scopeKey && separateSend.context === sendContext &&
    (separateSend.requestCardChoice ? separateSend.requestCardChoice === adminActionChoice : separateSend.text === text.trim()) &&
    (!separateSend.rentalEmail || separateSend.rentalEmail === rentalEmailTarget?.email);
  const repeatEmailPending = !!repeatEmail && !crossPending && !!emailReplyContext &&
    repeatEmail.scope === scopeKey && repeatEmail.context === sendContext && repeatEmail.text === text.trim();
  const crossChannelConfirmation = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!crossPending && !repeatEmailPending) return;
    const confirmation = crossChannelConfirmation.current;
    confirmation?.scrollIntoView({ block: "nearest", inline: "nearest" });
    confirmation?.querySelector<HTMLButtonElement>("[data-keep-chat-draft]")?.focus({ preventScroll: true });
  }, [crossPending, separateSend?.id, repeatEmailPending]);
  const sendRenter = useMutation(api.chat.send),
    sendOwner = useMutation(api.rentalChat.sendOwner),
    read = useMutation(api.rentalChat.markRead);
  const directSendScope = accountId ? { token, accountId: accountId as any, bookingId: bookingId as any, admin } : "skip";
  const [sendReadAttempt, setSendReadAttempt] = useState(0);
  const [sendRecoveryNotice, setSendRecoveryNotice] = useState<{ scope: typeof scope.current; text: string } | null>(null);
  const { data: directAttempt, failed: directAttemptQueryFailed } = useOptionalConvexQuery(
    api.rentalChat.getSendAttempt,
    directSendScope === "skip" ? "skip" : { ...directSendScope, ...(sendReadAttempt ? { readAttempt: sendReadAttempt } : {}) },
  );
  const directAttemptTimedOut = useChatReadTimeout(directSendScope !== "skip" && directAttempt === undefined && !directAttemptQueryFailed
    ? JSON.stringify([token, bookingId, accountId, admin, sendReadAttempt])
    : null);
  const directAttemptFailed = directAttemptQueryFailed || directAttemptTimedOut;
  const beginDirectSend = useMutation(api.rentalChat.beginSendAttempt);
  const reconcileDirectSend = useMutation(api.rentalChat.reconcileScopeSendAttempt);
  const earlierRequestCard = !!normalizeRenterChatAction(directAttempt?.renterAction);
  const acknowledgeDirectSend = useMutation(api.rentalChat.ackSendAttempt);
  const human = useMutation(api.chat.requestHuman),
    resume = useMutation(api.chat.resumeGaffer),
    handler = useMutation(api.rentalChat.setHandler);
  const [handoffBusy, setHandoffBusy] = useState(false);
  const handoffPending = useRef<typeof scope.current | null>(null);
  const [handoffError, setHandoffError] = useState<string | null>(null);
  const [unconfirmedAdminHandoff, setUnconfirmedAdminHandoff] = useState<{ scope: string; gaffer: boolean } | null>(null);
  useEffect(() => { setHandoffBusy(false); setHandoffError(null); setUnconfirmedAdminHandoff(null); }, [scopeKey]);
  useLayoutEffect(() => { setRequestPortalRoot(document.body); }, []);
  const hasRenterTools = !!tools;
  useEffect(() => {
    setRenterRequestOpen(false);
    requestDialogOrigin.current = null;
  }, [bookingId, accountId]);
  useLayoutEffect(() => {
    if (admin || !bookingId || !hasRenterTools) return;
    const show = (event: Event) => {
      const detail = (event as CustomEvent<{ bookingId?: string }>).detail;
      if (detail?.bookingId !== bookingId) return;
      const active = document.activeElement;
      if (active instanceof HTMLElement && !requestDialogRef.current?.contains(active)) {
        requestDialogOrigin.current = active;
      }
      setRenterRequestOpen(true);
    };
    const close = (event: Event) => {
      const detail = (event as CustomEvent<{ bookingId?: string }>).detail;
      if (detail?.bookingId !== bookingId) return;
      queueMicrotask(() => { if (!event.defaultPrevented) setRenterRequestOpen(false); });
    };
    window.addEventListener("dbc:open-renter-request", show);
    window.addEventListener("dbc:show-renter-request", show);
    window.addEventListener("dbc:close-renter-request", close);
    return () => {
      window.removeEventListener("dbc:open-renter-request", show);
      window.removeEventListener("dbc:show-renter-request", show);
      window.removeEventListener("dbc:close-renter-request", close);
    };
  }, [admin, bookingId, hasRenterTools]);
  useEffect(() => {
    if (!renterRequestOpen || admin) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        window.dispatchEvent(new CustomEvent("dbc:close-renter-request", { cancelable: true, detail: { bookingId } }));
        return;
      }
      if (event.key !== "Tab") return;
      const dialog = requestDialogRef.current;
      if (!dialog) return;
      const focusable = [...dialog.querySelectorAll<HTMLElement>('button,a[href],input,select,textarea,summary,[tabindex]')].filter(element => {
        const closedDetails = element.closest("details:not([open])");
        const summary = element.matches("details > summary:first-of-type");
        return (element.tabIndex >= 0 || summary && !element.hasAttribute("tabindex")) &&
          !element.matches(":disabled") && !element.closest("[inert]") &&
          (!closedDetails || closedDetails.querySelector(":scope > summary")?.contains(element)) &&
          element.getClientRects().length > 0 && getComputedStyle(element).visibility === "visible";
      });
      if (!focusable.length) { event.preventDefault(); dialog.focus(); return; }
      const active = document.activeElement;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!focusable.some(element => element === active) || active === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => { document.body.style.overflow = previousOverflow; window.removeEventListener("keydown", onKeyDown); };
  }, [admin, bookingId, renterRequestOpen]);
  const [visible, setVisible] = useState<string | null>(null);
  const container = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!admin && renterRequestOpen) {
      setVisible(null);
      return;
    }
    const latest = thread?.page[0]?._id;
    let inView = false;
    const element = latest
      ? container.current?.querySelector(`[data-message-id="${latest}"]${admin ? "" : " [data-chat-read-marker]"}`)
      : null;
    const refresh = () =>
      setVisible(
        inView && document.visibilityState === "visible"
          ? (latest ?? null)
          : null,
      );
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        inView = !!entry?.isIntersecting && entry.intersectionRatio >= (admin ? 0 : 0.9);
        refresh();
      },
      { root: admin ? null : body.current, threshold: admin ? 0.1 : 0.9 },
    );
    if (element) observer.observe(element);
    else setVisible(null);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [thread?.page[0]?._id, scopeKey, admin, renterRequestOpen]);
  const restoreThreadFocus = useRef(false);
  useLayoutEffect(() => {
    if (!restoreThreadFocus.current || thread === undefined) return;
    restoreThreadFocus.current = false;
    if (document.activeElement === document.body) body.current?.focus({ preventScroll: true });
  }, [thread]);
  const pinnedToLatest = useRef(true);
  const automaticScrollTop = useRef<number | null>(null);
  const previousLatest = useRef<string | null>(null);
  const [unseenReply, setUnseenReply] = useState<string | null>(null);
  const requestedHistoryPage = useRef<{ cursor: string; trigger: HTMLButtonElement } | null>(null);
  const historyEndNotice = useRef<HTMLParagraphElement>(null);
  const composerInput = useRef<HTMLTextAreaElement>(null);
  const sendRecoveryFocus = useRef<{ scope: typeof scope.current; trigger: HTMLButtonElement } | null>(null);
  const sendReadRetryButton = useRef<HTMLButtonElement>(null);
  const pendingSendButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const pending = sendRecoveryFocus.current;
    if (!pending) return;
    if (pending.scope !== scope.current) {
      sendRecoveryFocus.current = null;
      return;
    }
    if (pending.trigger.isConnected || busy || (directAttempt === undefined && !directAttemptFailed)) return;
    sendRecoveryFocus.current = null;
    if (document.activeElement === document.body) {
      (sendReadRetryButton.current ?? pendingSendButton.current ?? composerInput.current)?.focus({ preventScroll: true });
    }
  }, [busy, directAttempt, directAttemptFailed, scopeKey]);
  function rememberSendRecoveryFocus(trigger: HTMLButtonElement) {
    if (!admin && document.activeElement === trigger) sendRecoveryFocus.current = { scope: scope.current, trigger };
  }
  const renterRequestOverlay = useRef<HTMLDivElement>(null);
  useChatVisualViewport(container, !admin && renterWorkspace && !!requestPortalRoot, scopeKey, renterRequestOverlay, "[data-renter-support]");
  useEffect(() => {
    if (renterRequestOpen) {
      requestDialogCloseButton.current?.focus({ preventScroll: true });
      return;
    }
    const origin = requestDialogOrigin.current;
    if (!origin) return;
    requestDialogOrigin.current = null;
    if (origin.isConnected && origin !== document.body && !origin.matches(":disabled")) {
      origin.focus({ preventScroll: true });
      if (document.activeElement === origin) return;
    }
    composerInput.current?.focus({ preventScroll: true });
  }, [renterRequestOpen]);
  const focusComposer = () => {
    const composer = composerInput.current;
    if (!composer) return;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    composer.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "nearest" });
    composer.focus({ preventScroll: true });
  };
  const openHandoverDetails = () => {
    const control = handoverToggle.current;
    const target = control?.getClientRects().length ? control : handoverSection.current;
    if (!target) return;
    setHandoverExpanded(true);
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "nearest" });
  };
  useLayoutEffect(() => {
    const input = composerInput.current;
    if (!input) return;
    const viewport = window.visualViewport;
    const resize = () => {
      input.style.height = "0px";
      const keyboard = (admin || renterWorkspace) ? activeChatKeyboardViewport() : undefined;
      const visibleHeight = keyboard?.height ?? window.innerHeight;
      const limit = keyboard && visibleHeight < 500
        ? 52
        : Math.max(52, Math.min(144, visibleHeight * 0.2));
      const desiredHeight = input.scrollHeight + input.offsetHeight - input.clientHeight;
      input.style.height = `${Math.min(desiredHeight, limit)}px`;
      input.style.overflowY = desiredHeight > limit ? "auto" : "hidden";
    };
    resize();
    window.addEventListener("resize", resize);
    viewport?.addEventListener("resize", resize);
    return () => {
      window.removeEventListener("resize", resize);
      viewport?.removeEventListener("resize", resize);
    };
  }, [text, scopeKey, admin, renterWorkspace]);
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
    setHistoryReadAttempt(0);
    setThreadReadAttempt(0);
    restoreThreadFocus.current = false;
    requestedHistoryPage.current = null;
    let restoredDraft = "";
    let restoredGafferRequest = false;
    setUninsertedGafferRequest(null);
    if (draftStorageKey) {
      try {
        restoredDraft = window.sessionStorage.getItem(draftStorageKey) ?? "";
      } catch {}
    }
    if (gafferAddonDraftStorageKey) {
      try {
        const pendingValue = window.sessionStorage.getItem(gafferAddonDraftStorageKey);
        if (pendingValue) {
          const pending = JSON.parse(pendingValue);
          const age = Date.now() - pending?.createdAt;
          const pendingText = typeof pending?.text === "string" ? pending.text.trim() : "";
          if (pending?.version === 1 && pending.accountId === accountId && pending.bookingId === bookingId && Number.isSafeInteger(pending.createdAt) && age >= 0 && age <= 10 * 60_000 && pendingText) {
            const existing = restoredDraft.trim();
            const alreadyIncluded = existing === pendingText || existing.endsWith(`\n\n${pendingText}`);
            const combined = alreadyIncluded ? restoredDraft : existing ? `${restoredDraft.trimEnd()}\n\n${pendingText}` : pendingText;
            if (combined.length <= 2000) {
              restoredDraft = combined;
              restoredGafferRequest = true;
              window.sessionStorage.removeItem(gafferAddonDraftStorageKey);
            } else setUninsertedGafferRequest({ key: gafferAddonDraftStorageKey, text: pendingText, expiresAt: pending.createdAt + 10 * 60_000 });
          } else window.sessionStorage.removeItem(gafferAddonDraftStorageKey);
        }
      } catch {
        try { window.sessionStorage.removeItem(gafferAddonDraftStorageKey); }
        catch {}
      }
    }
    setText(restoredDraft.slice(0, 2000));
    setDraftReadyKey(draftStorageKey);
    setEmojiOpen(false);
    setEmojiLimitDraft(null);
    setError(null);
    setDrafts(null);
    setAdminActionReceipt(null);
    setAdminActionChoice("");
    setSuggestionFailed(false);
    setRepeatEmail(null);
    setSeparateSend(null);
    setBusy(false);
    setAttachmentBusy(false);
    attachmentOperation.current?.abort();
    attachmentOperation.current = null;
    attachmentReceiptCheck.current = false;
    setCheckingAttachmentReceipt(false);
    setAttachmentReceiptNotice("");
    attachmentUploadFocus.current = false;
    setAttachmentFeedback(null);
    setAttachmentSelectionError(null);
    setAttachmentRetry(null);
    setCleanCandidate(null);
    setPhoneCandidate(null);
    attachmentKeys.current.clear();
    setDrafting(false);
    setVisible(null);
    pinnedToLatest.current = true;
    automaticScrollTop.current = null;
    previousLatest.current = null;
    setUnseenReply(null);
    lastRead.current = "";
    if (restoredGafferRequest) {
      const frame = requestAnimationFrame(() => composerInput.current?.focus({ preventScroll: true }));
      return () => cancelAnimationFrame(frame);
    }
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
    if ((admin || !renterRequestOpen) && last && visible === last && last !== lastRead.current) {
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
  }, [thread?.page[0]?._id, bookingId, accountId, token, admin, read, visible, renterRequestOpen]);
  async function submit(forceRepeat = false, separateId?: string) {
    if (!text.trim() || busy || sendInFlight.current === scope.current || emailReplyPaused || directAttempt === undefined) return;
    if (repeatEmailPending && !forceRepeat) return;
    if (separateId ? !crossPending || separateSend?.id !== separateId || separateSend.forceRepeat !== forceRepeat : crossPending) return;
    const requestedScope = scope.current;
    const submitted = text.trim();
    sendInFlight.current = requestedScope;
    setBusy(true);
    setError(null);
    setSendRecoveryNotice(null);
    try {
      if (admin) {
        if (emailReplyContext) {
          if (!accountId) throw Error("Conversation identity is unavailable.");
          const contextKey = `${emailReplyContext.threadId}:${emailReplyContext.emailMessageId}:${emailReplyContext.chatMessageId}`;
          if (forceRepeat && (!repeatEmail || repeatEmail.scope !== scopeKey || repeatEmail.context !== contextKey || repeatEmail.text !== submitted)) throw Error("The email or reply changed. Review it before sending again.");
          let attempt = emailReplyAttempt.current;
          if (!attempt || attempt.scope !== scopeKey || attempt.context !== contextKey || attempt.text !== submitted || attempt.forceRepeat !== forceRepeat) {
            attempt = { key: createClientRequestId(), context: contextKey, text: submitted, forceRepeat, scope: scopeKey };
            emailReplyAttempt.current = attempt;
          }
          const result = await withActionDeadline(sendEmailOwnerReply({
            token,
            threadId: emailReplyContext.threadId as any,
            emailMessageId: emailReplyContext.emailMessageId as any,
            chatMessageId: emailReplyContext.chatMessageId as any,
            replyId: attempt.key,
            text: submitted,
            ...(forceRepeat ? { forceRepeat: true } : {}),
            ...(separateId ? { separateFromChatRequestId: separateId } : {}),
          }), "Email reply acknowledgement timed out");
          if (result.uncertain || result.busy) {
            if (scope.current === requestedScope) {
              setSeparateSend(null);
              setRepeatEmail(null);
              setRentalEmailNotice({
                state: result.uncertain ? "uncertain" : "busy",
                email: "",
                scope: scopeKey,
                emailThreadId: emailReplyContext.threadId,
              });
            }
            return;
          }
          if (result.alreadySent) {
            if (scope.current === requestedScope) { setSeparateSend(null); setRepeatEmail({ scope: scopeKey, context: contextKey, text: submitted }); setError(null); }
            clearCompletedChatAttempt(emailReplyAttempt, attempt);
            return;
          }
          if (!result.ok) throw new Error("The email reply could not be confirmed.");
          clearCompletedChatAttempt(emailReplyAttempt, attempt);
          if (scope.current === requestedScope) {
            setRepeatEmail(null);
            setRentalEmailNotice({ state: "sent", email: "", scope: scopeKey, emailThreadId: emailReplyContext.threadId,
              matchedPriorAttempt: result.duplicate, providerId: `out:email-chat:${emailReplyContext.threadId}:${emailReplyContext.emailMessageId}:${attempt.key}` });
          }
        } else {
          if (!accountId) throw Error("Conversation identity is unavailable.");
          const result = await sendDirectChat(
            submitted,
            textDigest => beginDirectSend({ token, bookingId: bookingId as any, accountId: accountId as any, admin: true, textDigest, proposedRequestId: createClientRequestId(), ...(separateId ? { separateFromEmailMessageId: separateId as any } : {}) }),
            async requestId => {
              const receipt = await sendOwner({ token, bookingId: bookingId as any, accountId: accountId as any, text: submitted, requestId });
              if (receipt?.ok !== true) throw Error("We couldn’t confirm whether your message was sent. Check the conversation before sending again.");
            },
            () => scope.current === requestedScope,
          );
          if (result.state === "scope_changed") return;
          if (result.state === "already_sent") { if (scope.current === requestedScope) setError("This message was already sent. Check the conversation before sending the same text again."); return; }
          locallyConfirmedSend.current = result.requestId;
        }
      } else {
        if (!accountId) throw Error("Conversation identity is unavailable.");
        const result = await sendDirectChat(
          submitted,
          textDigest => beginDirectSend({ token, bookingId: bookingId as any, accountId: accountId as any, admin: false, textDigest, proposedRequestId: createClientRequestId() }),
          async requestId => {
            const receipt = await sendRenter({ token, bookingId: bookingId as any, text: submitted, requestId });
            if (!receipt?.messageId) throw Error("Message acknowledgement was missing.");
          },
          () => scope.current === requestedScope,
        );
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
      } else if (scope.current === requestedScope) {
        const fallback = admin && emailReplyContext
          ? "The email reply could not be confirmed. Check before sending again."
          : "We couldn’t confirm whether your message was sent. Check the conversation before sending again.";
        setError(admin && emailReplyContext ? renterFacingError(e, fallback) : renterFacingChatSendError(e, fallback));
      }
    } finally {
      if (sendInFlight.current === requestedScope) sendInFlight.current = null;
      if (scope.current === requestedScope) setBusy(false);
    }
  }
  async function submitRentalEmail(separateFromChatRequestId?: string) {
    const submitted = text.trim();
    if (!directAdminEmailChat || !accountId || !rentalEmailTarget || staleRentalEmailTarget || !submitted || busy || sendInFlight.current === scope.current || directAttempt === undefined) return;
    if (separateFromChatRequestId ? !crossPending || separateSend?.id !== separateFromChatRequestId || separateSend.rentalEmail !== rentalEmailTarget.email : crossPending) return;
    const requestedScope = scope.current;
    const context = JSON.stringify([scopeKey, rentalEmailTarget.email]);
    let attempt = emailReplyAttempt.current;
    if (!attempt || attempt.scope !== scopeKey || attempt.context !== context || attempt.text !== submitted) {
      attempt = { key: createClientRequestId(), context, text: submitted, forceRepeat: false, scope: scopeKey };
      emailReplyAttempt.current = attempt;
    }
    sendInFlight.current = requestedScope;
    setBusy(true);
    setError(null);
    try {
      const emailArgs = {
        token, accountId: accountId as any,
        expectedEmail: rentalEmailTarget.email, replyId: attempt.key, text: submitted,
        ...(separateFromChatRequestId ? { separateFromChatRequestId } : {}),
      };
      const result = await withActionDeadline(bookingId
        ? sendRentalOwnerEmail({ ...emailArgs, bookingId: bookingId as any })
        : sendSupportOwnerEmail(emailArgs), "Email acknowledgement timed out");
      if (scope.current !== requestedScope) return;
      setSeparateSend(null);
      if (result.recipientChanged) {
        setRentalEmailNotice({ state: "recipient_changed", email: rentalEmailTarget.email, scope: scopeKey });
        return;
      }
      if (result.alreadySent) {
        setRentalEmailNotice({ state: "duplicate", email: rentalEmailTarget.email, scope: scopeKey, emailThreadId: result.emailThreadId });
        return;
      }
      if (!result.ok) {
        setRentalEmailNotice({ state: result.unavailable ? "unavailable" : result.retryable ? "retryable" : result.busy ? "busy" : "uncertain", email: rentalEmailTarget.email, scope: scopeKey, emailThreadId: result.emailThreadId,
          ...(!result.unavailable && !result.retryable ? { replyId: attempt.key } : {}) });
        return;
      }
      setRentalEmailNotice({ state: "sent", email: rentalEmailTarget.email, scope: scopeKey, emailThreadId: result.emailThreadId, matchedPriorAttempt: result.duplicate, replyId: attempt.key });
      clearCompletedChatAttempt(emailReplyAttempt, attempt);
      setText(current => current.trim() === submitted ? "" : current);
    } catch (failure) {
      if (scope.current !== requestedScope) return;
      const error = failure as { data?: { code?: string; channel?: string; requestId?: string } };
      if (error?.data?.code === "OWNER_CROSS_CHANNEL_REVIEW" && error.data.channel === "chat" && error.data.requestId) {
        setSeparateSend({scope: scopeKey, context: sendContext, text: submitted, channel: "chat", id: error.data.requestId, forceRepeat: false, rentalEmail: rentalEmailTarget.email});
        setRentalEmailNotice(null);
      } else {
        setRentalEmailNotice({ state: "uncertain", email: rentalEmailTarget.email, scope: scopeKey, replyId: attempt.key });
      }
    } finally {
      if (sendInFlight.current === requestedScope) sendInFlight.current = null;
      if (scope.current === requestedScope) setBusy(false);
    }
  }
  async function sendRenterActionCard(separateId?: string) {
    const action = renterChatActionFromChoice(adminActionChoice);
    if (!directAdminRentalChat || !bookingId || !accountId || !action || !renterRequestActionAvailable(ownerRenterActions ?? [], action) || busy || sendInFlight.current === scope.current || directAttempt === undefined) return;
    if (separateId ? !crossPending || separateSend?.id !== separateId || separateSend.requestCardChoice !== adminActionChoice : crossPending) return;
    const requestedScope = scope.current;
    const actionText = renterChatActionMessage(action);
    sendInFlight.current = requestedScope;
    setAdminActionReceipt(null);
    setBusy(true); setError(null);
    try {
      const result = await sendDirectChat(
        actionText,
        textDigest => beginDirectSend({ token, bookingId: bookingId as any, accountId: accountId as any, admin: true, textDigest, proposedRequestId: createClientRequestId(), renterAction: action, ...(separateId ? { separateFromEmailMessageId: separateId as any } : {}) }),
        async requestId => {
          const receipt = await sendOwner({ token, bookingId: bookingId as any, accountId: accountId as any, text: actionText, requestId, renterAction: action });
          if (receipt?.ok !== true) throw Error("The request card could not be confirmed. Check the chat before retrying.");
        },
        () => scope.current === requestedScope,
      );
      if (result.state === "scope_changed") return;
      if (result.state === "already_sent") {
        if (scope.current === requestedScope) {
          setSeparateSend(null);
          setError("This request card was already sent. Check the chat before sending it again.");
        }
        return;
      }
      locallyConfirmedSend.current = result.requestId;
      if (scope.current === requestedScope) {
        setSeparateSend(null);
        setAdminActionChoice("");
        setAdminActionReceipt({ scope: scopeKey, title: renterActionTitle(action) });
      }
    } catch (failure) {
      if (scope.current !== requestedScope) return;
      const data = (failure as { data?: { code?: string; channel?: string; messageId?: unknown } })?.data;
      if (data?.code === "OWNER_CROSS_CHANNEL_REVIEW" && data.channel === "email" && typeof data.messageId === "string" && data.messageId) {
        setSeparateSend({ scope: scopeKey, context: sendContext, text: actionText, channel: "email", id: data.messageId, forceRepeat: false, requestCardChoice: adminActionChoice });
      } else if (data?.code === "RENTER_ACTION_UNAVAILABLE") {
        setSeparateSend(null);
        setAdminActionChoice("");
        setActionRefreshKey(Date.now());
        setError("That request option is no longer available. Choose another option or send a chat message.");
      } else {
        setError(renterFacingError(failure, "The request card could not be confirmed. Check the chat before retrying."));
      }
    } finally {
      if (sendInFlight.current === requestedScope) sendInFlight.current = null;
      if (scope.current === requestedScope) setBusy(false);
    }
  }
  async function checkPendingDirectSend() {
    if (!accountId || !directAttempt || busy || sendInFlight.current === scope.current) return;
    const requestedScope = scope.current;
    sendInFlight.current = requestedScope;
    setBusy(true); setError(null); setSendRecoveryNotice(null);
    try {
      const previousAction = normalizeRenterChatAction(directAttempt.renterAction);
      const submitted = text.trim();
      const result = await withActionDeadline(reconcileDirectSend({ token, bookingId: bookingId as any, accountId: accountId as any, admin, requestId: directAttempt.requestId }), "Message check timed out");
      if (!result) throw Error("Message recovery could not be confirmed.");
      if (scope.current !== requestedScope) return;
      if (previousAction) {
        if (result.state === "sent") {
          setAdminActionChoice(current => sameRenterChatAction(renterChatActionFromChoice(current), previousAction) ? "" : current);
        } else {
          setError(result.state === "abandoned" ? "The earlier request card wasn’t sent. You can choose a card and send it again." : "No earlier request card needs checking.");
        }
        return;
      }
      if (result.state === "sent") {
        const matches = await recoveredDraftMatches(submitted, directAttempt.textDigest, () => scope.current === requestedScope);
        if (matches === null) return;
        if (matches) setText(current => current.trim() === submitted ? "" : current);
      }
      const notice = result.state === "sent"
        ? "Your earlier message was sent."
        : result.state === "abandoned"
          ? `Your earlier message wasn’t sent.${submitted ? " Your draft is ready to review." : ""}`
          : "No earlier message needs checking.";
      setSendRecoveryNotice({ scope: requestedScope, text: notice });
    } catch { if (scope.current === requestedScope) setError("Couldn’t check the earlier message. Keep this conversation open and try checking again."); }
    finally {
      if (sendInFlight.current === requestedScope) sendInFlight.current = null;
      if (scope.current === requestedScope) setBusy(false);
    }
  }
  async function clearConfirmedDirectSend() {
    if (!accountId || !directAttempt || directAttempt.state !== "sent" || busy || sendInFlight.current === scope.current) return;
    const requestedScope = scope.current;
    sendInFlight.current = requestedScope;
    setBusy(true); setError(null); setSendRecoveryNotice(null);
    try {
      const result = await withActionDeadline(acknowledgeDirectSend({ token, bookingId: bookingId as any, accountId: accountId as any, admin, requestId: directAttempt.requestId }), "Message acknowledgement timed out");
      if (scope.current === requestedScope && !result.cleared) setError("The message status changed. Check the conversation again.");
    } catch { if (scope.current === requestedScope) setError("Couldn’t clear the message check. Check the conversation and try again."); }
    finally {
      if (sendInFlight.current === requestedScope) sendInFlight.current = null;
      if (scope.current === requestedScope) setBusy(false);
    }
  }
  function attachmentUrl(extra: Record<string, string>) {
    const origin = convexHttpSiteUrl();
    if (!origin) throw Error("Attachments are unavailable.");
    const params = new URLSearchParams({ ...(bookingId ? { bookingId } : {}), ...(accountId ? { accountId } : {}), ...(admin ? { admin: "1" } : {}), ...extra });
    return `${origin}/chat-attachment?${params}`;
  }
  function attachmentSizeHelp(contentType: string, phoneImage = false) {
    if (phoneImage) return "Choose a phone photo up to 25 MB.";
    if (contentType === CHAT_PDF_TYPE) return "Choose a PDF file up to 5 MB.";
    if (contentType === "text/plain") return "Choose a TXT file up to 1 MB.";
    return "Choose an image up to 10 MB.";
  }
  async function uploadAttachment(file?: File, clean = false, prepared?: File, newCopy = false) {
    if (!file || attachmentBusy || attachmentOperation.current || attachmentReceiptCheck.current || !attachmentsAvailable) return;
    if (pdfAttachmentsAvailable && (file.type === "" || file.type === "application/octet-stream") &&
        isChatAttachmentNameMatched(file.name, CHAT_PDF_TYPE)) {
      file = new File([file], file.name, { type: CHAT_PDF_TYPE, lastModified: file.lastModified });
    }
    const requestedScope = scope.current;
    const operation = new AbortController();
    attachmentOperation.current = operation;
    setAttachmentBusy(true); setAttachmentSelectionError(null); setCleanCandidate(null); setAttachmentFeedback("checking"); setAttachmentRetry(null); setAttachmentReceiptNotice("");
    let upload = prepared ?? file;
    let retryPrepared = prepared;
    let receiptKey: NonNullable<NonNullable<typeof attachmentRetry>["receipt"]> | undefined;
    try {
      const phoneImage = isConvertiblePhoneImage(file.type, file.name);
      const supportedType = phoneImage || (isChatAttachmentType(file.type) && (file.type !== CHAT_PDF_TYPE || pdfAttachmentsAvailable));
      const matchingExtension = phoneImage || isChatAttachmentNameMatched(file.name, file.type);
      const validFileType = supportedType && matchingExtension && (!clean || isChatImageType(file.type));
      const uploadSizeLimit = phoneImage ? CHAT_PHONE_IMAGE_SOURCE_LIMIT : chatAttachmentSizeLimit(file.type);
      if (!validFileType || file.size === 0 || file.size > uploadSizeLimit) {
        setAttachmentFeedback(null);
        if (!validFileType) setAttachmentSelectionError(attachmentHelp);
        else if (file.size === 0) setAttachmentSelectionError("This file is empty. Select a different file.");
        else setAttachmentSelectionError(attachmentSizeHelp(file.type, phoneImage));
        return;
      }
      const sourceFile = file;
      const { fileDigest, sourceDigest, scopeDigest } = await withActionDeadline((async () => {
        const [fileHash, scopeHash] = await Promise.all([
          sourceFile.arrayBuffer().then(bytes => crypto.subtle.digest("SHA-256", bytes)),
          crypto.subtle.digest("SHA-256", new TextEncoder().encode(requestedScope.key)),
        ]);
        const fileDigest = Array.from(new Uint8Array(fileHash)).map(part => part.toString(16).padStart(2, "0")).join("");
        const scopeDigest = Array.from(new Uint8Array(scopeHash)).map(part => part.toString(16).padStart(2, "0")).join("");
        return { fileDigest, scopeDigest, sourceDigest: await attachmentSourceIdentity(fileDigest, sourceFile.name, sourceFile.type) };
      })(), "Attachment preparation timed out");
      if (scope.current !== requestedScope) return;
      if (!prepared && (clean || phoneImage)) {
        try {
          upload = await withActionDeadline(createCleanChatImage(file, phoneImage ? "converted" : "cleaned"), "Photo preparation timed out");
        } catch (error) {
          if (error instanceof Error && error.message === "Photo preparation timed out") throw error;
          if (scope.current === requestedScope) {
            setAttachmentFeedback(null);
            setAttachmentRetry(null);
            setAttachmentSelectionError(phoneImage ? "Save this photo as a JPG or PNG and try again." : "Couldn’t prepare this photo.");
          }
          return;
        }
      }
      if (scope.current !== requestedScope) return;
      retryPrepared = upload;
      const fingerprint = JSON.stringify([sourceDigest, clean]);
      let storage: Storage | null = null;
      try { storage = window.sessionStorage; } catch {}
      const createKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16))).map(byte => byte.toString(16).padStart(2, "0")).join("");
      let key = attachmentKeys.current.get(fingerprint) ?? attachmentRetryKey(storage, scopeDigest, sourceDigest, clean, createKey, fileDigest);
      if (newCopy) {
        attachmentKeys.current.delete(fingerprint);
        clearAttachmentRetryKey(storage, scopeDigest, sourceDigest, clean, key, fileDigest);
        key = attachmentRetryKey(storage, scopeDigest, sourceDigest, clean, createKey, fileDigest);
      }
      attachmentKeys.current.set(fingerprint, key);
      receiptKey = { key, fingerprint, scopeDigest, sourceDigest, fileDigest };
      const { status, ok, receipt, detail, mismatch } = await withActionDeadline((async () => {
        const response = await fetch(attachmentUrl({ key }), { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": upload.type, "X-Chat-Filename": encodeURIComponent(upload.name.slice(0, 120)) }, body: upload, signal: operation.signal });
        if (response.ok) {
          const receipt: unknown = await response.json();
          return { status: response.status, ok: true, receipt };
        }
        if (response.status === 409) {
          const [detail, mismatch] = await Promise.all([response.clone().text().catch(() => ""), isPublishedUploadMismatch(response)]);
          return { status: response.status, ok: false, detail, mismatch };
        }
        const detail = response.status === 415 && upload.type === CHAT_PDF_TYPE
          ? await response.text().catch(() => "")
          : undefined;
        return { status: response.status, ok: false, detail };
      })(), "Attachment upload timed out");
      if (scope.current !== requestedScope) return;
      if (!ok) {
        if (status === 409) {
          const retentionPaused = detail?.startsWith("Uploads are paused while this rental's file-retention dates are checked.");
          if (retentionPaused) {
            setAttachmentFeedback(null);
            setError(admin ? "File sharing is paused. Check this rental’s closure date." : "File sharing is paused for this rental. Message the team for help.");
            return;
          }
          if (mismatch) {
            // A published request can have different prepared bytes after a page reload.
            // Never resend automatically; the renter must choose to send a separate copy.
            setAttachmentFeedback("mismatch");
            setAttachmentRetry({ file, clean, prepared: upload, newCopy: true });
            return;
          }
          setAttachmentFeedback("pending");
          setAttachmentRetry({ file, clean, prepared: upload, receipt: receiptKey }); return;
        }
        if (status === 422) { setAttachmentFeedback("rejected"); if (!clean && isChatImageType(file.type)) setCleanCandidate(file); return; }
        if (status === 503) { setAttachmentFeedback("unavailable"); setAttachmentRetry({ file, clean, prepared: upload, receipt: receiptKey }); return; }
        if (status === 410) { setAttachmentFeedback(null); setError("This rental's attachment retention period has ended. Please contact the team in account support instead."); return; }
        if (status === 415 && upload.type === CHAT_PDF_TYPE) {
          const pdfUnavailable = detail?.trim() === "PDF attachments are unavailable.";
          if (pdfUnavailable) {
            setPdfAttachmentsAvailable(false);
            setAttachmentFeedback(null);
            setAttachmentSelectionError("PDF sharing is temporarily unavailable. Choose an image or TXT file.");
            return;
          }
        }
        if (status === 413 || status === 415) {
          setAttachmentFeedback(null);
          setAttachmentSelectionError(status === 415 ? attachmentHelp : attachmentSizeHelp(upload.type));
          return;
        }
        setAttachmentFeedback("unavailable");
        setAttachmentRetry({ file, clean, prepared: upload, receipt: receiptKey });
        return;
      }
      if (!receipt || typeof receipt !== "object" || !("ok" in receipt) || receipt.ok !== true) {
        throw Error("The attachment result could not be confirmed.");
      }
      attachmentKeys.current.delete(fingerprint);
      clearAttachmentRetryKey(storage, scopeDigest, sourceDigest, clean, key, fileDigest);
      setAttachmentFeedback(null);
    } catch {
      operation.abort();
      if (scope.current === requestedScope) {
        setAttachmentFeedback(receiptKey ? "unavailable" : "preparation");
        setAttachmentRetry({ file, clean, prepared: retryPrepared, receipt: receiptKey });
      }
    }
    finally {
      if (attachmentOperation.current === operation) attachmentOperation.current = null;
      if (scope.current === requestedScope) setAttachmentBusy(false);
    }
  }
  async function checkAttachmentReceipt(trigger: HTMLButtonElement) {
    if (!attachmentRetry?.receipt || attachmentOperation.current || attachmentReceiptCheck.current) return;
    const { receipt, clean } = attachmentRetry;
    const requestedScope = scope.current;
    attachmentReceiptCheck.current = true;
    setCheckingAttachmentReceipt(true);
    setAttachmentReceiptNotice("");
    try {
      const result = await withActionDeadline(convex.query(api.chatAttachments.uploadReceipt, {
        token, bookingId: bookingId as any, accountId: accountId as any, admin, requestKey: receipt.key,
      }), "Attachment check timed out");
      if (scope.current !== requestedScope) return;
      if (!result?.messageId) {
        setAttachmentReceiptNotice("Sharing hasn’t been confirmed yet.");
        return;
      }
      let storage: Storage | null = null;
      try { storage = window.sessionStorage; } catch {}
      attachmentKeys.current.delete(receipt.fingerprint);
      clearAttachmentRetryKey(storage, receipt.scopeDigest, receipt.sourceDigest, clean, receipt.key, receipt.fileDigest);
      setAttachmentRetry(null);
      setAttachmentFeedback(null);
      setAttachmentReceiptNotice("File shared in this conversation.");
      if (document.activeElement === trigger) focusAttachmentPicker();
    } catch {
      if (scope.current === requestedScope) setAttachmentReceiptNotice("Couldn’t check whether the file was shared.");
    } finally {
      if (scope.current === requestedScope) {
        attachmentReceiptCheck.current = false;
        setCheckingAttachmentReceipt(false);
      }
    }
  }
  async function handoff() {
    const requestedScope = scope.current;
    if (handoffPending.current === requestedScope || (admin && !threadReady)) return;
    const resumeGaffer = thread?.escalated ?? escalated;
    handoffPending.current = requestedScope;
    setHandoffBusy(true);
    setHandoffError(null);
    setUnconfirmedAdminHandoff(null);
    try {
      if (admin)
        await handler({
          token,
          bookingId: bookingId as any,
          accountId: accountId as any,
          gaffer: resumeGaffer,
        });
      else if (resumeGaffer) {
        const receipt = await withActionDeadline(resume({ token, bookingId: bookingId as any }), "Return to Gaffer timed out");
        if (receipt?.ok !== true) throw Error("The return to Gaffer was not confirmed.");
      }
      else throw Error("Gaffer must offer a team handoff before it can be requested.");
    } catch {
      if (scope.current === requestedScope) {
        if (admin) setUnconfirmedAdminHandoff({ scope: scopeKey, gaffer: resumeGaffer });
        else setHandoffError("Couldn’t confirm the switch. Try returning to Gaffer again.");
      }
    } finally {
      if (handoffPending.current === requestedScope) handoffPending.current = null;
      if (scope.current === requestedScope) setHandoffBusy(false);
    }
  }
  async function suggest() {
    const requestedScope = scope.current;
    setDrafting(true);
    setSuggestionFailed(false);
    try {
      const result = await draftReplies({ token, bookingId: bookingId as any, accountId: accountId as any });
      if (scope.current === requestedScope) setDrafts(result);
    } catch {
      if (scope.current === requestedScope) setSuggestionFailed(true);
    } finally { if (scope.current === requestedScope) setDrafting(false); }
  }
  const messages = [
    ...new Map(
      [...history, ...(thread?.page ?? [])].map((m) => [m._id, m]),
    ).values(),
  ].sort((a, b) => {
    const first = messageDate(a.at)?.getTime() ?? Infinity;
    const second = messageDate(b.at)?.getTime() ?? Infinity;
    if (first !== second) return first - second;
    // The server returns each page newest-first. Two writes can share the
    // same millisecond, so use Convex creation order before picking the latest
    // update; otherwise a reversed page can make an older card look current.
    const firstCreated = typeof a._creationTime === "number" && Number.isFinite(a._creationTime) ? a._creationTime : null;
    const secondCreated = typeof b._creationTime === "number" && Number.isFinite(b._creationTime) ? b._creationTime : null;
    return firstCreated !== null && secondCreated !== null ? firstCreated - secondCreated : 0;
  });
  const [linkedChatMessage, setLinkedChatMessage] = useState<{id:string; listingId?:string; kind:"extension"|"request"|"gear"|"delivery"|"credit"|"extension-payment"|"late-extension"} | null>(null);
  const handledLinkedChatMessage = useRef<string | null>(null);
  useEffect(() => {
    function readLinkedChatMessage() {
      const location = new URL(window.location.href);
      const extensionTargets = location.searchParams.getAll("extensionMessage");
      const requestTargets = location.searchParams.getAll("requestMessage");
      const gearTargets = location.searchParams.getAll("gearMessage");
      const gearListings = location.searchParams.getAll("gearListing");
      const deliveryTargets = location.searchParams.getAll("deliveryMessage");
      const creditTargets = location.searchParams.getAll("creditMessage");
      const extensionPaymentTargets = location.searchParams.getAll("extensionPaymentMessage");
      const lateExtensionTargets = location.searchParams.getAll("lateExtensionMessage");
      const targets = [...extensionTargets, ...requestTargets, ...gearTargets, ...deliveryTargets, ...creditTargets, ...extensionPaymentTargets, ...lateExtensionTargets];
      const rentals = location.searchParams.getAll("rental");
      setLinkedChatMessage(!admin && bookingId && location.pathname === "/account" && location.hash.toLowerCase() === "#chat" &&
        rentals.length === 1 && rentals[0] === bookingId && targets.length === 1 && /^[a-zA-Z0-9_-]{1,128}$/.test(targets[0]) &&
        (gearListings.length === 0 || gearTargets.length === 1 && gearListings.length === 1 && /^[a-zA-Z0-9_-]{1,128}$/.test(gearListings[0]))
        ? {id:targets[0],...(gearListings.length ? {listingId:gearListings[0]} : {}),kind:extensionTargets.length ? "extension" : gearTargets.length ? "gear" : deliveryTargets.length ? "delivery" : creditTargets.length ? "credit" : extensionPaymentTargets.length ? "extension-payment" : lateExtensionTargets.length ? "late-extension" : "request"} : null);
    }
    readLinkedChatMessage();
    window.addEventListener("popstate", readLinkedChatMessage);
    window.addEventListener("hashchange", readLinkedChatMessage);
    return () => {
      window.removeEventListener("popstate", readLinkedChatMessage);
      window.removeEventListener("hashchange", readLinkedChatMessage);
    };
  }, [admin, bookingId]);
  const latestExtensionPaymentMessages = new Map<string, string>();
  const latestExtensionPaymentOrder = new Map<string, {at:number; created:number | null; unknownOrder:boolean}>();
  const ambiguousExtensionPayments = new Set<string>();
  const latestDeliveryQuoteMessages = new Map<string, string>();
  const latestPriceProposalMessages = new Map<string, string>();
  const latestDeliveryPaymentMessages = new Map<string, string>();
  const latestReturnStatementId = !admin && bookingId && token !== "preview" ? messages.findLast(message =>
    message.sender === "system" && ((message.meta?.kind === "return_statement_ready" && "returnStatementReady" in message && message.returnStatementReady) ||
      (message.meta?.kind === "security_refund_confirmed" && "securityRefund" in message && message.securityRefund))
  )?._id : undefined;
  const latestGafferReturnStatementId = !admin && bookingId && token !== "preview" ? messages.findLast(message =>
    message.sender === "bot" && message.meta?.kind === "gaffer_return_statement" && "returnStatementReady" in message && message.returnStatementReady
  )?._id : undefined;
  const latestEquipmentAdditionMessages = new Map<string, string>();
  let latestEquipmentAdditionMessageId: string | undefined;
  for (const message of messages) {
    if ((message.sender === "system" || message.sender === "bot") && message.meta?.kind === "delivery_quote" && typeof message.meta.quoteId === "string") {
      latestDeliveryQuoteMessages.set(message.meta.quoteId, String(message._id));
    }
    const deliveryPaymentQuoteId = safeDeliveryPaymentQuoteId(message);
    if (deliveryPaymentQuoteId) latestDeliveryPaymentMessages.set(deliveryPaymentQuoteId, String(message._id));
    const additionId = equipmentAdditionId(message);
    if (additionId) {
      latestEquipmentAdditionMessageId = String(message._id);
      latestEquipmentAdditionMessages.set(additionId, latestEquipmentAdditionMessageId);
    }
    if (message.sender === "system" && message.meta?.kind === "extension_payment" && typeof message.meta.requestId === "string") {
      const requestId = message.meta.requestId;
      const at = messageDate(message.at)?.getTime() ?? Infinity;
      const created = typeof message._creationTime === "number" && Number.isFinite(message._creationTime) ? message._creationTime : null;
      const prior = latestExtensionPaymentOrder.get(requestId);
      if (!prior || at > prior.at || (at === prior.at && created !== null && prior.created !== null && created > prior.created)) {
        const unknownOrder = !!prior && at === prior.at && prior.unknownOrder;
        latestExtensionPaymentMessages.set(requestId, String(message._id));
        latestExtensionPaymentOrder.set(requestId, {at, created, unknownOrder});
        // Equal known older timestamps cannot obscure a strictly newer write.
        // Missing creation times remain ambiguous across the entire tied group.
        if (!unknownOrder) ambiguousExtensionPayments.delete(requestId);
      } else if (at === prior.at && (created === null || prior.created === null || created === prior.created)) {
        // If neither timestamp establishes which update is newer, do not
        // expose either card as the current payable instruction.
        if (created === null || prior.created === null) prior.unknownOrder = true;
        ambiguousExtensionPayments.add(requestId);
      }
    }
    if (message.sender === "system" && message.meta?.type === "rental_price_proposal" &&
        typeof message.meta.priceAdjustmentId === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(message.meta.priceAdjustmentId)) {
      latestPriceProposalMessages.set(message.meta.priceAdjustmentId, String(message._id));
    }
  }
  const equipmentAddition = useRentalAdditionRead(token, admin ? undefined : bookingId, !!latestEquipmentAdditionMessageId);
  const linkedPayment = linkedChatMessage?.kind === "extension-payment" ? messages.find(message => String(message._id) === linkedChatMessage.id &&
    message.sender === "system" && message.meta?.kind === "extension_payment" && typeof message.meta.requestId === "string") : undefined;
  const linkedDelivery = linkedChatMessage?.kind === "delivery" ? messages.find(message => String(message._id) === linkedChatMessage.id &&
    (message.sender === "system" || message.sender === "bot") && message.meta?.kind === "delivery_quote" && typeof message.meta.quoteId === "string") : undefined;
  const linkedMessageId = linkedChatMessage?.kind === "extension-payment"
    ? latestExtensionPaymentMessages.get(linkedPayment?.meta?.requestId)
    : linkedChatMessage?.kind === "delivery" ? latestDeliveryQuoteMessages.get(linkedDelivery?.meta?.quoteId)
    : linkedChatMessage?.id;
  const linkedChatMessageFound = linkedChatMessage && messages.some(message =>
    String(message._id) === linkedMessageId &&
    (linkedChatMessage.kind === "delivery"
      ? (message.sender === "system" || message.sender === "bot") && message.meta?.kind === "delivery_quote" && typeof message.meta.quoteId === "string" && !!message.meta.quoteId
      : linkedChatMessage.kind === "credit" ? message.sender === "bot" && message.meta?.kind === "full_credit_offer" && typeof message.meta.offerId === "string" && !!message.meta.offerId
      : linkedChatMessage.kind === "extension-payment" ? message.sender === "system" && message.meta?.kind === "extension_payment"
      : linkedChatMessage.kind === "late-extension" ? message.sender === "system" && message.meta?.kind === "late_extension_offer" &&
        typeof message.meta.requestId === "string" && !!message.meta.requestId && typeof message.meta.fingerprint === "string" && /^[a-f0-9]{64}$/.test(message.meta.fingerprint)
      : linkedChatMessage.kind === "request"
        ? (message.sender === "bot" && isRenterVerificationChatAction(message.meta?.renterAction)) ||
          ((message.sender === "bot" || message.sender === "owner") && !!tools && normalizeRenterChatAction(message.meta?.renterAction) !== null)
      : message.sender === "bot" && (
      linkedChatMessage.kind === "gear" ? Array.isArray(message.meta?.catalogueItems) && (linkedChatMessage.listingId ? message.meta.catalogueItems.filter((item:any) => item?.listingId === linkedChatMessage.listingId).length === 1 : message.meta.catalogueItems.length > 0) :
        !!message.meta?.extensionOffer && (!message.meta.extensionOffer.bookingId || message.meta.extensionOffer.bookingId === bookingId))));
  useEffect(() => {
    if (!linkedChatMessageFound || !linkedChatMessage) return;
    const key = JSON.stringify([token, bookingId, linkedChatMessage, linkedMessageId]);
    if (handledLinkedChatMessage.current === key) return;
    const frame = requestAnimationFrame(() => {
      const row = Array.from(body.current?.querySelectorAll<HTMLElement>("[data-message-id]") ?? [])
        .find(message => message.dataset.messageId === linkedMessageId);
      const target = linkedChatMessage.kind === "extension" ? '[data-testid="extension-offer-title"]'
        : linkedChatMessage.kind === "gear" ? '[data-testid="gaffer-catalogue-label"]'
        : linkedChatMessage.kind === "delivery" ? '[data-testid="linked-delivery-quote"]'
        : linkedChatMessage.kind === "credit" ? '[data-testid="linked-credit-offer"]'
        : linkedChatMessage.kind === "extension-payment" ? '[data-testid="extension-payment-chat-card"], [data-testid="extension-payment-unavailable"]'
        : linkedChatMessage.kind === "late-extension" ? '[data-testid="late-extension-offer"]'
        : '[data-renter-action-title], [data-gaffer-verification-title]';
      const selectedGear = linkedChatMessage.kind === "gear" && linkedChatMessage.listingId ? Array.from(row?.querySelectorAll<HTMLElement>('[data-testid="gaffer-catalogue-card"]') ?? []).find(card => card.dataset.listingId === linkedChatMessage.listingId) : null;
      const heading = linkedChatMessage.kind === "gear" && linkedChatMessage.listingId ? selectedGear : row?.querySelector<HTMLElement>(target);
      if (!heading) return;
      handledLinkedChatMessage.current = key;
      pinnedToLatest.current = false;
      heading.focus({ preventScroll: true });
      (selectedGear ?? row)?.scrollIntoView({ behavior: "instant", block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [bookingId, linkedChatMessageFound, linkedChatMessage, linkedMessageId, token]);
  const currentReviewInvitation = !admin && bookingId
    ? [...messages].reverse().find(message => message.sender === "system" && message.meta?.kind === "review_invitation")
    : undefined;
  const currentDateUpdate = !admin && bookingId ? messages.findLast(message =>
    message.sender === "system" && message.meta?.kind === "rental_dates_updated" &&
    "rentalDateUpdate" in message && message.rentalDateUpdate?.current) : undefined;
  const recentSwapConfirmations = new Map<string, string>();
  if (!admin && bookingId) for (const message of messages) {
    if (message.sender === "system" && message.meta?.kind === "rental_item_swap_confirmed" &&
        typeof message.meta.swapId === "string" && "rentalSwapConfirmation" in message && message.rentalSwapConfirmation?.current) {
      recentSwapConfirmations.set(message.meta.swapId, String(message._id));
    }
  }
  const visibleMessages = messages.filter(message => {
    if (currentReviewInvitation && message.sender === "system" && message.meta?.kind === "review_invitation") {
      return message._id === currentReviewInvitation._id;
    }
    if (currentDateUpdate && message.sender === "system" && message.meta?.kind === "rental_dates_updated" &&
        "rentalDateUpdate" in message && message.rentalDateUpdate?.current) {
      return message._id === currentDateUpdate._id;
    }
    if (message.sender === "system" && message.meta?.kind === "rental_item_swap_confirmed" && recentSwapConfirmations.has(message.meta.swapId) &&
        "rentalSwapConfirmation" in message && message.rentalSwapConfirmation?.current) {
      return String(message._id) === recentSwapConfirmations.get(message.meta.swapId);
    }
    const latestExtensionPayment = !admin && message.meta?.kind === "extension_payment"
      ? latestExtensionPaymentMessages.get(message.meta.requestId) : undefined;
    return latestExtensionPayment === undefined || latestExtensionPayment === String(message._id);
  });
  const latestRentalUpdates = new Map<string, string>();
  const decisionsByRequestMessage = new Map<string, {messageId:string; requestId:unknown; status:NonNullable<ReturnType<typeof rentalChangeMessageDecision>>["status"]}>();
  const appliedDatesByRequest = new Map<string, string>();
  const appliedHandoverByRequest = new Map<string, string>();
  const renterVerificationMessages = !admin && bookingId
    ? visibleMessages.filter(message => message.sender === "system" && message.meta?.kind === "verification_update" &&
        ["processing", "verified", "manual_review", "requires_input", "rejected"].includes(message.meta.status))
    : [];
  const verificationHistoryLinkId = renterVerificationMessages.every(message => message.verificationSuperseded)
    ? renterVerificationMessages.at(-1)?._id
    : undefined;
  for (const message of visibleMessages) {
    if (message.sender !== "system") continue;
    const decision = rentalChangeMessageDecision(message.meta);
    if (decision && typeof message.meta.requestMessageId === "string") {
      decisionsByRequestMessage.set(`${decision.request}:${message.meta.requestMessageId}`, {messageId:String(message._id),requestId:message.meta.changeRequestId,status:decision.status});
    }
    if (typeof message.meta?.changeRequestId === "string" && "rentalDateUpdate" in message && message.rentalDateUpdate?.current) {
      appliedDatesByRequest.set(message.meta.changeRequestId, String(message._id));
    }
    const update = rentalChangeMessageOutcome(message.meta);
    if (update?.kind === "handover" && typeof message.meta?.changeRequestId === "string")
      appliedHandoverByRequest.set(message.meta.changeRequestId, String(message._id));
    const key = rentalChangeUpdateKey(message.meta, update ?? decision);
    if (key) latestRentalUpdates.set(key, String(message._id));
  }
  function focusChatUpdate(messageId: string) {
    const row = Array.from(body.current?.querySelectorAll<HTMLElement>("[data-message-id]") ?? [])
      .find(node => node.dataset.messageId === messageId);
    row?.querySelector<HTMLElement>('[data-testid="rental-change-message-card"] h4, [data-testid="rental-date-update-card"] h4')?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }
  const hasTimedMessages = messages.some(message =>
    message.meta?.kind === "checkout_cart" && Number.isSafeInteger(message.meta.expiresAt) && message.meta.expiresAt > 0 ||
    message.sender === "system" && message.meta?.kind === "rental_chat_reminder" &&
      (message.meta.reminderKind === "pickup" || message.meta.reminderKind === "return") &&
      Number.isSafeInteger(message.meta.reminderDueAt));
  const liveMessageClock = useRef<(() => number | null) | null>(null);
  const messageClock = useConservativeServerClock(hasTimedMessages && thread && "serverNow" in thread ? thread.serverNow : undefined, scopeKey, liveMessageClock);
  const latestReply = thread?.page[0];
  const latestReplyId = latestReply ? String(latestReply._id) : null;
  const latestReplySender = latestReply?.sender;
  useEffect(() => {
    if (admin || !latestReplyId) return;
    if (previousLatest.current && latestReplyId !== previousLatest.current && latestReplySender !== "renter" && !pinnedToLatest.current) setUnseenReply(latestReplyId);
    previousLatest.current = latestReplyId;
  }, [admin, latestReplyId, latestReplySender]);
  useEffect(() => {
    if (unseenReply && visible === unseenReply) setUnseenReply(null);
  }, [unseenReply, visible]);
  const historyPage = before ? older : thread;
  const historyPageError = !!before && (olderHistoryFailed || olderPageTimedOut || older === null);
  const historyPageLoading = !!before && older === undefined && !historyPageError;
  const emptyHistoryTail = !!before && older?.isDone === true && older.page.length === 0;
  const newestHistoryMessage = older?.page[0];
  const newestHistoryMessageId = newestHistoryMessage
    ? (!admin && newestHistoryMessage.meta?.kind === "extension_payment" &&
        latestExtensionPaymentMessages.get(newestHistoryMessage.meta.requestId)) || String(newestHistoryMessage._id)
    : null;
  useLayoutEffect(() => {
    const request = requestedHistoryPage.current;
    if (!request || before !== request.cursor || older === undefined) return;
    const message = newestHistoryMessageId && Array.from(body.current?.querySelectorAll<HTMLElement>("[data-message-id]") ?? [])
      .find(node => node.dataset.messageId === newestHistoryMessageId);
    if (newestHistoryMessageId && !message) return;
    requestedHistoryPage.current = null;
    const target = message ?? (emptyHistoryTail ? historyEndNotice.current : null);
    if (!target || (document.activeElement !== request.trigger && document.activeElement !== document.body)) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "nearest", behavior: "instant" });
  }, [before, older, history, emptyHistoryTail, newestHistoryMessageId]);
  const historyNavigation = useRef<{ key: string; cursors: Set<string>; done: boolean; batch: number }>({ key: "", cursors: new Set(), done: false, batch: 0 });
  const [historyFindBatch, setHistoryFindBatch] = useState(0);
  const [historyFindStatus, setHistoryFindStatus] = useState<"searching" | "paused" | "unavailable" | "found">("searching");
  const linkedGearId = linkedChatMessage?.kind === "gear" ? linkedChatMessage.id : null;
  useEffect(() => {
    const targetId = admin ? historyTarget?.id : linkedGearId;
    if (!targetId || !thread) return;
    const key = JSON.stringify([scopeKey, targetId, admin ? historyTarget?.revision : "gear"]);
    if (historyNavigation.current.key !== key) historyNavigation.current = { key, cursors: new Set(), done: false, batch: historyFindBatch };
    const navigation = historyNavigation.current;
    if (navigation.done) return;
    pinnedToLatest.current = false;
    const hasTarget = messages.some(message => String(message._id) === targetId);
    if (hasTarget) {
      navigation.done = true;
      setHistoryFindStatus(admin || linkedChatMessageFound ? "found" : "unavailable");
      if (!admin) return;
      requestAnimationFrame(() => {
        if (historyNavigation.current.key !== key) return;
        const element = [...(body.current?.querySelectorAll<HTMLElement>("[data-message-id]") ?? [])]
          .find(node => node.dataset.messageId === targetId);
        element?.scrollIntoView({ block: "center", behavior: "auto" });
      });
      return;
    }
    if (before && !older) return;
    if (older?.page.some(message => String(message._id) === targetId)) return;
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
  }, [admin, historyTarget, linkedGearId, linkedChatMessageFound, scopeKey, thread, older, before, messages, historyFindBatch]);
  const invitationId = !admin && thread?.notificationPromptMessageId
    ? String(thread.notificationPromptMessageId)
    : null;
  const visibleInvitationId = visibleChatNotificationOfferAnchor(messages, invitationId);
  const invitationAccount = !admin && thread && "notificationScope" in thread ? thread.notificationScope : null;
  const [notificationDeviceStatus, setNotificationDeviceStatus] = useState<"unknown" | "active" | "inactive" | "unavailable">("unknown");
  const [notificationPlatform, setNotificationPlatform] = useState<"ios" | "ios_installed" | "browser">("browser");
  useEffect(() => {
    const agent = navigator.userAgent;
    const isIPad = navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
    const installed = window.matchMedia("(display-mode: standalone)").matches || !!(navigator as Navigator & { standalone?: boolean }).standalone;
    const appleDevice = /iPhone|iPad|iPod/i.test(agent) || isIPad;
    setNotificationPlatform(appleDevice ? installed ? "ios_installed" : "ios" : "browser");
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
    const dismissOffer = (event: Event) => {
      if (invitationAccount && (event as CustomEvent).detail === String(invitationAccount)) setNotificationInvitation(current => current ? { ...current, visible: false } : current);
    };
    const syncOffer = (event: StorageEvent) => {
      if (invitationAccount && event.key === chatNotificationOfferKey(String(invitationAccount))) {
        setNotificationInvitation(current => current ? { ...current, visible: !isChatNotificationOfferDismissed(String(invitationAccount)) } : current);
      }
    };
    window.addEventListener("dbc:renter-notification-status", receive);
    window.addEventListener("dbc:chat-notification-offer-reset", resetOffer);
    window.addEventListener("dbc:chat-notification-offer-dismissed", dismissOffer);
    window.addEventListener("storage", syncOffer);
    window.dispatchEvent(new Event("dbc:request-renter-notification-status"));
    return () => { window.removeEventListener("dbc:renter-notification-status", receive); window.removeEventListener("dbc:chat-notification-offer-reset", resetOffer); window.removeEventListener("dbc:chat-notification-offer-dismissed", dismissOffer); window.removeEventListener("storage", syncOffer); };
  }, [admin, token, invitationAccount]);
  const [notificationInvitation, setNotificationInvitation] = useState<{ id: string; visible: boolean } | null>(null);
  const restoreAlertsFocus = useRef(false);
  useEffect(() => {
    if (!invitationId || !invitationAccount || notificationDeviceStatus !== "inactive") { setNotificationInvitation(null); return; }
    const dismissed = isChatNotificationOfferDismissed(String(invitationAccount));
    setNotificationInvitation({ id: invitationId, visible: !dismissed });
  }, [invitationId, invitationAccount, notificationDeviceStatus]);
  function scrollLatestAndNotificationIntoView() {
    const scroller = body.current;
    if (!scroller || !pinnedToLatest.current || renterRequestOpen) return;
    const renderedMessages = scroller.querySelectorAll<HTMLElement>("[data-message-id]");
    const latestMessage = renderedMessages.item(renderedMessages.length - 1);
    if (!latestMessage) {
      scroller.scrollTop = scroller.scrollHeight;
      automaticScrollTop.current = scroller.scrollTop;
      return;
    }
    const viewport = scroller.getBoundingClientRect();
    const contentScroller = !admin && workspacePresentation ? scroller.parentElement : null;
    const composerTop = composer.current?.getBoundingClientRect().top;
    const visibleBottom = contentScroller && composerTop !== undefined
      ? Math.min(viewport.bottom, contentScroller.getBoundingClientRect().bottom, composerTop)
      : viewport.bottom;
    const latestBounds = latestMessage.getBoundingClientRect();
    const invitation = scroller.querySelector<HTMLElement>('[aria-label="Chat notifications"]');
    const rentalItems = scroller.querySelector<HTMLElement>('[data-testid="rental-items-in-chat"]');
    const invitationBounds = invitation?.getBoundingClientRect();
    const attachmentUpdate = scroller.querySelector<HTMLElement>('[data-testid="renter-chat-attachment-update"]');
    const attachmentBounds = attachmentUpdate?.getBoundingClientRect();
    const targetBottom = attachmentBounds?.bottom ?? (invitationBounds ? invitationBounds.bottom + 3 : rentalItems?.getBoundingClientRect().bottom ?? latestBounds.bottom);
    const needed = attachmentBounds
      ? attachmentBounds.height > visibleBottom - viewport.top
        ? attachmentBounds.top - viewport.top
        : Math.max(0, targetBottom - visibleBottom)
      : invitationBounds
      ? invitationBounds.top < viewport.top + 2
        ? invitationBounds.top - viewport.top - 2
        : Math.max(0, targetBottom - visibleBottom)
      : Math.max(0, targetBottom - viewport.bottom);
    const keepLatestVisible = Math.max(0, latestBounds.top - viewport.top);
    scroller.scrollTop += invitation || attachmentUpdate || rentalItems ? needed : Math.min(needed, keepLatestVisible);
    // On a narrow admin workspace, the rental-items card can take enough room
    // to push the latest message partly above the scrollport. Prefer showing
    // the message; the items remain available by scrolling down.
    if (admin && workspaceIdentity && window.matchMedia("(max-width: 600px)").matches) {
      const currentTop = scroller.getBoundingClientRect().top;
      const currentLatestTop = latestMessage.getBoundingClientRect().top;
      if (currentLatestTop < currentTop) scroller.scrollTop -= currentTop - currentLatestTop + 4;
    }
    if (!admin && workspacePresentation) {
      const contentBounds = contentScroller?.getBoundingClientRect();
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
    automaticScrollTop.current = scroller.scrollTop;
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
    restoreAlertsFocus.current = document.activeElement?.closest('[aria-label="Chat notifications"]') != null;
    dismissChatNotificationOffer(String(invitationAccount));
    setNotificationInvitation({ id: invitationId, visible: false });
  }
  function openGafferGearHelp(returnFocus: HTMLButtonElement) {
    const rental = bookingId
      ? `About my rental: ${title.slice(0, 48)}${bookingSummary?.dates ? ` (${bookingSummary.dates.slice(0, 32)})` : ""}.`
      : "I'm in my account support chat.";
    const prompt = `${rental} Help me choose extra gear or answer booking questions from my account. For gear: live item cards, a quote and availability check. Ask for missing dates and pickup/return times. Don’t change a booking; a basket is not a reservation.`;
    window.dispatchEvent(new CustomEvent("dbc:open-gaffer-chat", { detail: { prompt, bookingId, returnFocus } }));
  }
  const teamHandling = thread?.escalated ?? escalated;
  const resumeFocusScope = useRef<typeof scope.current | null>(null);
  useLayoutEffect(() => {
    if (admin || teamHandling || !resumeFocusScope.current) return;
    const shouldRestore = resumeFocusScope.current === scope.current;
    resumeFocusScope.current = null;
    if (shouldRestore && document.activeElement === document.body) composerInput.current?.focus({ preventScroll: true });
  }, [admin, scopeKey, teamHandling]);
  const supportStatus = adminRentalChatUnlinked ? "Waiting for a linked renter account"
    : threadReadFailed || thread === null ? "Chat status unavailable"
    : !threadReady ? "Checking who is handling this chat…"
    : teamHandling ? admin ? "Team handling this conversation" : "Team handling your conversation"
    : "Gaffer available · team can join";
  const adminHandoffUnconfirmed = unconfirmedAdminHandoff?.scope === scopeKey && (!thread || teamHandling === unconfirmedAdminHandoff.gaffer);
  useEffect(() => {
    if (thread && unconfirmedAdminHandoff?.scope === scopeKey && teamHandling !== unconfirmedAdminHandoff.gaffer) setUnconfirmedAdminHandoff(null);
  }, [scopeKey, teamHandling, thread, unconfirmedAdminHandoff]);
  const adminHandoffLabel = handoffBusy ? "Updating…"
    : adminHandoffUnconfirmed ? teamHandling ? "Retry resuming Gaffer" : "Retry pausing Gaffer"
    : teamHandling ? "Resume Gaffer replies" : "Pause Gaffer for the team";
  const latestHumanOfferMessage = [...messages].reverse().find(message => !(message.sender === "system" && message.meta?.kind === "rental_chat_reminder"));
  const workspacePresentation = !!workspaceIdentity || (!admin && renterWorkspace);
  const pickupBlocked = laterPickupBlocked(laterPickupStatus);
  const pickupNeedsVerification = laterPickupStatus === "needs_verification";
  const pickupAddress = pickupBlocked ? null : handoverDetails?.pickupAddress;
  const courierDelivery = handoverDetails?.fulfilment === "delivery";
  const courierCollection = courierDelivery && handoverDetails?.deliveryLegs === "round_trip";
  const pickupDirectionsHref = courierDelivery ? null : mapsDirectionsHref(pickupAddress);
  const pickupHeading = courierCollection ? "Delivery & courier collection" : courierDelivery ? "Delivery & return" : "Pickup & return";
  const returnHeading = courierCollection ? "Courier collection" : "Return / drop-off";
  const returnDirectionsHref = !courierDelivery || handoverDetails?.deliveryLegs === "one_way"
    ? mapsDirectionsHref(handoverDetails?.returnAddress) : null;
  const replyState = thread && "replyState" in thread ? thread.replyState : null;
  const attachmentUpdate = <>
        {attachmentFeedback && <div role={attachmentFeedback === "rejected" ? "alert" : "status"} aria-live={attachmentFeedback === "rejected" ? "assertive" : "polite"} data-testid="chat-attachment-upload-status" className={`mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${attachmentFeedback === "rejected" ? "border-rose-200/20 bg-rose-200/[.05] text-rose-100/85" : "border-white/10 bg-white/[.035] text-white/65"}`}>
          <div className="min-w-0">
            <p>{attachmentFeedback === "checking" ? "Checking this file…" : attachmentFeedback === "pending" ? "File check in progress. Try again if it hasn’t appeared in the chat." : attachmentFeedback === "mismatch" ? "A copy may already be in this chat. Check the chat before sending another copy." : attachmentFeedback === "rejected" ? "File wasn’t shared. It didn’t pass security checks." : attachmentFeedback === "preparation" ? "Couldn’t prepare this file. Try the same file again." : "File sharing couldn’t be confirmed. Check the chat before retrying."}</p>
            {(attachmentRetry?.receipt || attachmentRetry?.newCopy) && <p className="mt-1 text-white/55">Stopping retries won’t remove a file already shared.</p>}
          </div>
          {attachmentRetry?.receipt && <button type="button" data-testid="chat-attachment-check-receipt" aria-disabled={checkingAttachmentReceipt} onClick={event => void checkAttachmentReceipt(event.currentTarget)} className="min-h-11 rounded-xl border border-amber-100/20 px-3 font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100 aria-disabled:opacity-65">{checkingAttachmentReceipt ? "Checking file…" : "Check if shared"}</button>}
          {attachmentRetry && <button ref={attachmentRetryButton} type="button" data-testid="chat-attachment-retry" disabled={attachmentBusy || checkingAttachmentReceipt || !attachmentsAvailable} onClick={event => {
            attachmentUploadFocus.current = document.activeElement === event.currentTarget;
            void uploadAttachment(attachmentRetry.file, attachmentRetry.clean, attachmentRetry.prepared, attachmentRetry.newCopy);
          }} className="min-h-11 rounded-full border border-white/15 px-3 font-medium text-white/80 transition hover:bg-white/[.08] disabled:opacity-50">{attachmentRetry.newCopy ? "Send a new copy" : "Retry same file"}</button>}
          {attachmentRetry && <button type="button" disabled={attachmentBusy || checkingAttachmentReceipt} onClick={() => { setAttachmentRetry(null); setAttachmentFeedback(null); setAttachmentReceiptNotice(""); setError(null); focusAttachmentPicker(); }} className="min-h-11 rounded-full px-3 text-white/70 disabled:opacity-40">Stop retrying</button>}
        </div>}
        {attachmentReceiptNotice && <p role="status" data-testid="chat-attachment-receipt-result" className="mb-2 rounded-xl border border-white/10 bg-white/[.035] px-3 py-2 text-xs text-white/75">{attachmentReceiptNotice}</p>}
  </>;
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
              {renterPhone && <span data-testid="admin-chat-phone" className={styles.workspacePhone}>{renterPhone}</span>}
            </div>
            {workspaceIdentity && <div className={styles.identityBadges}>{workspaceIdentity.membershipLabel && <span>{workspaceIdentity.membershipLabel}</span>}{workspaceIdentity.encoreLabel && <span>{workspaceIdentity.encoreLabel}</span>}</div>}
            {!workspaceIdentity && <p className={styles.supportStatus} role="status">{threadReady && <span />}{supportStatus}</p>}
            {!admin && teamHandling && <p className="mt-1 max-w-sm text-xs leading-relaxed text-white/45">The team has your enquiry. Add any other details here; replies will appear in this conversation.</p>}
          </div>
        </div>
        <div className={styles.headerActions}>
          {workspaceIdentity && adminActions}
          {admin && tools && compactToolsViewport && !workspaceIdentity && <button
            type="button"
            className={styles.headerBookingControls}
            aria-label="Booking controls"
            title="Booking controls"
            aria-haspopup="dialog"
            aria-controls={toolsDrawerId}
            aria-expanded={toolsDrawerOpen}
            onClick={event => {
              toolsDrawerReturnFocusRef.current = event.currentTarget;
              setToolsDrawerOpen(true);
            }}
          ><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18"/><circle cx="9" cy="6" r="2.2" fill="#17120e"/><circle cx="15" cy="12" r="2.2" fill="#17120e"/><circle cx="7" cy="18" r="2.2" fill="#17120e"/></svg><span className={styles.headerBookingControlsLabel}>Booking controls</span></button>}
          {!admin && <div className={styles.renterHeaderShortcuts}>
            {!teamHandling && <button type="button" data-testid="rental-gaffer-gear-help" aria-label="Ask Gaffer about gear, dates or a quote" title="Ask Gaffer about gear, dates or a quote" onClick={event => openGafferGearHelp(event.currentTarget)} className={styles.renterHeaderShortcut}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m12 3 1.2 5.8L19 10l-5.8 1.2L12 17l-1.2-5.8L5 10l5.8-1.2L12 3Z"/><path d="m19 15 .6 2.4L22 18l-2.4.6L19 21l-.6-2.4L16 18l2.4-.6L19 15Z"/></svg><span className={styles.renterHeaderShortcutText}>Ask Gaffer</span>
            </button>}
            {!notificationInvitation?.visible && <button type="button" data-testid="renter-notification-settings" ref={button => {
              if (!button || !restoreAlertsFocus.current) return;
              restoreAlertsFocus.current = false;
              button.focus({ preventScroll: true });
            }} aria-label="Notification settings" title="Notification settings" onClick={() => window.dispatchEvent(new Event("dbc:open-renter-notifications"))} className={styles.renterHeaderShortcut}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0v5l-2 3v1h16v-1l-2-3V8ZM9 20h6"/></svg><span className={styles.renterHeaderShortcutText}>Alerts</span>
            </button>}
          </div>}
          {workspaceIdentity && onStar && <button type="button" onClick={onStar} disabled={starDisabled} aria-pressed={starred} aria-label={starred ? "Remove customer from starred" : "Star customer"} className={styles.starButton}><svg viewBox="0 0 24 24" fill={starred ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="m12 2.5 2.9 5.9 6.5.9-4.7 4.6 1.1 6.5-5.8-3.1-5.8 3.1 1.1-6.5-4.7-4.6 6.5-.9L12 2.5Z"/></svg></button>}{renterPhone && dialablePhone && /^\+?\d+$/.test(dialablePhone) && <a className={workspaceIdentity ? styles.workspaceCall : styles.phone} href={`tel:${dialablePhone}`} aria-label={`Call ${workspaceIdentity?.name || (thread && "renter" in thread ? thread.renter?.name : null) || "renter"} at ${renterPhone}`} title={renterPhone}>{workspaceIdentity ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M5 3h3l2 5-2 1.5a14 14 0 0 0 6.5 6.5l1.5-2 5 2v3a2 2 0 0 1-2 2C10.2 20.5 3.5 13.8 3 5a2 2 0 0 1 2-2Z" /></svg> : null}<span className={workspaceIdentity ? styles.workspaceCallLabel : undefined}>Call</span></a>}
        {!adminRentalChatUnlinked && (workspaceIdentity ? <details ref={conversationActionsRef} className={styles.headerMenu}><summary aria-label="Conversation actions" title="Conversation actions">•••</summary><div>
          {tools && admin && <button
            type="button"
            className={styles.headerMenuBooking}
            aria-haspopup="dialog"
            aria-controls={toolsDrawerId}
            aria-expanded={compactToolsViewport && toolsDrawerOpen}
            onClick={event => {
              const details = event.currentTarget.closest("details");
              const summary = details?.querySelector("summary");
              toolsDrawerReturnFocusRef.current = summary instanceof HTMLElement ? summary : event.currentTarget;
              if (details) details.open = false;
              setToolsDrawerOpen(true);
            }}
          >Booking details &amp; controls <span aria-hidden="true">→</span></button>}
          {threadReady && <><p>{teamHandling ? "Gaffer is paused; this chat is with the team." : "Gaffer can reply to this chat."}</p><p>Gaffer may resume after four hours without team activity.</p><button type="button" onClick={handoff} disabled={handoffBusy} className={styles.handoff}>{adminHandoffLabel}</button></>}</div></details> : ((admin && threadReady) || (!admin && teamHandling)) && <button type="button" onClick={event => {
          if (!admin && document.activeElement === event.currentTarget) resumeFocusScope.current = scope.current;
          void handoff();
        }} aria-disabled={handoffBusy} className={styles.handoff}>
          {admin ? adminHandoffLabel : handoffBusy ? "Updating…" : handoffError ? "Retry return to Gaffer" : "Return chat to Gaffer"}
        </button>)}</div>
      </header>
      {admin && adminHandoffUnconfirmed && <p role="alert" data-testid="admin-gaffer-handoff-error" className="border-b border-amber-200/15 bg-amber-200/[.05] px-4 py-2 text-xs text-amber-100">Couldn’t confirm the switch. Check who is handling the chat and try again.</p>}
      {!admin && teamHandling && handoffError && <p role="alert" data-testid="renter-gaffer-resume-error" className="border-b border-amber-200/15 bg-amber-200/[.05] px-4 py-2 text-xs text-amber-100">{handoffError}</p>}
      {!admin && bookingId && pickupBlocked && (
        <div className={styles.laterPickupNotice} data-state={laterPickupStatus}>
          <span className={styles.laterPickupIcon} aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 3 4.5 6v5.3c0 4 2.4 7.2 7.5 9.7 5.1-2.5 7.5-5.7 7.5-9.7V6L12 3Z"/>
              {pickupNeedsVerification ? <path d="M12 8.5v4m0 3h.01"/> : <path d="M10 10a2 2 0 1 1 3.4 1.4c-.9.8-1.4 1.2-1.4 2.1m0 2.5h.01"/>}
            </svg>
          </span>
          <span className={styles.laterPickupCopy}>
            <strong>Later handover</strong>
            <span>{pickupNeedsVerification ? "New check required" : "Verification needs checking"}</span>
          </span>
          <a
            data-testid="renter-later-pickup-verification"
            className={styles.laterPickupAction}
            aria-label={pickupNeedsVerification ? "Verify before your next handover" : "Check verification for your next handover"}
            href={`/account/verification/${encodeURIComponent(bookingId)}`}
          >
            {pickupNeedsVerification ? "Verify now" : "Check status"}
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M5 10h10m-4-4 4 4-4 4"/></svg>
          </a>
        </div>
      )}
      {!admin && handoverDetails && <section ref={handoverSection} tabIndex={-1} className={styles.handoverDetails} data-testid="renter-handover-details" data-expanded={handoverExpanded} aria-label={pickupBlocked ? "Return and contact details" : handoverDetails.fulfilment === "delivery" ? "Delivery and return details" : "Confirmed collection and contact details"}>
        <button ref={handoverToggle} type="button" className={styles.handoverToggle} aria-expanded={handoverExpanded} onClick={() => setHandoverExpanded(value => !value)}>
          <span><strong>{pickupBlocked ? courierCollection ? "Courier collection" : "Return details" : pickupHeading}</strong><small>{pickupAddress || handoverDetails.returnAddress || "Contact details"}</small></span><span aria-hidden="true">{handoverExpanded ? "Close" : "Details"}</span>
        </button>
        <div className={styles.handoverLocations}>
          {(!courierDelivery || courierCollection) && pickupAddress && pickupAddress === handoverDetails.returnAddress
            ? <div data-same-location="true">
              <span>{pickupHeading}</span>
              <HandoverAddress key={pickupAddress} address={pickupAddress} label={courierCollection ? "Delivery and collection" : "Pickup and return"}>
                {pickupDirectionsHref && <a data-testid="renter-handover-map-link" href={pickupDirectionsHref} target="_blank" rel="noopener noreferrer" aria-label="Directions to pickup and return in Google Maps">Directions ↗</a>}
                {handoverDetails.pickupInstructions && <p>{handoverDetails.pickupInstructions}</p>}
                {handoverDetails.returnInstructions && handoverDetails.returnInstructions !== handoverDetails.pickupInstructions && <p>{handoverDetails.returnInstructions}</p>}
              </HandoverAddress>
            </div>
            : <>
              {pickupAddress && <div>
                <span>{courierDelivery ? "Delivery to" : "Pickup"}</span>
                <HandoverAddress key={pickupAddress} address={pickupAddress} label={courierDelivery ? "Delivery" : "Pickup"}>
                  {pickupDirectionsHref && <a data-testid="renter-handover-map-link" href={pickupDirectionsHref} target="_blank" rel="noopener noreferrer" aria-label="Directions to pickup in Google Maps">Directions ↗</a>}
                  {handoverDetails.pickupInstructions && <p>{handoverDetails.pickupInstructions}</p>}
                </HandoverAddress>
              </div>}
              {handoverDetails.returnAddress && <div>
                <span>{returnHeading}</span>
                <HandoverAddress key={handoverDetails.returnAddress} address={handoverDetails.returnAddress} label={courierCollection ? "Collection" : "Return"}>
                  {returnDirectionsHref && <a data-testid="renter-handover-return-map-link" href={returnDirectionsHref} target="_blank" rel="noopener noreferrer" aria-label="Directions to the return location in Google Maps">Directions ↗</a>}
                  {handoverDetails.returnInstructions && <p>{handoverDetails.returnInstructions}</p>}
                </HandoverAddress>
              </div>}
            </>}
          {handoverDetails.fulfilment === "delivery" && !handoverDetails.returnAddress && <p>Return location to be confirmed. Please ask the team in this chat.</p>}
        </div>
        <a href={`tel:${handoverDetails.phone.replace(/[^\d+]/g, "")}`} aria-label={`Call Leo at ${handoverDetails.phone}`}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M5 3h3l2 5-2 1.5a14 14 0 0 0 6.5 6.5l1.5-2 5 2v3a2 2 0 0 1-2 2C10.2 20.5 3.5 13.8 3 5a2 2 0 0 1 2-2Z" /></svg><span>Call Leo</span><strong>{handoverDetails.phone}</strong></a>
      </section>}
      <div className={`management-conversation-main ${styles.main}`}>
      <div className={styles.mainContent}>
      {(!workspaceIdentity || bookingId) && !(renterWorkspace && !bookingId) && <div className={styles.bookingStrip}>
        <div>{!workspaceIdentity && <h4 title={title}>{title}</h4>}<p>{bookingSummary ? `${bookingSummary.dates} · ${bookingSummary.count} ${bookingSummary.count === 1 ? "listing" : "listings"}` : bookingId ? "Messages, collection and return" : "Account support and enquiries"}</p>{bookingSummary?.handover && <p>{bookingSummary.handover}</p>}</div>
        <span className={styles.stage} data-testid="rental-stage" data-tone={stageTone(stageLabel ?? RENTAL_STAGE_LABELS[stage] ?? stage)}>{stageLabel ?? RENTAL_STAGE_LABELS[stage] ?? stage}</span>
        {bookingId && admin && workspaceIdentity && onReviewExtensions && <button type="button" className={styles.workspaceRentalShortcut} data-testid="admin-chat-extension-shortcut" aria-label="Review extension requests" aria-controls="customer-action-content" onClick={onReviewExtensions}>Extensions <span aria-hidden="true">→</span></button>}
      </div>}
      {!admin && bookingId && token !== "preview" && stage === "returned" && returnStatementAvailable && !latestReturnStatementId && !latestGafferReturnStatementId && <aside aria-label="Rental return statement" className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-amber-200/20 bg-amber-200/[.06] px-4 py-2 text-xs text-amber-100">
        <p>Your return statement is ready.</p>
        <AuthenticatedBookingDownload bookingId={bookingId} token={token} kind="return" label="Download statement" ariaLabel="Download return statement" className="min-h-11 rounded-xl border border-amber-100/25 bg-amber-100/[.07] px-3 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100" />
      </aside>}
      {showCancellationReadNotice && <aside className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-amber-200/20 bg-amber-200/[.06] px-4 py-2 text-xs text-amber-100">
        <p role="status">{cancellationReadFailed ? "Couldn’t load your cancellation status." : "Checking your cancellation status…"}</p>
        {(cancellationReadFailed || cancellationReadAttempt > 0) && <button type="button" data-testid="renter-cancellation-status-retry" aria-disabled={!cancellationReadFailed}
          onClick={event => {
            if (!cancellationReadFailed) return;
            restoreCancellationStatusFocus.current = document.activeElement === event.currentTarget;
            setCancellationReadAttempt(attempt => attempt + 1);
          }}
          className="min-h-11 rounded-xl border border-amber-200/30 px-3 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 aria-disabled:opacity-65">
          {cancellationReadFailed ? "Retry cancellation status" : "Checking cancellation status…"}
        </button>}
      </aside>}
      {cancellationProgress && showCancellationProgress && (
        <aside data-testid="renter-cancellation-progress" className="grid min-w-0 gap-2 border-b border-amber-200/20 bg-amber-200/[.06] px-4 py-2 text-xs text-amber-100">
          <div role="status" ref={cancellationStatusResult} tabIndex={-1} className="min-w-0 rounded focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-amber-100"><CancellationSettlementText progress={cancellationProgress} /></div>
          {cancellationProgress.status === "attention" && <button type="button" onClick={focusComposer} className="min-h-11 rounded-xl border border-amber-200/30 px-3 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Message the team</button>}
        </aside>
      )}
      {bookingId && (!admin || !tools) && !workspaceIdentity && <RentalVerificationSummary bookingId={bookingId} token={token} admin={admin}/>}
      {!admin && bookingId && (
        <RentalAdditionApprovalCard token={token} bookingId={bookingId} read={equipmentAddition} showRecovery={!latestEquipmentAdditionMessageId} excludedAdditionIds={latestEquipmentAdditionMessages} onReply={text => window.dispatchEvent(new CustomEvent("dbc:prefill-rental-message", { detail: { bookingId, text } }))} />
      )}
      {bookingId && (!admin || !tools) && !workspaceIdentity && <RentalExtensionPanel key={bookingId} token={token} bookingId={bookingId} admin={admin} showTrigger={false} paymentRequestsInChat={[...latestExtensionPaymentMessages.keys()]} stateRefreshKey={extensionStateRefreshKey} onStateRetry={retryExtensionState} />}
      {bookingId && (!admin || !tools) && !workspaceIdentity && <RentalPricePanel key={`price-${bookingId}`} token={token} bookingId={bookingId} admin={admin} excludePriceAdjustmentIds={latestPriceProposalMessages}/>}
      {!admin && bookingId && <SavedCardCharges token={token} bookingId={bookingId} />}
      {bookingId && <MediationCaseStatus token={token} bookingId={bookingId} admin={admin} />}
      <div
        ref={body}
        className={`management-conversation-messages ${styles.messages}`}
        onScroll={(event) => {
          const element = event.currentTarget;
          if (element.scrollTop === automaticScrollTop.current) return;
          automaticScrollTop.current = null;
          pinnedToLatest.current = element.scrollHeight - element.clientHeight - element.scrollTop < 64;
        }}
        aria-live="polite"
        aria-label="Rental conversation"
        tabIndex={-1}
      >
        {(admin ? historyTarget : linkedGearId) && historyFindStatus === "paused" && <button type="button" onClick={() => setHistoryFindBatch(value => value + 1)} className="min-h-11 self-center rounded-full border border-amber-200/30 px-4 py-2 text-xs text-amber-100">Search more older messages</button>}
        {admin && historyTarget && historyFindStatus === "unavailable" && <p role="status" className="self-center text-xs text-white/50">This message is no longer available in this conversation.</p>}
        {!admin && notificationDeviceStatus === "inactive" && invitationId && !visibleInvitationId && notificationInvitation?.id === invitationId && notificationInvitation.visible && (
          <ChatNotificationInvitation platform={notificationPlatform} onSetup={() => dismissNotificationInvitation(true)} onDismiss={() => dismissNotificationInvitation(false)} />
        )}
        {historyPageError && <p role="status" className="self-center text-xs text-white/65">Earlier messages couldn’t load.</p>}
        {!admin && thread && linkedChatMessage && !linkedChatMessageFound && <p data-testid={`linked-${linkedChatMessage.kind}-status`} role="status" className="self-center rounded-lg border border-amber-100/20 bg-amber-100/[.05] px-3 py-2 text-xs text-amber-100">
          {linkedGearId && historyFindStatus === "searching" && !historyPageError && !historyPage?.isDone
            ? "Looking for this gear suggestion…"
            : <>This {linkedChatMessage.kind === "extension" ? "estimate" : linkedChatMessage.kind === "gear" ? "gear suggestion" : linkedChatMessage.kind === "delivery" ? "delivery quote" : linkedChatMessage.kind === "credit" ? "credit offer" : linkedChatMessage.kind === "extension-payment" ? "extension payment update" : linkedChatMessage.kind === "late-extension" ? "late extension offer" : "request"} isn’t {historyPage?.isDone || (linkedGearId && historyFindStatus === "unavailable") ? "available in this chat. Ask Gaffer for a fresh check." : "in the messages shown. Check earlier messages or ask Gaffer for a fresh check."}</>}
        </p>}
        {emptyHistoryTail && <p ref={historyEndNotice} tabIndex={-1} role="status" className="self-center rounded-lg px-3 py-2 text-xs text-white/65 focus:outline focus:outline-2 focus:outline-amber-100">All earlier messages loaded.</p>}
        {(historyPageError || historyPageLoading || (historyPage?.continueCursor && !historyPage.isDone)) && (
          <button
            type="button"
            data-testid={historyPageError ? "chat-history-retry" : undefined}
            aria-disabled={historyPageLoading}
            onClick={event => {
              const cursor = historyPageError ? before : historyPage?.continueCursor;
              if (historyPageLoading || !cursor) return;
              pinnedToLatest.current = false;
              requestedHistoryPage.current = { cursor, trigger: event.currentTarget };
              if (historyPageError) setHistoryReadAttempt(attempt => attempt + 1);
              else setBefore(cursor);
            }}
            className="min-h-11 self-center rounded-full border border-white/10 px-4 py-2 text-xs text-white/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 aria-disabled:cursor-wait"
          >
            {historyPageLoading ? "Loading earlier messages…" : historyPageError ? "Retry earlier messages" : "Earlier messages"}
          </button>
        )}
        {threadReadFailed || thread === null || (threadReadAttempt > 0 && thread === undefined) ? (
          <div data-testid="chat-history-unavailable" className="m-auto max-w-xs rounded-xl border border-amber-200/20 bg-amber-200/[.05] p-4 text-center text-sm text-amber-100">
            <p role="status">{thread === null ? "This conversation is unavailable." : threadReadFailed ? "Couldn’t load the conversation." : "Trying the conversation again…"}</p>
            <p className="mt-1 text-xs text-white/65">You can keep editing your draft.</p>
            {thread !== null && <button type="button" data-testid="chat-first-page-retry" aria-disabled={!threadReadFailed}
              onClick={event => {
                if (!threadReadFailed) return;
                restoreThreadFocus.current = document.activeElement === event.currentTarget;
                setThreadReadAttempt(attempt => attempt + 1);
              }}
              className="mt-3 min-h-11 rounded-xl border border-amber-200/25 bg-amber-200/[.06] px-3 text-xs font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 aria-disabled:cursor-wait">
              {threadReadFailed ? "Retry conversation" : "Trying again…"}
            </button>}
          </div>
        ) : thread === undefined ? (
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
          {visibleMessages.map((m, index) => {
            const timestamp = messageDate(m.at);
            const date = timestamp?.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) ?? "Date unavailable";
            const previousTimestamp = index ? messageDate(visibleMessages[index - 1].at) : null;
            const previousDate = index ? previousTimestamp?.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) ?? "Date unavailable" : null;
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
            const renterAction = bookingId && (m.sender === "bot" || m.sender === "owner") ? normalizeRenterChatAction(m.meta?.renterAction) : null;
            const gafferVerificationPath = m.sender === "bot" && !admin && bookingId && isRenterVerificationChatAction(m.meta?.renterAction)
              ? `/account/verification/${encodeURIComponent(bookingId)}`
              : null;
            const verificationMessageCopy = gafferVerificationPath ? withoutReplacedVerificationActions(m.text) : "";

            const showRenterActionCard = renterAction && (admin || !!tools);
            const renterActionCard = !admin && Boolean(showRenterActionCard);
            const renterActionOpen = renterAction && renterRequestActionAvailable(renterActions, renterAction);
            const collectionRequest = !admin && renterAction?.kind === "delivery" && renterActionContext?.canRequestCollection === true;
            const renterActionFailed = renterAction?.kind === "extension" ? extensionStateFailed : renterActionContextFailed;
            const renterActionChecking = !renterActionFailed && (renterAction?.kind === "extension" ? extensionState : renterActionContext) === undefined;
            const isCardOnlyMessage = renterAction && m.sender === "owner" && m.text === renterChatActionMessage(renterAction);
            const verificationPickupAttention = m.meta?.status === "verified" && ["unknown", "expires"].includes(m.meta?.pickupIssue);
            const showVerificationHandover = verificationCard && !m.verificationSuperseded && m.meta?.status === "verified";
            const verificationMapUrl = showVerificationHandover && handoverDetails?.fulfilment === "pickup" &&
              pickupAddress && typeof m.meta.pickupMapUrl === "string" &&
              /^https:\/\/www\.google\.com\/maps\/search\//.test(m.meta.pickupMapUrl) ? m.meta.pickupMapUrl : null;
            const verificationPhone = showVerificationHandover && typeof m.meta.supportPhone === "string" &&
              m.meta.supportPhone === handoverDetails?.phone && /^\+[\d ()-]{8,20}$/.test(m.meta.supportPhone) ? m.meta.supportPhone : null;
            const showHumanHandoffOffer = !admin && !teamHandling && m.sender === "bot" && m._id === latestHumanOfferMessage?._id && m.meta?.offerHuman === true;
            const standaloneHandoffMessage = showHumanHandoffOffer && /^\s*(?:i can ask (?:the )?team to help|would you like (?:me to )?ask (?:the )?team to help|would you like (?:our )?team to join(?: the conversation)?|want (?:our )?team to join)[?.!\s]*$/i.test(m.text);
            const confirmationCard = m.sender === "system" && m.meta?.kind === "booking_confirmation" && (m.meta.stage === "confirmed" || m.meta.stage === "active");
            const renterBookingConfirmed = !admin && confirmationCard && !m.confirmationSuperseded && m.meta.stage === "confirmed";
            const verificationApproved = verificationCard && !m.verificationSuperseded && !verificationPickupAttention && !verificationProviderChecking && m.meta.status === "verified";
            const verificationRecovery = verificationCard && !m.verificationSuperseded && !verificationWindowClosed && !verificationProviderChecking && !verificationPickupAttention && m.meta.status === "requires_input" && (
              !needsDiditSessionRestart(m.meta.failureNote) && Object.values(m.currentVerificationChecks ?? {}).some(check => check === "requires_input" || check === "rejected")
            );
            const gafferUpdate = renterBookingConfirmed || verificationApproved || verificationRecovery;
            const mirroredEmailThreadId = admin && m.meta?.channel === "email" &&
              typeof m.meta.emailThreadId === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(m.meta.emailThreadId)
              ? m.meta.emailThreadId : null;
            const reminderCard = m.sender === "system" && m.meta?.kind === "rental_chat_reminder" && ["pickup", "return", "halfway"].includes(m.meta.reminderKind);
            const returnCareGuidanceCard = !admin && m.sender === "bot" && m.meta?.kind === "return_care_guidance";
            const decisionCard = m.sender === "system" && m.meta?.type === "rental_change_decision" && ["dates", "items", "delivery", "handover", "cancel", "refund", "extension"].includes(m.meta.requestKind) && ["approved", "declined", "closed"].includes(m.meta.outcome ?? m.meta.decision);
            const renterChangeOutcome = m.sender === "system" && !admin && bookingId ? rentalChangeMessageOutcome(m.meta) : null;
            const renterChangeDecision = m.sender === "system" && !admin && bookingId ? rentalChangeMessageDecision(m.meta) : null;
            const updateKey = rentalChangeUpdateKey(m.meta, renterChangeOutcome ?? renterChangeDecision);
            const latestUpdateId = updateKey ? latestRentalUpdates.get(updateKey) : undefined;
            const kitRequest = m.sender === "renter" && bookingId ? rentalKitRequest(m.meta) : null;
            const scheduleRequest = m.sender === "renter" && bookingId ? rentalChangeRequestSummary(m.meta) : null;
            const requestDecision = scheduleRequest && !admin ? decisionsByRequestMessage.get(`${scheduleRequest.kind}:${m._id}`) : undefined;
            const approvedRequestId = requestDecision?.status === "approved" && typeof requestDecision.requestId === "string" ? requestDecision.requestId : undefined;
            const appliedDateUpdateId = scheduleRequest?.kind === "dates" && approvedRequestId ? appliedDatesByRequest.get(approvedRequestId) : undefined;
            const appliedHandoverId = scheduleRequest?.kind === "handover" && approvedRequestId ? appliedHandoverByRequest.get(approvedRequestId) : undefined;
            const requestUpdateId = appliedDateUpdateId ?? appliedHandoverId ?? requestDecision?.messageId;
            const replacementEnquiry = m.meta?.kind === "active_replacement_enquiry";
            const equipmentEnquiry = m.sender === "renter" && !!bookingId && (m.meta?.kind === "equipment_addition_enquiry" || replacementEnquiry);
            const rentalChangeReceipt = !admin && bookingId && m.sender === "system"
              ? ("rentalAdditionConfirmation" in m ? m.rentalAdditionConfirmation : undefined)
                ?? ("rentalExtensionConfirmation" in m ? m.rentalExtensionConfirmation : undefined) : undefined;
            const returnStatement = !admin && bookingId && token !== "preview" && m.sender === "system" && m.meta?.kind === "return_statement_ready";
            const securityRefund = !admin && bookingId && token !== "preview" && m.sender === "system" && m.meta?.kind === "security_refund_confirmed";
            const currentReturnStatement = returnStatement && "returnStatementReady" in m && m.returnStatementReady;
            if (currentReturnStatement && latestReturnStatementId !== m._id) return null;
            const datesUpdated = !admin && bookingId && m.sender === "system" && m.meta?.kind === "rental_dates_updated";
            const swapConfirmed = !admin && bookingId && m.sender === "system" && m.meta?.kind === "rental_item_swap_confirmed";
            const deliveryOutcome = !admin && bookingId && m.sender === "system" &&
              (m.meta?.kind === "delivery_paid" || m.meta?.kind === "delivery_quote_declined");
            const priceProposalId = !admin && bookingId && m.sender === "system" && m.meta?.type === "rental_price_proposal" &&
              latestPriceProposalMessages.has(m.meta?.priceAdjustmentId) ? m.meta.priceAdjustmentId as string : null;
            if (priceProposalId && latestPriceProposalMessages.get(priceProposalId) !== String(m._id)) return null;
            const additionQuoteId = !admin && bookingId ? equipmentAdditionId(m) : null;
            if (additionQuoteId && latestEquipmentAdditionMessages.get(additionQuoteId) !== String(m._id)) return null;
            if (additionQuoteId && equipmentAddition.data === undefined && latestEquipmentAdditionMessageId !== String(m._id)) return null;
            const customRenterCard = Boolean(additionQuoteId || priceProposalId || deliveryOutcome || swapConfirmed || datesUpdated || rentalChangeReceipt || returnStatement || securityRefund || kitRequest || scheduleRequest || equipmentEnquiry || renterChangeOutcome || renterChangeDecision || m.meta?.kind === "late_extension_offer");
            const reviewCard = !admin && bookingId && m.meta?.kind === "review_invitation";
            const creditOfferCard = !admin && m.meta?.kind === "full_credit_offer" && typeof m.meta.offerId === "string" && m.meta.offerId.length > 0;
            const activeExchangeCard = !admin && bookingId && m.meta?.kind === "active_exchange_estimate" && typeof m.meta.exchangeId === "string" && m.meta.exchangeId.length > 0;
            const deliveryQuoteId = !admin && bookingId && (m.sender === "system" || m.sender === "bot") && m.meta?.kind === "delivery_quote" && typeof m.meta.quoteId === "string" ? m.meta.quoteId : null;
            if (deliveryQuoteId && latestDeliveryQuoteMessages.get(deliveryQuoteId) !== String(m._id)) return null;
            const deliveryPaymentQuoteId = !admin && bookingId ? safeDeliveryPaymentQuoteId(m) : null;
            if (deliveryPaymentQuoteId && (latestDeliveryQuoteMessages.has(deliveryPaymentQuoteId) || latestDeliveryPaymentMessages.get(deliveryPaymentQuoteId) !== String(m._id))) return null;
            const deliveryQuoteCard = deliveryQuoteId ?? deliveryPaymentQuoteId;
            const extensionPaymentMessage = m.meta?.kind === "extension_payment";
            const extensionPaymentAmbiguous = !admin && extensionPaymentMessage && ambiguousExtensionPayments.has(m.meta?.requestId);
            const extensionPaymentCard = extensionPaymentMessage && !extensionPaymentAmbiguous && validExtensionPaymentDetails(m.meta);
            const incompleteExtensionPayment = extensionPaymentMessage && !extensionPaymentCard;
            const extensionOffer = m.sender === "bot" ? m.meta?.extensionOffer : undefined;
            const extensionOfferCard = extensionOffer && (extensionOffer.quoteStatus === "unavailable" ||
              [extensionOffer.items, extensionOffer.availableItems, extensionOffer.unavailableItems].some(items => Array.isArray(items) && items.length > 0)) ? extensionOffer : undefined;
            const checkoutCartPath = approvedCheckoutCartPath(m.meta?.path);
            const checkoutKitCard = (m.sender === "owner" || m.sender === "bot") && m.meta?.kind === "checkout_cart" &&
              checkoutCartPath && Array.isArray(m.meta.items) && m.meta.items.length > 0 ? checkoutCartPath : null;
            const catalogueMessage = m.sender === "bot" && Array.isArray(m.meta?.catalogueItems) && m.meta.catalogueItems.length > 0;
            const wideMessage = (verificationCard && !m.verificationSuperseded) || gafferVerificationPath || customRenterCard || reviewCard || creditOfferCard || activeExchangeCard || renterActionCard || deliveryQuoteCard || reminderCard || extensionPaymentMessage || !!extensionOfferCard || !!checkoutKitCard || catalogueMessage;
            const dedicatedMessageCard = verificationCard || gafferVerificationPath || confirmationCard || decisionCard || reminderCard || returnCareGuidanceCard || customRenterCard || reviewCard || creditOfferCard || renterActionCard || deliveryQuoteCard || hasDedicatedMessageCard(m.meta, admin);
            const decisionRequestNames: Record<string, string> = { dates: "Date change", items: "Kit change", delivery: "Delivery", handover: "Pickup / return time", cancel: "Cancellation", refund: "Refund request", extension: "Extension" };
            const decisionOutcome = m.meta?.outcome ?? m.meta?.decision;
            const decisionStatus = decisionOutcome === "closed" ? "Closed · unchanged" : decisionOutcome === "declined" ? "Declined" : m.meta?.requestKind === "refund" ? "Follow-up only" : ["delivery", "items"].includes(m.meta?.requestKind) ? "Quote next" : "Arrange next";
            const decisionTone = decisionOutcome === "declined" || decisionOutcome === "closed" ? "attention" : "neutral";
            const paymentUrl = approvedStripeCheckoutUrl(m.meta?.url);
            const paymentAmount = m.meta?.amount;
            const paymentPounds = typeof paymentAmount === "number" || typeof paymentAmount === "string" && /^\d+(?:\.\d{1,2})?$/.test(paymentAmount.trim())
              ? Number(paymentAmount) : null;
            const paymentLabel = paymentPounds !== null && Number.isFinite(paymentPounds) && paymentPounds > 0
              ? `Review payment · ${formatGbp(paymentPounds)}` : "Review payment";
            const extensionRequest = typeof m.meta?.requestId === "string" ? extensionState?.requests.find(request => request.id === m.meta.requestId) : undefined;
            const extensionDeadline = stripeCheckoutDeadline(extensionRequest?.expiresAt);
            const extensionPaymentReview = extensionRequest?.paymentReviewRequired === true && extensionRequest.status === "awaiting_payment";
            const extensionQuoteChanged = extensionRequest?.quoteChanged === true;
            const extensionExpired = !extensionPaymentReview && extensionRequest?.status === "awaiting_payment" && extensionDeadline !== null && extensionClock !== null && extensionDeadline <= extensionClock;
            const extensionStatus = extensionPaymentReview ? "payment_review" : extensionQuoteChanged ? "quote_changed" : extensionExpired ? "expired" : extensionRequest?.status === "awaiting_payment" && (extensionDeadline === null || extensionClock === null) ? undefined : extensionRequest?.status;
            const extensionStatusLabel: Record<string, string> = { pending: "Awaiting approval", approved: "Preparing payment", awaiting_payment: "Payment needed", payment_review: "Payment under review", quote_changed: "Quote needs updating", applied: "Confirmed", declined: "Declined", expired: "Expired", withdrawn: "Withdrawn", refund_pending: "Refund processing", refunded: "Refunded" };
            const extensionRefundNeedsCheck = extensionStatus === "refunded" && extensionRequest?.refundConfirmed !== true;
            const extensionStatusText = extensionStatus === "expired" && extensionExpired ? "Payment link expired" : extensionRefundNeedsCheck ? "Refund needs checking" : extensionStatus ? extensionStatusLabel[extensionStatus] ?? "Status unavailable" : !extensionStateFailed && extensionState === undefined || extensionRequest?.status === "awaiting_payment" && extensionDeadline !== null && extensionClock === null ? "Checking status" : "Status unavailable";
            const extensionCardPence = extensionRequest?.cardDuePence;
            const extensionCreditPence = extensionStatus === "refunded" ? extensionRequest?.creditReleasedPence : extensionRequest?.creditAppliedPence;
            const extensionCardAmountKnown = typeof extensionCardPence === "number" && Number.isSafeInteger(extensionCardPence) && extensionCardPence >= 0;
            const showExtensionCredit = extensionCardAmountKnown && typeof extensionCreditPence === "number" && Number.isSafeInteger(extensionCreditPence) && extensionCreditPence > 0;
            const extensionPaymentAmountLabel = extensionStatus === "applied" ? "Paid by card"
              : extensionStatus === "payment_review" || extensionStatus === "refund_pending" || extensionRefundNeedsCheck ? "Original card payment"
              : extensionStatus === "refunded" ? "Refunded to card"
              : showExtensionCredit ? "Pay by card" : m.meta?.lateBreakdown ? "Offer total" : "Amount due";
            const extensionCreditLabel = extensionStatus === "applied" ? "Account credit used"
              : extensionStatus === "refunded" ? "Account credit reservation released" : "Account credit reserved";
            const earlierExtension = extensionStatus === "applied" && extensionState?.requests.some(request => request.id !== extensionRequest?.id && ["pending", "approved", "awaiting_payment", "refund_pending"].includes(request.status));
            const currentExtensionPaymentUrl = extensionStatus === "awaiting_payment" && extensionCardAmountKnown && extensionCardPence > 0 ? approvedStripeCheckoutUrl(extensionRequest?.url) : null;
            const showExtensionPaymentDetails = admin || ["awaiting_payment", "payment_review", "applied", "refund_pending", "refunded"].includes(extensionStatus ?? "");
            const showQuotedExtensionTerms = extensionStatus === "awaiting_payment" || extensionStatus === "applied";
            const extensionPaymentNeedsHelp = !admin && (
              extensionPaymentReview || extensionRefundNeedsCheck ||
              extensionStatus === "awaiting_payment" && !currentExtensionPaymentUrl ||
              !showExtensionPaymentDetails && extensionStatusText !== "Checking status"
            );
            const checkoutCartExpiresAt = Number.isSafeInteger(m.meta?.expiresAt) && m.meta.expiresAt > 0 ? m.meta.expiresAt : null;
            const checkoutCartExpired = checkoutCartExpiresAt === null || (messageClock !== null && checkoutCartExpiresAt <= messageClock);
            const checkoutCartChecking = checkoutCartExpiresAt !== null && messageClock === null;

            return (<Fragment key={m._id}>
              {date !== previousDate && <p className="management-conversation-date self-stretch text-center text-[10px] text-white/40"><span>{date}</span></p>}
              <div
                data-message-id={m._id}
                tabIndex={-1}
                data-sender={m.sender}
                data-mine={mine}
                data-wide-message-card={wideMessage ? "true" : undefined}
                data-catalogue={catalogueMessage ? "true" : undefined}
                className={`management-conversation-message ${styles.message} relative focus-visible:rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100 ${admin && historyTarget?.id === String(m._id) ? "rounded-2xl ring-2 ring-amber-300/70" : ""}`}
              >
                {!admin && <span data-chat-read-marker aria-hidden="true" className="pointer-events-none absolute start-1/2 top-1 h-4 w-px" />}
                <div className={`management-conversation-message-row flex max-w-full items-start gap-2 ${mine ? "flex-row-reverse" : ""}`}>
                {!reminderCard && (!extensionOfferCard || admin) && !(m.sender === "system" && !admin) && <ChatAvatar key={`${m.sender}-${thread && "renter" in thread ? thread.renter?.photo : ""}`} sender={m.sender} name={thread && "renter" in thread ? thread.renter?.name : null} photo={thread && "renter" in thread ? thread.renter?.photo : null} />}
                <div className={wideMessage ? `${styles.messageContent} ${styles.wideMessageContent}` : styles.messageContent}>
                  <div className={gafferUpdate ? "mb-1.5 flex min-w-0 items-center gap-2.5 text-xs text-white/55" : styles.messageMeta} data-testid={renterBookingConfirmed ? "confirmation-sender" : verificationApproved ? "verification-approval-sender" : undefined}>
                    {gafferUpdate && !verificationRecovery && <span aria-hidden="true" className="relative grid h-10 w-10 shrink-0 place-items-center rounded-full border border-[#ecc58b]/45 bg-[#14110e] shadow-[inset_0_1px_rgba(255,235,197,.16),0_0_14px_rgba(207,150,76,.17)]"><ChatAperture small /></span>}
                    {!reminderCard && <strong className={gafferUpdate ? "text-sm font-semibold text-white" : undefined}>{gafferUpdate ? "Gaffer" : label}</strong>}{timestamp ? <time dateTime={timestamp.toISOString()}>{timestamp.toLocaleTimeString("en-GB", {hour:"2-digit",minute:"2-digit"})}</time> : <span>Time unavailable</span>}
                  </div>
                <div
                  className={`management-conversation-message-copy min-w-0 max-w-full rounded-2xl border px-4 py-3 text-sm leading-relaxed ${m.sender === "bot" ? "border-emerald-300/15 bg-emerald-300/[0.07] text-emerald-50" : m.sender === "owner" ? "border-accent-300/25 bg-accent-500/15 text-orange-50" : m.sender === "system" ? "border-dashed border-sky-200/20 bg-sky-300/[0.04] text-sky-100/70" : "border-violet-300/20 bg-violet-300/10 text-violet-50"}`}
                  style={dedicatedMessageCard || extensionOfferCard ? { border: 0, background: "transparent", padding: 0 } : undefined}
                >
                    {!verificationCard && !(m.meta?.kind === "checkout_cart" && checkoutCartExpired) && !standaloneHandoffMessage && !dedicatedMessageCard && !(showRenterActionCard && isCardOnlyMessage) && !(m.sender === "bot" && Array.isArray(m.meta?.catalogueItems) && m.meta.catalogueItems.length > 0) && <ChatMessageText text={m.meta?.kind === "review_invitation" ? m.text.replace(/\s*\[Leave your rental review\]\([^)]*\)/, "") : m.text} allowAdminNavigation={admin && m.sender === "owner"} quoteSummary={m.sender === "bot"} suppressInternalRouteDiagnostics={!admin && m.sender !== "renter"} suppressActionUrls={m.meta?.kind === "paylink" && paymentUrl ? [paymentUrl] : checkoutKitCard ? [checkoutKitCard] : undefined} />}
                  {gafferVerificationPath && <GafferVerificationShortcut
                    href={gafferVerificationPath}
                    windowClosed={verificationWindowClosed}
                    providerChecking={verificationProviderChecking}
                    detail={verificationMessageCopy ? <ChatMessageText text={verificationMessageCopy} /> : null}
                    onReply={focusComposer}
                  />}
                  {showRenterActionCard && <section data-testid={admin ? "admin-renter-action-receipt" : renterAction.kind === "items" && m.sender === "bot" ? "gaffer-items-action" : m.sender === "bot" ? "gaffer-renter-action" : "owner-renter-action"} aria-label="Rental request" className="mt-3 overflow-hidden rounded-2xl border border-amber-100/20 bg-[radial-gradient(ellipse_at_top_right,rgba(242,200,138,.12),transparent_55%),linear-gradient(145deg,rgba(255,255,255,.075),rgba(255,255,255,.025))] p-3.5 text-white shadow-[inset_0_1px_rgba(255,255,255,.09),0_12px_30px_rgba(0,0,0,.18)] backdrop-blur-2xl sm:p-4">
                    <div className="flex items-center gap-2"><span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-amber-100/20 bg-amber-100/[.08] text-amber-100"><svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M5 5.5A2.5 2.5 0 0 1 7.5 3H20v15H7.5A2.5 2.5 0 0 0 5 20.5Z"/><path d="M5 5.5v15M9 7h7m-7 4h7"/></svg></span><div className="min-w-0"><p className="text-[9px] font-semibold uppercase tracking-[.16em] text-amber-100/65">{m.sender === "owner" ? "From DB Cinema" : "Your rental"}</p><p data-renter-action-title tabIndex={-1} className="mt-0.5 rounded-sm text-sm font-semibold leading-snug focus:outline focus:outline-2 focus:outline-amber-100">{collectionRequest ? "Return collection" : renterActionTitle(renterAction)}</p></div></div>
                    {renterActionCard && !isCardOnlyMessage && m.text && <div className="mt-3 border-t border-white/10 pt-2.5 text-sm leading-relaxed text-white/85"><ChatMessageText text={m.text} /></div>}
                    {admin ? <p className="mt-2 text-[11px] leading-4 text-white/65">Request card sent to renter</p>
                    : renterActionOpen ? <button type="button" data-testid={renterAction.kind === "items" && m.sender === "bot" ? "gaffer-items-open" : m.sender === "bot" ? "gaffer-renter-action-open" : "owner-renter-action-open"} onClick={() => window.dispatchEvent(new CustomEvent(renterAction.kind === "extension" ? "dbc:open-rental-extension" : "dbc:open-renter-request", { detail: { bookingId, kind: renterAction.kind, handoverKind: renterAction.handoverKind, suggestedTime: m.sender === "bot" ? renterAction.suggestedTime : undefined, suggestedDeliveryLegs: m.sender === "bot" ? renterAction.suggestedDeliveryLegs : undefined, suggestedStartDate: m.sender === "bot" ? renterAction.suggestedStartDate : undefined, suggestedItemRequest: m.sender === "bot" ? renterAction.suggestedItemRequest : undefined } }))} style={{ minHeight: 44 }} className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 py-2 text-xs font-semibold text-[#17120d] shadow-[inset_0_1px_rgba(255,255,255,.36),0_8px_18px_rgba(201,151,105,.12)] transition hover:brightness-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">{renterAction.kind === "extension" && existingExtensionRequest ? "View extension request" : collectionRequest ? "Request collection quote" : renterActionButtonLabel(renterAction.kind, renterAction.handoverKind)} <span aria-hidden="true">↗</span></button>
                    : <div className="mt-2">
                      <p role="status" className="text-xs leading-relaxed text-white/70">{renterActionFailed ? "Couldn’t check this request." : renterActionChecking ? "Checking this request…" : "This request is currently unavailable."}</p>
                      {renterActionFailed && <button type="button" data-testid="renter-action-retry-status" onClick={event => {
                        if (document.activeElement === event.currentTarget) {
                          requestRecoveryFocus.current = { trigger: event.currentTarget, messageId: String(m._id), kind: renterAction.kind, token };
                        }
                        if (renterAction.kind === "extension") retryExtensionState();
                        else setActionRefreshKey(key => Math.max(Date.now(), key + 1));
                      }} className="mr-2 mt-2 inline-flex min-h-11 items-center rounded-xl border border-amber-100/20 bg-amber-100/[.07] px-3 text-xs font-semibold text-amber-100 hover:bg-amber-100/[.13] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Retry request check</button>}
                      {!renterActionChecking && <button type="button" onClick={focusComposer} className="mt-2 inline-flex min-h-11 items-center gap-2 rounded-xl border border-amber-100/20 bg-amber-100/[.07] px-3 py-2 text-left text-xs font-semibold text-amber-100 hover:bg-amber-100/[.13] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">
                        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0"><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.5-3.5a7.5 7.5 0 1 1 13.5-4Z"/><path d="M9 10.5h7m-7 3h4"/></svg>
                        Message the team
                      </button>}
                    </div>}
                  </section>}
                  {additionQuoteId && bookingId && <RentalAdditionApprovalCard token={token} bookingId={bookingId} read={equipmentAddition} expectedAdditionId={additionQuoteId} onReply={text => window.dispatchEvent(new CustomEvent("dbc:prefill-rental-message", { detail: { bookingId, text } }))} />}
                  {priceProposalId && bookingId && <RentalPricePanel token={token} bookingId={bookingId} expectedPriceAdjustmentId={priceProposalId} />}
                  {confirmationCard && <BookingConfirmationMessageCard stage={m.meta.stage} historical={m.confirmationSuperseded} renter={!admin}
                    items={Array.isArray(m.meta.items) ? m.meta.items : []} itemCount={m.meta.itemCount}
                    invoiceAction={!admin && bookingId && token !== "preview" && m.meta.invoiceAvailable === true && m.meta.bookingId === bookingId
                      ? <AuthenticatedBookingDownload bookingId={bookingId} token={token} kind="invoice" label="Download invoice" ariaLabel="Download rental invoice" className="min-h-11 rounded-xl border border-amber-100/25 bg-amber-100/[.07] px-3 text-xs font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100" />
                      : undefined}>
                    <ChatMessageText text={m.text} allowAdminNavigation={admin && !m.confirmationSuperseded} />
                  </BookingConfirmationMessageCard>}
                  {m.sender === "system" && m.meta?.kind === "pickup_reminder_24h" && <div className="rounded-2xl border border-white/10 bg-white/[0.025] p-3 text-sm text-white/80" data-testid="pickup-reminder-24h-card"><p className="whitespace-pre-line">{m.text}</p>{!admin && <button type="button" className="mt-3 rounded-full border border-amber-300/40 px-3 py-1.5 text-xs text-amber-100" onClick={() => focusComposer()}>Running late / adjust slot</button>}</div>}
                  {reminderCard && <RentalChatReminderCard kind={m.meta.reminderKind} text={m.text} handover={m.meta.reminderHandover} dueAt={m.meta.reminderDueAt} sentAt={m.at} historical={m.reminderNeedsChecking} serverNow={messageClock} onReply={admin ? undefined : focusComposer} checklistStorageId={!admin && bookingId ? JSON.stringify([bookingId, String(m._id), m.meta.reminderDueAt ?? m.at]) : undefined}>
                    <ChatMessageText text={m.text} />
                  </RentalChatReminderCard>}
                  {returnCareGuidanceCard && <ReturnCareGuidanceCard onReply={bookingId ? () => {
                    window.dispatchEvent(new CustomEvent("dbc:prefill-rental-message", { detail: { bookingId, text: "I need help with damaged or missing gear in this rental." } }));
                  } : focusComposer} />}
                  {deliveryOutcome && <RentalDeliveryOutcomeCard outcome={m.meta.deliveryOutcome} bookingId={bookingId} token={admin ? undefined : token} />}
                  {swapConfirmed && <RentalSwapConfirmationCard confirmation={("rentalSwapConfirmation" in m ? m.rentalSwapConfirmation : null) ?? { current: false }} />}
                  {securityRefund && <RentalReturnStatementCard bookingId={bookingId} token={token} refund={("securityRefund" in m ? m.securityRefund : null) ?? null} showDownload={latestReturnStatementId === m._id} />}
                  {returnStatement && <RentalReturnStatementCard bookingId={bookingId} token={token} ready={Boolean(currentReturnStatement)} />}
                  {bookingId && latestGafferReturnStatementId === m._id &&
                    <div className="mt-2">
                      <AuthenticatedBookingDownload bookingId={bookingId} token={token} kind="return" label="Download return statement" ariaLabel="Download return statement" className="min-h-11 rounded-xl border border-amber-100/25 bg-amber-100/[.07] px-3 text-xs font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100" />
                    </div>}
                  {!admin && bookingId && token !== "preview" && m.sender === "bot" && m.meta?.kind === "gaffer_rental_invoice" && m.meta.invoiceAvailable === true && m.meta.bookingId === bookingId &&
                    <div className="mt-2">
                      <AuthenticatedBookingDownload bookingId={bookingId} token={token} kind="invoice" label="Download rental invoice" className="min-h-11 rounded-xl border border-amber-100/25 bg-amber-100/[.07] px-3 text-xs font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100" />
                    </div>}
                  {rentalChangeReceipt && <RentalChangeReceiptCard receipt={rentalChangeReceipt} detail={<ChatMessageText text={m.text} />} />}
                  {datesUpdated && <RentalDateUpdateCard update={("rentalDateUpdate" in m ? m.rentalDateUpdate : null) ?? { current: false }} />}
                  {renterChangeOutcome && <RentalChangeMessageCard message={renterChangeOutcome} bookingId={bookingId} detail={m.text ? <ChatMessageText text={m.text} /> : null}
                    onLatestUpdate={latestUpdateId && latestUpdateId !== String(m._id) ? () => focusChatUpdate(latestUpdateId) : undefined}
                    onReply={focusComposer} />}
                  {kitRequest && <RentalKitRequestCard request={kitRequest} original={<ChatMessageText text={m.text} allowAdminNavigation={admin} />} />}
                  {scheduleRequest && <RentalChangeRequestCard request={scheduleRequest} rentalDates={bookingSummary?.dates} detail={<ChatMessageText text={m.text} />} decision={requestDecision?.status} appliedUpdate={appliedDateUpdateId ? "dates" : appliedHandoverId ? "handover" : undefined} onDecision={requestUpdateId ? () => focusChatUpdate(requestUpdateId) : undefined} />}
                  {renterChangeDecision && <RentalChangeMessageCard message={renterChangeDecision} detail={m.text ? <ChatMessageText text={m.text} /> : null}
                    onReply={focusComposer} onLatestUpdate={latestUpdateId && latestUpdateId !== String(m._id) ? () => focusChatUpdate(latestUpdateId) : undefined} />}
                  {decisionCard && !renterChangeDecision && <AutomatedRentalMessageCard eyebrow="Request update" title={decisionRequestNames[m.meta.requestKind] ?? "Rental request"} status={decisionStatus} tone={decisionTone} kind="decision" detailKind={m.meta.requestKind === "refund" ? "refund" : ["dates", "handover"].includes(m.meta.requestKind) ? "reschedule" : undefined}><ChatMessageText text={m.text} allowAdminNavigation={admin} /></AutomatedRentalMessageCard>}
                  {verificationCard && bookingId && m.verificationSuperseded && <RentalVerificationHistoryCard
                    currentHref={m._id === verificationHistoryLinkId ? `/account/verification/${encodeURIComponent(bookingId)}` : undefined}
                  />}
                  {verificationCard && bookingId && !m.verificationSuperseded && <RentalVerificationMessageCard
                    bookingId={bookingId}
                    status={m.meta.status}
                    windowClosed={verificationWindowClosed}
                    providerChecking={verificationProviderChecking}
                    paidPendingVerification={paidPendingVerification}
                    bookingConfirmationPending={stage === "pending_payment" || stage === "pending_verification"}
                    pickupAttention={verificationPickupAttention}
                    checks={m.currentVerificationChecks}
                    failureNote={m.meta.failureNote}
                    detail={m.text && m.meta.status === "manual_review" ? <ChatMessageText text={m.text} /> : m.text}
                    approval={verificationApproval}
                    senderArtwork={verificationRecovery}
                    onReply={focusComposer}
                    handoverActions={verificationMapUrl || verificationPhone ? <>
                      {verificationMapUrl && <a href={verificationMapUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center justify-center rounded-xl border border-emerald-100/20 bg-emerald-100/[.08] px-3 py-2 text-xs font-medium text-emerald-50">Open pickup map ↗</a>}
                      {verificationPhone && <a href={`tel:${verificationPhone.replace(/[^+\d]/g, "")}`} aria-label={`Call Leo at ${verificationPhone}`} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/[.05] px-3 py-2 text-xs font-medium text-white/80"><span>Call Leo</span><span className="text-[10px] text-white/55">{verificationPhone}</span></a>}
                    </> : undefined}
                  />}
                  {m.meta?.kind === "extension_request" && Array.isArray(m.meta.items) && m.meta.items.length > 0 && <section data-testid="extension-request-chat-card" aria-label="Rental extension request" className="mt-3 overflow-hidden rounded-[26px] border border-white/20 bg-[radial-gradient(ellipse_at_100%_100%,rgba(169,111,49,.2),transparent_42%),linear-gradient(145deg,#292a2c,#17181b_48%,#1c1b1b)] p-4 shadow-[inset_0_1px_rgba(255,255,255,.1),0_16px_40px_rgba(0,0,0,.25)] sm:p-6">
                    {m.meta.items.length === 1 && <ExtensionListingHero item={m.meta.items[0]} />}
                    <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><p className="text-[10px] font-medium uppercase tracking-[0.16em] text-amber-100/65">Rental change</p><h4 className="mt-1 text-base font-semibold text-white/90">Extension request</h4></div><span data-testid="extension-request-status" className="max-w-full rounded-full border border-amber-200/15 bg-amber-200/[0.06] px-2.5 py-1 text-[10px] leading-relaxed text-amber-100/80 [overflow-wrap:anywhere]">{extensionStatusText}</span></div>
                    {(admin || !extensionQuoteChanged) && <div className={`mt-4 grid gap-2 ${m.meta.items.length > 1 ? "sm:grid-cols-2" : "grid-cols-1"}`}>{m.meta.items.map((item: any, itemIndex: number) => <article key={`${m._id}-extension-request-${item.lineIndex ?? itemIndex}`} className="flex min-w-0 items-center gap-3 rounded-2xl border border-white/10 bg-gradient-to-br from-white/[.06] to-black/20 p-2.5 shadow-[inset_0_1px_rgba(255,255,255,.04)]">
                      {m.meta.items.length > 1 && <SmartImage fit="contain" src={item.imageSources?.[0]} fallbackSources={item.imageSources?.slice(1)} alt={`${rentalTitle(item.title)} listing photo`} className="h-16 w-[68px] shrink-0 rounded-xl bg-white/[0.025]" />}
                      <div className="min-w-0 flex-1"><p className="text-xs font-semibold leading-relaxed text-white/90 [overflow-wrap:anywhere]">{item.qty}× {rentalTitle(item.title)}</p>{extensionStatus !== "applied" && <ExtensionOriginalReturn item={item} />}<p className="mt-1 text-[11px] leading-relaxed text-white/75">{extensionStatus === "applied" ? "Extension return" : "Proposed return"} {new Date(item.end).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })} · {(extensionStatus === "applied" && extensionRequest?.approvedReturnTime) || m.meta.returnTime} London</p></div>
                    </article>)}</div>}
                    {(admin || !extensionQuoteChanged) && <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-100/15 bg-amber-100/[.045] px-3 py-2.5"><span className="min-w-0 text-xs leading-relaxed text-white/65 [overflow-wrap:anywhere]">{m.meta.extraDays} extra day{m.meta.extraDays === 1 ? "" : "s"}{m.meta.benefitSaving > 0 ? ` · ${m.meta.benefitLabel} saves £${Number(m.meta.benefitSaving).toFixed(2)}` : ""}</span><strong className="shrink-0 text-lg font-semibold text-amber-100">£{Number(m.meta.amount).toFixed(2)}</strong></div>}
                    <p className="mt-2 text-[10px] leading-relaxed text-white/55">{extensionStatus === "quote_changed" ? "Your rental changed. Ask the team for a fresh extension quote." : extensionStatus === "applied" ? "The extension has been confirmed." : !extensionExpired && (extensionStatus === "declined" || extensionStatus === "expired" || extensionStatus === "withdrawn") ? "This request is closed; check your booking for current return times." : "Check your booking for current return times. Changes apply only after approval and any payment due."}</p>
                  </section>}
                  {incompleteExtensionPayment && <section data-testid="extension-payment-unavailable" role="status" tabIndex={-1} className="mt-3 rounded-xl border border-amber-100/20 bg-amber-100/[.05] p-3 text-xs leading-relaxed text-amber-50">
                    <p>Payment details are unavailable. Ask the team to check the extension before paying.</p>
                    {!admin && <button type="button" onClick={focusComposer} className="mt-2 min-h-11 rounded-lg border border-amber-100/25 px-3 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Message the team</button>}
                  </section>}
                  {extensionPaymentCard && <section data-testid="extension-payment-chat-card" data-payment-ready={!!currentExtensionPaymentUrl || undefined} aria-label="Rental extension payment" tabIndex={-1} className={`${styles.extensionPaymentCard} mt-3 box-border w-full min-w-0 max-w-3xl overflow-hidden rounded-[24px] p-3.5 sm:p-5`}>
                    <header>
                      <p className="mb-2 text-[10px] font-semibold uppercase tracking-[.19em] text-[#f6cd91]">{earlierExtension ? "Earlier extension" : currentExtensionPaymentUrl ? "Extension approval" : "Extension update"}</p>
                      <div className={styles.extensionPaymentHeading}>
                        <span className={styles.extensionPaymentGlyph} data-testid="extension-payment-glyph" aria-hidden="true">
                          <svg viewBox="0 0 40 40" fill="none" stroke="currentColor" strokeWidth="2.35" strokeLinecap="round" strokeLinejoin="round">
                            <circle cx="20" cy="20" r="16" />
                            {currentExtensionPaymentUrl || extensionStatus === "applied" ? <path d="m12 20 5.3 5.3L28 14.7" /> : <path d="M20 11v9l6 3.5" />}
                          </svg>
                        </span>
                        <div className="min-w-0">
                          <h4 className="text-[clamp(17px,5.25cqw,32px)] font-bold leading-tight tracking-tight text-white [overflow-wrap:anywhere]">{extensionStatus === "applied" ? "Extension confirmed" : currentExtensionPaymentUrl ? "Team approved your extension" : extensionStatus === "refund_pending" || extensionStatus === "refunded" ? "Extension refund" : "Extension payment"}</h4>
                          <span data-testid="extension-payment-status" className="mt-1 inline-flex max-w-full rounded-full border border-[#eac58e]/25 bg-[#eac58e]/[.08] px-2.5 py-0.5 text-[11px] font-medium leading-snug text-[#f9deb3]">{extensionStatusText}</span>
                        </div>
                      </div>
                      {currentExtensionPaymentUrl && <p className={styles.extensionPaymentGuidance} data-testid="extension-payment-guidance">Pay for the extension. Keep your original return time until we confirm the change.</p>}
                    </header>
                    {showExtensionPaymentDetails && <>
                    <div className="mt-3 grid grid-cols-1 gap-2.5 sm:mt-4">{m.meta.items.map((item: any, itemIndex: number) => <article key={`${m._id}-extension-payment-${item.lineIndex ?? itemIndex}`} className="flex min-w-0 items-center gap-3 rounded-[19px] border border-white/15 bg-[linear-gradient(120deg,rgba(255,255,255,.075),rgba(255,255,255,.025)_55%,rgba(211,161,103,.07))] p-2.5 shadow-[inset_0_1px_rgba(255,255,255,.09),0_8px_24px_rgba(0,0,0,.13)] sm:gap-4 sm:p-3">
                      <SmartImage fit="contain" src={item.imageSources?.[0]} fallbackSources={item.imageSources?.slice(1)} alt={`${rentalTitle(item.title)} listing photo`} className={`${styles.extensionPaymentPhoto} rounded-[13px] border border-white/10 bg-black/30`} />
                      <div className="min-w-0 flex-1"><p className="text-sm font-semibold leading-snug text-white/90 [overflow-wrap:anywhere]">{item.qty}× {rentalTitle(item.title)}</p>{extensionStatus === "awaiting_payment" && <ExtensionOriginalReturn item={item} />}{showQuotedExtensionTerms && <p className="mt-1 flex items-start gap-1.5 text-[11px] leading-relaxed text-white/70"><svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" className="mt-0.5 h-4 w-4 shrink-0 text-[#e9c38e]"><rect x="3" y="4.5" width="14" height="12.5" rx="2"/><path d="M6.5 2.5v4m7-4v4M3 8.5h14"/></svg><span>{extensionStatus === "applied" ? "Extension return" : "Proposed return"} {new Date(item.end).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })} · {m.meta.returnTime} London</span></p>}</div>
                    </article>)}</div>
                    <div className={styles.extensionPaymentPricing}>
                    {showQuotedExtensionTerms && m.meta.lateBreakdown && [m.meta.lateBreakdown.latePence, m.meta.lateBreakdown.extensionPence, m.meta.lateBreakdown.discountPence].every((value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0) && <dl data-testid="late-extension-payment-breakdown" className="mt-4 space-y-2 rounded-2xl border border-white/10 bg-black/20 p-4 text-xs text-white/75">
                      <div className="flex justify-between gap-3"><dt>Overdue rental time</dt><dd>£{(m.meta.lateBreakdown.latePence / 100).toFixed(2)}</dd></div>
                      <div className="flex justify-between gap-3"><dt>Additional extension</dt><dd>£{(m.meta.lateBreakdown.extensionPence / 100).toFixed(2)}</dd></div>
                      {m.meta.lateBreakdown.discountPence > 0 && <div className="flex justify-between gap-3 text-emerald-200"><dt>Extension savings</dt><dd>−£{(m.meta.lateBreakdown.discountPence / 100).toFixed(2)}</dd></div>}
                      {typeof m.meta.lateBreakdown.customFee?.description === "string" && Number.isSafeInteger(m.meta.lateBreakdown.customFee?.amountPence) && m.meta.lateBreakdown.customFee.amountPence > 0 && <div className="flex justify-between gap-3"><dt className="min-w-0 [overflow-wrap:anywhere]">{m.meta.lateBreakdown.customFee.description}</dt><dd className="shrink-0">£{(m.meta.lateBreakdown.customFee.amountPence / 100).toFixed(2)}</dd></div>}
                    </dl>}
                    {(extensionCardAmountKnown || admin) && <dl data-testid="extension-payment-amounts" className="mt-3 grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 rounded-[19px] border border-[#edc98f]/30 bg-[linear-gradient(115deg,rgba(231,185,126,.13),rgba(255,255,255,.045)_58%,rgba(231,185,126,.08))] px-3.5 py-3 text-xs leading-relaxed text-[#f1dfc9] shadow-[inset_0_1px_rgba(255,255,255,.08),0_8px_24px_rgba(0,0,0,.12)] sm:mt-4 sm:px-4">
                      {showExtensionCredit && <><dt>{extensionCreditLabel}</dt><dd className="text-right font-semibold tabular-nums">{formatGbp(extensionCreditPence / 100)}</dd></>}
                      <dt>{extensionPaymentAmountLabel}{extensionPaymentAmountLabel === "Amount due" && <> · {m.meta.extraDays} extra day{m.meta.extraDays === 1 ? "" : "s"}{m.meta.benefitSaving > 0 ? ` · ${m.meta.benefitLabel} saves ${formatGbp(m.meta.benefitSaving)}` : ""}</>}</dt>
                      <dd className="text-right text-lg font-semibold tabular-nums text-[#ffe2a9] sm:text-xl">{extensionCardAmountKnown ? formatGbp(extensionCardPence / 100) : "Unavailable"}</dd>
                    </dl>}
                    </div>
                    {!currentExtensionPaymentUrl && <p className="mt-3 rounded-xl border border-white/10 bg-white/[.025] px-3 py-2.5 text-xs leading-relaxed text-white/75">{extensionStatus === "applied" ? "The extension has been confirmed."
                      : extensionStatus === "payment_review" ? "The team is checking your payment. Your original return time still applies."
                      : extensionStatus === "awaiting_payment" ? "Your original return time stays in place until the extension is confirmed."
                      : extensionRefundNeedsCheck ? "The team needs to check this refund. Your return schedule is unchanged."
                      : extensionStatus === "refund_pending" || extensionStatus === "refunded" ? "The extension wasn’t applied. Your return schedule is unchanged."
                      : "Check your booking for current return times."}</p>}
                    {currentExtensionPaymentUrl ? <a data-testid="extension-payment-chat-link" ref={node => {
                      if (!node) return;
                      const card = node.closest<HTMLElement>('section[data-testid="extension-payment-chat-card"]');
                      return () => {
                        if (document.activeElement !== node) return;
                        requestAnimationFrame(() => {
                          if (card?.isConnected && !node.isConnected && document.activeElement === document.body) {
                            card.focus({ preventScroll: true });
                          }
                        });
                      };
                    }} href={currentExtensionPaymentUrl} target="_blank" rel="noopener noreferrer" onClick={event => checkExtensionPaymentDeadline(event, extensionDeadline)} className={`${styles.extensionPaymentAction} mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-center text-[#17120d] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100`}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-5 w-5 shrink-0"><rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>Pay extension securely</a> : extensionStatus === "awaiting_payment" && <p role="status" className="mt-3 text-[11px] text-amber-100/75">Payment link unavailable.</p>}
                    </>}
                    {!admin && <div role="status" className={extensionStatus === "expired" ? "mt-3 rounded-xl border border-amber-100/15 bg-amber-100/[.045] px-3 py-2.5 text-xs leading-relaxed text-white/80" : "sr-only"}>
                      {extensionStatus === "expired" && "Your original return time still applies. Message the team for a new extension quote."}
                    </div>}
                    {!admin && extensionStatus === "quote_changed" && <p className="mt-3 text-xs leading-relaxed text-white/75">Your rental changed. Ask the team for a fresh extension quote before paying.</p>}
                    {extensionPaymentNeedsHelp && <button type="button" onClick={focusComposer} className="mt-3 inline-flex min-h-11 items-center rounded-xl border border-amber-200/30 bg-amber-200/10 px-4 py-2 text-sm font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Message the team</button>}
                  </section>}
                  {m.meta?.kind === "late_extension_offer" && <LateExtensionOffer token={token} meta={m.meta} admin={admin} onReply={focusComposer} status={extensionRequest && !extensionQuoteChanged && ["pending", "approved"].includes(extensionRequest.status) ? typeof extensionRequest.expiresAt === "number" && Number.isFinite(extensionRequest.expiresAt) && extensionClock !== null && extensionRequest.expiresAt > extensionClock ? extensionRequest.status : undefined : extensionStatus} statusText={extensionRequest && !extensionQuoteChanged && ["pending", "approved"].includes(extensionRequest.status) ? extensionClock === null && typeof extensionRequest.expiresAt === "number" && Number.isFinite(extensionRequest.expiresAt) ? "Checking offer status…" : "This offer has expired or its expiry is unavailable. Ask the team for a new offer." : extensionStatusText} paymentUrl={currentExtensionPaymentUrl} onPaymentClick={event => checkExtensionPaymentDeadline(event, extensionDeadline)} paymentCardVisible={latestExtensionPaymentMessages.has(m.meta.requestId)} earlier={extensionRequest?.status === "applied" && !!extensionState?.requests.some(request => request.id !== extensionRequest.id && ["pending", "approved", "awaiting_payment", "refund_pending"].includes(request.status))} />}
                  {m.sender === "bot" && Array.isArray(m.meta?.catalogueItems) && <GafferCatalogueCards items={m.meta.catalogueItems} messageId={String(m._id)} token={!admin ? token : undefined} bookingId={bookingId} intro={<ChatMessageText text={m.text} />} onRequestChange={tools ? item => window.dispatchEvent(new CustomEvent("dbc:request-rental-alternative", { detail: { ...item, bookingId, messageId: String(m._id) } })) : undefined} onAskGaffer={!admin ? text => window.dispatchEvent(new CustomEvent("dbc:prefill-rental-message", { detail: { bookingId, text } })) : undefined} />}
                  {checkoutKitCard && <CheckoutKitMessageCard path={checkoutKitCard} items={m.meta.items} total={m.meta.total}
                    expired={checkoutCartExpired} checking={checkoutCartChecking} onReply={admin ? undefined : focusComposer}
                    onOpen={event => {
                      const now = liveMessageClock.current?.();
                      if (checkoutCartExpiresAt === null || now == null || now >= checkoutCartExpiresAt) event.preventDefault();
                    }} />}
                  {extensionOfferCard && <GafferExtensionOfferCard offer={extensionOfferCard} bookingId={bookingId} bookingItems={bookingSummary?.items?.map((item,index)=>({...item,index:item.index??index}))} legacy={!extensionOfferCard.quoteStatus && !extensionOfferCard.availableIndexes && !extensionOfferCard.unavailableItems} interactive={!admin && !!tools} requestStatus={extensionRequestStatus} currentItems={extensionState?.items} onRetryRequestStatus={retryExtensionState} />}
                  {showHumanHandoffOffer && <HumanHandoffOffer key={`${scopeKey}:${m._id}`} onRequest={() => human({ token, bookingId: bookingId as any, offerMessageId: m._id as any })} />}
                  {equipmentEnquiry && <EquipmentAdditionEnquiryCard metadata={m.meta} replacement={replacementEnquiry} original={<ChatMessageText text={m.text} />} review={admin && onReviewEquipmentEnquiry && (!replacementEnquiry || (stage === "active" && !m.meta?.resolution)) &&
                    <button type="button" className={`${styles.workspaceRentalShortcut} mt-3`} data-testid={replacementEnquiry ? "admin-review-active-replacement" : "admin-review-equipment-enquiry"}
                      onClick={() => onReviewEquipmentEnquiry(String(m._id), replacementEnquiry)}>{replacementEnquiry ? "Review replacement request" : "Review requested gear"} <span aria-hidden="true">→</span></button>} />}
                  {m.meta?.kind === "attachment" && m.meta.attachmentId && <ChatAttachmentPreview key={`${scopeKey}:${m.meta.attachmentId}`} token={token} id={m.meta.attachmentId} name={m.meta.name || "attachment"} contentType={typeof m.meta.contentType === "string" ? m.meta.contentType : undefined} bookingId={bookingId} accountId={accountId} admin={admin} />}
                  {admin && m.meta?.kind === "attachment" && m.meta.attachmentId && <AttachmentAdminControls key={m.meta.attachmentId} token={token} id={m.meta.attachmentId}/>}
                  {creditOfferCard && bookingId && <div role="group" aria-label="Cancellation credit offer" data-testid="linked-credit-offer" tabIndex={-1} className="min-w-0 rounded-[24px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">
                    <RentalCreditOffer token={token} bookingId={bookingId} offerId={m.meta.offerId} onReply={focusComposer} />
                  </div>}
                  {reviewCard && <BookingReview key={bookingId} bookingId={bookingId} token={token} inline />}
                  {deliveryQuoteCard && <div role="group" aria-label="Delivery quote" data-testid="linked-delivery-quote" tabIndex={-1} className="min-w-0 rounded-[24px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">
                    <RentalDeliveryQuoteApproval token={token} quoteId={deliveryQuoteCard} bookingId={bookingId} onReply={focusComposer} onViewHandover={handoverDetails && handoverDetails.fulfilment === "delivery" ? openHandoverDetails : undefined} />
                  </div>}
                  {!admin && bookingId && (m.meta?.kind === "rental_item_swap" || m.meta?.type === "rental_item_swap") && m.meta.swapId && <RentalSwapApproval key={m.meta.swapId} token={token} bookingId={bookingId} swapId={m.meta.swapId} onReply={focusComposer}/>}
                  {dedicatedMessageCard && m.sender === "system" && (m.meta?.kind === "delivery_quote" || m.meta?.kind === "rental_item_swap" || m.meta?.type === "rental_item_swap") && <details data-testid="structured-message-details" className="mt-2 rounded-xl border border-white/[.1] bg-white/[.025] px-3 py-2.5 text-xs leading-relaxed text-white/65 backdrop-blur-xl"><summary className="min-h-9 cursor-pointer content-center font-medium text-white/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">More about this update</summary><div className="mt-2 border-t border-white/[.08] pt-2.5 leading-relaxed"><ChatMessageText text={m.text} /></div></details>}
                  {activeExchangeCard && <ActiveExchangeEstimate key={m.meta.exchangeId} token={token} bookingId={bookingId} exchangeId={m.meta.exchangeId} onReply={focusComposer} />}
                  {!additionQuoteId && !deliveryQuoteCard && m.meta?.kind === "paylink" && paymentUrl && (
                    <a
                      href={paymentUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="chat-paylink-button"
                      className="mt-3 inline-flex min-h-11 items-center justify-center rounded-xl border border-emerald-100/20 bg-emerald-100/[.08] px-4 py-2 text-xs font-semibold text-emerald-50"
                    >
                      {paymentLabel}
                    </a>
                  )}
                  {!additionQuoteId && !deliveryQuoteCard && m.meta?.kind === "paylink" && !paymentUrl && !m.meta?.deliveryPaymentCard && !m.meta?.additionPaymentCard && !m.meta?.additionPaymentClosed && (
                    <div className="mt-2 rounded-xl border border-amber-100/15 bg-amber-100/[.055] p-3">
                      <p role="status" className="text-xs leading-relaxed text-amber-100/85">Secure payment link unavailable.</p>
                      {!admin && <button type="button" onClick={focusComposer} className="mt-2 inline-flex min-h-11 items-center gap-2 rounded-xl border border-amber-100/20 bg-amber-100/[.07] px-3 py-2 text-left text-xs font-semibold text-amber-100 hover:bg-amber-100/[.13] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">
                        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0"><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.5-3.5a7.5 7.5 0 1 1 13.5-4Z"/><path d="M9 10.5h7m-7 3h4"/></svg>
                        Message the team
                      </button>}
                    </div>
                  )}
                  {mirroredEmailThreadId && <a href={ownerConversationUrl({ emailThreadId: mirroredEmailThreadId })} data-testid="admin-open-mirrored-email" className="mt-2 inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-lg border border-sky-200/20 bg-sky-200/[.055] px-3 text-xs font-medium text-sky-100 hover:bg-sky-200/10">
                    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="m4 8 8 5 8-5"/></svg>
                    Open email thread
                  </a>}
                  {workspacePresentation && !verificationCard && !gafferVerificationPath && !gafferUpdate && !extensionPaymentCard && (timestamp ? <time className={styles.bubbleTime} dateTime={timestamp.toISOString()}>{timestamp.toLocaleTimeString("en-GB", {hour:"2-digit",minute:"2-digit"})}</time> : <span className={styles.bubbleTime}>Time unavailable</span>)}
                </div>
                </div>
                </div>
              </div>
              {!admin && notificationDeviceStatus === "inactive" && visibleInvitationId === String(m._id) && notificationInvitation?.id === invitationId && notificationInvitation?.visible && (
                <ChatNotificationInvitation platform={notificationPlatform} onSetup={() => dismissNotificationInvitation(true)} onDismiss={() => dismissNotificationInvitation(false)} />
              )}
              </Fragment>
            );
          })}
          {!admin && token && messages.some(m => m.sender === "bot" && Array.isArray(m.meta?.catalogueItems)) && <GafferSelectionSummary token={token} bookingId={bookingId} />}
          </>
        )}
        {bookingSummary?.items?.length ? <section className={styles.rentalItemsCard} data-testid="rental-items-in-chat" aria-label="Items in this rental">
          <div className={styles.rentalItemsHeading}><strong>{renterWorkspace ? "Your kit" : bookingSummary.heading ?? "Items in this rental"}</strong><span>{`${bookingSummary.items.length} ${bookingSummary.items.length === 1 ? "listing" : "listings"}`}{renterWorkspace && bookingSummary.items.length > 1 && <svg className={styles.rentalItemsScrollCue} data-testid="rental-items-scroll-cue" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M2 10h16M6 6l-4 4 4 4m8-8 4 4-4 4" strokeLinecap="round" strokeLinejoin="round"/></svg>}</span></div>
          <div className={styles.rentalItemsGrid} data-count={bookingSummary.items.length}>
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
        {!admin && (attachmentFeedback || attachmentReceiptNotice) && <div data-testid="renter-chat-attachment-update" className="self-stretch">{attachmentUpdate}</div>}
        {tools && !admin && bookingId && requestPortalRoot && createPortal(<div ref={renterRequestOverlay} hidden={!renterRequestOpen} className={styles.renterRequestOverlay} data-testid="renter-request-overlay" onMouseDown={event => { if (event.target === event.currentTarget) window.dispatchEvent(new CustomEvent("dbc:close-renter-request", { cancelable: true, detail: { bookingId } })); }}>
          <div ref={requestDialogRef} role="dialog" aria-modal="true" aria-labelledby="renter-request-dialog-label renter-request-dialog-title" tabIndex={-1} className={styles.renterRequestDialog}>
            <header className={styles.renterRequestHeader}><span id="renter-request-dialog-label">Rental request</span><button ref={requestDialogCloseButton} type="button" aria-label="Close rental request" data-testid="renter-request-close" onClick={() => window.dispatchEvent(new CustomEvent("dbc:close-renter-request", { cancelable: true, detail: { bookingId } }))}>×</button></header>
            <div className={styles.renterRequestBody}>{tools}</div>
          </div>
        </div>, requestPortalRoot)}
      </div>
      </div>
      {adminRentalChatUnlinked ? <footer className={styles.composer}><p role="status" data-testid="admin-rental-chat-unlinked" className="text-xs text-white/65">Messaging will be available when the renter links a verified account.</p></footer> : <footer ref={composer} data-testid={!admin ? "renter-chat-composer" : undefined} className={styles.composer}>
        {!admin && unseenReply && <div className="mb-2 flex justify-center">
          <button type="button" data-testid="renter-chat-show-new-reply" className="inline-flex min-h-11 items-center gap-2 rounded-full border border-amber-100/25 bg-amber-100/[.08] px-4 text-xs font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100"
            onClick={() => {
              const target = Array.from(body.current?.querySelectorAll<HTMLElement>("[data-message-id]") ?? [])
                .find(node => node.dataset.messageId === unseenReply);
              target?.focus({ preventScroll: true });
              target?.scrollIntoView({ block: "start", behavior: "instant" });
              setUnseenReply(null);
            }}>View new message <span aria-hidden="true">↓</span></button>
        </div>}
        {admin && replyState && <p className={styles.replyStatus} data-waiting={replyState.awaitingTeam || replyState.awaitingReply} role="status">{replyState.awaitingTeam ? "Renter is waiting for the team" : replyState.awaitingReply ? "Renter is waiting for a reply" : "No unanswered renter message"}{(replyState.awaitingTeam || replyState.awaitingReply) && replyState.renterAt && <span>Since {new Date(replyState.renterAt).toLocaleString("en-GB", {timeZone:"Europe/London",day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"})} · London time</span>}</p>}
        {admin && <div className="mb-3 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={suggest} disabled={drafting} title="Generate suggestions to review; nothing is sent" className="flex min-h-11 items-center gap-2 rounded-full border border-emerald-300/20 bg-emerald-300/10 px-3 py-1.5 text-xs text-emerald-200 disabled:opacity-50"><GafferIcon className="h-4 w-4" />{drafting ? "Preparing suggestions…" : suggestionFailed ? "Retry reply suggestions" : "Get reply suggestions"}</button>
            {thread && "quickReplies" in thread && thread.quickReplies?.map((reply) => <button key={reply.label} type="button" onClick={() => useReply(reply.text)} title="Add this reply to your draft; nothing is sent" className="rounded-full border border-white/10 px-3 py-1.5 text-xs text-white/60">{reply.label}</button>)}
          </div>
          {suggestionFailed && <p role="alert" className="text-xs leading-5 text-amber-100">Couldn’t get suggestions.{text.trim() ? " Your draft is still here." : ""}</p>}
          {text.trim() && (drafts?.drafts.length || (thread && "quickReplies" in thread && thread.quickReplies?.length)) ? <p className="text-[11px] text-white/60">Suggestions are added to your draft. Nothing is sent until you press Send.</p> : null}
          {drafts && drafts.messageId === (thread?.page[0]?._id ?? null) && <div className="flex snap-x gap-2 overflow-x-auto pb-1 sm:grid sm:grid-cols-3 sm:overflow-visible" aria-label="Suggested replies">
            {drafts.drafts.map((draft, index) => <button key={index} type="button" onClick={() => useReply(draft.text)} title="Add this suggestion to your draft; nothing is sent" className="w-[85%] shrink-0 snap-start rounded-xl border border-emerald-300/15 bg-emerald-300/[0.04] p-3 text-left sm:w-auto">
              <span className="text-xs font-medium text-emerald-200">{draft.label}</span><p className="mt-1 line-clamp-4 text-xs leading-relaxed text-white/60">{draft.text}</p><span className="mt-2 block text-[10px] text-white/40">Add to draft · review before sending</span>
            </button>)}
          </div>}
        </div>}
        {directAdminRentalChat && ownerRenterActionsFailed && <div role="status" className="flex flex-wrap items-center justify-between gap-x-3 rounded-xl border border-amber-100/20 bg-amber-100/[.045] px-3 text-xs text-amber-50/90">
          <span>Couldn’t load request cards.</span>
          <button type="button" className="min-h-11 font-medium underline underline-offset-2" onClick={() => setActionRefreshKey(Date.now())}>Retry request cards</button>
        </div>}
        {directAdminRentalChat && availableOwnerChoices.length > 0 && <details data-testid="admin-renter-action-composer" className="rounded-xl border border-amber-100/15 bg-white/[.025] px-3 py-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,.04)]">
          <summary className="min-h-10 cursor-pointer list-none text-xs font-medium text-amber-100/85 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Send request card</summary>
          <div className="grid gap-2 pt-2 sm:grid-cols-[minmax(0,1fr)_auto]">
            <label className="sr-only" htmlFor={`renter-action-choice-${bookingId}`}>Request type</label>
            <select id={`renter-action-choice-${bookingId}`} data-testid="admin-renter-action-choice" value={availableOwnerChoices.some(option => option.value === adminActionChoice) ? adminActionChoice : ""} onChange={event => { if (separateSend?.requestCardChoice) setSeparateSend(null); setAdminActionChoice(event.target.value); }} disabled={busy || emailReplyPaused || !availableOwnerChoices.length} className="min-h-11 min-w-0 rounded-xl border border-white/10 bg-[#18191a] px-3 text-xs text-white/85 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:opacity-50">
              <option value="">Choose a request</option>
              {availableOwnerChoices.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
            <button type="button" data-testid="admin-renter-action-send" onClick={() => void sendRenterActionCard()} disabled={!availableOwnerChoices.some(option => option.value === adminActionChoice) || busy || emailReplyPaused || crossPending || directAttempt === undefined} className="min-h-11 rounded-xl bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 text-xs font-semibold text-[#21170e] shadow-[inset_0_1px_rgba(255,255,255,.3)] transition hover:brightness-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:opacity-40">{busy ? "Sending…" : "Send card"}</button>
          </div>
          <p className="mt-2 text-[10px] leading-4 text-white/45">The renter sends a request for your team to review.</p>
        </details>}
        {directAdminRentalChat && adminActionReceipt?.scope === scopeKey && <p role="status" data-testid="admin-request-card-receipt" className="rounded-xl border border-emerald-200/20 bg-emerald-200/[.05] px-3 py-2 text-xs text-emerald-100">Request card sent · {adminActionReceipt.title}</p>}
        {error && (
          <div role="alert" data-testid="renter-chat-error" className="mb-3 grid gap-2 rounded-xl border border-rose-200/15 bg-rose-200/[0.045] px-3 py-2.5 text-xs text-rose-100/90">
            <span>{error}</span>
            {!admin && <div className="flex flex-wrap gap-2"><a href="/contact" className="inline-flex min-h-11 items-center justify-center rounded-full border border-white/15 bg-white/[0.04] px-3 text-[11px] font-medium text-white/80 transition hover:bg-white/[0.08]">Contact form</a><EmailLink label="Email support" subject="DB Cinema support request" className="inline-flex min-h-11 items-center justify-center rounded-full border border-white/15 bg-white/[0.04] px-3 text-[11px] font-medium text-white/80 transition hover:bg-white/[0.08]" /></div>}
          </div>
        )}
        {repeatEmailPending && <div ref={crossChannelConfirmation} role="group" aria-label="Repeat email confirmation" className="mb-3 rounded-xl border border-amber-200/20 bg-amber-100/[.05] p-3 text-xs text-amber-100">
          <p>The earlier reply was accepted. Delivery is not confirmed.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" disabled={busy || emailReplyPaused} onClick={() => void submit(true)} className="min-h-11 rounded-lg border border-amber-200/30 px-3 disabled:opacity-50">Send this email again</button>
            <button type="button" data-keep-chat-draft disabled={busy} onClick={() => { setRepeatEmail(null); composerInput.current?.focus(); }} className="min-h-11 px-3 text-white/70">Keep draft</button>
          </div>
        </div>}
        {crossPending && separateSend && <div ref={crossChannelConfirmation} role="alert" data-testid="chat-cross-channel-confirmation" className="mb-3 rounded-xl border border-amber-200/20 bg-amber-100/[.05] p-3 text-xs text-amber-100">
          <p>{separateSend.requestCardChoice ? "An earlier email may still reach the renter. You can send this request card separately in chat." : separateSend.channel === "chat" ? "The earlier chat message may have reached the renter. Sending this email could reach them separately." : "An email is still being checked. It may still reach the renter, and this separate chat message may also reach them."}</p>
          {separateSend.rentalEmail && <p className="mt-1 text-white/75 [overflow-wrap:anywhere]">To {separateSend.rentalEmail}</p>}
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" disabled={busy || emailReplyPaused || (separateSend.rentalEmail !== undefined && staleRentalEmailTarget) || (!!separateSend.requestCardChoice && !availableOwnerChoices.some(option => option.value === separateSend.requestCardChoice))} onClick={() => void (separateSend.requestCardChoice ? sendRenterActionCard(separateSend.id) : separateSend.rentalEmail ? submitRentalEmail(separateSend.id) : submit(separateSend.forceRepeat, separateSend.id))} className="min-h-11 rounded-lg border border-amber-200/30 px-3 disabled:opacity-50">{separateSend.requestCardChoice ? "Send separate request card" : separateSend.channel === "chat" ? "Send separate email" : "Send separate chat message"}</button>
            <button type="button" data-keep-chat-draft disabled={busy} onClick={() => { setSeparateSend(null); composerInput.current?.focus(); }} className="min-h-11 px-3 text-white/70">{separateSend.requestCardChoice ? "Keep card unsent" : "Keep draft without sending"}</button>
          </div>
        </div>}
        {directAttemptFailed && <div role="status" data-testid="chat-send-read-error" className="mb-3 rounded-xl border border-amber-200/20 bg-amber-100/[.05] p-3 text-xs text-amber-100">
          <p>We couldn’t check your last message. Your draft is still here.</p>
          <button ref={sendReadRetryButton} type="button" onClick={event => { rememberSendRecoveryFocus(event.currentTarget); setSendReadAttempt(attempt => attempt + 1); }} className="mt-2 min-h-11 rounded-lg border border-amber-200/30 px-3">Retry message check</button>
        </div>}
        {directAttempt && (directAttempt.state === "pending" || locallyConfirmedSend.current !== directAttempt.requestId) && <div role="status" data-testid="chat-pending-send-status" className="mb-3 rounded-xl border border-amber-200/20 bg-amber-100/[.05] p-3 text-xs text-amber-100">
          <p>{directAttempt.state === "pending"
            ? earlierRequestCard ? "An earlier request card needs checking before you send something else." : "An earlier message needs checking before a different message can be sent."
            : earlierRequestCard ? "The earlier request card was sent. You can find it in the rental chat." : "The earlier message was sent. Check the conversation before sending the same text again."}</p>
          <button ref={pendingSendButton} type="button" aria-disabled={busy} onClick={event => {
            if (busy) return;
            rememberSendRecoveryFocus(event.currentTarget);
            void (directAttempt.state === "pending" ? checkPendingDirectSend() : clearConfirmedDirectSend());
          }} className="mt-2 min-h-11 rounded-lg border border-amber-200/30 px-3 aria-disabled:opacity-50">{directAttempt.state === "pending" ? earlierRequestCard ? "Check earlier request card" : "Check earlier message" : "Continue messaging"}</button>
        </div>}
        {sendRecoveryNotice?.scope === scope.current && <p role="status" data-testid="chat-send-recovery-notice" className="mb-3 rounded-xl border border-white/10 bg-white/[.04] px-3 py-2.5 text-xs text-white/80">{sendRecoveryNotice.text}</p>}
        {attachmentsAvailabilityChecked && !attachmentsAvailable && (
          <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 rounded-xl border border-white/10 bg-white/[.035] px-3 py-2 text-xs text-white/70">
            <p role="status" data-testid="chat-attachments-unavailable">File sharing is temporarily unavailable.</p>
            <button ref={attachmentHealthButton} type="button" data-testid="chat-attachment-check-again" aria-disabled={checkingAttachmentAvailability}
              onClick={() => refreshAttachmentAvailability.current?.()}
              className="min-h-11 rounded-xl border border-white/15 px-3 text-white/85 aria-disabled:opacity-50">
              {checkingAttachmentAvailability ? "Checking…" : "Check again"}
            </button>
          </div>
        )}
        {attachmentSelectionError && <div role="alert" className="mb-2 flex flex-wrap items-center justify-between gap-x-3 rounded-xl border border-rose-200/20 bg-rose-200/[.05] px-3 py-2 text-xs text-rose-100/90">
          <span>{attachmentSelectionError}</span>
          {attachmentsAvailable && <button type="button" disabled={attachmentBusy} onClick={() => attachmentInput.current?.click()} className="min-h-11 rounded-xl border border-white/15 px-3 text-white/85 disabled:opacity-50">Choose another file</button>}
        </div>}
        {admin && attachmentUpdate}
        {emailReplyContext && !emailReplyPaused && <p data-testid="email-chat-reply-routing" role="status" className="mb-2 text-[11px] text-sky-200/80">Email thread · your reply will be emailed and saved here.</p>}
        {admin && emailReplyContext && emailReplyStatusLoading && <p role="status" className="mb-2 rounded-xl border border-sky-200/20 bg-sky-200/[0.06] px-3 py-2 text-xs text-sky-100/80">Checking the last email delivery…</p>}
        {emailReplyUnavailable && <div role="status" data-testid="email-chat-reply-unavailable" className="mb-2 rounded-xl border border-amber-200/25 bg-amber-200/[0.08] px-3 py-2 text-xs leading-5 text-amber-50">
          <p>{emailThreadReadFailed ? "Couldn’t check this email thread. Your draft stays here." : emailThreadStatus?.authorized && emailThreadStatus.thread ? "Email replies are paused. Check Business email settings to restore sending." : "This email thread is unavailable. You can keep editing your draft here."}</p>
          {emailThreadReadFailed && <button type="button" className="min-h-11 font-medium underline underline-offset-2" data-testid="retry-linked-email-status" onClick={() => setLinkedEmailReadAttempt(attempt => attempt + 1)}>Retry email status</button>}
        </div>}
        {admin && emailReplyContext && emailReplyDeliveryStatus && <div role={emailReplyDeliveryStatus === "uncertain" ? "alert" : "status"} data-testid="email-delivery-unclear" className="mb-2 grid min-w-0 gap-2 rounded-xl border border-amber-200/25 bg-amber-200/[.08] px-3 py-2 text-xs leading-5 text-amber-50">
          <p>{emailReplyDeliveryStatus === "uncertain" ? "Delivery is unclear. The earlier reply may have reached the renter." : "An email reply is still being sent."}</p>
          <a href={ownerConversationUrl({ emailThreadId: emailReplyContext.threadId })} className="inline-flex min-h-11 items-center justify-self-start rounded-lg border border-amber-100/20 bg-white/[.035] px-3 font-medium hover:bg-white/[.08]">Open email thread</a>
        </div>}
        {switchBlocked && <p role="status" data-testid="chat-switch-blocked" className="mb-2 rounded-xl border border-amber-200/25 bg-amber-100/[.06] px-3 py-2 text-xs leading-5 text-amber-100">{busy && !attachmentBusy && !attachmentRetry && !cleanCandidate && !phoneCandidate ? "Wait for your message to finish sending before switching conversations." : "Finish or cancel your upload before switching conversations."}</p>}
        {cleanCandidate && <div className={styles.cleanOption} data-testid="clean-copy-option"><div className={styles.cleanOptionHeader}><span className={styles.cleanOptionIcon} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M12 3 4.5 6v5.5c0 4.4 2.8 7.7 7.5 9.5 4.7-1.8 7.5-5.1 7.5-9.5V6L12 3Z"/><path d="m8.8 12 2.1 2.1 4.4-4.4"/><path d="M18.2 2.7v3m-1.5-1.5h3"/></svg></span><strong>Try a clean copy</strong><button type="button" aria-label="Dismiss cleaned image option" onClick={() => { setCleanCandidate(null); focusAttachmentPicker(); }}>×</button></div><p>Removes metadata and may resize the image or shift colours. Your original stays unchanged.</p><button data-testid="clean-copy-send" type="button" disabled={attachmentBusy || !attachmentsAvailable} onClick={() => void uploadAttachment(cleanCandidate, true)} className={styles.cleanOptionAction}>Send clean PNG</button></div>}
        {phoneCandidate?.scope === scopeKey && <div className={styles.cleanOption} data-testid="phone-photo-option"><div className={styles.cleanOptionHeader}><strong>Prepare phone photo</strong><button type="button" aria-label="Cancel phone photo" onClick={() => { setPhoneCandidate(null); focusAttachmentPicker(); }}>×</button></div><p>We’ll remove metadata and may resize or compress the photo, which can change its quality. Your original stays unchanged.</p><button data-testid="phone-photo-send" type="button" disabled={attachmentBusy || !attachmentsAvailable} onClick={() => { const file = phoneCandidate.file; setPhoneCandidate(null); void uploadAttachment(file); }} className={styles.cleanOptionAction}>Prepare and send</button></div>}
        {emojiLimitDraft === text && <p role="status" className="mb-2 text-xs text-amber-100/80">This message is full. Shorten it to add an emoji.</p>}
        {uninsertedGafferRequest && uninsertedGafferRequest.key === gafferAddonDraftStorageKey && <div className="mb-2 flex flex-wrap items-center gap-x-3 rounded-xl border border-amber-200/20 bg-amber-100/[.05] px-3 py-2 text-xs text-amber-100" data-testid="gaffer-request-waiting">
          <p role="status">Equipment request ready to insert. If your draft is full, shorten it first.</p>
          <button type="button" className="min-h-11 underline underline-offset-2 disabled:opacity-50" disabled={(text.trim() ? text.length + 2 : 0) + uninsertedGafferRequest.text.length > 2000} onClick={() => {
            if (Date.now() > uninsertedGafferRequest.expiresAt) {
              setError("This equipment request expired. Ask Gaffer for a fresh one.");
            } else useReply(uninsertedGafferRequest.text);
            try { window.sessionStorage.removeItem(uninsertedGafferRequest.key); } catch {}
            setUninsertedGafferRequest(null);
          }}>Insert equipment request</button>
        </div>}
        {admin && accountId && <RenterChatPresencePill token={token} accountId={accountId} bookingId={bookingId ?? undefined} />}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
          className={styles.composeForm}
        >
          {attachmentsAvailable && <>
            <input ref={attachmentInput} type="file" accept={pdfAttachmentsAvailable ? CHAT_ATTACHMENT_PDF_ACCEPT : CHAT_ATTACHMENT_ACCEPT} aria-label={pdfAttachmentsAvailable ? "Choose a supported chat image, TXT or PDF file" : "Choose a supported chat image or TXT file"} aria-hidden="true" tabIndex={-1} className="sr-only" onChange={event => { const file = event.target.files?.[0]; event.currentTarget.value = ""; if (!file) return; setError(null); setAttachmentSelectionError(null); setPhoneCandidate(null); if (isConvertiblePhoneImage(file.type, file.name) && file.size > 0 && file.size <= CHAT_PHONE_IMAGE_SOURCE_LIMIT) { setPhoneCandidate({file, scope: scopeKey}); } else void uploadAttachment(file); }} />
            <button ref={attachmentButton} data-testid="chat-attachment-button" type="button" disabled={attachmentBusy} onClick={() => attachmentInput.current?.click()} aria-label={attachmentHelp} title={attachmentHelp} className={`rounded-2xl border border-white/15 px-3 text-sm text-white/70 disabled:opacity-40 ${styles.attachButton}`}>{attachmentBusy ? "…" : <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="m8 12.5 6.8-6.8a3.5 3.5 0 0 1 5 5l-8.3 8.3a5 5 0 0 1-7-7l8-8"/><path d="m7.5 15 8-8"/></svg>}</button>
          </>}
          <textarea
            ref={composerInput}
            aria-label="Message"
            value={text}
            maxLength={2000}
            rows={1}
            onChange={(e) => {
              const nextDraft = e.target.value;
              const hasEdited = draftText.current.trim() !== nextDraft.trim();
              setSeparateSend(null);
              setEmojiLimitDraft(null);
              setRentalEmailNotice(current => current?.state === "sent" || (hasEdited && current?.state === "retryable") ? null : current);
              draftText.current = nextDraft;
              setText(nextDraft);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229 && !window.matchMedia("(hover: none) and (pointer: coarse)").matches) {
                e.preventDefault();
                void submit();
              }
            }}
            placeholder="Message…"
            className="min-h-11 flex-1 resize-none rounded-2xl bg-white/[0.04] px-4 py-3 text-sm text-white outline-none focus:ring-1 focus:ring-accent-400/50"
          />
          {workspacePresentation && <div
            ref={emojiControl}
            className={styles.emojiControl}
            onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setEmojiOpen(false); }}
            onKeyDown={event => {
              if (!emojiOpen || event.key !== "Escape") return;
              event.preventDefault();
              setEmojiOpen(false);
              composerInput.current?.focus({ preventScroll: true });
            }}
          >
            <button type="button" className={styles.emojiToggle} aria-label="Add an emoji" aria-expanded={emojiOpen} onClick={() => setEmojiOpen(open => !open)}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 14c.7 1.6 2 2.4 4 2.4s3.3-.8 4-2.4M8.5 9h.01M15.5 9h.01" strokeLinecap="round" strokeWidth="2"/></svg></button>
            {emojiOpen && <div className={styles.emojiPicker} role="group" aria-label="Choose an emoji">{["😊", "👍", "🎬", "❤️", "🙏", "📸"].map(emoji => <button type="button" key={emoji} aria-label={`Insert ${emoji}`} onClick={() => { const input = composerInput.current; const previous = draftText.current; const start = input?.selectionStart ?? previous.length; const end = input?.selectionEnd ?? start; const fits = previous.length - (end - start) + emoji.length <= 2000; if (fits) { const next = previous.slice(0, start) + emoji + previous.slice(end); draftText.current = next; setText(next); setSeparateSend(null); } setEmojiLimitDraft(fits ? null : previous); setEmojiOpen(false); requestAnimationFrame(() => { input?.focus(); input?.setSelectionRange(fits ? start + emoji.length : start, fits ? start + emoji.length : end); }); }}>{emoji}</button>)}</div>}
          </div>}
          <button
            disabled={busy || !text.trim() || emailReplyPaused || crossPending || repeatEmailPending || directAttempt === undefined}
            data-testid={directAdminRentalChat ? "admin-rental-send-chat" : undefined}
            aria-label={admin && emailReplyContext ? "Send email reply" : directAdminRentalChat ? "Send message in chat" : "Send message"}
            title={directAdminRentalChat ? "Send this message in the rental chat" : undefined}
            className={`rounded-2xl bg-accent-500 px-4 py-3 text-sm font-medium text-white disabled:opacity-40 ${styles.sendButton}`}
          >
            {busy ? "…" : workspacePresentation ? <><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M21 3 3 10l7 3 3 8 8-18ZM10 13l11-10"/></svg>{directAdminRentalChat && <span className="text-[10px] font-semibold">Chat</span>}</> : directAdminRentalChat ? "Send in chat" : "Send"}
          </button>
        </form>
        {directAdminEmailChat && text.trim() && rentalEmailTargetFailed && <div className="mt-2 flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-100/20 bg-amber-100/[.045] px-3 text-xs text-amber-50/90" role="status">
          <span>Couldn’t load the registered email address.</span>
          <button type="button" className="min-h-11 font-medium underline underline-offset-2" data-testid="admin-rental-retry-email-target" onClick={retryRentalEmailTarget}>Retry email address</button>
        </div>}
        {directAdminEmailChat && rentalEmailTarget && text.trim() && <div className="mt-2 flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2" data-testid="admin-rental-email-option">
          <div className="min-w-0">
            <p className="text-[10px] leading-4 text-white/65"><span className="block text-white/40">Registered email</span><span className="break-all text-[11px] text-white/75">{rentalEmailTarget.email}</span></p>
            <p className="mt-0.5 text-[10px] leading-4 text-white/50">Includes a button back to this {bookingId ? "rental" : "support"} chat.</p>
          </div>
          <button type="button" data-testid="admin-rental-send-email" aria-label={rentalEmailNotice?.scope === scopeKey && rentalEmailNotice.state === "retryable" ? "Retry this message by email" : `Send this message as an email with a link to the ${bookingId ? "rental" : "support"} chat`} onClick={() => void submitRentalEmail()} disabled={staleRentalEmailTarget || busy || crossPending || directAttempt === undefined} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-sky-200/20 bg-sky-200/[.055] px-3 text-xs font-medium text-sky-100 transition hover:bg-sky-200/[.12] disabled:opacity-40">
            <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="m4 8 8 5 8-5"/></svg>
            {rentalEmailNotice?.scope === scopeKey && rentalEmailNotice.state === "retryable" ? "Retry email" : "Send by email"}
          </button>
        </div>}
        {admin && rentalEmailNotice?.scope === scopeKey && !(emailReplyDeliveryStatus && rentalEmailNotice.emailThreadId === emailReplyContext?.threadId && (rentalEmailNotice.state === "uncertain" || rentalEmailNotice.state === "busy")) && <div role={deliveryFailureLabel || ["uncertain", "retryable", "recipient_changed"].includes(rentalEmailNotice.state) ? "alert" : "status"} data-testid="admin-rental-email-status" className={`mt-2 grid min-w-0 gap-2 rounded-xl border px-3 py-2.5 text-xs leading-5 ${emailDeliveryStatus === "delivered" ? "border-emerald-100/20 bg-emerald-200/[.05] text-emerald-50/85" : deliveryFailureLabel ? "border-rose-100/20 bg-rose-100/[.05] text-rose-50/90" : "border-amber-100/20 bg-amber-100/[.05] text-amber-50/90"}`}>
          <span>{rentalEmailReceiptSent
            ? emailReceiptCopy(emailDeliveryStatus, !!text.trim(), rentalEmailNotice.matchedPriorAttempt === true)
            : rentalEmailNotice.state === "busy" ? "An earlier email is still being checked. Review its email thread before sending another." : rentalEmailNotice.state === "duplicate" ? "The provider already accepted a matching email. Check delivery before sending another copy." : rentalEmailNotice.state === "retryable" ? "The email provider rejected the message. Your draft is ready to retry." : rentalEmailNotice.state === "unavailable" ? "Email is unavailable right now. Your draft is still here. Send it in chat or try email again later." : rentalEmailNotice.state === "recipient_changed" ? "The verified email changed. No email was sent. Check the current address before sending your draft." : "Delivery is unclear. The earlier email may have reached the renter. Check its email thread before retrying."}</span>
          {rentalEmailNotice.state === "recipient_changed" && (staleRentalEmailTarget || !rentalEmailTarget) && !rentalEmailTargetFailed && <button type="button" className="min-h-11 justify-self-start rounded-lg border border-amber-100/20 px-3 text-[11px] font-medium text-amber-50 hover:bg-white/[.08]" data-testid="admin-rental-refresh-changed-address" onClick={retryRentalEmailTarget} disabled={rentalEmailTarget === undefined}>Refresh email address</button>}
          {directReceiptFailed && <button type="button" className="min-h-11 justify-self-start rounded-lg border border-amber-100/20 px-3 text-[11px] font-medium hover:bg-white/[.08]" data-testid="admin-rental-retry-email-receipt" onClick={() => setDirectReceiptReadAttempt(attempt => attempt + 1)}>Retry delivery status</button>}
          {observedEmailThreadId ? <a href={ownerConversationUrl({ emailThreadId: observedEmailThreadId })} data-testid="admin-rental-open-email-thread" className={`inline-flex min-h-11 items-center justify-self-start rounded-lg border bg-white/[.035] px-3 text-[11px] font-medium hover:bg-white/[.08] ${rentalEmailNotice.state === "sent" ? "border-emerald-100/20 text-emerald-50" : "border-amber-100/20 text-amber-50"}`}>Open email thread</a>
            : rentalEmailNotice.state !== "recipient_changed" && rentalEmailNotice.state !== "unavailable" && bookingId && onOpenRentalEmailThread && <button type="button" data-testid="admin-rental-open-email-thread" onClick={() => onOpenRentalEmailThread(rentalEmailNotice.email, bookingId)} className={`min-h-11 justify-self-start rounded-lg border bg-white/[.035] px-3 text-[11px] font-medium transition hover:bg-white/[.08] ${rentalEmailNotice.state === "sent" ? "border-emerald-100/20 text-emerald-50" : "border-amber-100/20 text-amber-50"}`}>Open email thread</button>}
        </div>}
      </footer>}
      </div>
      {tools && admin && <>
        <div className={styles.toolsDrawerBackdrop} data-open={toolsDrawerOpen} aria-hidden="true" onClick={() => setToolsDrawerOpen(false)} />
        <aside
          id={toolsDrawerId}
          ref={toolsDrawerRef}
          aria-label="Rental management controls"
          aria-labelledby={toolsDrawerHeadingId}
          aria-hidden={compactToolsViewport && !toolsDrawerOpen ? true : undefined}
          aria-modal={compactToolsViewport && toolsDrawerOpen ? true : undefined}
          role={compactToolsViewport && toolsDrawerOpen ? "dialog" : undefined}
          data-drawer-open={toolsDrawerOpen}
          className={`management-conversation-tools ${styles.tools}`}
        >
          <div className={styles.toolsHeading}>
            <div><p className={styles.eyebrow}>Operations</p><h4 id={toolsDrawerHeadingId}>Booking details</h4></div>
            <button ref={toolsDrawerCloseButtonRef} type="button" className={styles.toolsDrawerClose} aria-label="Close booking details and controls" onClick={() => setToolsDrawerOpen(false)}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg><span>Close</span>
            </button>
          </div>
          <div className={styles.toolsBody}>
            {tools}
            {bookingId && <>
              <details className={styles.operationDetails}><summary>Verification progress</summary><RentalVerificationSummary bookingId={bookingId} token={token} admin /></details>
              {showSeparateAdminPriceTools && <details data-testid="rental-price-adjustment-tools" className={styles.operationDetails}><summary>Rental price</summary><RentalPricePanel token={token} bookingId={bookingId} admin /></details>}
              <details className={styles.operationDetails}><summary>Extension requests</summary><RentalExtensionPanel token={token} bookingId={bookingId} admin /></details>
            </>}
          </div>
        </aside>
      </>}
    </section>
  );
}
