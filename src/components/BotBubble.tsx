"use client";
import { useLiveRecommendations } from "@/components/useLiveRecommendations";
import { SmartImage } from "@/components/SmartImage";
import { useLondonRentalDay } from "./cart/useLondonRentalDay";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, useRef, useEffect } from "react";
import { useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import { liveWindow, stockLines, liveChatChoices } from "@/lib/liveRecommendations";
import {
  IconSliders,
  IconX,
  IconSend,
  IconTrash,
  IconCheck,
  IconArrowRight,
} from "@/components/icons";
import { useAccount } from "@/components/account/AccountProvider";
import { ChatCardShortcuts, DetailsUploadCard, SignupChatCard } from "@/components/chat/ChatCards";
import { useChatPresence } from "@/components/chat/useChatPresence";
import { persistGuestHandoff } from "@/components/account/GuestChatHandoff";
import { suggestedChatCard } from "../../shared/unifiedConversation";
import { useCart } from "@/components/cart/CartProvider";
import { createClientRequestId } from "@/lib/clientRequestId";
import { useChatVisualViewport } from "@/lib/useChatVisualViewport";
import { BotAvatar, BotAvatarBadge } from "@/components/chat/BotAvatar";
import { ChatBubble, TypingIndicator, Chips } from "@/components/chat/ChatKit";
import { GlowSlider } from "@/components/GlowSlider";
import { GafferCall } from "@/components/GafferCall";
import { useGafferSession } from "@/components/gaffer/GafferSession";
import { HumanHandoffOffer, WidgetTeamSupport } from "@/components/rentals/HumanHandoffOffer";
import { GafferExtensionOfferCard } from "@/components/rentals/GafferExtensionOfferCard";
import { GafferDeliveryQuoteCard } from "@/components/rentals/GafferDeliveryQuoteCard";
import { RentalChatReminderCard } from "@/components/rentals/RentalChatReminderCard";
import { GafferCatalogueCards } from "./rentals/GafferCatalogueCards";
import { EquipmentAdditionEnquiryCard, RentalChangeMessageCard, RentalChangeRequestCard, rentalChangeMessageDecision, rentalChangeMessageOutcome, rentalChangeUpdateKey, rentalChangeRequestSummary } from "./rentals/RentalChangeMessageCard";
import { BookingConfirmationMessageCard, ReturnCareGuidanceCard } from "./rentals/AutomatedRentalMessageCard";
import { BookingReview } from "./account/BookingReview";
import { equipmentAdditionId } from "../../shared/rentalAdditionChatMessage";
import { RentalAdditionApproval } from "./rentals/RentalAdditionApproval";
import { RentalSwapApproval } from "./rentals/RentalSwapApproval";
import { CancellationSettlementText } from "./rentals/CancellationSettlementText";
import { RentalPricePanel } from "./rentals/RentalPricePanel";
import { ActiveExchangeEstimate } from "./rentals/ActiveExchangeEstimate";
import { RentalDeliveryQuoteApproval } from "./rentals/RentalDeliveryQuoteApproval";
import { RentalDeliveryOutcomeCard } from "./rentals/RentalDeliveryOutcomeCard";
import { CheckoutKitMessageCard } from "./rentals/CheckoutKitMessageCard";
import { RentalReturnStatementCard, type SecurityRefundReceipt } from "./rentals/RentalReturnStatementCard";
import { RentalChangeReceiptCard, type RentalExtensionConfirmation, type RentalAdditionConfirmation } from "./rentals/RentalChangeReceiptCard";
import { RentalDateUpdateCard, type RentalDateUpdate } from "./rentals/RentalDateUpdateCard";
import { RentalSwapConfirmationCard, type RentalSwapConfirmation } from "./rentals/RentalSwapConfirmationCard";
import { ChatAttachmentPreview } from "./rentals/ChatAttachmentPreview";
import { AuthenticatedBookingDownload } from "@/components/account/AuthenticatedBookingDownload";
import { RentalVerificationHistoryCard, RentalVerificationMessageCard } from "./rentals/RentalVerificationMessageCard";
import type { ComponentProps } from "react";
import { RentalCreditOffer } from "./rentals/RentalCreditOffer";
import { GafferSelectionSummary } from "./rentals/GafferSelectionControls";
import { chatNotificationOfferKey, chatNotificationSetupUrl, dismissChatNotificationOffer, isChatNotificationOfferDismissed, isChatNotificationOfferReady } from "@/lib/chatNotificationOffer";
import { getAppleNotificationDevice } from "@/lib/renterNotificationStatus";
import { listingImageSources } from "../../shared/listingImages";
import { cartReplacementSnapshot } from "../../shared/cartReplacementSet";
import { buildGafferAddonRequestDraft, gafferAddonRequestDraftKey } from "../../shared/gafferAddonRequestDraft";
import { reconcileGafferPendingMessage } from "@/lib/gafferPendingMessage";
import { readGafferWidgetDraft, writeGafferWidgetDraft } from "@/lib/gafferWidgetDraft";
import { withActionDeadline } from "@/lib/withActionDeadline";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import { useConservativeServerClock } from "@/lib/useConservativeServerClock";
import { approvedCheckoutCartPath } from "@/lib/chatLinks";
import { formatGbp } from "../lib/pricing";
import { roundGbp } from "../../shared/rentalPricing";
import { rentalDateLabel } from "../../shared/rentalDateLabel";
import { rentalDate } from "@/lib/rentalPresentation";
import { availableRenterRequestActions, isRenterVerificationChatAction, normalizeRenterChatAction, renterRequestActionAvailable, RENTER_CHAT_ACTIONS } from "../../shared/renterChatAction";

type Card = any;
const messageDayFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" });
const messageTimeFormat = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Europe/London" });
function widgetMessageDate(at?: number) {
  const date = typeof at === "number" && at > 0 ? new Date(at) : null;
  return date && Number.isFinite(date.getTime()) ? date : null;
}

type Msg = {
  role: "user" | "assistant";
  content: string;
  cards?: Card[];
  suggestions?: string[];
  id?: string;
  sender?: string;
  pending?: boolean;
  pendingRequestId?: string;
  guestReplyComplete?: boolean;
  reminderNeedsChecking?: boolean;
  confirmationSuperseded?: boolean;
  verificationSuperseded?: boolean;
  verificationContext?: {
    windowClosed: boolean;
    bookingConfirmationPending: boolean;
    checks?: ComponentProps<typeof RentalVerificationMessageCard>["checks"];
  };
  returnStatementReady?: boolean;
  securityRefund?: SecurityRefundReceipt;
  rentalDateUpdate?: RentalDateUpdate;
  rentalExtensionConfirmation?: RentalExtensionConfirmation;
  rentalAdditionConfirmation?: RentalAdditionConfirmation;
  rentalSwapConfirmation?: RentalSwapConfirmation;
  sentAt?: number;
  meta?: { offerHuman?: boolean; extensionOffer?: any; renterAction?: unknown; catalogueItems?: any[]; kind?: string; type?: string; gear?: unknown; gearCount?: unknown; quoteId?: unknown; deliveryPaymentActionQuoteId?: unknown; deliveryOutcome?: unknown; additionId?: unknown; additionPaymentActionId?: unknown; swapId?: unknown; exchangeId?: unknown; priceAdjustmentId?: unknown; offerId?: unknown; requestId?: unknown; requestMessageId?: unknown; changeRequestId?: unknown; fingerprint?: unknown; bookingId?: unknown; status?: unknown; pickupIssue?: unknown; failureNote?: unknown; stage?: unknown; invoiceAvailable?: unknown; items?: unknown; itemCount?: unknown; path?: unknown; total?: unknown; expiresAt?: unknown; attachmentId?: unknown; name?: unknown; contentType?: unknown; reminderKind?: "pickup" | "return" | "halfway"; reminderHandover?: unknown; reminderDueAt?: number; reminderLines?: string[] };
  deliveryQuote?: any;
};
function isWidgetVerificationStatus(value: unknown): value is ComponentProps<typeof RentalVerificationMessageCard>["status"] {
  return value === "processing" || value === "verified" || value === "manual_review" || value === "requires_input" || value === "rejected";
}
const GREETING =
  "Hi! I'm Gaffer, the Db Cinema kit assistant. Tell me what you're shooting and your dates and I'll build your kit — or ask me anything about gear, prices and availability.";

function rentalSwapProposalId(message: Msg) {
  const meta = message.meta;
  return message.sender === "system" && (meta?.kind === "rental_item_swap" || meta?.type === "rental_item_swap") &&
    typeof meta.swapId === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(meta.swapId) ? meta.swapId : null;
}
function rentalExtensionPaymentId(message: Msg) {
  const meta = message.meta;
  return message.sender === "system" && meta?.kind === "extension_payment" && Array.isArray(meta.items) && meta.items.length > 0 &&
    typeof meta.requestId === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(meta.requestId) ? meta.requestId : null;
}
function rentalPriceProposalId(message: Msg) {
  const meta = message.meta;
  return message.sender === "system" && meta?.type === "rental_price_proposal" &&
    typeof meta.priceAdjustmentId === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(meta.priceAdjustmentId)
    ? meta.priceAdjustmentId : null;
}
function activeExchangeEstimateId(message: Msg) {
  const meta = message.meta;
  return message.sender === "system" && meta?.kind === "active_exchange_estimate" &&
    typeof meta.exchangeId === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(meta.exchangeId) ? meta.exchangeId : null;
}
function deliveryPaymentQuoteId(message: Msg) {
  const meta = message.meta;
  return message.sender === "system" && meta?.kind === "paylink" && typeof meta.deliveryPaymentActionQuoteId === "string" &&
    /^[a-zA-Z0-9_-]{1,128}$/.test(meta.deliveryPaymentActionQuoteId) ? meta.deliveryPaymentActionQuoteId : null;
}
function widgetCheckoutKitPath(message: Msg) {
  const meta = message.meta;
  return (message.sender === "owner" || message.sender === "bot") && meta?.kind === "checkout_cart" &&
    Array.isArray(meta.items) && meta.items.length > 0 ? approvedCheckoutCartPath(meta.path) : null;
}
function lateExtensionOfferId(message: Msg) {
  const meta = message.meta;
  return message.sender === "system" && meta?.kind === "late_extension_offer" && typeof meta.fingerprint === "string" &&
    /^[a-f0-9]{64}$/.test(meta.fingerprint) && typeof meta.requestId === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(meta.requestId)
    ? meta.requestId : null;
}
const SHOOTS = [
  "Interview",
  "Music video",
  "Documentary",
  "Event",
  "Product",
  "Wedding",
];
const SIZES = ["Solo", "Small crew", "Large production"];
const IDLE_CHIPS = [
  "Build me a kit",
  "What's good in low light?",
  "How does delivery work?",
  "What's in my kit?",
];

export function BotBubble() {
  const pathname = usePathname();
  const account = useAccount();
  const draftAccountId = account.token && account.me?._id ? String(account.me._id) : null;
  const [open, setOpen] = useState(false);
  const [launcherBottom, setLauncherBottom] = useState<number | "flow" | null>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const closeChatRef = useRef<HTMLButtonElement>(null);
  const widgetRef = useRef<HTMLDivElement>(null);
  useChatVisualViewport(widgetRef, open, undefined, widgetRef);
  const [rentalBookingId, setRentalBookingId] = useState<string | null>(null);
  const [chatCard, setChatCard] = useState<"details" | "signup" | null>(null);
  useChatPresence(account.token, rentalBookingId, open);
  const selectedRental = useRef<string | null>(null);
  const rentalDrafts = useRef(new Map<string | null, string>());
  const conversationGeneration = useRef(0);
  const [viewGeneration, setViewGeneration] = useState(0);
  // While a voice call is running this launcher stops being a chat button and
  // becomes the call's handle — see the launcher markup below.
  const {
    state: callState,
    speaking: gafferSpeaking,
    secs,
    dockOpen,
    setDockOpen,
  } = useGafferSession();
  const onCall = callState === "live" || callState === "connecting";
  const isCheckout = pathname === "/checkout";
  const useInlineCheckoutTrigger = isCheckout;

  useEffect(() => {
    window.dispatchEvent(new CustomEvent("dbc:gaffer-chat-open", { detail: { open } }));
    return () => { if (open) window.dispatchEvent(new CustomEvent("dbc:gaffer-chat-open", { detail: { open: false } })); };
  }, [open]);

  useEffect(() => {
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const search = document.querySelector("#home-gear-search");
        const checkout = pathname === "/checkout";
        if (useInlineCheckoutTrigger && window.innerWidth < 640) { setLauncherBottom(null); return; }
        const content = document.querySelector("#main-content");
        if (!checkout && !search && !content) { setLauncherBottom(null); return; }
        const launcher = launcherRef.current;
        if (!launcher) return;
        const rect = launcher.getBoundingClientRect();
        const margin = window.innerWidth >= 640 ? 20 : 12;
        const launcherLeft = window.innerWidth - margin - rect.width;
        const defaultTop = window.innerHeight - margin - rect.height;
        const elements = checkout
          ? document.querySelectorAll('main [data-testid="checkout-summary"], main button, main a, main input, main select, main textarea, main h1, main h2, main h3, main p, main label, main summary, main span, main strong, main small')
          : content ? content.querySelectorAll("button, a[href], input, select, textarea, summary, [role='button']")
            : search!.querySelectorAll("h2, form, nav, button, a, input");
        const consent = document.querySelector('[data-testid="cookie-consent-container"]:not([aria-hidden="true"])');
        const targets = [...Array.from(elements), ...(consent ? [consent] : [])].map(element => element.getBoundingClientRect())
          .filter(rect => rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight && rect.left < window.innerWidth - margin && rect.right > launcherLeft);
        const intersects = (top: number) => targets.some(target => target.top < top + rect.height + 8 && target.bottom > top - 8);
        if (!intersects(defaultTop)) { setLauncherBottom(null); return; }
        let top = defaultTop;
        while (top > 72 && intersects(top)) top -= 8;
        if (intersects(Math.max(72, top))) { setLauncherBottom("flow"); return; }
        setLauncherBottom(Math.ceil(window.innerHeight - Math.max(72, top) - rect.height));
      });
    };
    measure();
    window.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    window.addEventListener("dbc:cookie-consent-layout", measure);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    const search = document.querySelector("#home-gear-search");
    if (search) observer?.observe(search);
    const checkout = pathname === "/checkout" ? document.querySelector("main") : null;
    if (checkout) observer?.observe(checkout);
    else if (pathname === "/checkout") observer?.observe(document.body);
    const changes = new MutationObserver(measure);
    const content = document.querySelector("#main-content");
    // Images and lazy sections resize the page without a DOM mutation; re-measure then too.
    if (content) observer?.observe(content);
    if (content) changes.observe(content, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "open"] });
    else if (pathname === "/checkout") changes.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
    return () => { cancelAnimationFrame(frame); observer?.disconnect(); changes.disconnect(); window.removeEventListener("scroll", measure); window.removeEventListener("resize", measure); window.removeEventListener("dbc:cookie-consent-layout", measure); };
  }, [pathname, open, useInlineCheckoutTrigger]);

  useEffect(() => {
    if ((pathname === "/account" || pathname === "/admin") && open) setOpen(false);
  }, [pathname, open]);

  // The call panel and the chat panel both sit at bottom-24 right-5, so they'd
  // stack on top of each other. Talking beats typing: fold the chat away when a
  // call starts — it's one click back once they've hung up.
  useEffect(() => {
    if (onCall) setOpen(false);
  }, [onCall]);
  useEffect(() => {
    const openGafferChat = (event: Event) => {
      if (onCall) {
        const detail = (event as CustomEvent<{ returnFocus?: unknown }>).detail;
        window.dispatchEvent(new CustomEvent("dbc:focus-gaffer-call", { detail: { returnFocus: detail?.returnFocus } }));
        setDockOpen(true);
        return;
      }
      setOpen(true);
      const detail = (event as CustomEvent<{ prompt?: unknown; bookingId?: unknown; returnFocus?: unknown }>).detail;
      if (detail?.returnFocus instanceof HTMLElement) returnFocusRef.current = detail.returnFocus;
      else if (!returnFocusRef.current && document.activeElement instanceof HTMLElement && document.activeElement !== document.body) {
        returnFocusRef.current = document.activeElement;
      }
      const prompt = detail?.prompt;
      const nextRental = typeof detail?.bookingId === "string" && detail.bookingId.length <= 64 ? detail.bookingId : null;
      const restored = rentalDrafts.current.get(nextRental) ?? (draftAccountId ? readGafferWidgetDraft(draftAccountId, nextRental)?.text : undefined);
      if (restored) rentalDrafts.current.set(nextRental, restored);
      if (selectedRental.current !== nextRental) {
        conversationGeneration.current += 1;
        setViewGeneration((generation) => generation + 1);
        selectedRental.current = nextRental;
        setMsgs([]);
        setBusy(false);
        setAccountAwaitingMessageId(null);
        setDelayedReplyMessageId(null);
        setText(restored ?? "");
      }
      setRentalBookingId(nextRental);
      if (typeof prompt === "string" && prompt.trim() && prompt.length <= 320) {
        if (!restored?.trim()) {
          rentalDrafts.current.set(nextRental, prompt.trim());
          setText(prompt.trim());
          if (draftAccountId) writeGafferWidgetDraft(draftAccountId, nextRental, { text: prompt.trim() });
        }
      }
    };
    window.addEventListener("dbc:open-gaffer-chat", openGafferChat);
    return () => window.removeEventListener("dbc:open-gaffer-chat", openGafferChat);
  }, [draftAccountId, onCall, setDockOpen]);
  useEffect(() => {
    if (open) {
      closeChatRef.current?.focus({ preventScroll: true });
    } else {
      const opener = returnFocusRef.current;
      if (!opener) return;
      returnFocusRef.current = null;
      const checkoutHelp = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="checkout-gaffer-help"]')).find(element => element.getClientRects().length > 0);
      (opener.isConnected && opener.getClientRects().length ? opener : checkoutHelp ?? launcherRef.current)?.focus({ preventScroll: true });
    }
  }, [open]);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [talkingIdx, setTalkingIdx] = useState<number | null>(null);
  const [presentingAccountReplyId, setPresentingAccountReplyId] = useState<string | null>(null);
  const [done, setDone] = useState<Record<string, "added" | "declined">>({});
  const [addingCard, setAddingCard] = useState<string | null>(null);
  const [cardAddError, setCardAddError] = useState<{ id: string; message: string } | null>(null);
  const pendingCardAdd = useRef(false);
  const [onb, setOnb] = useState(0); // conversational onboarding step (4 = done/dismissed)
  const [brief, setBrief] = useState({
    shoot: "",
    size: "",
    start: "",
    end: "",
    budget: 600,
  });
  const endRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const threadContentRef = useRef<HTMLDivElement>(null);
  const pinnedToLatest = useRef(true);
  const automaticScrollTop = useRef<number | null>(null);
  const widgetHistoryScope = JSON.stringify([account.token, rentalBookingId, open]);
  const historyScopeRef = useRef(widgetHistoryScope);
  const previousMessageEnd = useRef<string | null>(null);
  const [unseenWidgetReply, setUnseenWidgetReply] = useState(false);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const currentToken = useRef(account.token);
  const currentDraftAccountId = useRef(draftAccountId);
  if (currentToken.current !== account.token || (currentDraftAccountId.current && currentDraftAccountId.current !== draftAccountId)) {
    currentToken.current = account.token;
    conversationGeneration.current += 1;
    setMsgs([]);
    rentalDrafts.current.clear();
    setText("");
  }
  currentDraftAccountId.current = draftAccountId;
  useEffect(() => {
    if (!open || !draftAccountId) return;
    const restored = readGafferWidgetDraft(draftAccountId, rentalBookingId);
    if (restored && !rentalDrafts.current.has(rentalBookingId)) {
      rentalDrafts.current.set(rentalBookingId, restored.text);
      setText(restored.text);
    }
  }, [open, draftAccountId, rentalBookingId]);
  const cart = useCart();
  const recommendationBasket = cartReplacementSnapshot(cart.items);
  const currentRecommendationBasket = useRef(recommendationBasket);
  currentRecommendationBasket.current = recommendationBasket;
  const [chatReadAttempt, setChatReadAttempt] = useState(0);
  const restoreChatReadFocus = useRef(false);
  const chatScope = account.token ? { token: account.token, ...(rentalBookingId ? { bookingId: rentalBookingId as any } : {}),
    ...(chatReadAttempt ? { readAttempt: chatReadAttempt } : {}) } : "skip";
  const { data: accountThread, failed: threadReadFailed } = useOptionalConvexQuery(api.chat.myThread, chatScope);
  const { data: supportStatus, failed: statusReadFailed } = useOptionalConvexQuery(api.chat.myTeamSupportStatus, open ? chatScope : "skip");
  const [requestReadAttempt, setRequestReadAttempt] = useState(0);
  const requestScope = open && account.token && rentalBookingId
    ? { token: account.token, bookingId: rentalBookingId as any, ...(requestReadAttempt ? { refreshKey: requestReadAttempt } : {}) }
    : null;
  const savedRequestActions = accountThread?.flatMap(message => {
    const action = message.sender === "bot" || message.sender === "owner" ? normalizeRenterChatAction(message.meta?.renterAction) : null;
    return action ? [action.kind] : [];
  });
  const hasRentalRequest = savedRequestActions?.some(kind => kind !== "extension");
  const hasCancellationRequest = accountThread?.some(message => message.sender === "renter" &&
    message.meta?.type === "rental_change_request" && message.meta.kind === "cancel");
  const hasExtensionRequest = savedRequestActions?.includes("extension") ||
    accountThread?.some(message => message.sender === "bot" && !!message.meta?.extensionOffer);
  const requestedRentalScope = requestScope && (hasRentalRequest || hasCancellationRequest) ? requestScope : "skip";
  const requestedExtensionScope = requestScope && hasExtensionRequest ? requestScope : "skip";
  const { data: requestContext, failed: requestQueryFailed } = useOptionalConvexQuery(api.rentalRequests.context, requestedRentalScope);
  const cancellationRentalDates = requestContext && Number.isFinite(requestContext.start) && Number.isFinite(requestContext.end) &&
    requestContext.start <= requestContext.end && Number.isFinite(new Date(requestContext.start).getTime()) && Number.isFinite(new Date(requestContext.end).getTime())
    ? rentalDate(requestContext.start, requestContext.end) : undefined;
  const { data: extensionContext, failed: extensionQueryFailed } = useOptionalConvexQuery(api.rentalExtensions.state, requestedExtensionScope);
  const requestReadTimedOut = useChatReadTimeout(requestedRentalScope !== "skip" && requestContext === undefined && !requestQueryFailed ? JSON.stringify(requestedRentalScope) : null);
  const extensionReadTimedOut = useChatReadTimeout(requestedExtensionScope !== "skip" && extensionContext === undefined && !extensionQueryFailed ? JSON.stringify(requestedExtensionScope) : null);
  const activeRequestActions = availableRenterRequestActions(requestContext);
  const existingExtensionRequest = extensionContext?.requests.some(request => ["pending", "approved", "awaiting_payment", "refund_pending"].includes(request.status));
  const extensionAvailable = extensionContext?.actionReady === true && !extensionContext.locked;
  const extensionRequestStatus = existingExtensionRequest ? "existing" : extensionQueryFailed || extensionReadTimedOut ? "read_failed" : extensionContext === undefined ? "checking" : extensionAvailable ? "available" : "unavailable";
  const [cancellationRetry, setCancellationRetry] = useState<{ scope: string; attempt: number } | null>(null);
  const cancellationScope = open && account.token && rentalBookingId ? JSON.stringify([account.token, rentalBookingId]) : null;
  const cancellationReadAttempt = cancellationScope && cancellationRetry?.scope === cancellationScope ? cancellationRetry.attempt : 0;
  const { data: cancellationProgress, failed: cancellationQueryFailed } = useOptionalConvexQuery(api.cancellationRecovery.renterStatus,
    open && account.token && rentalBookingId ? { token: account.token, bookingId: rentalBookingId as any,
      ...(cancellationReadAttempt ? { readAttempt: cancellationReadAttempt } : {}) } : "skip");
  const cancellationWasVisible = useRef<string | null>(null);
  useEffect(() => {
    if (!cancellationScope || cancellationProgress === null) cancellationWasVisible.current = null;
    else if (cancellationProgress) cancellationWasVisible.current = cancellationScope;
  }, [cancellationScope, cancellationProgress]);
  const cancellationWaiting = !!cancellationScope && cancellationProgress === undefined && !cancellationQueryFailed;
  const cancellationDeadlineReached = useChatReadTimeout(cancellationWaiting ? JSON.stringify([cancellationScope, cancellationReadAttempt]) : null);
  const cancellationFailed = cancellationQueryFailed || cancellationDeadlineReached;
  const showCancellationRecovery = !!cancellationScope && (supportStatus?.hasCancellationStatus ||
    cancellationScope === cancellationWasVisible.current || !!cancellationReadAttempt) &&
    (cancellationFailed || cancellationWaiting);
  const waitingForChat = open && !!account.token && !threadReadFailed && !statusReadFailed &&
    (accountThread === undefined || supportStatus === undefined);
  const chatReadTimedOut = useChatReadTimeout(waitingForChat ? JSON.stringify(chatScope) : null);
  const chatReadFailed = threadReadFailed || statusReadFailed || chatReadTimedOut || accountThread === null || supportStatus === null;
  const chatReadRetrying = waitingForChat && chatReadAttempt > 0;
  useEffect(() => {
    if (!restoreChatReadFocus.current || chatReadFailed || waitingForChat) return;
    restoreChatReadFocus.current = false;
    if (!document.activeElement || document.activeElement === document.body) composerRef.current?.focus({ preventScroll: true });
  }, [chatReadFailed, waitingForChat]);
  const activeReviewMessageId = account.token && rentalBookingId
    ? msgs.findLast(message => message.sender === "system" && message.meta?.kind === "review_invitation")?.id
    : undefined;
  const rentalUpdates = new Map<string, NonNullable<ReturnType<typeof rentalChangeMessageOutcome> | ReturnType<typeof rentalChangeMessageDecision>>>();
  const latestRentalUpdates = new Map<string, string>();
  const decisionsByRequestMessage = new Map<string, {messageId:string; requestId:unknown; status:NonNullable<ReturnType<typeof rentalChangeMessageDecision>>["status"]}>();
  const appliedDatesByRequest = new Map<string, string>();
  const appliedHandoverByRequest = new Map<string, string>();
  if (account.token && rentalBookingId) {
    for (const message of msgs) {
      if (message.sender !== "system" || !message.id) continue;
      const decision = rentalChangeMessageDecision(message.meta);
      if (decision && typeof message.meta?.requestMessageId === "string")
        decisionsByRequestMessage.set(`${decision.request}:${message.meta.requestMessageId}`, {messageId:message.id,requestId:message.meta.changeRequestId,status:decision.status});
      if (message.rentalDateUpdate?.current && message.meta?.kind === "rental_dates_updated") {
        appliedDatesByRequest.clear();
        if (typeof message.meta.changeRequestId === "string") appliedDatesByRequest.set(message.meta.changeRequestId, message.id);
      }
      const update = rentalChangeMessageOutcome(message.meta) ?? decision;
      if (update?.kind === "handover" && typeof message.meta?.changeRequestId === "string")
        appliedHandoverByRequest.set(message.meta.changeRequestId, message.id);
      if (!update) continue;
      rentalUpdates.set(message.id, update);
      const key = rentalChangeUpdateKey(message.meta, update);
      if (key) latestRentalUpdates.set(key, message.id);
    }
  }
  function focusRentalUpdate(messageId: string) {
    const scroller = scrollRef.current;
    const row = Array.from(scroller?.querySelectorAll<HTMLElement>("[data-message-id]") ?? [])
      .find(node => node.dataset.messageId === messageId);
    if (!row || !scroller) return;
    row.querySelector<HTMLElement>('[data-testid="rental-change-message-card"] h4, [data-testid="rental-date-update-card"] h4')?.focus({ preventScroll: true });
    scroller.scrollTop += row.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  }
  const confirmedWidgetRequest = useRef<string | null>(null);
  const [sendError, setSendError] = useState<{ generation: number; text: string; requestId: string | null; contact?: boolean } | null>(null);
  useEffect(() => {
    if (!draftAccountId || !accountThread) return;
    const draft = readGafferWidgetDraft(draftAccountId, rentalBookingId);
    if (!draft?.requestId || !accountThread.some(message => message.sender === "renter" && message.clientRequestId === draft.requestId && message.text === draft.text.trim())) return;
    confirmedWidgetRequest.current = draft.requestId;
    writeGafferWidgetDraft(draftAccountId, rentalBookingId, null);
    if (rentalDrafts.current.get(rentalBookingId) === draft.text) rentalDrafts.current.delete(rentalBookingId);
    setText(current => current === draft.text ? "" : current);
    setSendError(current => current?.requestId === draft.requestId ? null : current);
  }, [accountThread, draftAccountId, rentalBookingId]);
  const teamHandling = supportStatus?.teamHandling === true;
  const resumeFocusGeneration = useRef<number | null>(null);
  useEffect(() => {
    if (!supportStatus || teamHandling || resumeFocusGeneration.current === null) return;
    if (resumeFocusGeneration.current === conversationGeneration.current && document.activeElement === document.body) {
      composerRef.current?.focus({ preventScroll: true });
    }
    resumeFocusGeneration.current = null;
  }, [supportStatus, teamHandling]);
  const reminderServerNow = accountThread?.find(message => Number.isSafeInteger(message.reminderServerNow))?.reminderServerNow;
  const reminderClock = useConservativeServerClock(reminderServerNow, JSON.stringify([account.token, rentalBookingId]));
  const checkoutKitClockRead = useRef<(() => number | null) | null>(null);
  const checkoutKitServerNow = accountThread?.find(message => Number.isSafeInteger(message.checkoutCartServerNow))?.checkoutCartServerNow;
  const checkoutKitClock = useConservativeServerClock(checkoutKitServerNow, JSON.stringify([account.token, rentalBookingId]), checkoutKitClockRead);
  const [notificationOfferDismissed, setNotificationOfferDismissed] = useState(true);
  const [activeNotificationAccount, setActiveNotificationAccount] = useState<string | null>(null);
  const [notificationOfferSupported, setNotificationOfferSupported] = useState(false);
  const [streamedNotificationReplyId, setStreamedNotificationReplyId] = useState<string | null>(null);
  const [guestOfferDismissed, setGuestOfferDismissed] = useState(false);
  const [guestHandoffError, setGuestHandoffError] = useState("");
  useEffect(() => {
    const apple = getAppleNotificationDevice(navigator);
    setNotificationOfferSupported(isSecureContext && "serviceWorker" in navigator &&
      !apple.tooOld && (apple.ios || ("PushManager" in window && "Notification" in window)));
  }, []);
  useEffect(() => {
    setActiveNotificationAccount(null);
    if (!account.me?._id) { setNotificationOfferDismissed(true); return; }
    setNotificationOfferDismissed(isChatNotificationOfferDismissed(String(account.me._id)));
    const accountId=account.me._id;
    const receive=(event:Event)=>{
      const detail=(event as CustomEvent).detail;
      if(detail?.accountId!==String(accountId))return;
      setActiveNotificationAccount(detail.status === "active" ? String(accountId) : null);
    };
    const resetOffer=(event:Event)=>{if((event as CustomEvent).detail===String(accountId))setNotificationOfferDismissed(isChatNotificationOfferDismissed(String(accountId)));};
    const dismissOffer=(event:Event)=>{if((event as CustomEvent).detail===String(accountId))setNotificationOfferDismissed(true);};
    const syncOffer = (event: StorageEvent) => {
      if (event.key === chatNotificationOfferKey(String(accountId))) {
        setNotificationOfferDismissed(isChatNotificationOfferDismissed(String(accountId)));
      }
    };
    window.addEventListener("dbc:renter-notification-status",receive);
    window.addEventListener("dbc:chat-notification-offer-reset",resetOffer);
    window.addEventListener("dbc:chat-notification-offer-dismissed",dismissOffer);
    window.addEventListener("storage", syncOffer);
    window.dispatchEvent(new Event("dbc:request-renter-notification-status"));
    return()=>{window.removeEventListener("dbc:renter-notification-status",receive);window.removeEventListener("dbc:chat-notification-offer-reset",resetOffer);window.removeEventListener("dbc:chat-notification-offer-dismissed",dismissOffer);window.removeEventListener("storage",syncOffer);};
  }, [account.me?._id, account.token]);
  const recordAccountQuestion = useMutation(api.chat.recordGafferUserMessage);
  const sendRentalQuestion = useMutation(api.chat.send);
  const requestAccountHuman = useMutation(api.chat.requestHuman);
  const resumeAccountGaffer = useMutation(api.chat.resumeGaffer);
  const hydratedAccountToken = useRef<string | null>(null);
  const pendingAccountRequests = useRef(new Map<string, string>());
  const [accountAwaitingMessageId, setAccountAwaitingMessageId] = useState<string | null>(null);
  const [delayedReplyMessageId, setDelayedReplyMessageId] = useState<string | null>(null);
  useEffect(() => {
    setBusy(false);
    setAccountAwaitingMessageId(null);
    setDelayedReplyMessageId(null);
    setSendError(null);
    pendingAccountRequests.current.clear();
  }, [account.token]);
  const addonBusy = null;
  function addToBooking(item: any) {
    if (!account.token || typeof item?.addonBookingId !== "string") return;
    const accountId = typeof account.me?._id === "string" ? account.me._id : null;
    if (accountId) {
      const key = gafferAddonRequestDraftKey(accountId, item.addonBookingId);
      const draft = buildGafferAddonRequestDraft(item);
      try {
        if (draft) window.sessionStorage.setItem(key, JSON.stringify({ version: 1, accountId, bookingId: draft.bookingId, createdAt: Date.now(), text: draft.text }));
        else window.sessionStorage.removeItem(key);
      } catch {}
    }
    window.location.href = `/account?rental=${encodeURIComponent(item.addonBookingId)}#chat`;
  }

  useEffect(() => {
    if (account.token) {
      if (accountThread === undefined) return;
      const saved = (accountThread ?? []).map((message) => ({
        id: String(message._id),
        sender: message.sender,
        role: message.sender === "renter" ? "user" as const : "assistant" as const,
        content: message.text,
        meta: message.meta ?? undefined,
        reminderNeedsChecking: message.reminderNeedsChecking,
        confirmationSuperseded: message.confirmationSuperseded,
        verificationSuperseded: message.verificationSuperseded,
        verificationContext: message.verificationContext,
        returnStatementReady: message.returnStatementReady,
        securityRefund: message.securityRefund,
        rentalDateUpdate: message.rentalDateUpdate,
        rentalExtensionConfirmation: message.rentalExtensionConfirmation,
        rentalAdditionConfirmation: message.rentalAdditionConfirmation,
        rentalSwapConfirmation: message.rentalSwapConfirmation,
        sentAt: message.at,
      }));
      const threadKey = `${account.token}:${rentalBookingId ?? "support"}`;
      if (hydratedAccountToken.current !== threadKey) {
        hydratedAccountToken.current = threadKey;
        setPresentingAccountReplyId(null);
        setMsgs(saved);
        try { localStorage.removeItem("dbc_bot"); } catch {}
        return;
      }
      setMsgs((current) => {
        const byId = new Map(current.filter((message) => message.id).map((message) => [message.id!, message]));
        const synced = saved.map((message) => {
          const existing = byId.get(message.id!);
          return existing ? { ...message, cards: existing.cards, suggestions: existing.suggestions } : message;
        });
        const pending = current.filter((message) => message.pending && !saved.some((savedMessage) => savedMessage.role === message.role && savedMessage.content === message.content));
        return [...synced, ...pending];
      });
      return;
    }
    hydratedAccountToken.current = null;
    const raw = localStorage.getItem("dbc_bot");
    if (raw)
      try {
        const saved: Msg[] = JSON.parse(raw);
        setMsgs(saved.map((m) => (m.cards?.length ? { ...m, cards: [] } : m)));
      } catch {}
  }, [account.token, accountThread, rentalBookingId, viewGeneration]);
  useEffect(() => {
    const outstandingMessageId = accountAwaitingMessageId ?? delayedReplyMessageId;
    if (!outstandingMessageId || !accountThread) return;
    const questionIndex = accountThread.findIndex((message) => String(message._id) === outstandingMessageId);
    if (questionIndex < 0) return;
    const laterMessages = accountThread.slice(questionIndex + 1);
    const answeredByGaffer = accountThread.some(message => message.gafferAnsweredRenterId === outstandingMessageId);
    if (!answeredByGaffer && !teamHandling && !laterMessages.some(message => message.sender === "owner" || message.sender === "renter")) return;
    const newest = laterMessages.at(-1);
    if (answeredByGaffer && newest?.sender === "bot" && open) setPresentingAccountReplyId(String(newest._id));
    setAccountAwaitingMessageId(null);
    setDelayedReplyMessageId(null);
    setBusy(false);
  }, [accountAwaitingMessageId, delayedReplyMessageId, accountThread, open, teamHandling]);
  useEffect(() => {
    if (!open) {
      setPresentingAccountReplyId(null);
      setTalkingIdx(null);
    }
  }, [open]);
  useEffect(() => {
    if (!accountAwaitingMessageId) return;
    const generation = conversationGeneration.current;
    const timer = setTimeout(() => {
      if (conversationGeneration.current !== generation) return;
      setAccountAwaitingMessageId(null);
      setDelayedReplyMessageId(accountAwaitingMessageId);
      setBusy(false);
    }, 45_000);
    return () => clearTimeout(timer);
  }, [accountAwaitingMessageId]);
  useEffect(() => {
    if (account.token) {
      try { localStorage.removeItem("dbc_bot"); } catch {}
      return;
    }
    if (msgs.length) {
      try {
        localStorage.setItem("dbc_bot", JSON.stringify(msgs.slice(-24)));
      } catch {}
      // Ready to become the member conversation the moment they sign up or sign in.
      if (!busy) persistGuestHandoff(msgs);
    }
  }, [msgs, busy, account.token, onb]);

  useEffect(() => {
    if (historyScopeRef.current !== widgetHistoryScope) {
      historyScopeRef.current = widgetHistoryScope;
      pinnedToLatest.current = true;
      automaticScrollTop.current = null;
      previousMessageEnd.current = null;
      setUnseenWidgetReply(false);
    }
    const scroller = scrollRef.current;
    if (!open || !scroller) return;
    const last = msgs.at(-1);
    const messageEnd = last?.id ?? last?.pendingRequestId ?? last?.content ?? null;
    const previousEnd = previousMessageEnd.current;
    previousMessageEnd.current = messageEnd;
    if (pinnedToLatest.current || (last?.role === "user" && messageEnd !== previousEnd)) {
      scroller.scrollTop = scroller.scrollHeight;
      automaticScrollTop.current = scroller.scrollTop;
      pinnedToLatest.current = true;
      setUnseenWidgetReply(false);
    } else if (last?.role === "assistant" && messageEnd !== previousEnd) {
      setUnseenWidgetReply(true);
    }
  }, [busy, msgs, onb, open, widgetHistoryScope]);

  useEffect(() => {
    const scroller = scrollRef.current;
    const content = threadContentRef.current;
    if (!open || !scroller || !content) return;
    let frame = 0;
    const resize = new ResizeObserver(() => {
      if (!pinnedToLatest.current) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (pinnedToLatest.current) {
          scroller.scrollTop = scroller.scrollHeight;
          automaticScrollTop.current = scroller.scrollTop;
        }
      });
    });
    resize.observe(content);
    resize.observe(scroller);
    return () => { resize.disconnect(); cancelAnimationFrame(frame); };
  }, [open]);

  // mouth animates while the latest reply types itself out
  useEffect(() => {
    if (talkingIdx == null) return;
    const len = msgs[talkingIdx]?.content?.length ?? 0;
    const t = setTimeout(
      () => setTalkingIdx(null),
      Math.min(6000, len * 9 + 500),
    );
    return () => clearTimeout(t);
  }, [talkingIdx, msgs]);

  function clearChat() {
    if (account.token) return;
    setMsgs([]);
    setDone({});
    setOnb(0);
    try {
      localStorage.removeItem("dbc_bot");
    } catch {}
  }

  function startBuild() {
    const b = brief;
    setOnb(4);
    send(
      `Build me a ${b.shoot.toLowerCase()} kit for a ${b.size.toLowerCase()}, from ${b.start} to ${b.end}, budget around £${b.budget}. Recommend a complete, compatible kit.`,
    );
  }

  async function send(override?: string) {
    const t = (override ?? text).trim();
    if (!t || busy) return;
    const suggestedCard = suggestedChatCard(t, !!account.token);
    if (suggestedCard) setChatCard(suggestedCard);
    const targetRental = rentalBookingId;
    const targetGeneration = conversationGeneration.current;
    const stillCurrent = () => conversationGeneration.current === targetGeneration;
    setDelayedReplyMessageId(null);
    setSendError(null);
    const requestKey = account.token ? JSON.stringify([account.token, targetRental, t]) : null;
    const savedDraft = draftAccountId ? readGafferWidgetDraft(draftAccountId, targetRental) : null;
    const savedRequestId = savedDraft?.text.trim() === t ? savedDraft.requestId : undefined;
    const retryRequestId = requestKey ? pendingAccountRequests.current.get(requestKey) ?? savedRequestId : undefined;
    const accountRequestId = requestKey ? retryRequestId ?? createClientRequestId() : null;
    if (requestKey && accountRequestId) pendingAccountRequests.current.set(requestKey, accountRequestId);
    if (draftAccountId && accountRequestId) writeGafferWidgetDraft(draftAccountId, targetRental, { text: t, requestId: accountRequestId });
    setOnb(4); // any message dismisses the onboarding prompts
    const next: Msg[] = [...msgs, { role: "user", content: t, pending: !!account.token, ...(accountRequestId ? { pendingRequestId: accountRequestId } : {}) }];
    setMsgs(next);
    rentalDrafts.current.delete(targetRental);
    setText("");
    setBusy(true);
    let renterMessageId: string | null = null;
    let waitForServerReply = false;
    let guestRateLimited = false;
    try {
      if (account.token) {
        const recorded = await withActionDeadline(targetRental
          ? sendRentalQuestion({ token: account.token, bookingId: targetRental as any, text: t, requestId: accountRequestId! })
          : recordAccountQuestion({ token: account.token, text: t, requestId: accountRequestId! }), "Chat send timed out");
        if (!recorded?.messageId) throw new Error("Message was not saved.");
        if (draftAccountId && readGafferWidgetDraft(draftAccountId, targetRental)?.requestId === accountRequestId) {
          writeGafferWidgetDraft(draftAccountId, targetRental, null);
        }
        if (requestKey && pendingAccountRequests.current.get(requestKey) === accountRequestId) pendingAccountRequests.current.delete(requestKey);
        if (!stillCurrent()) return;
        renterMessageId = String(recorded.messageId);
        setMsgs((current) => reconcileGafferPendingMessage(current, accountRequestId!, renterMessageId!));
        if (recorded.handledByHuman) return;
        setAccountAwaitingMessageId(renterMessageId);
        waitForServerReply = true;
        return;
      }
      const d = await withActionDeadline(fetch("/api/bot", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          messages: next.map((m) => ({ role: m.role, content: m.content })),
          token: account.token ?? undefined,
          rentalBookingId: rentalBookingId ?? undefined,
          cart: cart.items.map((i) => ({
            listingId: i.listingId,
            title: i.title,
            start: i.start,
            end: i.end,
            pickupTime: i.pickupTime, returnTime: i.returnTime,
            slug: i.slug,
          })),
        }),
      }).then(response => {
        if (!response.ok) {
          guestRateLimited = response.status === 429;
          throw new Error("Gaffer reply unavailable");
        }
        return response.json();
      }), "Gaffer reply timed out");
      if (!stillCurrent()) return;
      if (typeof d?.reply !== "string" || !d.reply.trim()) throw new Error("Gaffer reply missing");
      const cards = (d.cards || []).map((card:any)=>{
        const item=card.kind==="swap"?card.added:card.item;
        const matchesBasketWindow = cart.items.length > 0 && cart.items.every(i =>
          i.start === item?.start && i.end === item?.end && i.pickupTime === item?.pickupTime && i.returnTime === item?.returnTime);
        const followBasketWindow = item?.estimated === true || card.kind === "swap" && matchesBasketWindow;
        return card.kind==="swap"?{...card,added:{...item,followBasketWindow}}:{...card,item:{...item,followBasketWindow}};
      });
      setMsgs((current) => {
        setTalkingIdx(current.length);
        return [...current, { role: "assistant", content: d.reply, cards, deliveryQuote: d.deliveryQuote, suggestions: d.suggestions || [], guestReplyComplete: true }];
      });
    } catch {
      if (account.token && !renterMessageId && accountRequestId !== confirmedWidgetRequest.current && currentToken.current === account.token && currentDraftAccountId.current === draftAccountId && !rentalDrafts.current.has(targetRental)) {
        const draft = draftAccountId ? readGafferWidgetDraft(draftAccountId, targetRental) : null;
        const textToRestore = draft?.text ?? t;
        rentalDrafts.current.set(targetRental, textToRestore);
        if (selectedRental.current === targetRental) setText(textToRestore);
      }
      if (!stillCurrent()) return;
      if (accountRequestId && accountRequestId === confirmedWidgetRequest.current) {
        if (requestKey) pendingAccountRequests.current.delete(requestKey);
        return;
      }
      setMsgs(current => accountRequestId
        ? current.filter(message => !(message.pending && message.pendingRequestId === accountRequestId))
        : current.filter(message => message !== next.at(-1)));
      setSendError({ generation: targetGeneration, requestId: accountRequestId, text: account.token
        ? "I couldn’t confirm your question was saved. You can retry the same message."
        : guestRateLimited ? "You’re sending messages too quickly. Wait a minute, then send again."
        : "Couldn’t load a reply. Your question is ready to retry.",
        contact: !account.token && !guestRateLimited });
      if (!account.token && !rentalDrafts.current.has(targetRental)) {
        rentalDrafts.current.set(targetRental, t);
        setText(t);
      }
    } finally {
      if (!waitForServerReply && stillCurrent()) setBusy(false);
    }
  }

  async function addItem(it: any, isCurrent: () => boolean) {
    if ((it.needsTimes && !it.checkoutTimeCheckPending) || (it.available !== true && !it.requestable && !it.checkoutTimeCheckPending)) return false;
    const imageSources = listingImageSources(it);
    return cart.addAsync({
      listingId: it.listingId,
      slug: it.slug,
      title: it.title,
      heroImage: imageSources[0] ?? null,
      imageSources,
      start: it.start,
      end: it.end,
      pickupTime: it.pickupTime, returnTime: it.returnTime,
      days: it.days,
      perDay: it.perDay,
      total: it.total,
      deposit: it.deposit ?? 0,
    }, isCurrent);
  }
  const lastAssistant = [...msgs]
    .map((m, i) => ({ m, i }))
    .reverse()
    .find((x) => x.m.role === "assistant");
  const notificationPromptReplyId = accountThread?.find(message => message.notificationPromptAnchor)?._id ?? null;
  const firstGuestQuestion = msgs.findIndex(message => message.role === "user" && message.content.trim());
  const firstGuestReply = firstGuestQuestion < 0 ? -1 : msgs.findIndex((message, index) => index > firstGuestQuestion && message.role === "assistant" && message.guestReplyComplete);
  const latestDeliveryEstimateIndex = msgs.findLastIndex(message => message.role === "assistant" && !!message.deliveryQuote);
  function saveGuestChat() {
    try {
      const transcript = msgs.map(message => `${message.role === "user" ? "Guest" : "Guest-recorded assistant reply"}: ${message.content}`).join("\n\n");
      if (!transcript || transcript.length > 8000) { setGuestHandoffError("This conversation is too long to save here. Please copy it before signing in."); return; }
      localStorage.setItem("dbc_guest_chat_handoff_v1", JSON.stringify({ requestId: `guest_${createClientRequestId()}`, transcript }));
      window.location.href = "/account#chat";
    } catch { setGuestHandoffError("Please allow site storage to save your conversation before signing in."); }
  }
  const latestAccountMessage = [...(accountThread ?? [])].reverse().find(message => !(message.sender === "system" && message.meta?.kind === "rental_chat_reminder"));
  const latestAccountMessageId = latestAccountMessage?._id ? String(latestAccountMessage._id) : undefined;
  const liveSuggestions =
    !busy && lastAssistant?.m.suggestions?.length
      ? lastAssistant.m.suggestions
      : null;

  // Only the answer to the current turn owns the live recommendation slot.
  // Keep the receipt of a completed basket change when later turns replace it.
  const liveCardsIdx = !busy && lastAssistant?.i === msgs.length - 1 ? lastAssistant.i : -1;
  const activeCards=(msgs[liveCardsIdx]?.cards??[]).slice(0,12);
  const liveCards:any=useLiveRecommendations(open&&!busy&&activeCards.length?{
    groups:activeCards.map((card:any,index:number)=>{const item=card.kind==="swap"?card.added:card.item;return {key:String(index),listingId:item.listingId,types:item.itemType?[item.itemType]:undefined,...liveWindow(item,cart.items),replaceListingId:card.kind==="swap"?card.removed?.listingId:undefined};}),
    basket:stockLines(cart.items),selectedIds:[...new Set(activeCards.filter((_,index)=>done[`${liveCardsIdx}:${index}`]!=="declined").map((card:any)=>(card.kind==="swap"?card.added:card.item)?.listingId).filter((id:any)=>id&&!cart.items.some(i=>i.listingId===id)))],
  }:null);

  if ((pathname === "/account" || pathname === "/admin") && !onCall)
    return null;

  return (
    <>
      {/* launcher — Gaffer peeks out of a glowing chip, and goes red on a call.
          One button in this corner, not two: while a call is live this stops
          being "open the chat" and becomes the call's handle, so hanging up
          never means hunting for the control that started it. */}
      {(!open || onCall) && <button
        ref={launcherRef}
        onClick={event => {
          if (onCall) { setDockOpen(!dockOpen); return; }
          returnFocusRef.current = event.currentTarget;
          setOpen(true);
        }}
        aria-label={
          onCall
            ? dockOpen
              ? "Hide call controls"
              : "Show call controls — you're on a call with Gaffer"
            : open
              ? "Close the contact chat"
              : "Contact us — chat with Gaffer"
        }
        data-on-call={onCall ? "true" : undefined}
        data-speaking={onCall && gafferSpeaking ? "true" : undefined}
        style={launcherBottom === "flow" ? { position: "relative", bottom: "auto", right: "auto", width: "max-content", margin: "12px 12px 12px auto" } : launcherBottom !== null ? { bottom: launcherBottom } : undefined}
        // colours live in globals.css keyed on data-on-call, so amber→red is a
        // slow crossfade rather than a class swap that snaps
        className={`group launcher fixed bottom-3 right-3 z-50 h-12 w-12 items-center justify-center gap-0 rounded-full border p-0 hover:scale-105 active:scale-95 sm:bottom-5 sm:right-5 sm:h-14 sm:w-14 ${useInlineCheckoutTrigger ? "hidden" : "flex"} ${isCheckout ? "" : "lg:w-auto lg:justify-start lg:gap-2.5 lg:px-4"}`}
      >
        {(!open || onCall) && <span className="launcher-ring" aria-hidden />}
        {onCall ? (
          // the equaliser dances while Gaffer talks, so the button reads as live
          <span
            className="flex h-5 items-end gap-[3px] text-rose-300"
            aria-hidden
          >
            {[0, 1, 2, 3].map((i) => (
              <span
                key={i}
                className="gd-bar w-[3px] rounded-full bg-current"
              />
            ))}
          </span>
        ) : open ? (
          <IconX className="h-5 w-5 text-white/80" />
        ) : (
          <BotAvatar mood="idle" className="h-9 w-9" />
        )}
        <span className={`relative z-[1] hidden whitespace-nowrap font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-white/90 ${pathname === "/checkout" ? "" : "lg:block"}`}>
          Contact us
        </span>
        {onCall && pathname !== "/checkout" && (
          <span className="pointer-events-none absolute right-full mr-3 hidden whitespace-nowrap rounded-full border border-rose-400/30 bg-rose-950/95 px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-rose-200/90 lg:block">
            {callState === "connecting" ? "Connecting…" : `On call · ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`}
          </span>
        )}
      </button>}

      {open && (
        <>
        <button
          type="button"
          aria-label="Close Gaffer chat"
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm sm:hidden"
        />
        <div ref={widgetRef} role="dialog" aria-modal="true" aria-label="Chat with Gaffer" data-chat-idle={msgs.length === 0 && !account.token && !chatReadFailed && !waitingForChat ? "true" : undefined} onKeyDown={(event) => {
          if (event.defaultPrevented) return;
          if (event.key === "Escape" && !event.nativeEvent.isComposing && event.keyCode !== 229) {
            event.preventDefault();
            setOpen(false);
          }
          if (event.key !== "Tab") return;
          const items = [...event.currentTarget.querySelectorAll<HTMLElement>("button, a[href], input, select, textarea, summary, [tabindex]")]
            .filter(element => element.tabIndex >= 0 && !element.matches(":disabled") && !element.closest("[inert], [hidden]") && element.getClientRects().length > 0);
          const first = items[0], last = items.at(-1);
          if ((event.shiftKey && document.activeElement === first) || (!event.shiftKey && document.activeElement === last)) {
            event.preventDefault();
            (event.shiftKey ? last : first)?.focus();
          }
        }} className="chat-panel gaffer-chat-panel toast-in fixed inset-x-3 top-3 bottom-3 z-50 flex min-h-0 flex-col overflow-hidden rounded-2xl border border-white/10 bg-charcoal-900/95 shadow-2xl shadow-black/60 backdrop-blur-xl sm:inset-auto sm:bottom-24 sm:right-5 sm:top-auto sm:h-[74vh] sm:max-h-[640px] sm:w-[92vw] sm:max-w-sm sm:rounded-3xl">
          <div className="chat-bg" aria-hidden />
          <div className="chat-scanline" aria-hidden />

          {/* header */}
          <header className="relative z-10 flex items-center gap-2 border-b border-white/[0.07] bg-white/[0.03] px-3 py-2.5 sm:gap-3 sm:px-4 sm:py-3">
            <BotAvatarBadge
              mood={busy ? "thinking" : talkingIdx != null ? "talking" : "idle"}
              size={40}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <span className="font-display text-sm font-bold tracking-wide text-white">
                  GAFFER
                </span>
                {!teamHandling && <span className="hud-label hidden !text-[8px] min-[400px]:inline">kit assistant</span>}
              </div>
              <div className={`mt-0.5 flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.12em] ${teamHandling || chatReadFailed || waitingForChat ? "text-amber-200" : "text-emerald-400"}`}>
                <span aria-hidden="true" className={`inline-block h-1.5 w-1.5 rounded-full ${teamHandling || chatReadFailed || waitingForChat ? "bg-amber-200" : "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]"}`} />
                {chatReadFailed ? "Chat needs a retry" : waitingForChat ? "Checking chat…" : teamHandling ? "Team support" : busy ? "on it…" : <><span className="sm:hidden">online</span><span className="hidden sm:inline">online · builds kits live</span></>}
              </div>
            </div>
            <GafferCall
              className="!px-3 !py-1.5 !text-xs"
              label="Voice"
              compact
            />
            {msgs.length > 0 && !account.token && (
              <button
                onClick={clearChat}
                aria-label="Clear conversation"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-white/55 transition-colors hover:bg-white/5 hover:text-white/85 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100"
              >
                <IconTrash className="h-4 w-4" />
              </button>
            )}
            <button ref={closeChatRef} type="button" onClick={() => setOpen(false)} aria-label="Close chat"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-white/70 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">
              <IconX className="h-4 w-4" />
            </button>
          </header>
          {account.token && (
            <div className="relative z-10 flex min-h-9 flex-wrap items-center justify-between gap-x-2 border-b border-white/[.07] bg-white/[.035] px-3 text-xs sm:px-4">
              <span className="font-medium text-white/75" role="status">{rentalBookingId ? "Rental conversation" : "General conversation"}</span>
              {rentalBookingId && (
                <button type="button" className="min-h-11 rounded-lg px-1.5 font-semibold text-amber-100 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100" onClick={() => {
                  window.dispatchEvent(new CustomEvent("dbc:open-gaffer-chat"));
                  composerRef.current?.focus({ preventScroll: true });
                }}>
                  Switch to general support
                </button>
              )}
            </div>
          )}
          {account.token && teamHandling && <WidgetTeamSupport key={JSON.stringify([account.me?._id, rentalBookingId])} onResume={() => {
            if (document.activeElement?.getAttribute("data-testid") === "widget-resume-gaffer") resumeFocusGeneration.current = conversationGeneration.current;
            return resumeAccountGaffer({ token: account.token!, ...(rentalBookingId ? { bookingId: rentalBookingId as any } : {}) });
          }} />}

          {/* thread */}
          <div
            ref={scrollRef}
            onScroll={event => {
              const scroller = event.currentTarget;
              if (pinnedToLatest.current && automaticScrollTop.current === scroller.scrollTop) return;
              automaticScrollTop.current = null;
              pinnedToLatest.current = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 48;
              if (pinnedToLatest.current) setUnseenWidgetReply(false);
            }}
            className="relative z-10 min-h-0 flex-1 overflow-y-auto p-3 sm:p-4"
          >
            <div ref={threadContentRef} className="space-y-3">
            {account.token && (accountThread?.length ?? 0) >= 100 && <div className="text-center">
              <Link href={rentalBookingId ? `/account?rental=${encodeURIComponent(rentalBookingId)}#chat` : "/account#chat"} data-testid="widget-earlier-messages"
                className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/15 bg-white/[.04] px-3 text-xs font-semibold text-white/85 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">See earlier messages <span aria-hidden="true">→</span></Link>
            </div>}
            {msgs.length === 0 && !chatReadFailed && !waitingForChat && onb >= 4 && !teamHandling && (
              <>
                <ChatBubble role="assistant" text={GREETING} />
                <Chips
                  opts={IDLE_CHIPS}
                  onPick={(v) => send(v)}
                  className="sm:pl-10"
                  compactMobile
                />
              </>
            )}
            {msgs.length === 0 && !chatReadFailed && !waitingForChat && onb < 4 && (
              <div className="space-y-2.5">
                <ChatBubble
                  role="assistant"
                  text="Hi! I'm Gaffer. Let's build your kit — what are you shooting?"
                />
                {onb >= 1 && <ChatBubble role="user" text={brief.shoot} />}
                {onb === 0 && (
                  <Chips
                    opts={SHOOTS}
                    onPick={(v) => {
                      setBrief((b) => ({ ...b, shoot: v }));
                      setOnb(1);
                    }}
                    className="sm:pl-10"
                    compactMobile
                  />
                )}

                {onb >= 1 && (
                  <ChatBubble
                    role="assistant"
                    text="Nice — how big is the crew?"
                  />
                )}
                {onb >= 2 && <ChatBubble role="user" text={brief.size} />}
                {onb === 1 && (
                  <Chips
                    opts={SIZES}
                    onPick={(v) => {
                      setBrief((b) => ({ ...b, size: v }));
                      setOnb(2);
                    }}
                    className="sm:pl-10"
                    compactMobile
                  />
                )}

                {onb >= 2 && (
                  <ChatBubble
                    role="assistant"
                    text="When do you need the gear?"
                  />
                )}
                {onb >= 3 && (
                  <ChatBubble
                    role="user"
                    text={`${brief.start} → ${brief.end}`}
                  />
                )}
                {onb === 2 && (
                  <div className="chip-in flex flex-wrap items-end gap-2 pl-10">
                    <input
                      type="date"
                      value={brief.start}
                      onChange={(e) =>
                        setBrief((b) => ({ ...b, start: e.target.value }))
                      }
                      className="input !px-2.5 !py-1.5 !text-xs [color-scheme:dark]"
                      aria-label="Start date"
                    />
                    <input
                      type="date"
                      value={brief.end}
                      onChange={(e) =>
                        setBrief((b) => ({ ...b, end: e.target.value }))
                      }
                      className="input !px-2.5 !py-1.5 !text-xs [color-scheme:dark]"
                      aria-label="End date"
                    />
                    <button
                      onClick={() => brief.start && brief.end && setOnb(3)}
                      disabled={!brief.start || !brief.end}
                      className="btn-primary px-3.5 py-1.5 text-xs"
                    >
                      Choose budget <IconArrowRight className="h-3 w-3" />
                    </button>
                  </div>
                )}

                {onb >= 3 && (
                  <ChatBubble
                    role="assistant"
                    text="Last thing — your budget, then I'll build it."
                  />
                )}
                {onb === 3 && (
                  <div className="chip-in space-y-2.5 pl-10">
                    <div className="flex items-center gap-2 text-xs text-white/60">
                      <span className="w-14 font-mono text-sm font-semibold text-accent-300">
                        £{brief.budget}
                      </span>
                      <GlowSlider
                        value={brief.budget}
                        onChange={(v) => setBrief((b) => ({ ...b, budget: v }))}
                        className="flex-1"
                        aria-label="Budget"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={startBuild}
                        className="btn-primary px-4 py-2 text-xs"
                      >
                        <IconSliders className="h-3.5 w-3.5" /> Build my kit
                      </button>
                      <button
                        onClick={() => setOnb(4)}
                        className="text-xs text-white/35 transition-colors hover:text-white/60"
                      >
                        Skip kit builder and chat →
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {notificationOfferSupported && account.token && account.me?._id && activeNotificationAccount !== String(account.me._id) && !notificationOfferDismissed && !busy && accountThread?.[0]?.notificationPromptAnchorOutsidePage && !notificationPromptReplyId && <div aria-label="Chat notification setup" className="rounded-2xl border border-white/15 bg-white/[.05] p-4 text-sm text-white/80 backdrop-blur-xl"><strong>Get chat alerts</strong><p className="mt-1 text-xs">Get replies here. On iPhone or iPad, add this site to your Home Screen first.</p><div className="mt-3 flex gap-2"><Link href={chatNotificationSetupUrl(rentalBookingId)} className="inline-flex min-h-11 items-center rounded-xl border border-amber-100/30 px-3 text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Set up chat alerts</Link><button type="button" className="min-h-11 px-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100" onClick={() => { dismissChatNotificationOffer(String(account.me!._id)); setNotificationOfferDismissed(true); }}>Not now</button></div></div>}
            {(() => {
              let previousDay: string | null = null;
              const latestReturnStatement = account.token && rentalBookingId ? msgs.findLast(message =>
                message.sender === "system" && ((message.meta?.kind === "return_statement_ready" && message.returnStatementReady) ||
                  (message.meta?.kind === "security_refund_confirmed" && message.securityRefund))) : undefined;
              return msgs.map((m, mi) => {
              const reviewInvite = m.sender === "system" && m.meta?.kind === "review_invitation";
              if (reviewInvite && (!rentalBookingId || !account.token || !m.id || m.id !== activeReviewMessageId)) return null;
              const rentalChangeReceipt = account.token && rentalBookingId && m.sender === "system" ? m.rentalAdditionConfirmation ?? m.rentalExtensionConfirmation : undefined;
              const equipmentQuote = account.token && rentalBookingId ? equipmentAdditionId(m) : null;
              if (equipmentQuote && msgs.findLast(message => equipmentAdditionId(message) === equipmentQuote) !== m) return null;
              const swapConfirmed = account.token && rentalBookingId && m.sender === "system" && m.meta?.kind === "rental_item_swap_confirmed";
              if (swapConfirmed && m.rentalSwapConfirmation?.current && msgs.findLast(message =>
                message.sender === "system" && message.meta?.kind === "rental_item_swap_confirmed" &&
                message.meta.swapId === m.meta?.swapId && message.rentalSwapConfirmation?.current) !== m) return null;
              const equipmentSwap = account.token && rentalBookingId ? rentalSwapProposalId(m) : null;
              if (equipmentSwap && msgs.findLast(message => rentalSwapProposalId(message) === equipmentSwap) !== m) return null;
              const priceProposal = account.token && rentalBookingId ? rentalPriceProposalId(m) : null;
              if (priceProposal && msgs.findLast(message => rentalPriceProposalId(message) === priceProposal) !== m) return null;
              const exchangeEstimate = account.token && rentalBookingId ? activeExchangeEstimateId(m) : null;
              if (exchangeEstimate && msgs.findLast(message => activeExchangeEstimateId(message) === exchangeEstimate) !== m) return null;
              const creditOffer = m.sender === "bot" && m.meta?.kind === "full_credit_offer" &&
                account.token && rentalBookingId && typeof m.meta.offerId === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(m.meta.offerId) &&
                m.id && /^[a-zA-Z0-9_-]{1,128}$/.test(m.id) ? m.meta.offerId : null;
              if (creditOffer && msgs.findLast(message => message.sender === "bot" &&
                message.meta?.kind === "full_credit_offer" && message.meta.offerId === creditOffer) !== m) return null;
              const extensionPayment = account.token && rentalBookingId ? rentalExtensionPaymentId(m) : null;
              if (extensionPayment && msgs.findLast(message => rentalExtensionPaymentId(message) === extensionPayment) !== m) return null;
              const extensionPaymentLink = extensionPayment && rentalBookingId && m.id && /^[a-zA-Z0-9_-]{1,128}$/.test(m.id)
                ? `/account?rental=${encodeURIComponent(rentalBookingId)}&extensionPaymentMessage=${encodeURIComponent(m.id)}#chat` : null;
              const lateExtension = account.token && rentalBookingId ? lateExtensionOfferId(m) : null;
              if (lateExtension && msgs.findLast(message => lateExtensionOfferId(message) === lateExtension) !== m) return null;
              const lateExtensionLink = lateExtension && rentalBookingId && m.id && /^[a-zA-Z0-9_-]{1,128}$/.test(m.id)
                ? `/account?rental=${encodeURIComponent(rentalBookingId)}&lateExtensionMessage=${encodeURIComponent(m.id)}#chat` : null;
              const action = m.sender === "bot" || m.sender === "owner" ? normalizeRenterChatAction(m.meta?.renterAction) : null;
              const replacementEnquiry = m.meta?.kind === "active_replacement_enquiry";
              const equipmentEnquiry = account.token && rentalBookingId && m.sender === "renter" && (m.meta?.kind === "equipment_addition_enquiry" || replacementEnquiry);
              const scheduleRequest = account.token && rentalBookingId && m.sender === "renter" ? rentalChangeRequestSummary(m.meta) : null;
              const requestDecision = scheduleRequest && m.id ? decisionsByRequestMessage.get(`${scheduleRequest.kind}:${m.id}`) : undefined;
              const approvedRequestId = requestDecision?.status === "approved" && typeof requestDecision.requestId === "string" ? requestDecision.requestId : undefined;
              const appliedDateUpdateId = scheduleRequest?.kind === "dates" && approvedRequestId ? appliedDatesByRequest.get(approvedRequestId) : undefined;
              const appliedHandoverId = scheduleRequest?.kind === "handover" && approvedRequestId ? appliedHandoverByRequest.get(approvedRequestId) : undefined;
              const requestUpdateId = appliedDateUpdateId ?? appliedHandoverId ?? requestDecision?.messageId;
              const rentalUpdate = m.id ? rentalUpdates.get(m.id) : undefined;
              const updateKey = rentalChangeUpdateKey(m.meta, rentalUpdate ?? null);
              const latestUpdateId = updateKey ? latestRentalUpdates.get(updateKey) : undefined;
              const confirmationStage = account.token && rentalBookingId && m.sender === "system" && m.meta?.kind === "booking_confirmation" &&
                (m.meta.stage === "active" || m.meta.stage === "confirmed") ? m.meta.stage : null;
              if (confirmationStage && m.meta?.bookingId !== undefined && m.meta.bookingId !== rentalBookingId) return null;
              const returnCare = account.token && rentalBookingId && m.sender === "bot" && m.meta?.kind === "return_care_guidance";
              const datesUpdated = account.token && rentalBookingId && m.sender === "system" && m.meta?.kind === "rental_dates_updated";
              if (datesUpdated && m.rentalDateUpdate?.current && msgs.findLast(message =>
                message.sender === "system" && message.meta?.kind === "rental_dates_updated" && message.rentalDateUpdate?.current) !== m) return null;
              const returnStatement = account.token && rentalBookingId && m.sender === "system" && m.meta?.kind === "return_statement_ready";
              if (returnStatement && m.returnStatementReady && latestReturnStatement !== m) return null;
              const deliveryPaymentQuote = account.token && rentalBookingId ? deliveryPaymentQuoteId(m) : null;
              if (deliveryPaymentQuote && msgs.findLast(message => deliveryPaymentQuoteId(message) === deliveryPaymentQuote) !== m) return null;
              const deliveryQuoteLink = account.token && rentalBookingId && m.sender === "system" && m.meta?.kind === "delivery_quote" &&
                typeof m.meta.quoteId === "string" && m.meta.quoteId && m.id && /^[a-zA-Z0-9_-]{1,128}$/.test(m.id)
                ? `/account?rental=${encodeURIComponent(rentalBookingId)}&deliveryMessage=${encodeURIComponent(m.id)}#chat`
                : null;
              if (deliveryQuoteLink && msgs.some(message => deliveryPaymentQuoteId(message) === m.meta?.quoteId)) return null;
              const checkoutKitPath = account.token ? widgetCheckoutKitPath(m) : null;
              if (checkoutKitPath && msgs.findLast(message => widgetCheckoutKitPath(message) === checkoutKitPath) !== m) return null;
              const kitExpiry = typeof m.meta?.expiresAt === "number" && Number.isSafeInteger(m.meta.expiresAt) && m.meta.expiresAt > 0 ? m.meta.expiresAt : null;
              const attachmentId = account.token && (m.sender === "owner" || m.sender === "renter") &&
                m.meta?.kind === "attachment" && typeof m.meta.attachmentId === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(m.meta.attachmentId)
                ? m.meta.attachmentId : null;
              const verificationUpdate = account.token && rentalBookingId && m.sender === "system" && m.meta?.kind === "verification_update" &&
                isWidgetVerificationStatus(m.meta.status) ? m.meta.status : null;
              const verificationHistoryHref = verificationUpdate && rentalBookingId && !msgs.some(message =>
                message.sender === "system" && message.meta?.kind === "verification_update" && message.verificationContext) &&
                msgs.findLast(message => message.sender === "system" && message.meta?.kind === "verification_update") === m
                ? `/account/verification/${encodeURIComponent(rentalBookingId)}` : undefined;
              const verificationAction = m.sender === "bot" && isRenterVerificationChatAction(m.meta?.renterAction);
              const actionLabel = verificationAction ? "Check verification status" : action
                ? RENTER_CHAT_ACTIONS.find(option => option.value === (action.kind === "handover" ? `handover:${action.handoverKind}` : action.kind))?.label ?? "Review rental request"
                : null;
              const requestLink = account.token && rentalBookingId && actionLabel && !m.meta?.extensionOffer &&
                m.id && /^[a-zA-Z0-9_-]{1,128}$/.test(m.id)
                ? `/account?rental=${encodeURIComponent(rentalBookingId)}&requestMessage=${encodeURIComponent(m.id)}#chat`
                : null;
              const isExtensionRequest = action?.kind === "extension" || !!m.meta?.extensionOffer;
              const requestAvailable = verificationAction || (isExtensionRequest ? existingExtensionRequest || extensionAvailable : !!action && renterRequestActionAvailable(activeRequestActions, action));
              const requestCheckFailed = isExtensionRequest ? extensionQueryFailed || extensionReadTimedOut : requestQueryFailed || requestReadTimedOut;
              const requestChecking = (isExtensionRequest ? extensionContext : requestContext) === undefined;
              const unavailableRequest = !requestAvailable && <div className="mt-2 text-xs text-white/70" role="status">{requestCheckFailed ? "Couldn’t check this request." : requestChecking ? "Checking this request…" : "This request is currently unavailable."}{requestCheckFailed && <button type="button" className="ml-2 min-h-11 rounded-lg px-2 font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100" onClick={() => setRequestReadAttempt(Date.now())}>Retry request check</button>}</div>;
              const streamReply = m.role === "assistant" && m.sender !== "owner" && m.sender !== "system" && mi === msgs.length - 1 &&
                !busy && !teamHandling && (account.token ? !!m.id && m.id === presentingAccountReplyId : talkingIdx === mi);
              const prior = msgs[mi - 1];
              const date = widgetMessageDate(m.sentAt);
              const day = date ? messageDayFormat.format(date) : null;
              const showDay = day !== null && day !== previousDay;
              if (day) previousDay = day;
              const continuesSender = (m.sender === "owner" || m.sender === "bot") && prior?.sender === m.sender &&
                !prior.meta?.kind && !prior.meta?.type && !prior.meta?.renterAction && !prior.meta?.extensionOffer &&
                !prior.meta?.offerHuman && !prior.meta?.catalogueItems?.length && !prior.deliveryQuote && !prior.cards?.length &&
                prior.id !== notificationPromptReplyId && prior.sentAt !== undefined && m.sentAt !== undefined &&
                !showDay && m.sentAt >= prior.sentAt && m.sentAt - prior.sentAt <= 5 * 60_000;
              return (
              <div key={m.id ?? mi} data-message-id={m.id} className="space-y-2">
                {showDay && <p data-testid="widget-chat-day" className="flex items-center gap-2 text-center text-[11px] text-white/65 before:h-px before:flex-1 before:bg-white/10 after:h-px after:flex-1 after:bg-white/10">{day}</p>}
                {reviewInvite && account.token && rentalBookingId
                  ? <BookingReview token={account.token} bookingId={rentalBookingId} />
                  : equipmentQuote && account.token && rentalBookingId
                  ? <RentalAdditionApproval token={account.token} bookingId={rentalBookingId} expectedAdditionId={equipmentQuote} onReply={prompt => {
                    window.dispatchEvent(new CustomEvent("dbc:open-gaffer-chat", { detail: { bookingId: rentalBookingId, prompt } }));
                    composerRef.current?.focus({ preventScroll: true });
                  }} />
                  : swapConfirmed
                  ? <RentalSwapConfirmationCard confirmation={m.rentalSwapConfirmation ?? { current: false }} />
                  : equipmentSwap && account.token && rentalBookingId
                  ? <RentalSwapApproval token={account.token} bookingId={rentalBookingId} swapId={equipmentSwap} onReply={() => composerRef.current?.focus()} />
                  : priceProposal && account.token && rentalBookingId
                  ? <RentalPricePanel token={account.token} bookingId={rentalBookingId} expectedPriceAdjustmentId={priceProposal} />
                  : exchangeEstimate && account.token && rentalBookingId
                  ? <ActiveExchangeEstimate key={exchangeEstimate} token={account.token} bookingId={rentalBookingId} exchangeId={exchangeEstimate} onReply={() => composerRef.current?.focus()} />
                  : creditOffer && account.token && rentalBookingId
                  ? <RentalCreditOffer token={account.token} bookingId={rentalBookingId} offerId={creditOffer}
                    reviewHref={`/account?rental=${encodeURIComponent(rentalBookingId)}&creditMessage=${encodeURIComponent(m.id!)}#chat`}
                    onReply={() => composerRef.current?.focus()} />
                  : extensionPaymentLink || lateExtensionLink
                  ? <section aria-label={lateExtensionLink ? "Late charge and extension" : "Extension payment update"} className="renter-chat-glass min-w-0 rounded-[22px] p-4">
                    <h4 className="text-sm font-semibold text-white">{lateExtensionLink ? "Late charge and extension" : "Extension payment update"}</h4>
                    <p className="mt-1 text-xs leading-relaxed text-white/70">{lateExtensionLink ? "Review the charge, proposed return time and current offer status in your rental chat." : "Check the current status and any amount due in your rental chat."}</p>
                    <Link href={lateExtensionLink ?? extensionPaymentLink!} data-testid={lateExtensionLink ? "widget-late-extension-link" : "widget-extension-payment-link"} className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl border border-amber-100/30 bg-amber-100/[.07] px-3 text-xs font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">{lateExtensionLink ? "Review late extension" : "Review extension payment"} <span aria-hidden="true">→</span></Link>
                  </section>
                  : confirmationStage
                  ? <BookingConfirmationMessageCard stage={confirmationStage} historical={m.confirmationSuperseded}
                    items={Array.isArray(m.meta?.items) ? m.meta.items : undefined} itemCount={typeof m.meta?.itemCount === "number" ? m.meta.itemCount : undefined}
                    invoiceAction={account.token && account.token !== "preview" && rentalBookingId && m.meta?.invoiceAvailable === true && m.meta.bookingId === rentalBookingId
                      ? <AuthenticatedBookingDownload token={account.token} bookingId={rentalBookingId} kind="invoice" label="Download invoice" ariaLabel="Download rental invoice"
                        className="min-h-11 rounded-xl border border-amber-100/25 bg-amber-100/[.07] px-3 text-xs font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100" /> : undefined}>
                    <p className="whitespace-pre-line [overflow-wrap:anywhere]">{m.content}</p>
                    {!m.confirmationSuperseded && <div className="mt-2 flex flex-wrap gap-2">
                      <Link href={`/account?rental=${encodeURIComponent(rentalBookingId!)}#chat`} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-amber-100/30 px-3 text-xs font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">View rental details <span aria-hidden="true">→</span></Link>
                    </div>}
                  </BookingConfirmationMessageCard>
                  : verificationUpdate && rentalBookingId && (m.verificationSuperseded || !m.verificationContext)
                  ? <RentalVerificationHistoryCard currentHref={verificationHistoryHref} />
                  : verificationUpdate && rentalBookingId && m.verificationContext
                  ? <RentalVerificationMessageCard bookingId={rentalBookingId} status={verificationUpdate}
                    windowClosed={m.verificationContext.windowClosed} bookingConfirmationPending={m.verificationContext.bookingConfirmationPending}
                    pickupAttention={verificationUpdate === "verified" && (m.meta?.pickupIssue === "unknown" || m.meta?.pickupIssue === "expires")}
                    checks={m.verificationContext.checks} failureNote={typeof m.meta?.failureNote === "string" ? m.meta.failureNote : undefined}
                    detail={m.content} onReply={() => composerRef.current?.focus()} />
                  : returnCare
                  ? <ReturnCareGuidanceCard onReply={() => composerRef.current?.focus()} />
                  : rentalChangeReceipt
                  ? <RentalChangeReceiptCard receipt={rentalChangeReceipt} detail={<p className="whitespace-pre-line [overflow-wrap:anywhere]">{m.content}</p>} />
                  : datesUpdated && rentalBookingId
                  ? <RentalDateUpdateCard update={m.rentalDateUpdate ?? { current: false }}
                    rentalHref={`/account?rental=${encodeURIComponent(rentalBookingId)}#chat`} />
                  : account.token && rentalBookingId && m.sender === "system" && m.meta?.kind === "security_refund_confirmed"
                  ? <RentalReturnStatementCard bookingId={rentalBookingId} token={account.token} refund={m.securityRefund ?? null} showDownload={latestReturnStatement === m} />
                  : returnStatement && account.token && rentalBookingId
                  ? <RentalReturnStatementCard bookingId={rentalBookingId} token={account.token} ready={Boolean(m.returnStatementReady)} testId="widget-return-statement" />
                  : attachmentId && account.token
                  ? <ChatAttachmentPreview token={account.token} id={attachmentId} bookingId={rentalBookingId ?? undefined} admin={false}
                    name={typeof m.meta?.name === "string" ? m.meta.name : "Attachment"}
                    contentType={typeof m.meta?.contentType === "string" ? m.meta.contentType : undefined} />
                  : checkoutKitPath && Array.isArray(m.meta?.items)
                  ? <CheckoutKitMessageCard path={checkoutKitPath} items={m.meta.items} total={m.meta.total}
                    expired={kitExpiry === null || (checkoutKitClock !== null && checkoutKitClock >= kitExpiry)}
                    checking={kitExpiry !== null && checkoutKitClock === null}
                    onReply={() => composerRef.current?.focus()}
                    onOpen={event => {
                      const now = checkoutKitClockRead.current?.();
                      if (kitExpiry === null || now == null || now >= kitExpiry) event.preventDefault();
                    }} />
                  : account.token && rentalBookingId && m.sender === "system" && (m.meta?.kind === "delivery_paid" || m.meta?.kind === "delivery_quote_declined")
                  ? <RentalDeliveryOutcomeCard outcome={m.meta.deliveryOutcome} bookingId={rentalBookingId} token={account.token} />
                  : deliveryPaymentQuote && account.token
                  ? <RentalDeliveryQuoteApproval token={account.token} quoteId={deliveryPaymentQuote} bookingId={rentalBookingId!} onReply={() => composerRef.current?.focus()} />
                  : deliveryQuoteLink
                  ? <section aria-label="Delivery quote" className="renter-chat-glass min-w-0 rounded-[22px] p-4">
                    <h4 className="text-sm font-semibold text-white">Delivery quote</h4>
                    <p className="mt-1 text-xs leading-relaxed text-white/70">Check the price and delivery terms in your rental chat.</p>
                    <Link href={deliveryQuoteLink} data-testid="widget-delivery-quote-link" className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl border border-amber-100/30 bg-amber-100/[.07] px-3 text-xs font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">View delivery quote <span aria-hidden="true">→</span></Link>
                  </section>
                  : rentalUpdate
                  ? <div className="@container"><RentalChangeMessageCard message={rentalUpdate}
                    detail={m.content ? <p className="whitespace-pre-line [overflow-wrap:anywhere]">{m.content}</p> : null}
                    onReply={() => composerRef.current?.focus()}
                    onLatestUpdate={latestUpdateId && latestUpdateId !== m.id ? () => focusRentalUpdate(latestUpdateId) : undefined} /></div>
                  : equipmentEnquiry
                  ? <div className="ml-auto w-full max-w-[24rem]"><EquipmentAdditionEnquiryCard metadata={m.meta ?? {}} replacement={replacementEnquiry} original={<p className="whitespace-pre-line [overflow-wrap:anywhere]">{m.content}</p>} /></div>
                  : scheduleRequest
                  ? <div className="ml-auto w-full max-w-[24rem]"><RentalChangeRequestCard request={scheduleRequest} rentalDates={scheduleRequest.kind === "cancel" ? cancellationRentalDates : undefined} rentalItems={scheduleRequest.kind === "cancel" ? requestContext?.items : undefined} rentalDetailsState={scheduleRequest.kind === "cancel" && !cancellationRentalDates ? requestQueryFailed || requestReadTimedOut || requestContext === null || requestedRentalScope === "skip" ? "unavailable" : "loading" : undefined} detail={<p className="whitespace-pre-line [overflow-wrap:anywhere]">{m.content}</p>} decision={requestDecision?.status} appliedUpdate={appliedDateUpdateId ? "dates" : appliedHandoverId ? "handover" : undefined} onDecision={requestUpdateId ? () => focusRentalUpdate(requestUpdateId) : undefined} /></div>
                  : account.token && m.sender === "system" && m.meta?.kind === "rental_chat_reminder" && ["pickup", "return", "halfway"].includes(m.meta.reminderKind ?? "")
                  ? <RentalChatReminderCard kind={m.meta.reminderKind} text={m.content} handover={m.meta.reminderHandover} dueAt={m.meta.reminderDueAt} sentAt={m.sentAt} historical={m.reminderNeedsChecking} serverNow={reminderClock} onReply={() => {
                    composerRef.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest" });
                    composerRef.current?.focus();
                  }} />
                  : <ChatBubble
                    role={m.role}
                    text={m.content}
                    stream={streamReply}
                    mood={talkingIdx === mi ? "talking" : "idle"}
                    hideVerificationActions={verificationAction && !!requestLink}
                    senderName={m.sender === "owner" ? "DB Cinema team" : m.sender === "system" ? "DB Cinema Rentals" : undefined}
                    continuesSender={continuesSender}
                    sentAt={date ? { iso: date.toISOString(), label: messageTimeFormat.format(date) } : undefined}
                    onStreamComplete={streamReply ? () => {
                      if (m.id === notificationPromptReplyId) setStreamedNotificationReplyId(m.id!);
                      setPresentingAccountReplyId(current => current === m.id ? null : current);
                    } : undefined}
                  />}
                {account.token && account.token !== "preview" && rentalBookingId && m.sender === "bot" && m.meta?.kind === "gaffer_return_statement" && m.returnStatementReady &&
                  <div className="ml-10 mt-2">
                    <AuthenticatedBookingDownload bookingId={rentalBookingId} token={account.token} kind="return" label="Download return statement" ariaLabel="Download return statement" className="min-h-11 rounded-xl border border-amber-100/25 bg-amber-100/[.07] px-3 text-xs font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100" />
                  </div>}
                {account.token && account.token !== "preview" && rentalBookingId && m.sender === "bot" && m.meta?.kind === "gaffer_rental_invoice" && m.meta.invoiceAvailable === true && m.meta.bookingId === rentalBookingId &&
                  <div className="ml-10 mt-2">
                    <AuthenticatedBookingDownload bookingId={rentalBookingId} token={account.token} kind="invoice" label="Download rental invoice" className="min-h-11 rounded-xl border border-amber-100/25 bg-amber-100/[.07] px-3 text-xs font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100" />
                  </div>}
                {m.role === "assistant" && m.deliveryQuote && mi === latestDeliveryEstimateIndex && <GafferDeliveryQuoteCard quote={m.deliveryQuote} cartItems={cart.items} />}
                {notificationOfferSupported && account.token && account.me?._id && activeNotificationAccount !== String(account.me._id) && !notificationOfferDismissed && m.id === notificationPromptReplyId && isChatNotificationOfferReady(notificationPromptReplyId, streamedNotificationReplyId, streamReply) && <div className="ml-10 flex min-w-0 gap-3 rounded-[20px] border border-white/15 bg-[radial-gradient(ellipse_at_100%_100%,rgba(186,133,76,.16),transparent_52%),linear-gradient(145deg,rgba(43,44,48,.96),rgba(23,24,27,.97))] p-3 text-xs text-white/80 shadow-[inset_0_1px_rgba(255,255,255,.1),0_12px_32px_#0005] backdrop-blur-2xl" aria-label="Chat notification setup"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-amber-100/20 bg-amber-100/[0.08] text-amber-100" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4"><path d="M18 8a6 6 0 00-12 0v5l-2 3v1h16v-1l-2-3V8ZM9 20h6"/><path d="M18.5 3v3m-1.5-1.5h3"/></svg></span><div className="min-w-0 flex-1"><strong className="text-sm text-white">Get chat alerts</strong><p className="mt-1 leading-relaxed">Get replies here. On iPhone or iPad, add this site to your Home Screen first.</p><div className="mt-3 flex flex-wrap items-center gap-2"><Link href={chatNotificationSetupUrl(rentalBookingId)} className="inline-flex min-h-11 items-center rounded-xl border border-[#e6be87]/30 bg-[#e6be87]/[.1] px-3 font-semibold text-[#f5d5a4] transition hover:bg-[#e6be87]/[.16] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Set up chat alerts</Link><button type="button" className="min-h-11 rounded-xl px-3 text-white/65 transition hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100" onClick={() => { if(account.me?._id)dismissChatNotificationOffer(String(account.me._id)); setNotificationOfferDismissed(true); }}>Not now</button></div></div></div>}
                {!account.loading && !account.token && !guestOfferDismissed && !busy && talkingIdx !== mi && mi === firstGuestReply && <div className="ml-10 min-w-0 rounded-[20px] border border-white/15 bg-[radial-gradient(ellipse_at_100%_100%,rgba(186,133,76,.16),transparent_52%),linear-gradient(145deg,rgba(43,44,48,.96),rgba(23,24,27,.97))] p-4 text-xs text-white/80 shadow-[inset_0_1px_rgba(255,255,255,.1),0_12px_32px_#0005] backdrop-blur-2xl" aria-label={notificationOfferSupported ? "Save chat and set up alerts" : "Save chat"}><strong className="text-sm text-white">{notificationOfferSupported ? "Stay in the loop" : "Save this chat"}</strong><p className="mt-1 leading-relaxed">{notificationOfferSupported ? "Save this conversation to an account, then choose whether to enable reply alerts." : "Save this conversation to read it again in your account."}</p><div className="mt-3 flex flex-wrap items-center gap-2"><button type="button" onClick={saveGuestChat} className="min-h-11 rounded-xl border border-[#e6be87]/30 bg-[#e6be87]/[.1] px-3 font-semibold text-[#f5d5a4] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Create account or sign in</button><button type="button" onClick={() => setGuestOfferDismissed(true)} className="min-h-11 rounded-xl px-3 text-white/65 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Not now</button></div>{guestHandoffError && <p role="alert" className="mt-2 text-amber-100">{guestHandoffError}</p>}</div>}
                {account.token && m.sender === "bot" && m.meta?.extensionOffer && rentalBookingId && <div className="pl-10"><GafferExtensionOfferCard
                  offer={m.meta.extensionOffer} bookingId={rentalBookingId} interactive={false} requestStatus={extensionRequestStatus} currentItems={extensionContext?.items} bookingItems={extensionContext?.items}
                  onRetryRequestStatus={() => setRequestReadAttempt(Date.now())}
                  rentalChatHref={`/account?rental=${encodeURIComponent(rentalBookingId)}${m.id && /^[a-zA-Z0-9_-]{1,128}$/.test(m.id) ? `&extensionMessage=${encodeURIComponent(m.id)}` : ""}#chat`} /></div>}
                {requestLink && (requestAvailable ? <Link
                  href={requestLink}
                  style={{ minHeight: 44 }}
                  className="ml-10 inline-flex max-w-[calc(100%-2.5rem)] items-center gap-2 rounded-xl border border-amber-100/30 bg-amber-100/[.07] px-4 py-2 text-sm text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100"
                >{actionLabel}<span aria-hidden="true">↗</span></Link> : <div className="pl-10">{unavailableRequest}</div>)}
                {account.token && m.sender === "bot" && Array.isArray(m.meta?.catalogueItems) && <div className="pl-10"><GafferCatalogueCards items={m.meta.catalogueItems} messageId={m.id ?? "catalogue"} token={account.token} bookingId={rentalBookingId ?? undefined} onAskGaffer={request => {
                  if (selectedRental.current !== rentalBookingId) return;
                  const previous = rentalDrafts.current.get(rentalBookingId) ?? text;
                  const alreadyAdded = previous.split(/\n\s*\n/).some(paragraph => paragraph.trim() === request);
                  const draft = alreadyAdded ? previous : previous.trim() ? `${previous.trimEnd()}\n\n${request}` : request;
                  if (draft.length > 2000) {
                    setSendError({ generation: conversationGeneration.current, requestId: null, text: "Shorten your draft to add the stock check. Your message is still here." });
                  } else if (draft !== previous) {
                    rentalDrafts.current.set(rentalBookingId, draft);
                    if (draftAccountId) writeGafferWidgetDraft(draftAccountId, rentalBookingId, { text: draft });
                    setText(draft);
                  }
                  composerRef.current?.focus();
                }} /></div>}
                {account.token && supportStatus?.teamHandling === false && m.role === "assistant" && m.id && m.meta?.offerHuman && m.id === latestAccountMessageId && <HumanHandoffOffer key={`support-${m.id}`} onRequest={() => requestAccountHuman({ token: account.token!, offerMessageId: m.id as any, ...(rentalBookingId ? { bookingId: rentalBookingId as any } : {}) })} />}
                {m.cards &&
                  m.cards.length > 0 &&
                  (() => {
                    const isLiveTurn = mi === liveCardsIdx;
                    // Superseded turn: surface only the items the user actually
                    // added to their kit (read-only), and drop the rest so an old
                    // recommendation can't keep posing as the current answer.
                    const visible = isLiveTurn
                      ? m.cards.map((card: Card, ci: number) => ({ card, ci }))
                      : m.cards
                          .map((card: Card, ci: number) => ({ card, ci }))
                          .filter(({ ci }) => done[`${mi}:${ci}`] === "added");
                    if (visible.length === 0) return null;
                    return (
                      <div className="space-y-2 pl-10">
                        {visible.map(({ card, ci }) => {
                          const id = `${mi}:${ci}`;
                          if (!isLiveTurn) {
                            const it =
                              card.kind === "swap" ? card.added : card.item;
                            return (
                              <div
                                key={ci}
                                className="flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/[0.08] px-3 py-1.5 text-[11px] text-emerald-300"
                              >
                                <IconCheck className="h-3 w-3 shrink-0" />
                                <span className="truncate">
                                  Added to kit · {it?.title}
                                </span>
                              </div>
                            );
                          }
                          return liveChatChoices(card,liveCards?.groups[String(ci)],liveCards).map((shown:any,choice:number)=>{
                            const item=shown.kind==="swap"?shown.added:shown.item;
                            const choiceId=choice===0?id:`${id}:${item.listingId}`;
                            const state=shown.alreadyIncluded?"added":done[choiceId]==="added"&&!cart.items.some(i=>i.listingId===item.listingId)?undefined:done[choiceId];
                            return (
                            <CardView
                              key={choiceId}
                              card={shown}
                              state={state}
                              delay={ci * 90}
                              onAdd={async () => {
                                if(shown.refreshing||(item.available!==true&&!item.requestable&&!item.checkoutTimeCheckPending)||item.needsTimes)return;
                                if (pendingCardAdd.current) return;
                                pendingCardAdd.current = true;
                                const targetGeneration = conversationGeneration.current;
                                const sameConversation = () => conversationGeneration.current === targetGeneration;
                                const isCurrent = () => sameConversation() && currentRecommendationBasket.current === recommendationBasket;
                                setAddingCard(choiceId);
                                setCardAddError(null);
                                try {
                                if (shown.kind === "swap") {
                                  const matches = cart.items.filter(i => i.listingId === shown.removed?.listingId &&
                                    i.start === item.start && i.end === item.end &&
                                    (i.pickupTime || null) === (item.pickupTime || null) && (i.returnTime || null) === (item.returnTime || null));
                                  if (matches.length !== 1) return;
                                  const source = matches[0];
                                  const imageSources = listingImageSources(item);
                                  await cart.switchItemAsync(source.key, { ...source, listingId: item.listingId, slug: item.slug, title: item.title, heroImage: imageSources[0] ?? null, imageSources, days: item.days, perDay: item.perDay, total: item.total, deposit: item.deposit ?? 0 }, recommendationBasket, isCurrent);
                                } else if (!await addItem(shown.item, isCurrent)) return;
                                if (!sameConversation()) return;
                                // The transcript receipt keeps the exact item
                                // explicitly chosen, including an alternative.
                                setMsgs(previous=>previous.map((message,index)=>index===mi?{...message,cards:message.cards?.map((old,index)=>index===ci?shown:old)}:message));
                                setDone((d) => ({ ...d, [id]: "added" }));
                                } catch {
                                  if (sameConversation()) setCardAddError({ id: choiceId, message: isCurrent()
                                    ? "Couldn’t confirm the update. Check your basket before trying again."
                                    : "Your basket changed. Review the refreshed gear before adding it." });
                                } finally {
                                  pendingCardAdd.current = false;
                                  setAddingCard(null);
                                }
                              }}
                              cardBusy={addingCard !== null}
                              cardError={cardAddError?.id === choiceId ? cardAddError.message : null}
                              onDecline={() =>
                                setDone((d) => ({ ...d, [choiceId]: "declined" }))
                              }
                              onAddBooking={() =>
                                addToBooking(
                                  shown.kind === "swap" ? shown.added : shown.item,
                                )
                              }
                              addonBusy={addonBusy}
                              onRetryStock={liveCards?.retry}
                              onAlt={() => {
                                const t =
                                  shown.kind === "swap"
                                    ? shown.added?.title
                                    : shown.item?.title;
                                send(`Can you suggest an alternative to ${t}?`);
                              }}
                            />
                          );});
                        })}
                      </div>
                    );
                  })()}
              </div>
              );
              });
            })()}
            {liveSuggestions && (
              <Chips
                opts={liveSuggestions}
                onPick={(v) => send(v)}
                className="pl-10"
                compactMobile
              />
            )}
            {busy && <TypingIndicator />}
            {chatCard === "details" && account.token && <DetailsUploadCard token={account.token} bookingId={rentalBookingId ?? undefined} defaultName={account.me?.name ?? ""} defaultEmail={account.me?.email ?? ""} onClose={() => setChatCard(null)} />}
            {chatCard === "signup" && !account.token && <SignupChatCard guestMessages={msgs} onClose={() => setChatCard(null)} />}
            {account.token && msgs.some(m => m.sender === "bot" && Array.isArray(m.meta?.catalogueItems)) && <GafferSelectionSummary token={account.token} bookingId={rentalBookingId ?? undefined} />}
            {showCancellationRecovery && <aside data-testid="widget-cancellation-recovery" className="rounded-xl border border-amber-100/20 bg-charcoal-900 px-3 py-2.5 text-xs leading-relaxed text-amber-100">
              <p role="status">{cancellationFailed ? "Couldn’t load your cancellation status." : "Checking your cancellation status…"}</p>
              <button type="button" aria-disabled={!cancellationFailed} onClick={() => {
                if (!cancellationFailed || !cancellationScope) return;
                setCancellationRetry({ scope: cancellationScope, attempt: cancellationReadAttempt + 1 });
                composerRef.current?.focus({ preventScroll: true });
              }} className="mt-1 inline-flex min-h-11 items-center rounded-xl border border-amber-100/25 px-3 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100 aria-disabled:opacity-65">{cancellationFailed ? "Retry cancellation status" : "Checking…"}</button>
            </aside>}
            {cancellationProgress && (cancellationProgress.status !== "succeeded" || cancellationProgress.settlement) && <aside data-testid="widget-cancellation-progress" className="rounded-xl border border-amber-100/20 bg-charcoal-900 px-3 py-2.5 text-xs leading-relaxed text-amber-100">
              <p role="status"><CancellationSettlementText progress={cancellationProgress} /></p>
              {cancellationProgress.status === "attention" && <button type="button" onClick={() => composerRef.current?.focus({ preventScroll: true })} className="mt-1 inline-flex min-h-11 items-center rounded-xl border border-amber-100/25 px-3 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">Message the team</button>}
            </aside>}
            <div ref={endRef} />
            </div>
          </div>

          {/* composer */}
          <div className="relative z-10 border-t border-white/[0.07] p-3">
            {(chatReadFailed || chatReadRetrying) && <div className="mb-2 rounded-xl border border-amber-100/20 bg-amber-100/[.055] px-3 py-2 text-xs text-amber-100/90">
              <p role="status">{chatReadFailed ? "Couldn’t load the conversation." : "Checking the conversation…"}</p>
              <button type="button" aria-disabled={!chatReadFailed} onClick={event => {
                if (!chatReadFailed) return;
                restoreChatReadFocus.current = event.currentTarget === document.activeElement;
                setChatReadAttempt(attempt => attempt + 1);
              }} className="mt-1 min-h-11 rounded-xl border border-amber-100/25 px-3 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100 aria-disabled:opacity-60">{chatReadFailed ? "Retry chat" : "Checking…"}</button>
              {chatReadFailed && <Link href={rentalBookingId ? `/account?rental=${encodeURIComponent(rentalBookingId)}#chat` : "/account#chat"} className="ml-2 inline-flex min-h-11 items-center rounded-xl px-2 font-semibold underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">Open full chat</Link>}
            </div>}
            {unseenWidgetReply && <button type="button" onClick={() => {
              const scroller = scrollRef.current;
              if (scroller) {
                scroller.scrollTop = scroller.scrollHeight;
                automaticScrollTop.current = scroller.scrollTop;
              }
              pinnedToLatest.current = true;
              setUnseenWidgetReply(false);
              composerRef.current?.focus({ preventScroll: true });
            }} className="mb-2 min-h-11 rounded-xl border border-amber-100/25 bg-amber-100/[.07] px-3 text-xs font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">See latest reply <span aria-hidden="true">↓</span></button>}
            {sendError?.generation === conversationGeneration.current && (
              <div data-testid="gaffer-send-error" className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-rose-100/20 bg-rose-100/[.055] px-3 py-2 text-xs leading-relaxed text-rose-50/85">
                <p role="alert" className="min-w-0">{sendError.text}</p>
                {sendError.contact && (
                  <Link href="/contact" className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-amber-100/25 bg-amber-100/[.07] px-3 font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">
                    Open contact form
                    <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="size-3"><path d="M4 12 12 4M6 4h6v6" /></svg>
                  </Link>
                )}
              </div>
            )}
            {delayedReplyMessageId && !teamHandling && <p role="status" data-testid="gaffer-delayed-reply" className="mb-2 rounded-xl border border-amber-100/20 bg-amber-100/[.055] px-3 py-2 text-xs leading-relaxed text-amber-50/85">Your message is saved. Gaffer is taking longer to reply. You can keep chatting here.</p>}
            {!account.loading && <ChatCardShortcuts signedIn={!!account.token} active={chatCard} onOpen={card => setChatCard(current => current === card ? null : card)} />}
            <div className="flex items-end gap-2">
              <textarea
                ref={composerRef}
                value={text}
                rows={1}
                maxLength={2000}
                onChange={(e) => {
                  const draft = e.target.value;
                  if (draft) rentalDrafts.current.set(selectedRental.current, draft);
                  else rentalDrafts.current.delete(selectedRental.current);
                  if (draftAccountId) {
                    const prior = readGafferWidgetDraft(draftAccountId, selectedRental.current);
                    const requestId = prior?.text.trim() === draft.trim() ? prior.requestId : undefined;
                    writeGafferWidgetDraft(draftAccountId, selectedRental.current, { text: draft, requestId });
                  }
                  setText(draft);
                }}
                onKeyDown={event => {
                  if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229 ||
                      window.matchMedia("(hover: none) and (pointer: coarse)").matches) return;
                  event.preventDefault();
                  if (!event.repeat) void send();
                }}
                placeholder={teamHandling ? "Message the team…" : "Ask about gear or dates…"}
                aria-label={teamHandling ? "Message the team" : "Message Gaffer"}
                className="input min-h-11 max-h-28 min-w-0 flex-1 resize-none rounded-2xl [field-sizing:content]"
              />
              <button
                onClick={() => send()}
                disabled={busy || !text.trim()}
                aria-label={busy ? "Sending message" : "Send message"}
                aria-describedby="gaffer-send-hint"
                title={busy ? "Sending message" : text.trim() ? "Send message" : "Type a message to enable sending"}
                className="btn-primary h-11 w-11 shrink-0 !rounded-full !p-0"
                style={busy || !text.trim() ? {
                  backgroundColor: "#262320",
                  color: "#c5ab91",
                  opacity: 1,
                  border: "1px solid #62574c",
                  boxShadow: "none",
                } : undefined}
              >
                <IconSend className="h-4 w-4" />
              </button>
              <span id="gaffer-send-hint" className="sr-only">
                {busy ? "Sending your message." : text.trim() ? "Ready to send." : "Type a message to enable sending."}
              </span>
            </div>
            {!teamHandling && <div className="mt-2 text-center font-mono text-[9px] uppercase tracking-[0.18em] text-white/20">
              Gaffer checks live stock{" "}
              <span className="text-accent-400/60">/</span> prices include your
              dates
            </div>}
          </div>
        </div>
        </>
      )}
    </>
  );
}

const recommendationDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function recommendationPrice(item: any) {
  const start = rentalDateLabel(item?.start);
  const end = rentalDateLabel(item?.end);
  const dated = item?.availabilityStatus !== "listing_unavailable" && !item?.estimated && !!start && !!end && start <= end;
  const finiteRate = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
  const total = dated && item?.availabilityStatus !== "refresh_required" && finiteRate(item.total) ? item.total : null;
  const daily = finiteRate(item?.pricing?.daily) ? Math.ceil(roundGbp(item.pricing.daily))
    : item?.days === 1 && finiteRate(item.perDay) ? item.perDay : null;
  return { dated, total, daily, start, end };
}

function Tile({ item, tone, refreshing = false }: { item: any; tone: "green" | "red" | "plain"; refreshing?: boolean }) {
  const images = listingImageSources(item);
  const price = recommendationPrice(item);
  const ring =
    tone === "green"
      ? "border-emerald-400/40 bg-emerald-500/[0.08]"
      : tone === "red"
        ? "border-red-400/30 bg-red-500/[0.06]"
        : "border-white/10 bg-white/[0.03]";
  return (
    <div className={`flex min-w-0 flex-1 items-center gap-2 rounded-xl border p-2 ${ring}`}>
      {images.length > 0 ? (
        <SmartImage fit="contain" src={images[0]} fallbackSources={images.slice(1)} alt={item.title} className={`h-11 w-11 shrink-0 rounded-lg ring-1 ring-white/10 ${tone === "red" ? "opacity-60" : ""}`} />
      ) : null}
      <div className="min-w-0">
        <div className="mb-0.5 text-[9px] font-semibold uppercase tracking-[0.12em] text-white/35">{tone === "red" ? "Current" : "Suggested"}</div>
        <div className={`line-clamp-2 text-[11px] font-medium leading-snug ${tone === "red" ? "text-white/45 line-through" : "text-white/85"}`}>
          {item?.title}
        </div>
        {tone !== "red" && (refreshing || price.total !== null || price.daily !== null) && (
          <div className="break-words text-[10px] text-white/70">
            {refreshing ? "Refreshing price…" : price.total !== null ? <>{formatGbp(price.total)} equipment total</> : price.daily !== null && <>From {formatGbp(price.daily)} / day</>}
          </div>
        )}
      </div>
    </div>
  );
}

function CardView({
  card,
  state,
  onAdd,
  onDecline,
  onAlt,
  onRetryStock,
  onAddBooking,
  addonBusy,
  cardBusy,
  cardError,
  delay = 0,
}: any) {
  const londonDay = useLondonRentalDay();
  if (state === "declined") return null;
  const added = state === "added";
  const swap = card.kind === "swap";
  const addonItem = swap ? card.added : card.item;
  const itemImages = listingImageSources(card.item);
  const price = recommendationPrice(addonItem);
  const stockNeedsRecheck = addonItem?.availabilityStatus === "refresh_required";
  const listingUnavailable = addonItem?.availabilityStatus === "listing_unavailable";
  const minimumRequired = addonItem?.availabilityStatus === "minimum_required";
  const canAddBooking = !!addonItem?.addonBookingId && !stockNeedsRecheck && !listingUnavailable;
  const includedPreview=[...(addonItem?.verifiedComponentContents??[]),...(addonItem?.rentalContents?.included??[])].slice(0,2);
  const availabilityLabel = card.refreshing
    ? "Refreshing details"
    : listingUnavailable ? "Listing unavailable"
    : minimumRequired ? `${addonItem.minimumRentalDays}-day minimum`
    : stockNeedsRecheck
      ? "Stock needs a recheck"
      : addonItem?.needsTimes
      ? "Choose dates"
      : addonItem?.available === true
        ? "Available for these dates"
        : addonItem?.requestable
          ? "Requestable"
          : addonItem?.checkoutTimeCheckPending
            ? "Stock checked at checkout"
            : "Check dates";
  return (
    <div
      aria-label={`${swap ? "Equipment change suggestion" : "Gear recommendation"}: ${addonItem?.title ?? "rental item"}`}
      data-testid="gaffer-recommendation-card"
      className="spot gradient-border group relative overflow-hidden rounded-2xl border border-white/10 bg-[radial-gradient(ellipse_at_top_left,rgba(237,176,110,0.1),transparent_58%),linear-gradient(145deg,rgba(255,255,255,0.065),rgba(255,255,255,0.025))] p-3 shadow-[0_16px_38px_rgba(0,0,0,0.24)] backdrop-blur-xl sm:p-3.5"
      style={{ animation: `card-in 0.5s var(--ease-out-expo) ${delay}ms both` }}
    >
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <span className="text-[9px] font-semibold uppercase tracking-[0.17em] text-accent-200/75">{swap ? "Kit update" : "Gaffer pick"}</span>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/10 bg-black/15 px-2 py-1 text-[9px] font-medium text-white/60">
          <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${addonItem?.available === true ? "bg-emerald-300" : addonItem?.requestable ? "bg-amber-300" : "bg-white/35"}`} />
          {availabilityLabel}
        </span>
      </div>
      {swap ? (
        <>
          <div className="mb-2 line-clamp-2 text-[11px] leading-relaxed text-white/55">{card.reason}</div>
          <div className="flex items-center gap-2">
            {card.removed && <Tile item={card.removed} tone="red" />}
            <IconArrowRight className="h-4 w-4 shrink-0 text-accent-200/70" />
            <Tile item={card.added} tone="green" refreshing={card.refreshing} />
          </div>
        </>
      ) : (
        <div className="flex min-w-0 items-stretch gap-3">
          {itemImages.length > 0 && (listingUnavailable ? (
            <SmartImage fit="cover" src={itemImages[0]} fallbackSources={itemImages.slice(1)} alt={card.item.title} className="h-[76px] w-[76px] shrink-0 rounded-xl border border-white/10 sm:h-[88px] sm:w-[88px]" />
          ) : (
            <Link
              href={`/gear/${card.item.slug}`}
              aria-label={`View ${card.item.title}`}
              data-testid="gaffer-product-image-link"
              className="block h-[76px] w-[76px] shrink-0 overflow-hidden rounded-xl border border-white/10 bg-[radial-gradient(circle_at_50%_38%,rgba(255,255,255,0.1),rgba(255,255,255,0.015)_68%)] shadow-inner sm:h-[88px] sm:w-[88px]"
            >
              <SmartImage fit="cover" src={itemImages[0]} fallbackSources={itemImages.slice(1)} alt={card.item.title} className="h-full w-full transition-transform duration-500 group-hover:scale-[1.04]" />
            </Link>
          ))}
          <div className="flex min-w-0 flex-1 flex-col justify-center">
            {listingUnavailable ? <span className="text-[13px] font-semibold leading-snug text-white/95 [overflow-wrap:anywhere] sm:text-sm">{card.item.title}</span> : <Link
              href={`/gear/${card.item.slug}`}
              className="text-[13px] font-semibold leading-snug text-white/95 [overflow-wrap:anywhere] transition-colors hover:text-accent-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 sm:text-sm"
            >
              {card.item.title}
            </Link>}
            <div className="mt-1.5 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
              {card.refreshing ? <span className="text-[11px] text-white/65">Refreshing price…</span> : price.total !== null ? <>
                <strong className="font-mono text-[15px] font-semibold text-white">{formatGbp(price.total)}</strong>
                <span className="text-[10px] text-white/65">equipment total</span>
              </> : price.daily !== null ? <>
                <span className="text-[10px] text-white/65">From</span>
                <strong className="font-mono text-[15px] font-semibold text-white">{formatGbp(price.daily)}</strong>
                <span className="text-[10px] text-white/65">/ day</span>
              </> : null}
            </div>
            {price.dated && <div className="mt-0.5 break-words text-[10px] text-white/65">
              {card.item.days > 0 && <>{card.item.days} rental {card.item.days === 1 ? "day" : "days"} · </>}
              {price.start && price.end && recommendationDate.formatRange(new Date(price.start), new Date(price.end))}
            </div>}
            {!swap && !addonItem?.addonBookingId && price.total !== null && price.start === londonDay && <p className="mt-1 text-[10px] leading-relaxed text-amber-100/80">Same-day charge (10%) applies at checkout</p>}
            {card.reason && <div className="mt-1.5 line-clamp-2 text-[10px] leading-relaxed text-white/50">{card.reason}</div>}
            {includedPreview.length > 0 && <div className="mt-1 line-clamp-1 text-[9px] leading-relaxed text-white/35">Includes {includedPreview.join(" · ")}</div>}
          </div>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/[0.08] pt-2.5">
        {stockNeedsRecheck && onRetryStock && <button type="button" onClick={onRetryStock} data-testid="gaffer-retry-stock" className="glass min-h-[45px] rounded-xl px-3.5 text-xs font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">Check stock again</button>}
        {listingUnavailable || stockNeedsRecheck && onRetryStock ? null : addonItem?.needsTimes ? <Link href={`/gear/${addonItem.slug}`} className="btn-primary inline-flex min-h-[45px] items-center justify-center rounded-xl px-3.5 text-[11px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Choose rental dates</Link> : <button
          onClick={onAdd}
          data-testid="gaffer-recommendation-primary-action"
          disabled={added || cardBusy || card.refreshing || (addonItem?.available !== true && !addonItem?.requestable && !addonItem?.checkoutTimeCheckPending)}
          className={`press inline-flex min-h-[45px] items-center justify-center gap-1.5 rounded-xl px-3.5 text-[11px] font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 ${
            added
              ? "cursor-default border border-emerald-300/20 bg-emerald-400/[0.08] text-emerald-200"
              : "border border-accent-200/30 bg-[linear-gradient(125deg,rgba(240,184,128,0.28),rgba(152,105,68,0.22))] text-white shadow-[0_4px_18px_rgba(215,151,93,0.12)] transition hover:border-accent-100/45 hover:bg-[linear-gradient(125deg,rgba(240,184,128,0.38),rgba(152,105,68,0.3))]"
          }`}
        >
          {added && <IconCheck className="h-3 w-3" />}
          {added ? card.alreadyIncluded?"Already in your kit":"Added to kit" : card.refreshing ? "Refreshing choices…" : stockNeedsRecheck ? "Stock unconfirmed" : addonItem?.available !== true && !addonItem?.requestable && !addonItem?.checkoutTimeCheckPending ? "Unavailable for these dates" : swap ? "Replace item in basket" : addonItem?.requestable ? "Add request to basket" : "Add to basket"}
        </button>}
        {!added && canAddBooking && (
          <button
            onClick={onAddBooking}
            data-testid="gaffer-recommendation-rental-action"
            disabled={card.refreshing||addonItem.available!==true||addonBusy === addonItem.listingId}
            className="press min-h-[45px] rounded-xl border border-emerald-200/20 bg-emerald-300/[0.08] px-3.5 text-[11px] font-medium text-emerald-100 transition hover:bg-emerald-300/[0.14] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:opacity-50"
          >
            {addonBusy === addonItem.listingId
              ? "…"
              : "Open rental chat to request item"}
          </button>
        )}
        {!added && (
          <>
            <button
              onClick={onAlt}
              className="glass min-h-[45px] rounded-xl px-3 text-[11px] text-white/65 transition-colors hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100"
            >
              Ask Gaffer for an alternative
            </button>
            <button
              onClick={onDecline}
              className="min-h-[45px] rounded-xl px-2.5 text-[11px] text-white/55 transition-colors hover:text-white/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100"
            >
              {swap ? "Keep original item" : "Dismiss suggestion"}
            </button>
          </>
        )}
      </div>
      {cardError && <p role="alert" className="mt-2 text-xs text-amber-200">{cardError}</p>}
    </div>
  );
}
