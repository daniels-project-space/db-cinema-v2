"use client";

import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { CHECKOUT_READ_TIMEOUT_MS, CheckoutDeadlineError, withCheckoutReadDeadline } from "@/lib/withCheckoutReadDeadline";
import { convertProfilePhoto, profilePhotoConversionError, profilePhotoFileHint, profilePhotoPreparation } from "@/lib/profilePhoto";
import { useCallback, useEffect, useLayoutEffect, useMemo, useState, useRef } from "react";
import { IconLock, IconCheck, IconArrowRight, IconPin } from "@/components/icons";
import { useAction, useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import type { Id } from "@cvx/_generated/dataModel";
import { firstPartySessionId, onAnalyticsConsentChange, trackFirstPartyEvent } from "@/lib/firstPartyAnalytics";
import { claimCheckoutAnalyticsAttempt, clearCheckoutAnalyticsAttempt } from "@/lib/checkoutAnalyticsAttempt";
import type { CheckoutStage } from "../../../shared/analyticsTraffic";
import { prepareAuthoritativeCheckout } from "@/lib/authoritativeCheckout";
import { convexHttpSiteUrl } from "@/lib/convexHttpSite";
import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";
import { CheckoutMembership } from "@/components/CheckoutMembership";
import { MEMBERSHIP_TERMS_VERSION } from "@/lib/membership";
import { accountPricingContext, shouldResetMembershipPreference, membershipOfferContext, membershipRecommendationPreview } from "../../../shared/membershipSelection";
import { checkoutActionOutcomeUnknown, checkoutQuoteCanRetry, checkoutQuoteError, unavailableCheckoutListingIndices, CHECKOUT_PROMO_UNAVAILABLE, CHECKOUT_PROMO_UNAVAILABLE_MESSAGE, DELIVERY_ADDRESS_MISMATCH, DELIVERY_QUOTE_CHANGED, DELIVERY_QUOTE_UNAVAILABLE } from "../../../shared/checkoutQuoteError";
import { CHECKOUT_QUOTE_PROOF_LIFETIME_MS, quoteWhileRentalCheckoutEnabled } from "../../../shared/checkoutQuoteGate";
import { withActionDeadline } from "@/lib/withActionDeadline";
import { BasketRecoveryStatus } from "@/components/plans/CartPlanning";
import { useCart } from "@/components/cart/CartProvider";
import { useCheckoutStatus, CheckoutPauseNotice, CHECKOUT_PAUSED_MESSAGE } from "@/components/cart/CheckoutStatus";
import { CheckoutCode } from "@/components/cart/CheckoutCode";
import { usePromo } from "@/components/cart/usePromo";
import { useBasketPrice } from "@/components/cart/useBasketPrice";
import { useRentalPickupClockHour } from "@/components/cart/useLondonRentalDay";
import { londonDateKey } from "../../../shared/sameDayRentalFee";
import { unavailableGroupLeaders } from "../../../shared/checkoutUnavailableGroups";
import { cartReplacementSnapshot } from "../../../shared/cartReplacementSet";
import { needsClockRepair, nextBasketPickupExpiry, shouldStartSharedCheckoutTimes, validBasketClocks } from "../../../shared/checkoutTimeSelection";
import { RENTAL_TIME_SLOTS, verificationPickupInstants } from "../../../shared/rentalWindow";
import { useCartStockCheck } from "@/components/cart/useCartStockCheck";
import { useAccount } from "@/components/account/AccountProvider";
import { AccountProfileReadRecovery } from "@/components/account/AccountProfileReadRecovery";
import { checkoutAccountSessionIsCurrent } from "@/lib/accountSessionStorage";
import { AvatarUpload } from "@/components/account/AvatarUpload";
import { useFreshVerification } from "@/components/account/useFreshVerification";
import { AGREEMENTS, agreementsForSecurityPolicy, COMPANY_CANCELLATION_GUARANTEE_LEGAL_VERSIONS, IMMEDIATE_CLAIM_LEGAL_VERSION } from "@/lib/legal";
import { DELIVERY_TERMS_VERSION } from "../../../shared/rentalAgreement";
import { DELIVERY_SCOPE_NOTE } from "../../../shared/deliveryScope";
import { smallDamageHold, formatGbp, type Protection } from "@/lib/pricing";
import { browserCheckoutStorage, checkoutPaymentItems, readCheckoutDraft, saveCheckoutDraft, type CheckoutDraft } from "@/lib/checkoutDraft";
import { checkoutBillingAddress } from "@/lib/billingAddress";
import { billingAddressHasStreetOrLocality, isCheckoutBillingPostcode } from "../../../shared/checkoutBillingPostcode";
import { isFreshCheckoutDeliveryQuote } from "@/lib/checkoutDeliveryFreshness";
import { CartItemTimes } from "@/components/cart/CartItemTimes";
import { CheckoutRemoveUnavailable } from "@/components/checkout/CheckoutRemoveUnavailable";
import { CheckoutPhotoPreview } from "@/components/checkout/CheckoutPhotoPreview";
import { CartThirdDayOffer, type AppliedDuration } from "@/components/cart/CartThirdDayOffer";
import { CheckoutAccessoryOffers } from "@/components/checkout/CheckoutAccessoryOffers";
import { CheckoutStepGlyph } from "@/components/checkout/CheckoutStepGlyph";
import { accessoryOfferRecovery, CHECKOUT_ACCESSORY_OFFER, type AccessoryOfferRecovery } from "../../../shared/checkoutAccessoryOffer";
import { CheckoutAccessoryRecovery } from "@/components/checkout/CheckoutAccessoryRecovery";
import { DeliveryPostcodeSelector } from "@/components/checkout/DeliveryPostcodeSelector";
import { DeliveryAddressLookup } from "@/components/checkout/DeliveryAddressLookup";
import { NextAvailableRentalOptions } from "@/components/checkout/NextAvailableRentalOptions";
import { ReplacementSets } from "@/components/cart/ReplacementSets";
import { ComponentReplacementReview, type AcceptedReplacementQuote } from "@/components/checkout/ComponentReplacementReview";
import { rentalDayMs as ms } from "@/lib/dates";
import { rentalDate } from "@/lib/rentalPresentation";
import { checkoutStartDestination } from "@/lib/checkoutStartResult";
import { bindCheckoutPayment, checkoutBasketFingerprint, checkoutBoundPaymentSession } from "@/lib/checkoutResume";
import { refreshBoundCheckoutPayment, useBoundCheckoutPayment } from "@/lib/useBoundCheckoutPayment";
import { HOURS_SENTENCE } from "@/lib/site";
import { groupDeliveryItems, TIMED_DELIVERY_PRICING_VERSION } from "../../../shared/deliveryGroups";
import { ANALYTICS_CONSENT_EVENT, trackBeginCheckout } from "@/lib/analytics";
import { checkoutDeliveryAddress, deliveryAddressHasConflictingPostcode, formatDeliveryPostcode, normalizeDeliveryPostcode, postcodeFromAddress } from "../../../shared/deliveryPostcode";
import { gafferDeliveryCheckoutPrefill } from "../../../shared/gafferDeliveryQuote";
import { CURRENT_PRIVACY_NOTICE_VERSION } from "../../../shared/legalVersioning";
import { RENTAL_DRAFT_RELEASE_READY } from "../../../shared/rentalAgreementRelease";
import { validAccountEmail } from "../../../shared/accountAuth";
import { isCheckoutPhone } from "../../../shared/checkoutPhone";
import { displayListingTitle } from "../../../shared/verifiedRentalCopy";
import { CheckoutSummaryItem, checkoutSummaryDateRange } from "./CheckoutSummaryItem";
import { canReuseCheckoutPhotoStage, checkoutPhotoStageExpiry, type CheckoutPhotoStage } from "@/lib/checkoutPhotoStage";
import { CHECKOUT_AGREEMENT_GROUPS, checkoutAgreementBundleHref } from "@/lib/checkoutAgreementBundles";

import {useCreditBalance} from "@/components/account/useCreditBalance";
import { ASSESSMENT_SECURITY_POLICY_VERSION, hasCashDepositPolicy, isCardHoldSecurityPolicy, isSetupIntentSecurityPolicy, savedCardChargeLimit, SECURITY_POLICY_VERSION, REFUNDABLE_DEPOSIT_POLICY_VERSION, SETUP_INTENT_SECURITY_POLICY_VERSION, IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION, immediateClaimSecurityLimit, setupIntentSecurityLimit } from "../../../shared/rentalSecurity";
import styles from "./checkout.module.css";

const DRAFT_TERMS = JSON.stringify({ documents: AGREEMENTS, activeLegalVersion: IMMEDIATE_CLAIM_LEGAL_VERSION, delivery: DELIVERY_TERMS_VERSION });
const AUTHORITATIVE_CHECKOUT_CUTOVER: boolean = false;
function AgreementBundleLink({ group, documents }: { group: (typeof CHECKOUT_AGREEMENT_GROUPS)[number]; documents: readonly { kind: string; version: string }[] }) {
  const href = checkoutAgreementBundleHref(group.id, documents);
  if (!href) return null;
  return <a className={styles.agreementBundleLink} aria-label={`${group.title} (opens in a new tab)`} data-testid="checkout-agreement-bundle-link" data-agreement-group={group.id} href={href} target="_blank" rel="noopener noreferrer">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6M9 16h6"/></svg>
    <span data-testid="checkout-agreement-title" className={styles.agreementBundleLabel}>{group.title}</span>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M13 4h7v7M20 4l-9 9"/><path d="M19 14v5H5V5h5"/></svg>
  </a>;
}

function DetailsIcon({ kind }: { kind: "email" | "name" | "phone" | "address" | "postcode" }) {
  return <svg className={styles.detailsIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {kind === "email" ? <><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/></> : kind === "name" ? <><circle cx="12" cy="8" r="3.5"/><path d="M5 20c.5-4 3-6 7-6s6.5 2 7 6"/></> : kind === "phone" ? <path d="M5 3h3l2 5-2 1.5a14 14 0 0 0 6.5 6.5l1.5-2 5 2v3a2 2 0 0 1-2 2C10.2 20.5 3.5 13.8 3 5a2 2 0 0 1 2-2Z"/> : kind === "address" ? <><path d="m3 11 9-8 9 8M5 10v10h14V10"/><path d="M10 20v-6h4v6"/></> : <><path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2"/></>}
  </svg>;
}

function StepCard({
  n,
  title,
  sub,
  done,
  children,
  open,
  onContinue,
  onBack,
  backHref,
  guidance,
  pending,
  headingAction,
  delay = 0,
}: {
  n: string;
  title: string;
  sub?: string;
  done?: boolean;
  children: React.ReactNode;
  open: boolean;
  onContinue?: () => void;
  onBack?: () => void;
  backHref?: string;
  guidance?: string[];
  pending?: string;
  headingAction?: React.ReactNode;
  delay?: number;
}) {
  return (
    <section
      hidden={!open}
      aria-labelledby={`checkout-step-heading-${n}`}
      className={`${styles.stepCard} ${styles.stepEnter} ${n === "01" ? styles.stepDetails : ""} relative min-w-0`}
      data-step={n}
      style={{ animationDelay: `${delay}ms` }}
    >
      <header className="relative flex w-full items-center gap-3">
        <div className="min-w-0 flex-1">
          <h2 id={`checkout-step-heading-${n}`} data-testid={`checkout-step-heading-${n}`} tabIndex={-1} className={`${styles.stepTitle} ${styles.stepHeading}`}>{title}</h2>
          {open && sub && <p className={`${styles.stepSubtitle} mt-1 text-xs leading-relaxed`}>{sub}</p>}
        </div>
        {headingAction ?? <CheckoutHelpButton />}
        <CheckoutStepGlyph step={n} active={open} />
      </header>
      <div id={`checkout-step-${n}`} className="mt-2" hidden={!open}>
        {children}
        {!done && pending && <p id={`checkout-step-pending-${n}`} role="status" className="mt-4 text-xs leading-relaxed text-white/65">{pending}</p>}
        {!done && !!guidance?.length && <p id={`checkout-step-guidance-${n}`} role="status" className="mt-4 text-xs leading-relaxed text-amber-100/80">To continue, add: {guidance.join(", ")}.</p>}
        {(onBack || backHref || onContinue) && <div className={`${styles.stepActions} mt-3 gap-3 ${n === "03" ? "hidden lg:flex" : "flex"}`}>{backHref && <Link href={backHref} data-testid={`checkout-step-back-${n}`} className={`${styles.backButton} inline-flex items-center justify-center px-4 py-3`}>Back to basket</Link>}{onBack && <button type="button" onClick={onBack} data-testid={`checkout-step-back-${n}`} className={`${styles.backButton} px-5 py-3`}>{n === "03" ? "Back to fulfilment" : "Back to details"}</button>}{onContinue && <button type="button" data-testid={`checkout-step-continue-${n}`} aria-label={`Continue to ${n === "02" ? "agreements" : "fulfilment"}`} disabled={!done} aria-describedby={!done ? [pending && `checkout-step-pending-${n}`, guidance?.length && `checkout-step-guidance-${n}`].filter(Boolean).join(" ") || undefined : undefined} onClick={onContinue} className={`${styles.continueButton} flex min-w-0 flex-1 items-center justify-center gap-2 py-3`}><span data-testid={`checkout-step-continue-full-${n}`} className={styles.stepContinueFull}>{n === "02" ? "Continue to agreements" : "Continue to fulfilment"}</span><span data-testid={`checkout-step-continue-compact-${n}`} className={styles.stepContinueCompact} aria-hidden="true">Continue</span> <IconArrowRight className="h-4 w-4" /></button>}</div>}
      </div>
    </section>
  );
}

function CheckoutHelpButton() {
  return <button type="button" aria-label="Open Gaffer help" aria-haspopup="dialog" data-testid="checkout-gaffer-help"
    onClick={(event) => window.dispatchEvent(new CustomEvent("dbc:open-gaffer-chat", { detail: { returnFocus: event.currentTarget } }))}
    className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg border border-white/15 bg-white/[.035] px-2.5 text-xs font-medium text-amber-100/90 transition-colors hover:border-amber-200/35 hover:bg-amber-200/[.07] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">
    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-3 2v-5a7.5 7.5 0 1 1 17-4.5Z"/><path d="M8 11h8M8 14h5"/></svg>
    <span>Help</span>
  </button>;
}

type EquipmentEnquiryLine = { key: string; listingId: string; title: string; start: number; end: number };

function CheckoutEquipmentEnquiry({ token, bookingId, href, lines, disabled }: {
  token: string;
  bookingId: Id<"bookings">;
  href: string;
  lines: EquipmentEnquiryLine[];
  disabled: boolean;
}) {
  const requestAddition = useMutation(api.rentalRequests.requestAdditionReview);
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<"draft" | "sending" | "sent" | "retry">("draft");
  const [selectedKeys, setSelectedKeys] = useState(() => new Set(lines.length === 1 ? [lines[0].key] : []));
  const selectedLines = lines.filter(line => selectedKeys.has(line.key));
  const attempt = useRef<string | null>(null);
  const sending = useRef(false);
  const button = useRef<HTMLButtonElement>(null);
  const submitButton = useRef<HTMLButtonElement>(null);
  const receipt = useRef<HTMLAnchorElement>(null);
  const panelId = `checkout-enquiry-${bookingId}`;

  async function send() {
    if (sending.current || disabled || status === "sent" || !selectedLines.length) return;
    sending.current = true;
    setStatus("sending");
    try {
      await requestAddition({
        token, bookingId, requestId: attempt.current ?? (attempt.current = crypto.randomUUID()),
        lines: selectedLines.map(({ listingId, start, end }) => ({ listingId: listingId as Id<"listings">, start, end })),
      });
      setStatus("sent");
    } catch {
      setStatus("retry");
    } finally {
      sending.current = false;
    }
  }

  useEffect(() => {
    if (!open) return;
    if (status === "sent") receipt.current?.focus();
    if (status === "draft" || status === "retry") submitButton.current?.focus();
  }, [open, status]);

  return <>
    <button ref={button} type="button" className={styles.overlapSeparate} data-testid="checkout-enquiry-open"
      disabled={disabled || status === "sending"} aria-expanded={open} aria-controls={panelId}
      onClick={() => setOpen(previous => !previous)}>{status === "sent" ? "View sent enquiry" : "Ask to add gear"}</button>
    <div id={panelId} className={styles.enquiryPanel} hidden={!open}>
      {open && (status === "sent" ? <div className={styles.enquiryActions}>
        <p role="status" data-testid="checkout-enquiry-sent"><IconCheck aria-hidden="true" /> Enquiry sent</p>
        <a ref={receipt} className={styles.overlapLink} href={href}>Open rental chat <IconArrowRight aria-hidden="true" /></a>
      </div> : <>
        <strong>Choose gear to add</strong>
        <ul className={styles.enquiryLines}>
          {lines.map(line => <li key={line.key}>
            <label className="flex min-w-0 items-center gap-2">
              <input type="checkbox" className="size-4 shrink-0 accent-accent-400" checked={selectedKeys.has(line.key)}
                disabled={disabled || status !== "draft"} onChange={(event) => {
                  const checked = event.currentTarget.checked;
                  setSelectedKeys(previous => {
                    const selected = new Set(previous);
                    if (checked) selected.add(line.key);
                    else selected.delete(line.key);
                    return selected;
                  });
                }} />
              <span className="min-w-0 break-words">{displayListingTitle(line.title)}</span>
            </label><small>{rentalDate(line.start, line.end)}</small>
          </li>)}
        </ul>
        <p>The team will check if these items can be added. Your booking stays as it is.</p>
        {status === "retry" && <p role="alert">Couldn’t confirm the enquiry. Try again or open the rental chat.</p>}
        <div className={styles.enquiryActions}>
          <button type="button" className={styles.overlapLink} disabled={disabled || status === "sending"}
            onClick={() => { setOpen(false); button.current?.focus(); }}>Back</button>
          <button ref={submitButton} type="button" className={styles.overlapSeparate} data-testid="checkout-enquiry-send"
            disabled={disabled || status === "sending" || !selectedLines.length} onClick={() => void send()}>
            {status === "sending" ? "Sending…" : status === "retry" ? "Try sending again" : "Send enquiry"}
          </button>
        </div>
      </>)}
    </div>
  </>;
}

type QuoteRequestTime = { wall: number; monotonic: number };

function quoteProofRefreshDelay(requestedAt: QuoteRequestTime) {
  // Measure from request start rather than comparing the server timestamp to
  // the browser clock. Allow for transport and for tabs suspended during sleep.
  const elapsed = Math.max(Date.now() - requestedAt.wall, performance.now() - requestedAt.monotonic);
  return CHECKOUT_QUOTE_PROOF_LIFETIME_MS - 60_000 - elapsed;
}

export default function CheckoutPage() {
  const [appliedDuration, setAppliedDuration] = useState<AppliedDuration | null>(null);
  const pickupClockHour = useRentalPickupClockHour();
  const rentalDay = londonDateKey(pickupClockHour);
  const { items, subtotal, eligibleSubtotal, membership, setMembership, depositTotal, hydrated, storageRecoveryWarning, acknowledgeStorageRecovery, checkoutBasketIsCurrent, prepareVersionedBasket, executeVersionedBasket, removeManyAsync, checkoutScope } = useCart();
  const [clockRepairCutoff, setClockRepairCutoff] = useState(() => Date.now());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    function refresh() {
      clearTimeout(timer);
      const now = Date.now();
      setClockRepairCutoff(now);
      const next = nextBasketPickupExpiry(items, now);
      if (next !== undefined) timer = setTimeout(refresh, next - now);
    }
    refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [items, rentalDay]);
  const account = useAccount();
  const draftScope = account.loading || (account.token && !account.me) ? null : account.me ? `account:${account.me._id}` : "guest";
  const [restoredScope, setRestoredScope] = useState<string | null>(null);
  const draftReady = !!draftScope && restoredScope === draftScope;
  const promo = usePromo(eligibleSubtotal);
  const checkout = useCheckoutStatus();
  const checkoutEnabledRef = useRef(checkout.enabled);
  checkoutEnabledRef.current = checkout.enabled;
  const checkoutSettings = checkout.settings;
  const creditAvailability=useCreditBalance(account.token&&account.me?account.token:null);
  const start = useAction(api.checkout.start);
  const getPriceQuote = useAction(api.checkout.priceQuote);
  const getDeliveryBenefitPreview = useAction((api as any).checkout.deliveryBenefitPreview);
  const getQuote = useAction(api.delivery.quote);
  const getReplacementDeliveryQuote = useAction(api.delivery.quoteReplacement);
  const track = useMutation(api.analytics.track);
  const acceptBasketMembership = useMutation((api as any).accountBasketSnapshot.acceptMembership);
  const authoritativeLease = useRef<{attempt:string;leaseId:string}|null>(null);
  const membershipRequest = useRef<string|null>(null);
  const membershipRecommendationCache = useRef<{offerContext:string;recommendations:any[]}|null>(null);

  useEffect(() => { membershipRequest.current = null; }, [membership?.tier, membership?.intro]);
  const [useAccountCredit,setUseAccountCredit]=useState(false);
  const [componentSelection, setComponentSelection] = useState<{ key: string; optionId: string } | null>(null);
  const [acceptedReplacement, setAcceptedReplacement] = useState<{ inputKey: string; quote: AcceptedReplacementQuote } | null>(null);
  const [email, setEmail] = useState(account.me?.email ?? "");
  const [name, setName] = useState(account.me?.name ?? "");
  const [phone, setPhone] = useState(account.me?.phone ?? "");
  const [billingAddress, setBillingAddress] = useState(account.me?.address ?? "");
  const [billingPostcode, setBillingPostcode] = useState("");
  const [billingPostcodeTouched, setBillingPostcodeTouched] = useState(false);
  const [fulfilment, setFulfilment] = useState<"pickup" | "delivery">("pickup");
  const [deliveryLegs, setDeliveryLegs] = useState<"one_way" | "round_trip">("round_trip");
  const deliveryChatPrefillApplied = useRef(false);
  const focusDeliveryChoice = useRef(false);
  useEffect(() => {
    if (fulfilment !== "delivery" || !focusDeliveryChoice.current) return;
    focusDeliveryChoice.current = false;
    document.getElementById(`co-delivery-legs-${deliveryLegs}`)?.focus();
  }, [deliveryLegs, fulfilment]);
  const [address, setAddress] = useState(account.me?.address ?? "");
  const [deliveryPostcodeOverride, setDeliveryPostcodeOverride] = useState<string>();
  const postcodeFocusTarget = useRef<"editor" | "source" | null>(null);
  const detailsDeliveryPostcode = billingPostcode.trim() || postcodeFromAddress(billingAddress);
  const deliveryPostcode = deliveryPostcodeOverride ?? detailsDeliveryPostcode;
  useEffect(() => {
    const target = postcodeFocusTarget.current;
    if (!target) return;
    postcodeFocusTarget.current = null;
    document.getElementById(target === "editor" ? "co-delivery-postcode" : "co-change-delivery-postcode")?.focus();
  }, [deliveryPostcodeOverride]);
  const [dq, setDq] = useState<any>(null);
  const [billingDeliveryQuote, setBillingDeliveryQuote] = useState<any>(null);
  const [quotingKey, setQuotingKey] = useState<string | null>(null);
  const [protection, setProtection] = useState<Protection>("verify");
  const [defaultSharedMode, setDefaultSharedMode] = useState(true);
  const [schedulePreference, setSchedulePreference] = useState<CheckoutDraft["schedulePreference"]>();
  // Cart line keys change when the selected clocks change.
  const scheduleBasket = useMemo(() => checkoutBasketFingerprint(items.map(({ listingId, start, end, offerType }) =>
    ({ listingId, start, end, offerType }))), [items]);
  const currentSchedulePreference = draftReady && schedulePreference?.basket === scheduleBasket ? schedulePreference : undefined;
  const sharedRentalTimes = currentSchedulePreference?.shared ?? defaultSharedMode;
  const [defaultRentalTimes, setDefaultRentalTimes] = useState<{ pickupTime: string; returnTime: string }>();
  const sharedDefaultsInitialized = useRef(false);
  const automaticSharedTimes = useRef(true);
  const [openStep, setOpenStep] = useState("01");
  const pendingResumeStep = useRef<"01" | "02" | "03" | null>(null);
  const furthestStep = useRef<NonNullable<CheckoutDraft["stage"]>>("01");
  const previousOpenStep = useRef(openStep);
  const stockRecoveryItemKey = useRef<string | null>(null);
  useEffect(() => {
    if (previousOpenStep.current === openStep) return;
    previousOpenStep.current = openStep;
    const itemKey = stockRecoveryItemKey.current;
    stockRecoveryItemKey.current = null;
    if (openStep === "02" && itemKey) {
      const target = document.getElementById(`checkout-schedule-item-${itemKey}`);
      if (target) {
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: "center", behavior: "instant" });
        return;
      }
    }
    const heading = document.getElementById(`checkout-step-heading-${openStep}`);
    if (heading) {
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: "start", behavior: "instant" });
    }
  }, [openStep]);
  const firstClockRepairKey = items.find(item => needsClockRepair(item, clockRepairCutoff))?.key;
  const firstItemNeedingTimes = items.findIndex(item => item.start < rentalDay ||
    !item.pickupTime || !item.returnTime || needsClockRepair(item, clockRepairCutoff));
  const allItemTimes = items.length > 0 && firstItemNeedingTimes === -1;
  const pickupScheduleExpired = items.some(item =>
    item.start < rentalDay || validBasketClocks(item, clockRepairCutoff).pickupExpired);
  const sharedTimesMismatch = sharedRentalTimes && items.length > 1 && allItemTimes && items.some(item => item.pickupTime !== items[0].pickupTime || item.returnTime !== items[0].returnTime);
  const effectivePickupTime=allItemTimes?[...items].sort((a,b)=>(a.start+" "+a.pickupTime).localeCompare(b.start+" "+b.pickupTime))[0].pickupTime!:"";
  const effectiveReturnTime=allItemTimes?[...items].sort((a,b)=>(b.end+" "+b.returnTime).localeCompare(a.end+" "+a.returnTime))[0].returnTime!:"";
  // The equipment-only preview still works when delivery cannot quote a missing listing.
  const rentalPreview = useBasketPrice(checkout.enabled, false, effectivePickupTime, effectiveReturnTime);
  const stock=useCartStockCheck(items);
  const replacementSnapshot = cartReplacementSnapshot(items);
  const [unavailableListings, setUnavailableListings] = useState<{ basket: string; indices: number[] } | null>(null);
  const unavailableListing = (item: typeof items[number], index: number) => item.marketingOnly === true ||
    rentalPreview.unavailableListingIndices?.includes(index) === true ||
    (unavailableListings?.basket === replacementSnapshot && unavailableListings.indices.includes(index));
  const hasUnavailableListings = items.some(unavailableListing);
  const basketPickupClockHour = items.some(item => item.start <= rentalDay) ? pickupClockHour : undefined;
  const retainedSharedClock = (field: "pickupTime" | "returnTime") => {
    if (!sharedRentalTimes) return undefined;
    const time = items.find(item => item[field])?.[field];
    return time && !RENTAL_TIME_SLOTS.includes(time) && items.every(item => !item[field] || item[field] === time) ? time : undefined;
  };
  const [sharedSlotReadAttempt, setSharedSlotReadAttempt] = useState(0);
  const [sharedSlotRefresh, setSharedSlotRefresh] = useState<object | null>(null);
  const refreshSharedSlotStock = useAction(api.sync.refreshCartStock);
  const retainedSharedPickup = retainedSharedClock("pickupTime");
  const retainedSharedReturn = retainedSharedClock("returnTime");
  const sharedSlotScope = useMemo(() => ({}), [replacementSnapshot, basketPickupClockHour, retainedSharedPickup, retainedSharedReturn, sharedRentalTimes]);
  const currentSharedSlotScope = useRef(sharedSlotScope);
  currentSharedSlotScope.current = sharedSlotScope;
  const sharedSlotFlight = useRef<object | null>(null);
  const refreshingSharedSlots = sharedSlotRefresh === sharedSlotScope;
  const sharedSlotRequest = JSON.stringify([replacementSnapshot, basketPickupClockHour, retainedSharedPickup, retainedSharedReturn, sharedSlotReadAttempt]);
  const [timedOutSharedSlotRequest, setTimedOutSharedSlotRequest] = useState<string | null>(null);
  const { data: commonTimeSlots, failed: sharedSlotQueryFailed } = useOptionalConvexQuery(
    api.availability.forCheckoutTimeSlots,
    RENTAL_DRAFT_RELEASE_READY && items.length ? {
      items: items.map(item => ({listingId:item.listingId as any,start:ms(item.start),end:ms(item.end),qty:1})),
      pickupClockHour: basketPickupClockHour,
      pickupTime: retainedSharedPickup,
      returnTime: retainedSharedReturn,
      ...(sharedSlotReadAttempt ? {readAttempt:sharedSlotReadAttempt} : {}),
    } : "skip",
  );
  const sharedSlotReadFailed = sharedSlotQueryFailed || commonTimeSlots === undefined && timedOutSharedSlotRequest === sharedSlotRequest;
  useEffect(() => {
    if (!RENTAL_DRAFT_RELEASE_READY || !sharedRentalTimes || !items.length || commonTimeSlots !== undefined || sharedSlotQueryFailed) return;
    const timer = setTimeout(() => setTimedOutSharedSlotRequest(sharedSlotRequest), CHECKOUT_READ_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [sharedSlotRequest, sharedRentalTimes, items.length, commonTimeSlots, sharedSlotQueryFailed]);
  async function retrySharedTimes() {
    if (sharedSlotFlight.current === sharedSlotScope || !items.length) return;
    sharedSlotFlight.current = sharedSlotScope;
    setSharedSlotRefresh(sharedSlotScope);
    try {
      if (!sharedSlotReadFailed) {
        await withCheckoutReadDeadline(refreshSharedSlotStock({
          items: items.map(item => ({listingId:item.listingId as any,start:ms(item.start),end:ms(item.end),qty:1})),
        }));
      }
    } catch {
      // The slot read still decides whether stock can be confirmed.
    } finally {
      if (sharedSlotFlight.current === sharedSlotScope) sharedSlotFlight.current = null;
      if (currentSharedSlotScope.current === sharedSlotScope) {
        setSharedSlotReadAttempt(attempt => attempt + 1);
        setSharedSlotRefresh(null);
      }
    }
  }
  const invalidTimeOrder = items.some(i => i.start===i.end && !!i.pickupTime && !!i.returnTime && i.returnTime<=i.pickupTime);
  const availabilityBlocked = !!items.length && (hasUnavailableListings || !stock.ready || !stock.lineAvailability || items.some((_, index) => !stock.lineAvailability?.[index]?.ok));
  const unavailableGroups = unavailableGroupLeaders(items, items.map((item, index) => ({
    ok: unavailableListing(item, index) ? false : stock.lineAvailability?.[index]?.ok ?? null,
  })));
  const unavailableLineIndices = items.flatMap((item, index) =>
    !unavailableListing(item, index) && stock.lineAvailability?.[index]?.ok === false ? [index] : []);
  const scheduleUnavailableIndices = commonTimeSlots?.stockStatus === "fresh" ? commonTimeSlots.unavailableLineIndices ?? [] : [];
  const needsScheduleAlternatives = stock.needsTimes && commonTimeSlots?.stockStatus === "fresh" && !commonTimeSlots.validPairs?.length &&
    (sharedRentalTimes || scheduleUnavailableIndices.length > 0);
  const unavailableGroupKeys = new Set(unavailableGroups.map(item => item.key));
  // Without a specific shortage, the shared schedule can fail only for the kit as a whole.
  const scheduleAlternativeGroups = needsScheduleAlternatives
    ? unavailableGroupLeaders(items, items.map((_, index) => ({ ok: scheduleUnavailableIndices.length > 0 && !scheduleUnavailableIndices.includes(index) })))
        .filter(item => !unavailableGroupKeys.has(item.key))
    : [];
  const [deliveryAgreed, setDeliveryAgreed] = useState(false);
  const [acceptedDeliveryKey, setAcceptedDeliveryKey] = useState<string | null>(null);
  const [timeAdjustmentNotice, setTimeAdjustmentNotice] = useState<string | null>(null);
  useEffect(() => {
    if (hydrated === false) return;
    if (!items.length) {
      if (sharedDefaultsInitialized.current) {
        sharedDefaultsInitialized.current = false;
        automaticSharedTimes.current = true;
        setDefaultRentalTimes(undefined);
        setSchedulePreference(undefined);
        setDefaultSharedMode(true);
      }
      return;
    }
    if (sharedDefaultsInitialized.current) return;
    sharedDefaultsInitialized.current = true;
    if (items.some(item => item.pickupTime || item.returnTime)) {
      const first = items[0];
      if (allItemTimes && first.pickupTime && first.returnTime && items.every(item => item.pickupTime === first.pickupTime && item.returnTime === first.returnTime))
        setDefaultRentalTimes({ pickupTime: first.pickupTime!, returnTime: first.returnTime! });
      const shouldShareTimes = shouldStartSharedCheckoutTimes(items);
      automaticSharedTimes.current = shouldShareTimes;
      setDefaultSharedMode(shouldShareTimes);
    }
  }, [allItemTimes, hydrated, items]);
  const sharedTimeSelected = (_field: "pickup" | "return", times: { pickupTime: string; returnTime: string }) => {
    setDefaultRentalTimes(times);
    if (currentSchedulePreference || !automaticSharedTimes.current) return;
    automaticSharedTimes.current = false;
    setDefaultSharedMode(false);
    setTimeAdjustmentNotice("Times applied to all items. You can now adjust each item separately.");
  };
  const [agreed, setAgreed] = useState(false);
  const [signature, setSignature] = useState("");
  const [lossTheftAgreed, setLossTheftAgreed] = useState(false);
  const [securityConsentContext, setSecurityConsentContext] = useState<string | null>(null);
  const agreementRequest = useRef<string | null>(null);
  const signatureLimit = useRef<number | null>(null);
  const signedContext = useRef<string | null>(null);
  const resetRentalAcceptance = useCallback(() => {
    setDeliveryAgreed(false);
    setAgreed(false);
    setSignature("");
    signatureLimit.current = null;
    signedContext.current = null;
    agreementRequest.current = null;
    setRecovery(null);
  }, []);
  useEffect(() => {
    if (!pickupScheduleExpired) return;
    resetRentalAcceptance();
    setAcceptedDeliveryKey(null);
    setSecurityConsentContext(null);
    setOpenStep(step => step === "03" ? "02" : step);
  }, [pickupScheduleExpired, resetRentalAcceptance]);
  const changeDeliveryPostcode = (value: string) => {
    if (normalizeDeliveryPostcode(value) !== normalizeDeliveryPostcode(deliveryPostcode)) {
      setDq(null);
      setAcceptedDeliveryKey(null);
      resetRentalAcceptance();
    }
    setDeliveryPostcodeOverride(value);
  };
  const changeDeliveryAddress = (value: string) => {
    if (value !== address) {
      setAcceptedDeliveryKey(null);
      resetRentalAcceptance();
    }
    setAddress(value);
  };
  const billingDeliveryCandidate = checkoutBillingAddress(billingAddress, billingPostcode);
  const billingAsDeliveryAddress = !billingDeliveryCandidate.conflict &&
    isCheckoutBillingPostcode(billingPostcode) && billingAddressHasStreetOrLocality(billingAddress, billingPostcode)
    ? checkoutDeliveryAddress(billingDeliveryCandidate.address, billingPostcode) : undefined;
  const useBillingForDelivery = () => {
    if (!billingAsDeliveryAddress || !isCheckoutBillingPostcode(billingPostcode)) return;
    if (normalizeDeliveryPostcode(deliveryPostcode) !== normalizeDeliveryPostcode(billingPostcode)) {
      setDq(null);
      setAcceptedDeliveryKey(null);
      resetRentalAcceptance();
    }
    setDeliveryPostcodeOverride(undefined);
    changeDeliveryAddress(billingAsDeliveryAddress);
    deliveryAddressField.current?.focus({ preventScroll: true });
  };
  const deliveryAddressField = useRef<HTMLTextAreaElement>(null);
  const deliveryRequest = useRef(0);
  const canQuoteDeliveryRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const paymentSubmitting = useRef(false);
  const [setupPhoto, setSetupPhoto] = useState<File | null>(null);
  const [checkoutPhotoRevision, setCheckoutPhotoRevision] = useState(0);
  const previousPaymentSession = useBoundCheckoutPayment(items, membership, promo.applied, hydrated ? draftScope : null);
  const existingPaymentPath = previousPaymentSession
    ? `/checkout/success?session_id=${encodeURIComponent(previousPaymentSession)}`
    : null;
  const [checkoutPhotoError, setCheckoutPhotoError] = useState<string | null>(null);
  const [checkoutPhotoPreparing, setCheckoutPhotoPreparing] = useState(false);
  const checkoutPhotoSelection = useRef(0);
  const checkoutPhotoElement = useRef<HTMLInputElement | null>(null);
  const focusRejectedPhoto = useRef(false);
  useEffect(() => {
    if (openStep !== "01" || !focusRejectedPhoto.current || !checkoutPhotoElement.current) return;
    focusRejectedPhoto.current = false;
    const field = checkoutPhotoElement.current;
    field.focus({ preventScroll: true });
    field.scrollIntoView({ block: "center", behavior: "instant" });
  }, [openStep]);
  const checkoutPhotoOwner = email.trim().toLowerCase();
  useLayoutEffect(() => { checkoutPhotoSelection.current++; }, [draftScope,checkoutPhotoOwner]);
  const checkoutPhotoStage = useRef<CheckoutPhotoStage | null>(null);
  const checkoutPhotoInput = useRef({ photo: setupPhoto, email, scope: draftScope });
  checkoutPhotoInput.current = { photo: setupPhoto, email, scope: draftScope };
  const [err, setErr] = useState<string | null>(null);
  const paymentErrorRef = useRef<HTMLDivElement>(null);
  const paymentFocusOrigin = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!err || openStep !== "03") return;
    const origin = paymentFocusOrigin.current;
    paymentFocusOrigin.current = null;
    if (origin && (document.activeElement === origin || document.activeElement === document.body)) {
      paymentErrorRef.current?.focus({ preventScroll: true });
      paymentErrorRef.current?.scrollIntoView({ block: "center", behavior: "instant" });
    }
  }, [err, openStep]);
  const [recovery,setRecovery]=useState<{key:string;acceptance:string;paymentUncertain?:boolean}|null>(null);
  const [quoteFailure, setQuoteFailure] = useState<{ message: string; retryable: boolean; pausedScope?: string; revision?: number } | null>(null);
  const quoteError = quoteFailure?.message ?? null;
  const quotePaused = quoteError === CHECKOUT_PAUSED_MESSAGE;
  const promoUnavailable = !!promo.applied && quoteError === CHECKOUT_PROMO_UNAVAILABLE_MESSAGE;
  const [accessoryRecovery, setAccessoryRecovery] = useState<AccessoryOfferRecovery | null>(null);
  const [quoteRefreshRevision, setQuoteRefreshRevision] = useState(0);
  function refreshRecoveredListing() {
    void stock.recheck();
    rentalPreview.refreshUnavailablePrice?.();
    if (unavailableListings?.basket === replacementSnapshot) setQuoteRefreshRevision(value => value + 1);
  }
  const [quoted, setQuoted] = useState<{
    key: string;
    signingScope: string;
    requestedAt: QuoteRequestTime;
    offerContext: string;
    value: Awaited<ReturnType<typeof getPriceQuote>>;
  } | null>(null);

  useEffect(() => {
    checkoutPhotoSelection.current++;
    checkoutPhotoStage.current = null;
    setCheckoutPhotoPreparing(false);
    setCheckoutPhotoError(null);
    if (checkoutPhotoElement.current) checkoutPhotoElement.current.value = "";
    setSetupPhoto(null);
  }, [draftScope,checkoutPhotoOwner]);

  useEffect(() => {
    if (!draftScope) return;
    const draft = readCheckoutDraft(browserCheckoutStorage(), draftScope, DRAFT_TERMS);
    furthestStep.current = draft?.stage ?? "01";
    pendingResumeStep.current = furthestStep.current;
    setOpenStep("01");
    const profile = account.me;
    setEmail(draft?.email ?? profile?.email ?? "");
    setName(draft?.name ?? profile?.name ?? "");
    setPhone(draft?.phone ?? profile?.phone ?? "");
    setBillingAddress(draft?.billingAddress ?? profile?.address ?? "");
    setBillingPostcode(draft?.billingPostcode ?? postcodeFromAddress(draft?.billingAddress ?? profile?.address ?? ""));
    setBillingPostcodeTouched(false);
    setFulfilment(draft?.fulfilment ?? "pickup");
    setDeliveryLegs(draft?.deliveryLegs ?? "round_trip");
    setAddress(draft?.address ?? profile?.address ?? "");
    setDeliveryPostcodeOverride(draft?.deliveryPostcode);
    if (!deliveryChatPrefillApplied.current && typeof window !== "undefined") {
      const prefill = gafferDeliveryCheckoutPrefill(window.location.search);
      if (prefill) {
        deliveryChatPrefillApplied.current = true;
        setFulfilment("delivery");
        setDeliveryLegs(prefill.legs);
        setDeliveryPostcodeOverride(prefill.postcode);
        const params = new URLSearchParams(window.location.search);
        params.delete("deliveryLegs");
        params.delete("deliveryPostcode");
        const query = params.toString();
        const nextUrl = `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`;
        window.history.replaceState(window.history.state, "", nextUrl);
      }
    }
    setProtection(draft?.protection ?? "verify");
    setSchedulePreference(draft?.schedulePreference);
    setUseAccountCredit(draft?.useAccountCredit??false);
    setAgreed(draft?.agreed ?? false);
    const restoredConsentContext = typeof draft?.securityConsentContext === "string" && draft.securityConsentContext.startsWith("checkout-consent-v2:")
      ? draft.securityConsentContext
      : null;
    setSecurityConsentContext(restoredConsentContext);
    setDeliveryAgreed(false); setAcceptedDeliveryKey(null);
    setSignature(""); setDq(null); setBillingDeliveryQuote(null); setQuotingKey(null); setRecovery(null); setQuoted(null);
    agreementRequest.current = null; membershipRequest.current = null;
    deliveryRequest.current++;
    setRestoredScope(draftScope);
  }, [draftScope]);

  useEffect(() => {
    if (!draftReady || pendingResumeStep.current !== null) return;
    // Reviewing an earlier step should not lose progress. Restoration still
    // checks which steps are valid with the current details and schedule.
    if (openStep === "03" || (openStep === "02" && furthestStep.current === "01")) {
      furthestStep.current = openStep;
    }
    saveCheckoutDraft(browserCheckoutStorage(), draftScope!, DRAFT_TERMS, {
      email, name, phone, billingAddress, billingPostcode, fulfilment, deliveryLegs, address, deliveryPostcode: deliveryPostcodeOverride, protection,
      agreed, deliveryAgreed, useAccountCredit, securityConsentContext, schedulePreference: currentSchedulePreference,
      stage: furthestStep.current,
    });
  }, [draftReady, draftScope, email, name, phone, billingAddress, billingPostcode, fulfilment, address,
    deliveryPostcodeOverride, protection, agreed, deliveryAgreed, useAccountCredit, securityConsentContext, deliveryLegs, openStep, currentSchedulePreference]);

  useEffect(() => {
    const profile = account.me;
    if (!profile) return;
    setEmail(v => v || profile.email);
    setName(v => v || profile.name || "");
    setPhone(v => v || profile.phone || "");
    setBillingAddress(v => v || profile.address || "");
    setBillingPostcode(v => v || postcodeFromAddress(profile.address ?? ""));
    setAddress(v => v || profile.address || "");
  }, [account.me?.email]);
  const timedDeliveryPricing = checkoutSettings?.deliveryTimedTripPricing === true;
  const deliveryPricingVersion = timedDeliveryPricing ? TIMED_DELIVERY_PRICING_VERSION : undefined;
  const deliveryScheduleReady = allItemTimes && !invalidTimeOrder;
  const billing = checkoutBillingAddress(billingAddress, billingPostcode);
  const detailsDeliveryPreview = openStep === "01";
  const quoteDeliveryPostcode = detailsDeliveryPreview ? detailsDeliveryPostcode : deliveryPostcode;
  const normalizedQuotePostcode = detailsDeliveryPreview && billing.conflict ? "" : normalizeDeliveryPostcode(quoteDeliveryPostcode);
  const deliveryGroups = useMemo(() => groupDeliveryItems(items.map(item => ({
    listingId: item.listingId, start: ms(item.start), end: ms(item.end),
    pickupTime: item.pickupTime, returnTime: item.returnTime,
  })), timedDeliveryPricing), [items, timedDeliveryPricing]);
  const selectedComponentIndex = componentSelection ? items.findIndex(item => item.key === componentSelection.key) : -1;
  const deliveryReplacementItems = componentSelection ? items.map((item, index) => ({
    listingId: item.listingId as any, start: ms(item.start), end: ms(item.end),
    pickupTime: item.pickupTime, returnTime: item.returnTime,
    ...(index === selectedComponentIndex ? { componentReplacementOptionId: componentSelection.optionId } : {}),
  })) : null;
  const deliveryKeyFor = (postcode: string) => JSON.stringify({
    deliveryPostcode: postcode,
    groups: deliveryGroups,
    deliveryLegs,
    deliveryPricingVersion,
    itemTimes: items.map(item => [item.key, item.pickupTime, item.returnTime]),
    replacementItems: deliveryReplacementItems,
  });
  const deliveryKey = deliveryKeyFor(normalizeDeliveryPostcode(deliveryPostcode));
  const estimateKey = deliveryKeyFor(normalizedQuotePostcode);
  // Comparing prices at another postcode never replaces the chosen delivery quote.
  const usingSeparateBillingEstimate = detailsDeliveryPreview && estimateKey !== deliveryKey;
  const displayedDeliveryQuote = usingSeparateBillingEstimate ? billingDeliveryQuote : dq;
  const matchedDeliveryAddress = checkoutDeliveryAddress(address, deliveryPostcode);
  const deliveryAcceptanceKey = JSON.stringify({deliveryKey,address:matchedDeliveryAddress});
  const previousDeliveryKey = useRef<string | null>(null);
  useEffect(() => {
    if (!draftReady) return;
    if (previousDeliveryKey.current !== null && previousDeliveryKey.current !== deliveryAcceptanceKey) setDeliveryAgreed(false);
    previousDeliveryKey.current = deliveryAcceptanceKey;
  }, [deliveryAcceptanceKey, draftReady]);
  const deliveryConsent = deliveryAgreed && acceptedDeliveryKey === deliveryAcceptanceKey;
  const quoting = checkout.enabled && quotingKey === estimateKey;
  const freshDeliveryQuote = checkout.enabled && isFreshCheckoutDeliveryQuote(dq, deliveryKey);
  const freshDisplayedDeliveryQuote = checkout.enabled && isFreshCheckoutDeliveryQuote(displayedDeliveryQuote, estimateKey);
  const deliveryQuoteCurrent = fulfilment === "delivery" && freshDeliveryQuote;
  const deliveryPricesAreTimed = freshDeliveryQuote && dq.pricingVersion === TIMED_DELIVERY_PRICING_VERSION;
  const deliveryQuoteMatchesSchedule = deliveryQuoteCurrent && deliveryScheduleReady && (!timedDeliveryPricing || deliveryPricesAreTimed);
  const deliveryIsEstimate = !deliveryScheduleReady || (timedDeliveryPricing && !deliveryPricesAreTimed);
  const deliveryOptionPricesReady = freshDisplayedDeliveryQuote && displayedDeliveryQuote.groups.every((group: { oneWayFee?: number; roundTripFee?: number }) =>
    Number.isSafeInteger(group.oneWayFee) && Number.isSafeInteger(group.roundTripFee));
  const deliveryDateLabel = (value: number) => new Date(value).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Europe/London" });
  const deliveryPeriodLabel = (start: number, end: number) => start === end ? deliveryDateLabel(start) : `${deliveryDateLabel(start)}–${deliveryDateLabel(end)}`;

  const billingPostcodeError = billing.conflict ? "The postcodes differ. Update the billing address or postcode to match." : billingPostcodeTouched && !isCheckoutBillingPostcode(billingPostcode) ? "Enter your billing postcode or postal code (at least 2 letters or numbers)." : null;
  const emailValid = validAccountEmail(email.trim());
  const signedInEmail = account.me?.email;
  const accountEmailMismatch = !!signedInEmail && signedInEmail.trim().toLowerCase() !== email.trim().toLowerCase();
  const emailError = !emailValid && email.trim() ? "Enter one valid email address." : accountEmailMismatch ? "Use the email on your account." : null;
  const phoneValid = isCheckoutPhone(phone);
  // Checkout photos are mandatory for new renters even if the public settings query
  // is temporarily missing or stale. Only a verified account's owned avatar can
  // waive the upload; private verification portraits are never reused here.
  const checkoutPhotoNeeded = !account.me?.canReuseCheckoutPhoto;
  const billingAddressValid = billing.address.length >= 10 && billingAddressHasStreetOrLocality(billingAddress, billingPostcode);
  const detailsDone = emailValid && !accountEmailMismatch && phoneValid && name.trim().length >= 3 && billingAddressValid && isCheckoutBillingPostcode(billingPostcode) && !billing.conflict && (!checkoutPhotoNeeded || !!setupPhoto);
  const detailsGuidance = [accountEmailMismatch ? "your account email" : !emailValid && "a valid email", name.trim().length < 3 && "your full name", !phoneValid && "a valid phone number", !billingAddressValid && "your full billing address", !isCheckoutBillingPostcode(billingPostcode) && "a valid billing postcode", billing.conflict && "matching billing postcodes", checkoutPhotoNeeded && !setupPhoto && "a profile photo"].filter((value): value is string => !!value);
  const quotedPostcode = normalizeDeliveryPostcode(deliveryPostcode);
  const formattedDeliveryPostcode = formatDeliveryPostcode(deliveryPostcode);
  const deliveryAddressMatches = !!matchedDeliveryAddress;
  const addressPostcode = postcodeFromAddress(address);
  const suggestedDeliveryPostcode = addressPostcode && addressPostcode !== quotedPostcode ? formatDeliveryPostcode(addressPostcode) : "";
  const deliveryAddressError = !address.trim() || deliveryAddressMatches ? null : !quotedPostcode
    ? "Choose a delivery postcode above."
    : deliveryAddressHasConflictingPostcode(address, deliveryPostcode)
      ? "Use one postcode matching your delivery quote."
      : "Enter the full delivery address, or include the postcode with a named property.";
  const rentalTimesReady = allItemTimes && !invalidTimeOrder && !sharedTimesMismatch;
  const fulfilmentDone =
    rentalTimesReady && (fulfilment === "pickup" ||
      (deliveryQuoteMatchesSchedule && deliveryAddressMatches && deliveryConsent));
  const fulfilmentGuidance = [!allItemTimes && "pickup and return times", invalidTimeOrder && "a return time after pickup", sharedTimesMismatch && "matching times for all items", fulfilment === "delivery" && deliveryScheduleReady && !deliveryQuoteMatchesSchedule && "a delivery quote", fulfilment === "delivery" && !deliveryAddressMatches && "the delivery address", fulfilment === "delivery" && deliveryQuoteMatchesSchedule && !deliveryConsent && "acceptance of the delivery terms"].filter((value): value is string => !!value);
  useEffect(() => {
    if (!draftReady || hydrated === false || pendingResumeStep.current === null) return;
    const requested = pendingResumeStep.current;
    pendingResumeStep.current = null;
    setOpenStep(!detailsDone ? "01" : requested === "03" && fulfilmentDone ? "03" : requested === "01" ? "01" : "02");
  }, [draftReady, hydrated, detailsDone, fulfilmentDone]);
  const priceArgs = {
    items: items.map((i) => ({
      listingId: i.listingId as any, title: i.title, start: ms(i.start), end: ms(i.end),
      qty: 1, total: i.total, deposit: i.deposit, offerType: i.offerType,pickupTime:i.pickupTime,returnTime:i.returnTime,
    })),
    token: account.token && account.me ? account.token : undefined,
    selectedMembership: membership ? {tier:membership.tier,intro:membership.intro} : undefined,
    customerEmail: email || account.me?.email || "",
    securityCustomer: account.token && account.me && checkoutSettings?.setupIntentSecurityEnabled === false &&
      (checkoutSettings.cardHoldSecurityEnabled || checkoutSettings.assessmentSecurityEnabled)
      ? { name, billingAddress: billing.address }
      : undefined,
    fulfilment,
    deliveryLegs: fulfilment === "delivery" ? deliveryLegs : undefined,
    deliveryPricingVersion: (fulfilment === "delivery" ? deliveryPricingVersion : undefined) as typeof deliveryPricingVersion,
    address: fulfilment === "delivery" ? matchedDeliveryAddress : undefined,
    deliveryPostcode: fulfilment === "delivery" && formattedDeliveryPostcode ? formattedDeliveryPostcode : undefined,
    deliveryFee: deliveryQuoteCurrent ? dq.fee : undefined,
    promoCode: promo.applied ?? undefined,
    protection,useAccountCredit,
  };
  const deliveryBenefitKey=JSON.stringify({proof:displayedDeliveryQuote?.ok?displayedDeliveryQuote.previewProof:null,items:priceArgs.items,token:priceArgs.token,account:account.me,email:priceArgs.customerEmail,membership:priceArgs.selectedMembership,promo:priceArgs.promoCode,protection,useAccountCredit,deliveryPricingVersion});
  const [deliveryBenefitPreview,setDeliveryBenefitPreview]=useState<{key:string;oneWay:number;roundTrip:number}|null>(null);
  const [deliveryBenefitFailure,setDeliveryBenefitFailure]=useState<string|null>(null);
  const [deliveryBenefitRevision,setDeliveryBenefitRevision]=useState(0);
  useEffect(()=>{
    setDeliveryBenefitFailure(null);
    if (!draftReady || !account.token || !account.me || componentSelection || !freshDisplayedDeliveryQuote || !displayedDeliveryQuote.previewProof) {setDeliveryBenefitPreview(null);return;}
    let current=true;
    const {deliveryFee:_deliveryFee,securityCustomer:_securityCustomer,address:_address,...input}=priceArgs;
    void withCheckoutReadDeadline(getDeliveryBenefitPreview({...input,fulfilment:"delivery",deliveryPricingVersion,deliveryPostcode:normalizedQuotePostcode,previewProof:displayedDeliveryQuote.previewProof}),"Member delivery estimate timed out").then(result=>{
      if (!current) return;
      if (Number.isFinite(result.oneWay) && result.oneWay>=0 && Number.isFinite(result.roundTrip) && result.roundTrip>=0) {
        setDeliveryBenefitPreview({key:deliveryBenefitKey,oneWay:result.oneWay,roundTrip:result.roundTrip});
      } else {
        setDeliveryBenefitPreview(null);
        setDeliveryBenefitFailure(deliveryBenefitKey);
      }
    }).catch(()=>{if(current){setDeliveryBenefitPreview(null);setDeliveryBenefitFailure(deliveryBenefitKey)}});
    return ()=>{current=false};
  },[deliveryBenefitKey,deliveryBenefitRevision,estimateKey,draftReady,account.token,account.me?._id,componentSelection,freshDisplayedDeliveryQuote,normalizedQuotePostcode,getDeliveryBenefitPreview]);
  const currentDeliveryBenefit=deliveryBenefitPreview?.key===deliveryBenefitKey && freshDisplayedDeliveryQuote?deliveryBenefitPreview:null;
  const deliveryBenefitsNeedRetry=deliveryBenefitFailure===deliveryBenefitKey && freshDisplayedDeliveryQuote;
  const retryDeliveryBenefits=()=>{setDeliveryBenefitFailure(null);setDeliveryBenefitRevision(value=>value+1)};
  const deliveryBenefitRecovery=deliveryBenefitsNeedRetry && (
    <p role="status" className="mt-2 flex flex-wrap items-center gap-x-3 text-xs text-white/70">
      <span>Member savings couldn’t be checked. These prices are before savings.</span>
      <button type="button" className="min-h-11 font-medium text-[#edc7a1] underline underline-offset-4" onClick={retryDeliveryBenefits}>Retry member prices</button>
    </p>
  );
  const deliveryOptions = [
    { legs: "one_way", label: "One-way delivery", detail: "Return in Trafalgar Square", fee: "oneWayFee", memberFee: "oneWay" },
    { legs: "round_trip", label: "Delivery + collection", detail: "Courier both ways", fee: "roundTripFee", memberFee: "roundTrip" },
  ] as const;
  const previewDeliveryPrice = (option: (typeof deliveryOptions)[number]) =>
    formatGbp(currentDeliveryBenefit?.[option.memberFee] ?? displayedDeliveryQuote.groups.reduce((total: number, group: Record<string, number>) => total + group[option.fee], 0));
  const replacementInput = selectedComponentIndex < 0 ? null : {
    items: priceArgs.items.map((item, index) => ({ ...item, ...(index === selectedComponentIndex ? { componentReplacementOptionId: componentSelection!.optionId } : {}) })),
    token: priceArgs.token, selectedMembership: priceArgs.selectedMembership ? {...priceArgs.selectedMembership, termsVersion: MEMBERSHIP_TERMS_VERSION} : undefined, useAccountCredit,
    customer: { email: email.trim(), name: name.trim(), phone: phone.trim(), billingAddress: billing.address, billingPostcode: billingPostcode.trim() },
    fulfilment, deliveryLegs: priceArgs.deliveryLegs, deliveryPricingVersion: priceArgs.deliveryPricingVersion, address: priceArgs.address, deliveryPostcode: priceArgs.deliveryPostcode,
    pickupTime: effectivePickupTime, returnTime: effectiveReturnTime, promoCode: priceArgs.promoCode, protection,
  };
  const replacementInputKey = replacementInput ? JSON.stringify(replacementInput) : null;
  const activeReplacementInputKey = useRef<string | null>(null);
  activeReplacementInputKey.current = replacementInputKey;
  useEffect(() => { setAcceptedReplacement(previous => previous?.inputKey === replacementInputKey ? previous : null); }, [replacementInputKey]);
  useEffect(() => {
    if (!acceptedReplacement) return;
    const expire = () => {
      if (Date.now() >= acceptedReplacement.quote.expiresAt) setAcceptedReplacement(previous => previous === acceptedReplacement ? null : previous);
    };
    const timer = window.setTimeout(expire, Math.max(0, acceptedReplacement.quote.expiresAt - Date.now()));
    document.addEventListener("visibilitychange", expire);
    window.addEventListener("focus", expire);
    return () => { window.clearTimeout(timer); document.removeEventListener("visibilitychange", expire); window.removeEventListener("focus", expire); };
  }, [acceptedReplacement]);
  const replacementSummary = replacementInputKey && acceptedReplacement?.inputKey === replacementInputKey && acceptedReplacement.quote.expiresAt > Date.now() ? acceptedReplacement.quote.review : null;
  const replacementCheckout = process.env.NEXT_PUBLIC_COMPONENT_REPLACEMENT_CHECKOUT_EXPERIMENT === "true" && !!componentSelection && !!replacementSummary && !!acceptedReplacement && !!replacementSummary.funding;
  const replacementReviewReady = rentalTimesReady && (fulfilment === "pickup" || deliveryAddressMatches);
  const focusReplacementReview = useRef(false);
  const replacementReviewRef = useRef<HTMLDivElement>(null);
  const replacementReviewTrigger = useRef<HTMLElement | null>(null);
  const reviewComponent = process.env.NEXT_PUBLIC_COMPONENT_REPLACEMENT_REVIEW === "true" && checkout.enabled && detailsDone && replacementReviewReady && !account.loading && (!account.token || !!account.me)
    ? (key: string, optionId: string) => {
        focusReplacementReview.current = true;
        if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body &&
            !replacementReviewRef.current?.contains(document.activeElement)) {
          replacementReviewTrigger.current = document.activeElement;
        }
        if (componentSelection?.key === key && componentSelection.optionId === optionId) {
          replacementReviewRef.current?.focus();
          focusReplacementReview.current = false;
        } else {
          setComponentSelection({ key, optionId });
        }
      } : undefined;
  useEffect(() => {
    if (!componentSelection && replacementReviewTrigger.current) {
      const trigger = replacementReviewTrigger.current;
      replacementReviewTrigger.current = null;
      if (trigger.isConnected) trigger.focus();
    }
    if (focusReplacementReview.current && replacementReviewRef.current) {
      replacementReviewRef.current.focus();
      focusReplacementReview.current = false;
    }
  }, [componentSelection, replacementInputKey]);
  const reuseStarts=verificationPickupInstants({lineItems:items.map(item=>({start:ms(item.start),pickupTime:item.pickupTime}))}) ?? [];
  const { data: reuseVerification } = useOptionalConvexQuery(api.accounts.checkoutVerification,account.token && account.me && signature.trim() && billing.address && !billing.conflict && reuseStarts.length && reuseStarts.every(Number.isFinite)
    ? {token:account.token,name:signature,address:billing.address,starts:reuseStarts} : "skip");
  const reuseVerificationFresh=useFreshVerification(reuseVerification?.proofExpiresAt);
  const quoteContext = {
    creditReservation: creditAvailability?.available ?? null,
    policy: {
      setupIntent: checkoutSettings?.setupIntentSecurityEnabled,
      cardHold: checkoutSettings?.cardHoldSecurityEnabled,
      assessment: checkoutSettings?.assessmentSecurityEnabled,
      deposit: checkoutSettings?.refundableDepositEnabled,
      cancellation: checkoutSettings?.cancellationProtectionEnabled,
    },
    account: accountPricingContext(account.me),
    rentalDay,
    pickupClockHour: basketPickupClockHour,
    listingStatus: items.map(item => item.marketingOnly === true),
  };
  const quoteKey = JSON.stringify({ ...priceArgs, ...quoteContext, refresh: quoteRefreshRevision });
  const quoteSigningScope = JSON.stringify({ ...priceArgs, deliveryFee: undefined, ...quoteContext });
  const retryingPausedQuote = quotePaused && quoteFailure?.pausedScope === quoteSigningScope && quoteFailure.revision !== quoteRefreshRevision;
  const offerContext = membershipOfferContext({ ...priceArgs, quotedDeliveryFee: deliveryQuoteCurrent ? dq.fee : null, account: accountPricingContext(account.me) });
  const matchingQuote = checkout.enabled && !quoteFailure && quoted?.key === quoteKey ? quoted : null;
  const currentQuote = matchingQuote && (!matchingQuote.value.quoteProof || quoteProofRefreshDelay(matchingQuote.requestedAt) > 0)
    ? matchingQuote.value
    : null;
  const liveCreditAmount = creditAvailability?.status === "available" && creditAvailability.accountId === account.me?._id
    ? creditAvailability.available
    : 0;
  const canChooseAccountCredit = liveCreditAmount > 0 && (!currentQuote || currentQuote.availableAccountCredit > 0);
  const lastRenewedQuote = useRef<typeof quoted>(null);
  const refreshExpiredQuote = useCallback((quote: typeof quoted) => {
    if (!quote?.value.quoteProof || quoteProofRefreshDelay(quote.requestedAt) > 0) return false;
    if (lastRenewedQuote.current !== quote) {
      lastRenewedQuote.current = quote;
      setQuoteRefreshRevision(revision => revision + 1);
    }
    return true;
  }, []);
  useEffect(() => {
    if (!matchingQuote?.value.quoteProof) return;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      clearTimeout(timer);
      if (!refreshExpiredQuote(matchingQuote))
        timer = setTimeout(check, Math.ceil(quoteProofRefreshDelay(matchingQuote.requestedAt)));
    };
    check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [matchingQuote, refreshExpiredQuote]);
  const unsignedQuote = !!currentQuote && !currentQuote.quoteProof;
  const deliveryEstimateNeedsAddress = unsignedQuote && fulfilment === "delivery" && !deliveryAddressMatches;
  const deliveryEstimateNeedsTimes = unsignedQuote && fulfilment === "delivery" && timedDeliveryPricing && !deliveryScheduleReady;
  const unsignedDeliveryEstimate = deliveryEstimateNeedsAddress || deliveryEstimateNeedsTimes;
  const quoteProofUnavailable = unsignedQuote && !unsignedDeliveryEstimate;
  const deliveryQuoteFailed = checkout.enabled && fulfilment === "delivery" && dq?.ok === false && dq.key === deliveryKey;
  const deliveryQuoteRetryable = deliveryQuoteFailed && dq.retryable === true;
  const quoteUnavailable = !!quoteFailure || deliveryQuoteFailed;
  const quoteNeedsPostcode = fulfilment === "delivery" && !quotedPostcode && !quoteUnavailable;
  const quoteBlockedByUnavailableItems = unavailableGroups.length > 0 && !replacementCheckout;
  const cardSetupOnly = !membership && !componentSelection && !!currentQuote?.quoteProof && currentQuote.combinedTotalDue === 0;
  const displayedTotalDue = !checkout.enabled ? "Checkout paused"
    : replacementCheckout ? formatGbp(replacementSummary!.amounts.totalDuePence / 100)
    : quoteBlockedByUnavailableItems ? "—"
    : currentQuote ? formatGbp(currentQuote.combinedTotalDue)
    : quoteUnavailable || quoteNeedsPostcode ? "—" : "Calculating…";
  // Keep the last quote only as a labelled display reference while a changed
  // basket is being requoted. It never participates in payment eligibility.
  // This preview never becomes the billing quote or enables payment.
  const membershipDisplayQuote = currentQuote ?? rentalPreview.quote;
  const membershipRecommendations = membershipRecommendationPreview(membershipRecommendationCache.current, offerContext, !!quoteError);
  const displayedRecommendations = membershipRecommendations?.length ? membershipRecommendations : rentalPreview.recommendations?.length ? rentalPreview.recommendations : membershipDisplayQuote?.recommendations ?? [];
  useEffect(() => {
    if (!membership && displayedRecommendations.length) membershipRecommendationCache.current={offerContext,recommendations:displayedRecommendations};
  }, [displayedRecommendations, membership, offerContext]);
  const equipmentValue = currentQuote?.replacementValue ?? depositTotal ?? null;
  useEffect(() => { if (equipmentValue !== null && equipmentValue < 1000 && protection === "deposit") setProtection("verify"); }, [equipmentValue, protection]);

  useEffect(() => {
    if (!checkout.enabled) {
      setQuoteFailure(null);
      setQuoted(null);
      return;
    }
    setQuoteFailure(previous => previous?.pausedScope === quoteSigningScope ? previous : null);
    if (!draftReady || !priceArgs.items.length || (fulfilment === "delivery" && (!deliveryQuoteCurrent || !quotedPostcode))) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      const requestedAt = { wall: Date.now(), monotonic: performance.now() };
      void quoteWhileRentalCheckoutEnabled(checkoutEnabledRef.current, () =>
        withActionDeadline(getPriceQuote(priceArgs), "The rental price check took too long. Please try again.")).then((value) => {
        if (!cancelled) {
          setQuoteFailure(null);
          setAccessoryRecovery(null);
          setUnavailableListings(null);
          if (!membership && value.recommendations?.length) membershipRecommendationCache.current={offerContext,recommendations:value.recommendations};
          setQuoted({ key: quoteKey, signingScope: quoteSigningScope, requestedAt, offerContext, value });
          if (shouldResetMembershipPreference(membership, value)) {
            setMembership(null);
            membershipRequest.current = null;
            return;
          }
        }
      }).catch((e: any) => {
        if (!cancelled) {
          const indices = unavailableCheckoutListingIndices(e, items.length);
          if (indices.length) setUnavailableListings({ basket: replacementSnapshot, indices });
          setAccessoryRecovery(accessoryOfferRecovery(e, items, draftScope));
          if (fulfilment === "delivery" && e?.data?.code === DELIVERY_QUOTE_CHANGED) {
            setDq(null);
            resetRentalAcceptance();
            setOpenStep(step => step === "03" ? "02" : step);
          } else if (fulfilment === "delivery" && e?.data?.code === DELIVERY_QUOTE_UNAVAILABLE) {
            const retryable = e.data.retryable === true;
            setDq({ ok: false, reason: checkoutQuoteError(e, "We couldn’t check delivery prices. Please try again."), key: deliveryKey, retryable });
            if (!retryable) {
              resetRentalAcceptance();
              setOpenStep(step => step === "03" ? "02" : step);
            }
          } else {
            const message = checkoutQuoteError(e, "Could not calculate this rental total.");
            const retryable = checkoutQuoteCanRetry(e);
            setQuoteFailure(previous => {
              if (message === CHECKOUT_PAUSED_MESSAGE || (retryable && previous?.pausedScope === quoteSigningScope)) {
                return { message: CHECKOUT_PAUSED_MESSAGE, retryable: false, pausedScope: quoteSigningScope, revision: quoteRefreshRevision };
              }
              return { message, retryable };
            });
          }
        }
      });
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [quoteKey, getPriceQuote, draftReady, checkout.enabled]);

  const beginCheckoutSent = useRef(false);
  useEffect(() => {
    if (!currentQuote || !items.length) return;
    const value = currentQuote.combinedTotalDue;
    const lines = items.map((item, index) => ({
      item_id: item.listingId,
      item_name: currentQuote.items[index]?.title ?? item.title,
      price: currentQuote.items[index]?.total ?? item.total,
      quantity: 1,
      rental_days: item.days,
    }));
    const send = () => {
      if (beginCheckoutSent.current) return;
      if (trackBeginCheckout({ value, items: lines })) beginCheckoutSent.current = true;
    };
    send();
    window.addEventListener(ANALYTICS_CONSENT_EVENT, send);
    return () => window.removeEventListener(ANALYTICS_CONSENT_EVENT, send);
  }, [currentQuote, items]);

  // Reading the documents and signing the current order are separate. Changes
  // to the order invalidate the signature/attempt. Consent is bound to the
  // current quote and resets whenever its price or security terms change.
  // Refreshes can briefly remove the current quote without changing the order.
  // Retain the last terms only for signature comparison, never to enable Pay.
  const signingQuote = checkout.enabled && (!deliveryQuoteFailed || deliveryQuoteRetryable) && (!quoteFailure || quoteFailure.retryable) &&
    quoted?.signingScope === quoteSigningScope && quoted.value.quoteProof ? quoted.value : null;
  const signingContext = JSON.stringify({ quoteScope: quoteSigningScope, componentSelection, photoRevision: checkoutPhotoNeeded ? checkoutPhotoRevision : null, replacementQuote: replacementSummary && acceptedReplacement ? { id: acceptedReplacement.quote.quoteId, expiresAt: acceptedReplacement.quote.expiresAt, review: replacementSummary } : null, name, phone, billingAddress:billing.address, billingPostcode, pickupTime:effectivePickupTime, returnTime:effectiveReturnTime,
    deliveryAgreed: deliveryConsent, deliveryFee: signingQuote?.quotedDeliveryFee, due: signingQuote?.combinedTotalDue, quoteSemantic:signingQuote?.quoteSemantic, useAccountCredit,policy: signingQuote?.securityPolicyVersion, cancellationProtection:signingQuote?.cancellationProtectionEnabled, savedCardLimit: signingQuote?.savedCardLimit, deposit: signingQuote?.depositAmount, hold: signingQuote?.depositHoldAmount });
  const authoritativeContext = JSON.stringify([signingContext,currentQuote?.quoteProof,account.token,membership?.termsAccepted]);
  const latestAuthoritativeContext = useRef(authoritativeContext);
  useEffect(() => { latestAuthoritativeContext.current = authoritativeContext; }, [authoritativeContext]);
  const previousMembershipQuote = useRef<string | null>(null);
  useEffect(() => {
    if (!AUTHORITATIVE_CHECKOUT_CUTOVER) return;
    const next = currentQuote?.quoteProof ?? null;
    if (previousMembershipQuote.current !== next) {
      if (membership?.termsAccepted) setMembership({ ...membership, termsAccepted:false });
      membershipRequest.current = null;
      previousMembershipQuote.current = next;
    }
  }, [currentQuote?.quoteProof, membership, setMembership]);
  useEffect(() => { setSignature(""); agreementRequest.current = null; setRecovery(null); }, [signingContext]);
  useEffect(() => { if (componentSelection) setAgreed(false); }, [componentSelection, acceptedReplacement?.quote.quoteId]);
  useEffect(() => { agreementRequest.current = null; }, [signature, agreed]);
  useEffect(() => {
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) { setSignature(""); agreementRequest.current = null; setRecovery(null); }
    };
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, []);

  const futureChargeLimit = replacementCheckout ? replacementSummary!.security.savedCardLimitPence / 100 : currentQuote?.savedCardLimit ?? (equipmentValue === null ? Number.NaN : checkoutSettings?.setupIntentSecurityEnabled === true ? immediateClaimSecurityLimit(equipmentValue) : checkoutSettings?.setupIntentSecurityEnabled === false ? setupIntentSecurityLimit(equipmentValue) : savedCardChargeLimit(equipmentValue));
  const refundablePolicy = hasCashDepositPolicy(currentQuote?.securityPolicyVersion);
  const assessmentPolicy=currentQuote?.securityPolicyVersion===ASSESSMENT_SECURITY_POLICY_VERSION;
  const signingPolicy = replacementCheckout ? replacementSummary!.security.policy : currentQuote?.securityPolicyVersion;
  const cardHoldPolicy=isCardHoldSecurityPolicy(signingPolicy);
  const setupIntentPolicy=isSetupIntentSecurityPolicy(signingPolicy);
  const v39Checkout = !replacementCheckout && agreementsForSecurityPolicy(signingPolicy, currentQuote?.cancellationProtectionEnabled).some(document => document.kind === "rental-agreement" && document.version === "2026-12-v39");
  const [acceptanceAudit, setAcceptanceAudit] = useState<{ ip?: string | null; userAgent?: string | null; deviceFingerprint?: string | null }>({});
  useEffect(() => {
    if (!v39Checkout) return;
    let live = true;
    fetch("/api/acceptance-audit", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(data => { if (live && data) setAcceptanceAudit(data); }).catch(() => {});
    return () => { live = false; };
  }, [v39Checkout]);
  const rentalAgreements = replacementCheckout
    ? replacementSummary!.documents
    : agreementsForSecurityPolicy(signingPolicy, currentQuote?.cancellationProtectionEnabled);
  const deliveryAgreementVersion = replacementCheckout
    ? rentalAgreements.find(document => document.kind === "delivery-disclaimer")?.version
    : DELIVERY_TERMS_VERSION;
  const replacementAgreementsReady = !replacementCheckout || (
    CHECKOUT_AGREEMENT_GROUPS.every(group => checkoutAgreementBundleHref(group.id, rentalAgreements.filter(document => (group.kinds as readonly string[]).includes(document.kind)))) &&
    (fulfilment !== "delivery" || Boolean(deliveryAgreementVersion))
  );
  // Immediate-claim policies share SetupIntent mechanics, but remain
  // fail-closed until their exact legal and backend versions are released.
  const releasedSetupIntentPolicy = setupIntentPolicy && [SETUP_INTENT_SECURITY_POLICY_VERSION, IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION].includes(currentQuote?.securityPolicyVersion ?? "");
  const expectedSetupIntentLimit = equipmentValue === null ? null : currentQuote?.securityPolicyVersion === IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION ? immediateClaimSecurityLimit(equipmentValue) : setupIntentSecurityLimit(equipmentValue);
  const savedCardQuoteReady = RENTAL_DRAFT_RELEASE_READY && !!currentQuote && (currentQuote.securityPolicyVersion === SECURITY_POLICY_VERSION || refundablePolicy || cardHoldPolicy || releasedSetupIntentPolicy) && Number.isFinite(currentQuote.savedCardLimit) && (cardHoldPolicy ? currentQuote.depositAmount === 0 && currentQuote.savedCardLimit === 0 && [0,50,100,200].includes(currentQuote.depositHoldAmount) : releasedSetupIntentPolicy ? currentQuote.savedCardLimit === expectedSetupIntentLimit && currentQuote.depositAmount === 0 && currentQuote.depositHoldAmount === 0 : (refundablePolicy ? [0,20,50,100].includes(currentQuote.depositAmount) : currentQuote.depositAmount === 0) && currentQuote.depositHoldAmount === 0);
  // Do not persist quoteKey here: it includes private checkout inputs such as
  // account tokens, email and delivery address. This fingerprint binds consent
  // to the current basket and legal/security terms using only non-secret data.
  const currentSecurityConsentContext = currentQuote ? `checkout-consent-v2:${JSON.stringify({
    items: items.map(item => ({ listingId:item.listingId, start:item.start, end:item.end, pickupTime:item.pickupTime ?? null, returnTime:item.returnTime ?? null, total:item.total, deposit:item.deposit, offerType:item.offerType ?? null })),
    membership: membership ? { tier:membership.tier, intro:membership.intro } : null,
    customerType: account.me ? "account" : "guest",
    // Photo-use consent covers the uploaded profile photo generally. The
    // transient selection counter is not a stable legal-terms identity across
    // reloads; signingContext and the payment guards still bind the photo.
    fulfilment,
    deliveryLegs: fulfilment === "delivery" ? deliveryLegs : null,
    deliveryFee: deliveryQuoteCurrent ? dq.fee : null,
    deliveryAgreed: fulfilment === "delivery" && deliveryConsent,
    due: currentQuote.combinedTotalDue,
    quoteSemantic: currentQuote.quoteSemantic,
    policy: currentQuote.securityPolicyVersion,
    limit: currentQuote.savedCardLimit,
    deposit: currentQuote.depositAmount,
    hold: currentQuote.depositHoldAmount,
    cancellationProtection: currentQuote.cancellationProtectionEnabled,
    documents: rentalAgreements.map(({ kind, version }) => ({ kind, version })),
  })}` : null;
  const securityConsentMatchesQuote = !!currentSecurityConsentContext && securityConsentContext === currentSecurityConsentContext;
  const replacementConsentContext = replacementCheckout ? `replacement-consent-v1:${acceptedReplacement!.quote.quoteId}` : null;
  const effectiveConsentContext = replacementConsentContext ?? currentSecurityConsentContext;
  const effectiveConsentMatches = !!effectiveConsentContext && securityConsentContext === effectiveConsentContext;
  const agreedToCurrentQuote = (!componentSelection || replacementCheckout) && agreed && effectiveConsentMatches;
  useEffect(() => {
    if (!draftReady || !effectiveConsentContext) return;
    if (securityConsentContext !== effectiveConsentContext) setAgreed(false);
    setSecurityConsentContext(effectiveConsentContext);
  }, [draftReady, effectiveConsentContext, securityConsentContext]);
  const signDone = (!componentSelection || replacementCheckout) && agreedToCurrentQuote && signature.trim().length > 2 && signatureLimit.current === futureChargeLimit && signedContext.current === signingContext && (!v39Checkout || cardHoldPolicy || lossTheftAgreed);
  const agreementQuoteReady = draftReady && (replacementCheckout ? RENTAL_DRAFT_RELEASE_READY && replacementAgreementsReady && effectiveConsentMatches : !componentSelection && savedCardQuoteReady && !!currentQuote?.quoteProof && !!currentQuote.quoteSemantic && securityConsentMatchesQuote);
  const agreementGuidance = [agreementQuoteReady && !agreedToCurrentQuote && "your agreement to the rental terms", agreementQuoteReady && signature.trim().length < 3 && "your full name as a signature", agreementQuoteReady && signature.trim().length >= 3 && (signatureLimit.current !== futureChargeLimit || signedContext.current !== signingContext) && "your signature again for the updated terms", agreementQuoteReady && v39Checkout && !cardHoldPolicy && !lossTheftAgreed && "your separate Loss, Theft & Unreturned-Equipment Saved-Card Authorisation"].filter(Boolean);
  const agreementActionTarget = agreementQuoteReady && !signDone ? (agreedToCurrentQuote ? "co-sig" : "co-rental-agreement") : null;

  const currentAccountTermsVersion = rentalAgreements.find(doc => doc.kind === "terms")?.version;
  const accountConsentReady = !membership || !!account.me || (!!currentAccountTermsVersion &&
    membership.accountTermsAcceptedVersion === currentAccountTermsVersion &&
    membership.privacyNoticeAcceptedVersion === CURRENT_PRIVACY_NOTICE_VERSION);
  const valid = draftReady && (!componentSelection || replacementCheckout) && depositTotal !== null && agreementQuoteReady && (!account.token || !!account.me) && (!membership || membership.termsAccepted) && accountConsentReady && items.length > 0 && detailsDone && fulfilmentDone && signDone && (!v39Checkout || cardHoldPolicy || lossTheftAgreed) && (replacementCheckout || (!!currentQuote && !quoteError));

  const analyticsScope = draftReady && items.length ? draftScope : null;
  const checkoutAnalytics = useRef<((type: CheckoutStage) => Promise<void>) | null>(null);
  const checkoutFormReady = useRef(false);
  checkoutFormReady.current = valid;
  useEffect(() => {
    if (!analyticsScope) return;
    let claim: ReturnType<typeof claimCheckoutAnalyticsAttempt> | undefined;
    const release = () => {
      claim?.release();
      claim = undefined;
      checkoutAnalytics.current = null;
    };
    const syncConsent = () => {
      if (!firstPartySessionId()) {
        release();
        clearCheckoutAnalyticsAttempt(browserCheckoutStorage());
        return;
      }
      if (claim) return;
      try {
        const attempt = claimCheckoutAnalyticsAttempt(browserCheckoutStorage(), analyticsScope, navigator.locks);
        claim = attempt;
        let formReadyReported = false;
        const record = async (type: CheckoutStage) => {
          try {
            const sessionId = await attempt.id;
            if (!sessionId || claim !== attempt) return;
            if (type === "checkout_form_ready") {
              if (formReadyReported) return;
              formReadyReported = true;
            }
            await trackFirstPartyEvent(track, { type, sessionId });
          } catch { /* Analytics must never interrupt checkout. */ }
        };
        checkoutAnalytics.current = record;
        void record("checkout_opened");
        if (checkoutFormReady.current) void record("checkout_form_ready");
      } catch { /* Optional analytics only. */ }
    };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) syncConsent(); };
    const unsubscribe = onAnalyticsConsentChange(syncConsent);
    syncConsent();
    window.addEventListener("pagehide", release);
    window.addEventListener("pageshow", restore);
    return () => {
      unsubscribe();
      window.removeEventListener("pagehide", release);
      window.removeEventListener("pageshow", restore);
      release();
    };
  }, [analyticsScope, track]);
  useEffect(() => {
    if (valid) void checkoutAnalytics.current?.("checkout_form_ready");
  }, [valid, analyticsScope]);

  const currentEstimateKey = useRef(estimateKey);
  currentEstimateKey.current = estimateKey;
  const canQuoteDelivery = checkout.enabled && draftReady && !!normalizedQuotePostcode && deliveryGroups.length > 0;
  const requiresTimedDeliveryQuote = !usingSeparateBillingEstimate && fulfilment === "delivery" && deliveryScheduleReady && timedDeliveryPricing;
  const currentTimedDeliveryRequirement = useRef(requiresTimedDeliveryQuote);
  currentTimedDeliveryRequirement.current = requiresTimedDeliveryQuote;
  const hasUsableDeliveryEstimate = freshDisplayedDeliveryQuote
    && (!requiresTimedDeliveryQuote || displayedDeliveryQuote.pricingVersion === TIMED_DELIVERY_PRICING_VERSION);
  canQuoteDeliveryRef.current = canQuoteDelivery;
  const lastDeliveryPrice = useRef<{ key: string; value: string } | null>(null);
  useEffect(() => () => {
    deliveryRequest.current++;
    setQuotingKey(previous => previous === estimateKey ? null : previous);
  }, [estimateKey, canQuoteDelivery, requiresTimedDeliveryQuote]);

  const quoteDelivery = useCallback(async () => {
    if (!canQuoteDeliveryRef.current || !normalizedQuotePostcode || !deliveryGroups.length) return;
    const request = ++deliveryRequest.current, key = estimateKey;
    const current = () => canQuoteDeliveryRef.current && deliveryRequest.current === request
      && currentEstimateKey.current === key && currentTimedDeliveryRequirement.current === requiresTimedDeliveryQuote;
    const setEstimate = usingSeparateBillingEstimate ? setBillingDeliveryQuote : setDq;
    setQuotingKey(key);
    if (!detailsDeliveryPreview && fulfilment === "delivery") setQuoteRefreshRevision(revision => revision + 1);
    setEstimate(null);
    try {
      if (componentSelection && (selectedComponentIndex < 0 || !deliveryReplacementItems)) throw Error("The kit selection changed.");
      const r = await withCheckoutReadDeadline(
        componentSelection
          ? getReplacementDeliveryQuote({ postcode: quoteDeliveryPostcode.trim(), items: deliveryReplacementItems!, deliveryLegs, deliveryPricingVersion })
          : getQuote({ postcode: quoteDeliveryPostcode.trim(), groups: deliveryGroups.map(group => ({ ...group, listingIds: group.listingIds as any })), deliveryLegs }),
        "Delivery quote timed out",
      );
      if (current()) {
        if (r.ok && requiresTimedDeliveryQuote && r.pricingVersion !== TIMED_DELIVERY_PRICING_VERSION) {
          setEstimate({ ok: false, reason: "We couldn’t confirm delivery for your selected times.", key, retryable: true });
          return;
        }
        if (r.ok && !usingSeparateBillingEstimate) {
          const value = JSON.stringify({ fee: r.fee, version: r.pricingVersion, groups: r.groups.map((group: { start: number; end: number; oneWayFee: number; roundTripFee: number }) => [group.start, group.end, group.oneWayFee, group.roundTripFee]) });
          if (lastDeliveryPrice.current?.key === key && lastDeliveryPrice.current.value !== value) setDeliveryAgreed(false);
          lastDeliveryPrice.current = { key, value };
        }
        setEstimate({ ...r, key, expiresAt: Date.now() + 60_000 });
      }
    } catch {
      if (current()) setEstimate({ ok: false, reason: "We couldn’t check delivery prices. Please try again.", key, retryable: true });
    } finally {
      if (deliveryRequest.current === request) setQuotingKey(null);
    }
  }, [deliveryGroups, estimateKey, deliveryLegs, requiresTimedDeliveryQuote, detailsDeliveryPreview, usingSeparateBillingEstimate, fulfilment, getQuote, getReplacementDeliveryQuote, quoteDeliveryPostcode, normalizedQuotePostcode, deliveryPricingVersion]);
  const quoteDeliveryRef = useRef(quoteDelivery);
  quoteDeliveryRef.current = quoteDelivery;
  useEffect(() => {
    const current = displayedDeliveryQuote;
    if (!current?.ok || !current.expiresAt) return;
    const setEstimate = usingSeparateBillingEstimate ? setBillingDeliveryQuote : setDq;
    const expire = () => {
      if (Date.now() >= current.expiresAt) setEstimate((previous: any) => previous === current ? null : previous);
    };
    const timer = window.setTimeout(expire, Math.max(0, current.expiresAt - Date.now()));
    document.addEventListener("visibilitychange", expire);
    window.addEventListener("focus", expire);
    return () => { window.clearTimeout(timer); document.removeEventListener("visibilitychange", expire); window.removeEventListener("focus", expire); };
  }, [displayedDeliveryQuote, usingSeparateBillingEstimate]);
  useEffect(() => {
    if (!canQuoteDelivery || (openStep === "03" && fulfilment !== "delivery") || (displayedDeliveryQuote?.key === estimateKey && (!displayedDeliveryQuote.ok || hasUsableDeliveryEstimate)) || quotingKey === estimateKey) return;
    const timer = window.setTimeout(() => void quoteDeliveryRef.current(), 300);
    return () => window.clearTimeout(timer);
  }, [canQuoteDelivery, fulfilment, openStep, estimateKey, displayedDeliveryQuote?.key, displayedDeliveryQuote?.ok, hasUsableDeliveryEstimate, quotingKey]);
  useEffect(() => {
    if (checkout.enabled) return;
    setDq(null);
    setBillingDeliveryQuote(null);
    setAcceptedDeliveryKey(null);
    setDeliveryAgreed(false);
  }, [checkout.enabled]);

  const recoveryKey=JSON.stringify({priceArgs,phone,billingAddress:billing.address,billingPostcode,name,email,pickupTime:effectivePickupTime,returnTime:effectiveReturnTime,signature,agreed,deliveryAgreed:deliveryConsent,total:currentQuote?.combinedTotalDue,deliveryFee:currentQuote?.quotedDeliveryFee,membershipTermsAccepted:membership?.termsAccepted});
  const latestRecoveryKey = useRef(recoveryKey);
  latestRecoveryKey.current = recoveryKey;
  const { data: recoveryStock } = useOptionalConvexQuery(api.bookings.recoveryStock,recovery?.acceptance ? {requestId:recovery.acceptance,token:account.token??undefined}:"skip");
  const currentRecovery = recovery?.key === recoveryKey && recovery.acceptance === agreementRequest.current ? recovery : null;
  const canRecover = !!currentRecovery && recoveryStock?.ready === true;
  const retryPaymentStart = currentRecovery?.paymentUncertain === true;
  const paymentUnavailable = checkoutSettings?.rentalPaymentReady === false && !canRecover && !retryPaymentStart;
  const overlapLines = useMemo(() => items.map(item => ({ start: ms(item.start), end: ms(item.end) })), [items]);
  const checkOverlap = checkout.enabled && draftReady && hydrated !== false && !!account.me && !!account.token &&
    !componentSelection && !canRecover && !previousPaymentSession && overlapLines.length > 0 &&
    overlapLines.every(line => Number.isSafeInteger(line.start) && Number.isSafeInteger(line.end) && line.start <= line.end);
  const [overlapReadAttempt, setOverlapReadAttempt] = useState(0);
  const [overlapTimeout, setOverlapTimeout] = useState<string | null>(null);
  const overlapReadScope = checkOverlap ? JSON.stringify([draftScope, overlapLines, overlapReadAttempt]) : null;
  const { data: overlap, failed: overlapFailed } = useOptionalConvexQuery(api.rentalRequests.checkoutOverlap,
    checkOverlap ? { token: account.token!, lines: overlapLines, ...(overlapReadAttempt ? { readAttempt: overlapReadAttempt } : {}) } : "skip");
  useEffect(() => {
    if (!overlapReadScope || overlap !== undefined || overlapFailed) return;
    setOverlapTimeout(null);
    const timer = setTimeout(() => setOverlapTimeout(overlapReadScope), CHECKOUT_READ_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [overlapReadScope, overlap, overlapFailed]);
  const overlapUnavailable = overlapFailed || (overlap === undefined && overlapReadScope !== null && overlapTimeout === overlapReadScope);
  const overlappingRentals = checkOverlap ? overlap?.rentals ?? [] : [];
  const overlapScope = overlappingRentals.length ? JSON.stringify([
    draftScope, scheduleBasket,
    overlappingRentals.map(rental => JSON.stringify([rental.bookingId, rental.status, rental.start, rental.end, rental.enquiryLineIndexes])).sort(),
  ]) : null;
  const [separateBookingChoice, setSeparateBookingChoice] = useState<string | null>(null);
  useEffect(() => {
    setSeparateBookingChoice(choice => choice === overlapScope ? choice : null);
  }, [overlapScope]);
  const overlapNeedsDecision = !!overlapScope && overlapScope !== separateBookingChoice;

  async function chooseCheckoutPhoto(file: File | undefined, input: HTMLInputElement) {
    const selection = ++checkoutPhotoSelection.current;
    setCheckoutPhotoRevision(revision => revision + 1);
    setSignature("");
    signatureLimit.current = null;
    signedContext.current = null;
    agreementRequest.current = null;
    setRecovery(null);
    checkoutPhotoStage.current = null;
    setSetupPhoto(null);
    setCheckoutPhotoError(null);
    setCheckoutPhotoPreparing(false);
    if (!file) return;
    const preparation = profilePhotoPreparation(file);
    if (!preparation) {
      input.value = "";
      setCheckoutPhotoError(profilePhotoFileHint);
      return;
    }
    if (preparation === "original") { setSetupPhoto(file); return; }
    setCheckoutPhotoPreparing(true);
    try {
      const converted = await withCheckoutReadDeadline(convertProfilePhoto(file), "Photo preparation timed out");
      if (checkoutPhotoSelection.current === selection) setSetupPhoto(converted);
    } catch {
      if (checkoutPhotoSelection.current === selection) { input.value = ""; setCheckoutPhotoError(profilePhotoConversionError); }
    } finally {
      if (checkoutPhotoSelection.current === selection) setCheckoutPhotoPreparing(false);
    }
  }
  async function pay() {
    if (paymentSubmitting.current || openStep !== "03" || overlapNeedsDecision) return;
    const activeElement = document.activeElement;
    paymentFocusOrigin.current = activeElement instanceof HTMLElement && activeElement.dataset.testid === "checkout-pay-button"
      ? activeElement
      : null;
    const accountSessionIsCurrent = () => checkoutAccountSessionIsCurrent(account.token);
    const accountChangedMessage = "Your sign-in changed. Review checkout before paying.";
    if (!accountSessionIsCurrent()) {
      setErr(accountChangedMessage);
      return;
    }
    const showExistingPayment = () => {
      const session = draftScope ? checkoutBoundPaymentSession(browserCheckoutStorage(), items, membership, promo.applied, draftScope) : null;
      if (!session) return false;
      refreshBoundCheckoutPayment();
      setErr(null);
      return true;
    };
    if (showExistingPayment()) return;
    if (!checkoutBasketIsCurrent(items)) {
      setErr("Your basket changed in another tab. Review your dates and try again.");
      return;
    }
    if (rentalDay !== londonDateKey(Date.now())) { setQuoteRefreshRevision(revision => revision + 1); setErr("The rental price is updating for today. Please review it before paying."); return; }
    if (!checkout.enabled || quotePaused) { setErr(CHECKOUT_PAUSED_MESSAGE); return; }
    if (paymentUnavailable) return;
    if (componentSelection && acceptedReplacement && acceptedReplacement.quote.expiresAt <= Date.now()) {
      setErr("This kit-change quote has expired. Please request a new quote.");
      return;
    }
    if (!replacementCheckout && refreshExpiredQuote(matchingQuote)) return;
    if (fulfilment === "delivery" && !isFreshCheckoutDeliveryQuote(dq, deliveryKey)) { setDq(null); setErr("Your delivery price needs refreshing. Please review the new quote."); return; }
    if (availabilityBlocked&&!canRecover&&!replacementCheckout) { setErr("Review your basket and choose available alternatives before checkout."); return; }
    if (membership && !account.me && !accountConsentReady) { setErr("Accept the rental Terms and Privacy Notice above once to set up your membership account."); return; }
    if (!valid || !Number.isFinite(futureChargeLimit)) return;
    paymentSubmitting.current = true;
    setBusy(true);
    setErr(null);
    const recordCheckoutStage = checkoutAnalytics.current;
    void recordCheckoutStage?.("checkout_start");
    const acceptanceAttempt = agreementRequest.current ?? (agreementRequest.current = crypto.randomUUID());
    const membershipAttempt = membership ? membershipRequest.current ?? (membershipRequest.current = crypto.randomUUID()) : null;
    const sameCheckout = () => accountSessionIsCurrent() && latestRecoveryKey.current === recoveryKey &&
      latestAuthoritativeContext.current === authoritativeContext && agreementRequest.current === acceptanceAttempt;
    const basketStillCurrent = () => sameCheckout() && checkoutBasketIsCurrent(items);
    let paymentStarted = false;
    let redirecting = false;
    try {
      let basketLease: { capability:string; leaseId:string; revision:number; fingerprint:string } | undefined;
      if (AUTHORITATIVE_CHECKOUT_CUTOVER) {
        if (replacementCheckout) throw Error("This kit change needs a separate checkout.");
        if (authoritativeLease.current?.attempt !== acceptanceAttempt) authoritativeLease.current = { attempt:acceptanceAttempt, leaseId:crypto.randomUUID() };
        basketLease = await prepareAuthoritativeCheckout({
          items, promo:promo.applied, membership:membership ? {tier:membership.tier,intro:membership.intro} : null,
          token:account.token ?? null, quoteProof:currentQuote?.quoteProof ?? "", membershipRequestId:membershipAttempt,
          leaseId:authoritativeLease.current.leaseId, termsVersion:MEMBERSHIP_TERMS_VERSION,
          prepare:() => prepareVersionedBasket({restoreMembership:false}), execute:executeVersionedBasket,
          accept:args => acceptBasketMembership(args), requestId:() => crypto.randomUUID(),
          isCurrent:sameCheckout,
        });
      }
      const docs: { kind: string; version: string }[] = rentalAgreements.map((d) => ({ kind: d.kind, version: d.version }));
      if (fulfilment === "delivery" && !replacementCheckout) docs.push({ kind: "delivery-disclaimer", version: DELIVERY_TERMS_VERSION });
      let checkoutPhotoCapability: string | undefined;
      if (checkoutPhotoNeeded) {
        const photo = setupPhoto;
        const normalizedEmail = email.trim().toLowerCase();
        if (!photo) throw Error("Upload a profile photo before continuing to payment.");
        if (!canReuseCheckoutPhotoStage(checkoutPhotoStage.current, photo, normalizedEmail, acceptanceAttempt)) {
          const origin = convexHttpSiteUrl();
          if (!origin) throw Error("Photo upload is unavailable. Please try again later.");
          const upload = new AbortController();
          const response = await withCheckoutReadDeadline((async () => {
            const response = await fetch(`${origin}/checkout-profile-photo`, {
              method: "POST",
              headers: { "Content-Type": photo.type, "X-Checkout-Email": normalizedEmail },
              body: photo,
              signal: upload.signal,
            });
            return { status: response.status, result: response.ok ? await response.json() : null };
          })(), "Your photo upload is taking too long. Try checkout again.").finally(() => upload.abort());
          if (!accountSessionIsCurrent()) throw Error(accountChangedMessage);
          if (checkoutPhotoInput.current.photo !== photo || checkoutPhotoInput.current.email.trim().toLowerCase() !== normalizedEmail || checkoutPhotoInput.current.scope !== draftScope || latestRecoveryKey.current !== recoveryKey || agreementRequest.current !== acceptanceAttempt) throw Error("Your booking details changed. Please review them and try again.");
          if (response.status === 400) {
            if (checkoutPhotoElement.current) checkoutPhotoElement.current.value = "";
            checkoutPhotoStage.current = null;
            setSetupPhoto(null);
            setCheckoutPhotoError("Choose a different JPG, PNG or WebP photo.");
            focusRejectedPhoto.current = true;
            setOpenStep("01");
            void recordCheckoutStage?.("checkout_failure");
            return;
          }
          if (response.status === 429) throw Error("Too many photo uploads. Try checkout again later.");
          const result = response.result;
          if (typeof result?.capability !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(result.capability)) throw Error("We couldn’t upload your photo. Please try again.");
          const expiresAt = checkoutPhotoStageExpiry(result.expiresAt);
          if (expiresAt <= Date.now() + 5_000) throw Error("Your photo upload has expired. Please select your photo again.");
          checkoutPhotoStage.current = { photo, email: normalizedEmail, attempt: acceptanceAttempt, capability: result.capability, expiresAt };
        }
        checkoutPhotoCapability = checkoutPhotoStage.current.capability;
      }
      if (!sameCheckout()) {
        setErr(accountSessionIsCurrent() ? "Your checkout details changed. Review them before trying again." : accountChangedMessage);
        return;
      }
      if (!checkoutBasketIsCurrent(items)) {
        setErr("Your basket changed in another tab. Review your dates and try again.");
        return;
      }
      if (!replacementCheckout && refreshExpiredQuote(matchingQuote)) {
        return;
      }
      if (showExistingPayment()) return;
      paymentStarted = true;
      const result = await withCheckoutReadDeadline(start({
        ...(basketLease ? { basketLease } : {}),
        items: checkoutPaymentItems(items, ms),
        token: account.token ?? undefined, // Server verifies account ownership and current member benefits.
        checkoutPhotoCapability,
        checkoutPhotoProfileConsent: checkoutPhotoCapability ? agreed : undefined,
        customer: { email, name: name || undefined, phone: phone.trim(), billingAddress: billing.address, billingPostcode: billingPostcode.trim() },
        fulfilment,
        address: priceArgs.address,
        deliveryLegs: fulfilment === "delivery" ? deliveryLegs : undefined,
        deliveryPricingVersion: priceArgs.deliveryPricingVersion,
        deliveryPostcode: priceArgs.deliveryPostcode,
        deliveryFee: replacementCheckout ? replacementSummary!.funding!.quotedDeliveryPence / 100 : currentQuote!.quotedDeliveryFee,
        expectedTotalDue: replacementCheckout ? replacementSummary!.amounts.totalDuePence / 100 : currentQuote!.combinedTotalDue,
        expectedSavedCardLimit:futureChargeLimit,
        expectedQuoteProof:replacementCheckout ? undefined : currentQuote!.quoteProof,
        ...(replacementCheckout ? { replacementQuote: { quoteId: acceptedReplacement!.quote.quoteId as any, ...(acceptedReplacement!.quote.guestCapability ? {guestCapability: acceptedReplacement!.quote.guestCapability} : {}) } } : {}),
        selectedMembership: membership ? {
          tier:membership.tier,intro:membership.intro,termsVersion:MEMBERSHIP_TERMS_VERSION,requestId:membershipAttempt!,
          accountTermsPrivacyAcknowledged: membership.accountTermsAcceptedVersion === currentAccountTermsVersion && membership.privacyNoticeAcceptedVersion === CURRENT_PRIVACY_NOTICE_VERSION,
          accountTermsVersion: membership.accountTermsAcceptedVersion,
          privacyNoticeVersion: membership.privacyNoticeAcceptedVersion,
        } : undefined,
        promoCode: promo.applied ?? undefined,
        protection,useAccountCredit,
        pickupTime:effectivePickupTime,
        returnTime:effectiveReturnTime,
        agreement: { name: signature.trim(), requestId: acceptanceAttempt, securityHoldConsent: agreed, laterChargeConsent: cardHoldPolicy ? false : agreed, ...(v39Checkout ? { lossTheftSavedCardConsent: lossTheftAgreed, ...(acceptanceAudit.userAgent ? { acceptanceUserAgent: acceptanceAudit.userAgent } : {}), ...(acceptanceAudit.ip ? { acceptanceIp: acceptanceAudit.ip } : {}), ...(acceptanceAudit.deviceFingerprint ? { acceptanceDeviceFingerprint: acceptanceAudit.deviceFingerprint } : {}) } : {}), deliveryAccepted: deliveryConsent, documents: docs },
      }), "Stripe checkout is taking longer than expected. Retry to check the same attempt.", 45_000);
      if (!basketStillCurrent()) {
        setErr(accountSessionIsCurrent() ? "Your checkout changed while payment was being prepared. Review the current basket before continuing." : accountChangedMessage);
        return;
      }
      if (recordCheckoutStage) await Promise.race([
        recordCheckoutStage("url" in result ? "payment_redirect" : "checkout_payment_recovered"),
        new Promise(resolve => setTimeout(resolve, 400)),
      ]);
      if (!basketStillCurrent()) {
        setErr(accountSessionIsCurrent() ? "Your checkout changed while payment was being prepared. Review the current basket before continuing." : accountChangedMessage);
        return;
      }
      if (draftScope) {
        bindCheckoutPayment(browserCheckoutStorage(), result.sessionId, items, membership, promo.applied, draftScope);
        refreshBoundCheckoutPayment();
      }
      window.location.href = checkoutStartDestination(result);
      redirecting = true;
    } catch (e: any) {
      if (!accountSessionIsCurrent()) {
        setErr(accountChangedMessage);
        return;
      }
      if (!basketStillCurrent()) return;
      void recordCheckoutStage?.("checkout_failure");
      const paymentOutcomeUnknown = paymentStarted && checkoutActionOutcomeUnknown(e);
      if (e?.data?.code === CHECKOUT_PROMO_UNAVAILABLE) {
        if (agreementRequest.current === acceptanceAttempt) {
          resetRentalAcceptance();
          setQuoted(null);
          setQuoteFailure({ message: CHECKOUT_PROMO_UNAVAILABLE_MESSAGE, retryable: false });
        }
        return;
      }
      const accessoryIssue = accessoryOfferRecovery(e, items, draftScope);
      const listingIndices = unavailableCheckoutListingIndices(e, items.length);
      if (listingIndices.length && agreementRequest.current === acceptanceAttempt) {
        resetRentalAcceptance();
        setUnavailableListings({ basket: replacementSnapshot, indices: listingIndices });
        setQuoted(null);
        setOpenStep("02");
      } else if (accessoryIssue && agreementRequest.current === acceptanceAttempt) {
        setAccessoryRecovery(accessoryIssue);
        setQuoted(null);
        setRecovery(null);
      } else if (fulfilment === "delivery" && e?.data?.code === DELIVERY_QUOTE_CHANGED && agreementRequest.current === acceptanceAttempt) {
        resetRentalAcceptance();
        setDq(null);
        setQuoted(null);
        setOpenStep("02");
      } else if (fulfilment === "delivery" && e?.data?.code === DELIVERY_QUOTE_UNAVAILABLE && agreementRequest.current === acceptanceAttempt) {
        const retryable = e.data.retryable === true;
        setDq({ ok: false, reason: checkoutQuoteError(e, "We couldn’t check delivery prices. Please try again."), key: deliveryKey, retryable });
        if (!retryable) {
          resetRentalAcceptance();
          setQuoted(null);
          setOpenStep("02");
        }
      } else if (fulfilment === "delivery" && e?.data?.code === DELIVERY_ADDRESS_MISMATCH && agreementRequest.current === acceptanceAttempt) {
        resetRentalAcceptance();
        setOpenStep("02");
      } else if (e?.data?.code === "CHECKOUT_MEMBERSHIP_SESSION_RETIRED" && e?.data?.freshAcceptanceRequired === false && agreementRequest.current === acceptanceAttempt) {
        if (membershipRequest.current === membershipAttempt) membershipRequest.current = null;
        setRecovery(null);
      } else if (e?.data?.code === "STOCK_CHECK_UNAVAILABLE" && agreementRequest.current === acceptanceAttempt) {
        void stock.recheck();
        setErr("We couldn’t verify stock before opening payment. You can try again once the stock check finishes.");
        return;
      } else if (e?.data?.freshAcceptanceRequired === true && ["CHECKOUT_STOCK_REJECTED","CHECKOUT_TERMS_CHANGED","CHECKOUT_CLOSED"].includes(e?.data?.code) && agreementRequest.current === acceptanceAttempt) {
        const stockRejected = e.data.code === "CHECKOUT_STOCK_REJECTED";
        const rejectedIndex = e.data.lineIndex;
        if (stockRejected && Number.isSafeInteger(rejectedIndex) && rejectedIndex >= 0) {
          stockRecoveryItemKey.current = items[rejectedIndex]?.key ?? null;
        }
        setOpenStep(stockRejected ? "02" : "03");
        if (stockRejected) void stock.recheck();
        agreementRequest.current = null;
        if (membershipRequest.current === membershipAttempt) membershipRequest.current = null;
        setAgreed(false);
        setSignature("");
        setRecovery(null);
        setQuoted(null);
        setQuoteRefreshRevision(revision=>revision+1);
      } else if(agreementRequest.current===acceptanceAttempt) {
        setRecovery({
          key: recoveryKey,
          acceptance: acceptanceAttempt,
          paymentUncertain: retryPaymentStart || paymentOutcomeUnknown || (paymentStarted && e instanceof CheckoutDeadlineError),
        });
      }
      if (e?.data?.code !== DELIVERY_QUOTE_UNAVAILABLE) {
        setErr(checkoutQuoteError(e, paymentOutcomeUnknown
          ? "We couldn’t confirm whether Stripe checkout opened. Check the same payment attempt."
          : "Checkout couldn't start. Please try again."));
      }
    } finally {
      if (!redirecting) {
        paymentSubmitting.current = false;
        setBusy(false);
      }
    }
  }

  if (account.token && !account.me && account.loading) {
    return <>
      <SiteHeader />
      <main className="mx-auto w-full max-w-xl px-4 py-8 sm:px-6 sm:py-12">
        <h1 className="mb-4 text-2xl font-semibold text-white">Checkout</h1>
        {account.profileReadFailed ? <AccountProfileReadRecovery onRetry={account.retryProfileRead} /> : <p role="status" className="text-sm text-white/65">Loading your account…</p>}
        <div className="mt-6"><CheckoutHelpButton /></div>
      </main>
    </>;
  }

  if (!hydrated)
    return (
      <>
        <SiteHeader />
        <main className="mx-auto max-w-4xl px-6 py-24 text-center">
          <div role="status" aria-live="polite"><div className="hud-label">Loading your kit</div>
            <p className="mt-3 text-white/40">Getting checkout ready.</p></div>
          <div className="mt-6"><CheckoutHelpButton /></div>
        </main>
      </>
    );

  if (items.length === 0)
    return (
      <>
        <SiteHeader />
        <main className="mx-auto max-w-4xl px-6 py-24 text-center">
          {storageRecoveryWarning && <div role="alert" className="mb-5 text-sm text-amber-200">Some saved items could not be restored. Please review your basket before booking. <button type="button" onClick={acknowledgeStorageRecovery} className="ml-2 underline underline-offset-4">I understand</button></div>}
          <div className="hud-label">Nothing to check out</div>
          <p className="mt-3 text-white/40">Your kit is empty.</p>
          <div className="mt-6"><CheckoutHelpButton /></div>
          <Link href="/gear" className="btn-primary mt-6 px-7 py-3">
            Browse gear
            <IconArrowRight className="h-4 w-4" />
          </Link>
        </main>
      </>
    );

  const label = "hud-label mb-1.5 block";
  const checkoutLegalVersion = rentalAgreements.find(document => document.kind === "cancellation")?.version ?? "";
  const replacementCancellationVersion = replacementSummary?.documents.find(document => document.kind === "cancellation")?.version;
  const checkoutCancellationVersion = replacementSummary
    ? replacementCancellationVersion ?? ""
    : signingPolicy ? checkoutLegalVersion : checkout.cancellationPolicyVersion || checkoutLegalVersion;
  const checkoutShowsFreeCancellation = !!checkoutCancellationVersion && (
    (replacementSummary
      ? replacementSummary.cancellationProtectionEnabled
      : checkout.cancellationProtection || currentQuote?.cancellationProtectionEnabled) ||
    (COMPANY_CANCELLATION_GUARANTEE_LEGAL_VERSIONS as readonly string[]).includes(checkoutCancellationVersion)
  );

  return (
    <>
      <SiteHeader checkoutProgress={
        <div className={styles.checkoutProgress} role="group" aria-label="Checkout progress" data-testid="checkout-progress">
          <ol>
            {[["01", "Details", detailsDone], ["02", "Fulfilment", fulfilmentDone], ["03", "Agreements", signDone]].map(([number, title, complete]) => <li key={String(number)} aria-current={openStep === number ? "step" : undefined} data-complete={complete && Number(number) < Number(openStep) ? "true" : undefined}><button type="button" onClick={() => setOpenStep(String(number))} disabled={(number === "02" && !detailsDone) || (number === "03" && (!detailsDone || !fulfilmentDone))} aria-label={`Go to ${title}`} data-testid={`checkout-progress-${number}`}>
              <span className={styles.progressNumber} aria-hidden="true">{complete && Number(number) < Number(openStep) ? <IconCheck className="h-3.5 w-3.5" /> : Number(number)}</span>
              <span className={styles.progressLabel}>{title}</span>
            </button></li>)}
          </ol>
        </div>
      } />
      <main className={`${styles.checkoutMain} section-window mx-auto min-w-0 px-4 pb-28 pt-2 sm:px-6 sm:pb-12`}>
        <h1 className="sr-only">Checkout</h1>
        {storageRecoveryWarning && <div role="alert" className="mb-5 rounded-2xl border border-amber-300/30 bg-amber-300/5 p-4 text-sm text-amber-100">Some saved items could not be restored. <Link href="/cart" className="font-semibold underline underline-offset-4">Review your basket</Link> before booking. <button type="button" onClick={acknowledgeStorageRecovery} className="ml-3 underline underline-offset-4">I’ve reviewed my basket</button></div>}
        <div data-testid="checkout-layout" className={`${styles.checkoutLayout} mt-4 grid min-w-0 grid-cols-1 gap-8 sm:mt-1`}>
          <div className="flex flex-col gap-5">
            {/* 01 — details */}
            <StepCard n="01" title="Details" sub="Your contact, billing and account details." done={detailsDone} guidance={detailsGuidance} open={openStep === "01"} onContinue={() => setOpenStep("02")} backHref="/cart" delay={0}
              headingAction={<CheckoutHelpButton /> }
            >
              <div className="flex flex-col gap-2">
                <div className={styles.detailsContactRow} data-testid="checkout-contact-row">
                  <div className={styles.detailsField}>
                    <DetailsIcon kind="email" />
                    <label className={label} htmlFor="co-email">Email *</label>
                    <input id="co-email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="e.g. name@company.com" type="email" autoComplete="email" required aria-invalid={!!emailError} aria-describedby={emailError ? "co-email-error" : undefined} className="input w-full" />
                    {emailError && <p id="co-email-error" className="mt-1 text-xs text-amber-200">{emailError}</p>}
                    {accountEmailMismatch && signedInEmail && <button type="button" data-testid="checkout-use-account-email" className="col-start-2 col-end-[-1] min-h-11 justify-self-start text-left text-xs text-amber-200 underline underline-offset-4" onClick={() => {
                      setEmail(signedInEmail);
                      document.getElementById("co-email")?.focus({ preventScroll: true });
                    }}>Use my account email</button>}
                  </div>
                  <div className={`${styles.detailsField} flex-1`}>
                    <DetailsIcon kind="name" />
                    <label className={label} htmlFor="co-name">Full name *</label>
                    <input id="co-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Alex Carter" autoComplete="name" required className="input w-full" />
                  </div>
                  <div className={`${styles.detailsField} flex-1`}>
                    <DetailsIcon kind="phone" />
                    <label className={label} htmlFor="co-phone">Phone *</label>
                    <input id="co-phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="e.g. +44 7700 900123" type="tel" autoComplete="tel" required aria-invalid={phone.trim().length > 0 && !phoneValid} aria-describedby={phone.trim().length > 0 && !phoneValid ? "co-phone-error" : undefined} className="input w-full" />
                    {phone.trim().length > 0 && !phoneValid && <p id="co-phone-error" className="mt-1 text-xs text-amber-200">Enter a valid phone number with 7–15 digits.</p>}
                    {existingPaymentPath && !phoneValid && <Link href={existingPaymentPath} data-testid="checkout-existing-payment-details" className="col-start-2 col-end-[-1] mt-2 inline-flex min-h-11 items-center justify-self-start text-xs font-medium text-amber-100 underline underline-offset-4">Check existing payment</Link>}
                  </div>
                </div>
                <div>
                  <fieldset className="min-w-0">
                  <legend className="mb-3 text-base font-semibold text-white/90">Billing address</legend>
                  <div className={styles.detailsField}>
                  <DetailsIcon kind="address" />
                  <label className={label} htmlFor="co-billing-address">Address *</label>
                  <textarea id="co-billing-address" value={billingAddress} onChange={(e) => setBillingAddress(e.target.value)} rows={1} placeholder="Street, town or city" className="input w-full" autoComplete="billing street-address" required />
                  </div>
                  <div className={`${styles.detailsField} mt-3`}>
                  <DetailsIcon kind="postcode" />
                  <label className={label} htmlFor="co-billing-postcode">Postcode *</label>
                  <input id="co-billing-postcode" value={billingPostcode} onChange={(e) => setBillingPostcode(e.target.value)} onBlur={() => setBillingPostcodeTouched(true)} maxLength={40} autoComplete="billing postal-code" placeholder="Postcode or postal code" required aria-invalid={!!billingPostcodeError} aria-describedby={billingPostcodeError ? "co-billing-postcode-error" : undefined} className="input w-full" />
                  {billingPostcodeError && <p id="co-billing-postcode-error" className="mt-1 text-xs text-amber-200">{billingPostcodeError}</p>}
                  </div>
                  <p data-testid="checkout-billing-help" className="mt-2 text-xs leading-relaxed text-white/70">Used for billing checks and to estimate delivery options.</p>
                  </fieldset>
                  {detailsDeliveryPreview && quoting && <p role="status" className="mt-2 text-xs text-white/65">Checking delivery prices…</p>}
                  {detailsDeliveryPreview && checkout.enabled && displayedDeliveryQuote?.key === estimateKey && !displayedDeliveryQuote.ok && (
                    <p role="status" className="mt-2 flex flex-wrap items-center gap-x-3 text-xs text-amber-200">
                      {displayedDeliveryQuote.reason}
                      <button type="button" className="min-h-11 underline underline-offset-4" onClick={() => void quoteDelivery()}>Retry estimate</button>
                    </p>
                  )}
                  {detailsDeliveryPreview && deliveryOptionPricesReady && (
                    <section data-testid="checkout-details-delivery-preview" className={`${styles.deliveryPreview} mt-3 rounded-xl p-3`} aria-labelledby="checkout-details-delivery-title">
                      <div className={styles.previewHeading}>
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6h11v10H3zM14 10h3l3 3v3h-6M1 10h5M2 13h3"/><circle cx="7" cy="18" r="2"/><circle cx="18" cy="18" r="2"/></svg>
                        <div><p id="checkout-details-delivery-title" className={styles.fulfilmentFareTitle}>Delivery options</p>
                          <p className={styles.fulfilmentFarePostcode}>Estimate for {formatDeliveryPostcode(quoteDeliveryPostcode)}</p></div>
                      </div>
                      <dl className={`mt-3 ${styles.detailsDeliveryOptions}`}>
                        {deliveryOptions.map(option => (
                          <div key={option.legs} className={`${styles.previewOption} relative min-w-0 rounded-xl px-3 py-2`}>
                            <dt className={styles.previewOptionTitle}>
                              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                {option.legs === "one_way" ? <><path d="M3 12h17m-6-6 6 6-6 6"/><path d="M3 7v10"/></> : <><path d="M3 8h16l-4-4m4 12H5l4 4M19 8v4M5 16v-4"/></>}
                              </svg>
                              {option.label}
                            </dt>
                            <dd className="mt-1 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                              <span className="text-sm font-bold tabular-nums text-[#f4d4af]">{previewDeliveryPrice(option)}</span>
                              <span aria-hidden="true" className="text-[11px] font-medium text-[#edc7a1]">
                                {fulfilment === "delivery" && deliveryLegs === option.legs && deliveryPostcodeOverride === undefined ? "Selected" : "Select option →"}
                              </span>
                              <button type="button" data-testid={`checkout-details-delivery-${option.legs}`}
                                aria-pressed={fulfilment === "delivery" && deliveryLegs === option.legs && deliveryPostcodeOverride === undefined}
                                aria-label={`Choose ${option.label}, ${previewDeliveryPrice(option)}`}
                                className="absolute inset-0 rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-amber-200/70"
                                onClick={() => {
                                  if (fulfilment === "delivery" && deliveryLegs === option.legs && deliveryPostcodeOverride === undefined) {
                                    if (detailsDone) setOpenStep("02");
                                    return;
                                  }
                                  setFulfilment("delivery");
                                  setDeliveryLegs(option.legs);
                                  setDeliveryPostcodeOverride(undefined);
                                  setDq(null);
                                  setAcceptedDeliveryKey(null);
                                  resetRentalAcceptance();
                                  if (detailsDone) setOpenStep("02");
                                }} />
                            </dd>
                          </div>
                        ))}
                      </dl>
                      <p className="mt-2 text-xs text-white/65">{currentDeliveryBenefit ? "Choose an option to continue, or keep pickup." : "Before eligible member savings. Choose an option or keep pickup."}</p>
                      {deliveryBenefitRecovery}
                    </section>
                  )}
                  {checkoutPhotoNeeded && draftReady && <div className="mt-3 min-w-0">
                    <div data-testid="checkout-photo-upload-tile" className={styles.photoUpload}>
                      <span className={styles.photoUploadIcon} aria-hidden="true">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="3.5"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0z"/></svg>
                      </span>
                      <span className={styles.photoUploadCopy}>
                        <label htmlFor="co-checkout-photo" className={styles.photoUploadLabel}>Profile photo *</label>
                        <span id="co-checkout-photo-help" className={styles.photoUploadHelp}>Used to identify you at collection.</span>
                      </span>
                      <span data-testid="checkout-photo-upload-action" className={styles.photoUploadAction} aria-hidden="true">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M12 16V4m-4 4 4-4 4 4M5 15v4a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-4"/></svg>
                        {setupPhoto ? "Replace" : "Choose photo"}
                      </span>
                      <input ref={checkoutPhotoElement} id="co-checkout-photo" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif,.heic,.heif,.avif" required disabled={busy} aria-invalid={!!checkoutPhotoError} aria-describedby={checkoutPhotoError ? "co-checkout-photo-help co-checkout-photo-error" : "co-checkout-photo-help"} className={styles.photoInput} onChange={event=>void chooseCheckoutPhoto(event.currentTarget.files?.[0], event.currentTarget)} />
                    </div>
                    {checkoutPhotoPreparing && <p role="status" className="mt-2 text-xs text-white/65">Preparing your photo…</p>}
                    {setupPhoto && !checkoutPhotoPreparing && <CheckoutPhotoPreview photo={setupPhoto} onRemove={() => {
                      const input = checkoutPhotoElement.current;
                      if (!input) return;
                      input.value = "";
                      void chooseCheckoutPhoto(undefined, input);
                      input.focus();
                    }} />}
                    {checkoutPhotoError && <p id="co-checkout-photo-error" role="alert" className="mt-2 text-xs text-amber-200">{checkoutPhotoError}</p>}
                  </div>}
                  {draftReady && !account.token && !account.me && (
                    <p data-testid="checkout-account-benefits" className={styles.accountNote}>
                      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><circle cx="12" cy="8" r=".75" fill="currentColor" stroke="none"/></svg>
                      <span>
                        <strong>We create your account automatically.</strong>{" "}
                        <span>Verify your email to chat with us and request changes to your rental.</span>
                      </span>
                    </p>
                  )}
                </div>
                {account.token && account.me && !checkoutPhotoNeeded ? (
                  <div data-testid="checkout-profile-photo" className="rounded-xl border border-white/15 bg-white/[.035] p-3 sm:p-4">
                    <AvatarUpload description={<>
                      <p className="text-sm font-semibold text-white/90">Profile photo <span className="whitespace-nowrap text-xs font-normal text-white/55">· on file</span></p>
                      <p className="mt-0.5 text-xs leading-snug text-white/65">For ID at collection. <Link className="underline underline-offset-4" href={`/legal/privacy?version=${CURRENT_PRIVACY_NOTICE_VERSION}#profile-photos`}>Privacy notice</Link></p>
                    </>} />
                  </div>
                ) : null}
              </div>
            </StepCard>


            {/* 02 — fulfilment */}
            <StepCard
              n="02"
              title="Fulfilment"
              sub="Choose how and when to receive your rental."
              done={fulfilmentDone}
              guidance={fulfilmentGuidance}
              open={openStep === "02"}
              onContinue={() => setOpenStep("03")}
              onBack={() => setOpenStep("01")}
              delay={70}
            >
              <div className={styles.fulfilmentOptions}>
                {(
                  [
                    ["pickup", "Pick up", "Collect and return in Trafalgar Square"],
                    ["delivery", "Delivery", "See prices for your postcode"],
                  ] as const
                ).map(([f, t, d]) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => {
                      if (fulfilment === f) return;
                      resetRentalAcceptance();
                      if (f === "delivery" && dq?.ok === false) setDq(null);
                      setFulfilment(f);
                    }}
                    aria-label={f === "pickup" ? "Pick up in Trafalgar Square" : "Delivery, quoted by distance"}
                    aria-pressed={fulfilment === f}
                    data-testid={`fulfilment-${f}`}
                    className={`${styles.fulfilmentChoice} flex min-w-0 items-center gap-3 rounded-xl p-3.5 text-left sm:gap-5 sm:p-4`}
                  >
                    <span className={styles.choiceRadio} aria-hidden="true" />
                    <span data-testid={`fulfilment-glyph-${f}`} className={styles.fulfilmentGlyph} aria-hidden="true">{f === "pickup" ? <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M16 28s9-9.6 9-16a9 9 0 0 0-18 0c0 6.4 9 16 9 16Z"/><circle cx="16" cy="12" r="3"/></svg> : <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M4 9h16v13H4M20 13h4l4 4v5h-8M2 13h7M2 17h5"/><circle cx="9" cy="23" r="2.5"/><circle cx="24" cy="23" r="2.5"/></svg>}</span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-white/90 sm:text-base">{t}</span>
                      <span className="mt-1 block text-xs leading-relaxed text-white/55">{d}</span>
                    </span>
                  </button>
                ))}
              </div>
              {fulfilment === "delivery" && (
                <div className={styles.fulfilmentPostcode}>
                  {deliveryPostcodeOverride === undefined ? (
                    <div className="flex flex-wrap items-center justify-between gap-3" data-testid="checkout-delivery-postcode-source">
                      <div className="min-w-0">
                        <span className="block text-xs font-medium text-white/70">Delivery postcode</span>
                        <strong className="mt-1 block text-sm text-white/90">{formattedDeliveryPostcode || "Enter your postcode in Details"}</strong>
                      </div>
                      <button id="co-change-delivery-postcode" type="button" className="min-h-11 rounded-lg border border-white/15 px-3 text-xs font-medium text-white/75 transition hover:border-[#edc7a1]/45 hover:text-[#edc7a1] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#edc7a1]" onClick={() => {
                        postcodeFocusTarget.current = "editor";
                        changeDeliveryPostcode(deliveryPostcode);
                      }}>
                        Change postcode
                      </button>
                    </div>
                  ) : (
                    <>
                      <div data-testid="checkout-delivery-postcode-editor">
                        <DeliveryPostcodeSelector value={deliveryPostcode} onChange={changeDeliveryPostcode} required />
                      </div>
                      <button type="button" data-testid="checkout-use-billing-postcode" className="mt-2 min-h-11 text-xs font-medium text-[#edc7a1] underline underline-offset-4" onClick={() => {
                        if (normalizeDeliveryPostcode(detailsDeliveryPostcode) !== normalizeDeliveryPostcode(deliveryPostcode)) {
                          setDq(null);
                          setAcceptedDeliveryKey(null);
                          resetRentalAcceptance();
                        }
                        postcodeFocusTarget.current = "source";
                        setDeliveryPostcodeOverride(undefined);
                      }}>
                        Use the postcode from Details
                      </button>
                    </>
                  )}
                </div>
              )}
              {fulfilment === "delivery" && (
                <div className="mt-4 flex flex-col gap-2">
                  <h3 className={styles.fulfilmentFareTitle}>Choose a delivery option</h3>
                  <div role="group" aria-label="Delivery option" className={styles.deliveryLegOptions}>
                    {deliveryOptions.map(option => {
                      const { legs, label, detail } = option;
                      return (
                        <button
                          key={legs}
                          type="button"
                          id={`co-delivery-legs-${legs}`}
                          aria-pressed={deliveryLegs === legs}
                          data-testid={`delivery-legs-${legs}`}
                          onClick={() => {
                            if (deliveryLegs === legs) return;
                            setDeliveryLegs(legs);
                            setDq(null);
                            resetRentalAcceptance();
                          }}
                          className={`${styles.deliveryLeg} flex min-w-0 items-start gap-2.5 rounded-xl p-3 text-left sm:p-4`}
                        >
                          <span className={styles.choiceRadio} aria-hidden="true" />
                          <span className={styles.deliveryLegContent}>
                            <span className="min-w-0">
                              <span className="block text-[13px] font-semibold leading-snug text-white/90 sm:text-sm">{label}</span>
                              <span className="mt-1 block text-xs leading-relaxed text-white/70">{detail}</span>
                            </span>
                            {deliveryOptionPricesReady && (
                              <span className={styles.deliveryLegPrice}>
                                <strong className="block">{previewDeliveryPrice(option)}</strong>
                                <span className="block max-w-24 text-xs text-white/60">{deliveryIsEstimate ? "Estimate before item times" : currentDeliveryBenefit ? "Your estimate" : "Before savings"}</span>
                              </span>
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              {fulfilment === "pickup" && quoting && <p role="status" className="mt-3 text-xs text-white/60">Checking delivery prices…</p>}
              {checkout.enabled && fulfilment === "pickup" && dq && !dq.ok && dq.key === deliveryKey && <p role="status" className="mt-3 text-xs text-amber-200">{dq.reason} <button type="button" className="underline" onClick={() => void quoteDelivery()}>Try again</button></p>}
              {fulfilment === "pickup" && deliveryOptionPricesReady && (
                <div data-testid="checkout-delivery-auto-preview" className={styles.fulfilmentFarePreview} role="group" aria-labelledby="checkout-delivery-preview-title">
                  <p id="checkout-delivery-preview-title" data-testid="checkout-delivery-optional-label" className={styles.fulfilmentFareTitle}>Delivery options (optional)</p>
                  <p className={styles.fulfilmentFarePostcode}>Delivery to {formattedDeliveryPostcode}</p>
                  {deliveryOptions.map(option => (
                    <button key={option.legs} type="button" className={styles.fulfilmentPreviewOption} data-testid={`checkout-delivery-preview-${option.legs}`} onClick={() => {
                      resetRentalAcceptance();
                      focusDeliveryChoice.current = true;
                      setDeliveryLegs(option.legs);
                      setFulfilment("delivery");
                    }}>
                      <span className={styles.choiceRadio} aria-hidden="true" />
                      <span className={styles.fulfilmentPreviewCopy}>
                        <span>{option.label}</span>
                        <small>{option.detail}</small>
                      </span>
                      <strong>{previewDeliveryPrice(option)}</strong>
                    </button>
                  ))}
                  <p className={styles.fulfilmentFareNote}>{currentDeliveryBenefit ? "Estimated prices include your member savings." : "Estimates before eligible member savings."}</p>
                  {deliveryBenefitRecovery}
                </div>
              )}
              {fulfilment === "delivery" && (
                <div className="mt-3 flex flex-col gap-3">
                  <div data-testid="checkout-delivery-postcode-help" role="status" className="text-xs leading-relaxed text-white/70">
                    {quoting && "Checking delivery prices…"}
                    {!quotedPostcode && !quoting && "Enter a UK postcode for delivery prices."}
                    {freshDeliveryQuote && !componentSelection && (
                      <>
                        <span data-testid="checkout-delivery-quote" data-postcode={quotedPostcode} data-legs={deliveryLegs} className={styles.deliveryFareStatus}>
                          <IconPin className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>{deliveryIsEstimate ? "Estimate for" : "Quoted for"} {formattedDeliveryPostcode}</span>
                          {!deliveryOptionPricesReady && <strong>{formatGbp(dq.fee)}</strong>}
                        </span>
                        {deliveryPricesAreTimed && <span className="mt-1 block">{deliveryLegs === "one_way" ? "Items delivered together share a trip charge." : "Items share a trip charge when delivered or collected together."}</span>}
                      </>
                    )}
                  </div>
                  {componentSelection && <p data-testid="replacement-delivery-estimate" role="status" className="text-xs text-white/70">{replacementSummary?.funding ? `Delivery for your changed kit: ${formatGbp(replacementSummary.funding.quotedDeliveryPence / 100)} before eligible savings.` : "Delivery for your changed kit is priced in its updated quote."}</p>}
                  {deliveryQuoteFailed && (
                    <div data-testid="checkout-delivery-quote-recovery" role="alert" className="flex flex-wrap items-center gap-x-3 rounded-lg border border-rec-500/20 bg-rec-500/10 px-3 py-2 text-xs text-red-300">
                      <span>{dq.reason}</span>
                      <button type="button" className="min-h-11 underline underline-offset-4" onClick={() => void quoteDelivery()}>Try again</button>
                    </div>
                  )}
                  {billingAsDeliveryAddress && (address !== billingAsDeliveryAddress || normalizeDeliveryPostcode(deliveryPostcode) !== normalizeDeliveryPostcode(billingPostcode)) && (
                    <button type="button" data-testid="checkout-use-billing-address" className="min-h-11 self-start text-left text-sm font-medium text-[#edc7a1] underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#edc7a1]" onClick={useBillingForDelivery}>Use billing address for delivery</button>
                  )}
                  <DeliveryAddressLookup postcode={deliveryPostcode} value={address} onSelect={changeDeliveryAddress} />
                  <div>
                    <label htmlFor="co-delivery-address" className="mb-2 block text-xs font-medium text-white/75">Delivery address *</label>
                    <textarea ref={deliveryAddressField} id="co-delivery-address" value={address} onChange={(e) => changeDeliveryAddress(e.target.value)} placeholder="Building, street and town" autoComplete="shipping street-address" required aria-invalid={!!deliveryAddressError} aria-describedby={deliveryAddressError ? "co-delivery-address-error" : "co-delivery-address-help"} rows={2} className="input w-full" />
                    {!deliveryAddressError && <p id="co-delivery-address-help" role="status" data-address-matched={deliveryAddressMatches} className="mt-1 text-xs text-white/65">{deliveryAddressMatches && addressPostcode ? "Address postcode matches the selected delivery postcode." : "We’ll use the delivery postcode selected above."}</p>}
                  </div>
                  {deliveryAddressError && <p id="co-delivery-address-error" className="text-xs text-amber-200">{deliveryAddressError}</p>}
                  {suggestedDeliveryPostcode && <button type="button" className="min-h-11 self-start text-sm font-medium text-[#edc7a1] underline underline-offset-4" onClick={() => {
                    changeDeliveryPostcode(suggestedDeliveryPostcode);
                    deliveryAddressField.current?.focus({ preventScroll: true });
                  }}>Use {suggestedDeliveryPostcode} for delivery</button>}
                  <div className={styles.deliveryConsent}>
                    <label><input data-testid="checkout-delivery-terms" aria-label="I accept the delivery terms" type="checkbox" checked={deliveryConsent} disabled={!deliveryQuoteMatchesSchedule || !deliveryAddressMatches} onChange={(e) => { setDeliveryAgreed(e.target.checked); setAcceptedDeliveryKey(e.target.checked ? deliveryAcceptanceKey : null); }} />I accept the</label>
                    <span><Link href={`/legal/delivery-disclaimer?version=${encodeURIComponent(deliveryAgreementVersion ?? DELIVERY_TERMS_VERSION)}`} target="_blank" rel="noopener noreferrer" className="font-medium text-[#edc7a1] underline underline-offset-4">delivery terms</Link>.</span>
                  </div>
                  <p className="text-xs leading-relaxed text-white/65">{DELIVERY_SCOPE_NOTE}</p>
                  {deliveryBenefitRecovery}
                </div>
              )}

              {/* times (both pickup & delivery) */}
              {items.length>1&&<label className={`${styles.sharedTimes} mt-3`}>
                <span className="min-w-0 text-sm font-medium text-white/90">Same times for all items</span>
                <input data-testid="checkout-shared-times" aria-label="Use the same pickup and return times for all items" type="checkbox" role="switch" checked={sharedRentalTimes} onChange={event=>{
                  const shared = event.target.checked;
                  automaticSharedTimes.current = false;
                  setDefaultSharedMode(shared);
                  setSchedulePreference({ basket: scheduleBasket, shared });
                }} />
              </label>}
              {sharedTimesMismatch && <p role="alert" data-testid="checkout-shared-times-mismatch" className="mt-2 rounded-lg border border-amber-300/20 bg-amber-300/[.05] px-3 py-2 text-xs leading-relaxed text-amber-200">Items currently have different times. Choose a shared time below, or turn this option off to keep individual times.</p>}
              {sharedRentalTimes && (sharedSlotReadFailed || commonTimeSlots?.stockStatus === "refresh_required" || refreshingSharedSlots) && <div role="status" className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300/20 px-3 text-xs text-amber-200">
                <span>{sharedSlotReadFailed ? "Couldn’t load shared pickup and return times." : "Check stock before choosing shared times."}</span>
                <button type="button" disabled={refreshingSharedSlots} className="min-h-11 underline underline-offset-4" onClick={() => void retrySharedTimes()}>{refreshingSharedSlots ? "Checking stock…" : "Retry shared times"}</button>
              </div>}
              <section className={styles.scheduleSection} aria-labelledby="checkout-schedule-heading">
                <div className={styles.scheduleHeading}><h3 id="checkout-schedule-heading">Your rental schedule</h3><span>Pickup, return &amp; delivery: {HOURS_SENTENCE} · London time</span></div>
                <div className={styles.scheduleList}>{items.map((item,index)=>{
                  const listingUnavailable = unavailableListing(item, index);
                  const replacementLeader=unavailableGroups.find(leader=>leader.listingId===item.listingId&&leader.start===item.start&&leader.end===item.end&&leader.pickupTime===item.pickupTime&&leader.returnTime===item.returnTime);
                  const replacementIndex=replacementLeader?items.findIndex(candidate=>candidate.key===replacementLeader.key):-1;
                  const alternativesHref=replacementIndex>=0&&!canRecover?`#checkout-alternatives-${replacementIndex}`:needsScheduleAlternatives?"#checkout-schedule-alternatives":unavailableLineIndices.length>0&&!canRecover?"#checkout-unavailable-alternatives":"/cart";
                  return <div id={`checkout-schedule-item-${item.key}`} role="group" tabIndex={-1} aria-label={item.title} className={`${styles.scheduleItem} rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100`} key={item.key}>
                    <CartItemTimes item={listingUnavailable ? { ...item, marketingOnly: true } : item} customerEmail={email} delivery={fulfilment==="delivery"} deliveryLegs={deliveryLegs} initiallyExpanded={index===firstItemNeedingTimes || index===0 && automaticSharedTimes.current} onNotice={setTimeAdjustmentNotice} onSharedTimeSelected={sharedTimeSelected} defaultTimes={defaultRentalTimes} useSharedTimes={sharedRentalTimes} commonSlots={commonTimeSlots} pickupClockHour={item.start <= rentalDay ? pickupClockHour : undefined} clockRepairCutoff={clockRepairCutoff} firstClockRepairKey={firstClockRepairKey} unavailable={!canRecover&&(commonTimeSlots?.stockStatus === "fresh" && commonTimeSlots.unavailableLineIndices?.includes(index) || stock.lineAvailability?.[index]?.ok === false)} alternativesHref={alternativesHref} quoteEnabled={checkout.enabled && !listingUnavailable}/>
                    {checkout.enabled && !canRecover && (listingUnavailable || stock.lineAvailability?.[index]?.ok === false || commonTimeSlots?.stockStatus === "fresh" && commonTimeSlots.unavailableLineIndices?.includes(index)) && <CheckoutRemoveUnavailable itemKey={item.key} title={item.title} basket={replacementSnapshot} scope={checkoutScope} disabled={busy || !!previousPaymentSession || !!currentRecovery?.paymentUncertain} removeMany={removeManyAsync} onRemoved={() => { setUnavailableListings(null); setQuoteFailure(null); setErr(null); setAcceptedReplacement(null); setComponentSelection(null); resetRentalAcceptance(); }} />}
                    {!listingUnavailable && <div className={styles.schedulePrice}><CartThirdDayOffer item={item} applied={appliedDuration} onApplied={setAppliedDuration} currentTotal={currentQuote?.items[index]?.total ?? item.total} customerEmail={email} currentQuoteReady={!!currentQuote} quoteEnabled={checkout.enabled} deliverySelected={fulfilment === "delivery"}/></div>}
                    {replacementIndex===index&&!canRecover&&<div id={`checkout-alternatives-${index}`} data-testid="checkout-item-replacements" className="mt-3 scroll-mt-24"><ReplacementSets item={item} onReviewComponent={reviewComponent} onSourceRecovered={refreshRecoveredListing} /></div>}
                  </div>;
                })}</div>
              </section>
              {needsScheduleAlternatives && <section id="checkout-schedule-alternatives" aria-label="Schedule alternatives" className="mt-3 rounded-xl border border-amber-300/20 bg-amber-300/[.04] p-4">
                <h3 className="text-sm font-semibold text-amber-100">{sharedRentalTimes ? "No shared time fits this kit" : "Some items need a change"}</h3>
                <p className="mt-2 text-xs leading-5 text-white/65">{sharedRentalTimes && items.length > 1 ? "Try individual times, change your dates, or check alternatives below." : "Change your dates or check alternatives below."} Alternatives use your dates; times may change the price. Availability is checked again before payment.</p>
                <div className="mt-3 grid gap-3">{scheduleAlternativeGroups.map(item => <ReplacementSets key={item.key} item={item} onReviewComponent={reviewComponent} onSourceRecovered={() => void retrySharedTimes()} />)}</div>
              </section>}
              {timeAdjustmentNotice && <p role="status" aria-live="polite" className="mt-2 rounded-lg border border-emerald-300/20 bg-emerald-300/[.05] px-3 py-2 text-xs leading-relaxed text-emerald-200">{timeAdjustmentNotice}</p>}
            </StepCard>

            <StepCard n="03" title="Agreements" sub="Review, agree and complete your rental." done={signDone} open={openStep === "03"} onBack={() => setOpenStep("02")} delay={140}>
              {componentSelection && <div className="mb-4 flex flex-wrap items-center justify-between gap-x-3 rounded-xl border border-amber-300/20 bg-amber-300/[.05] px-3 py-2 text-sm text-amber-100">
                <p role="status">{replacementCheckout ? "Your agreement covers the accepted kit-change quote." : replacementSummary ? "Contact the team to complete this kit change." : "Review the updated quote before signing."}</p>
                {!replacementSummary && reviewComponent && replacementInput && <a className="inline-flex min-h-11 items-center underline underline-offset-4" href="#checkout-kit-change-quote" onClick={event => {
                  const quote = document.getElementById("checkout-kit-change-quote");
                  if (quote) { event.preventDefault(); quote.focus(); }
                }}>Review kit quote</a>}
              </div>}
              <div data-testid="rental-consent" className={styles.agreementPanel}>
                {!replacementAgreementsReady && <p role="status" className="mb-3 text-sm text-amber-100">This quote is missing agreement documents. Close it and request a fresh quote.</p>}
                <nav aria-label="Rental agreements" className={styles.agreementDocuments}>
                  {CHECKOUT_AGREEMENT_GROUPS.map(group => {
                    const documents = rentalAgreements.filter(agreement => (group.kinds as readonly string[]).includes(agreement.kind));
                    if (!documents.length) return null;
                    return <AgreementBundleLink key={group.id} group={group} documents={documents} />;
                  })}
                </nav>
                {signingPolicy === IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION && Number.isFinite(futureChargeLimit) && (
                  <p data-testid="saved-card-allowance" className="mt-3 text-xs leading-5 text-white/65">
                    Saved-card allowance <strong className="text-white">£{futureChargeLimit.toFixed(2)}</strong>. No funds are reserved. Any supported excess is invoiced separately, due within 7 days.
                  </p>
                )}
                {signingPolicy === IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION && (
                  <p data-testid="saved-card-mit-disclosure" className="mt-2 text-xs leading-5 text-white/55">
                    The payment card you provide is stored for future unscheduled merchant-initiated charges. The saved-card allowance is £50 below £1,000 equipment replacement value, £100 from £1,000 to below £4,000, £200 at £4,000, then rising by £100 for each additional £1,000. Triggering events are damage, late return, and unreturned or lost gear after 24 hours, and DB may make up to three off-session saved-card attempts. Charges appear on your card statement as &ldquo;DB CINEMA RENTALS&rdquo;.
                  </p>
                )}
                <label className="mt-4 flex items-start gap-2.5 text-sm leading-6 text-white/80">
                  <input id="co-rental-agreement" data-testid="rental-agreement-checkbox" type="checkbox" checked={agreedToCurrentQuote} disabled={!agreementQuoteReady} onChange={e=>{const accepted=e.target.checked;setAgreed(accepted);agreementRequest.current=null;if(!accepted){setSignature("");signatureLimit.current=null;signedContext.current=null;setRecovery(null);}if(membership&&!account.me)setMembership({...membership,accountTermsAcceptedVersion:accepted?currentAccountTermsVersion:undefined,privacyNoticeAcceptedVersion:accepted?CURRENT_PRIVACY_NOTICE_VERSION:undefined});}} className={styles.agreementCheckbox}/>
                  <span><span data-testid="saved-card-consent-text">{componentSelection && !replacementCheckout?"Review updated security terms before confirming this kit change.":"I agree to all terms and conditions above. I have read them."}</span>{checkoutPhotoNeeded && <span data-testid="checkout-photo-consent" className="mt-1 block text-xs text-white/65">I also agree to use my uploaded photo on my profile and in chat after email verification.</span>}</span>
                </label>
                {v39Checkout && !cardHoldPolicy && (
                  <label className="mt-3 flex items-start gap-2.5 text-sm leading-6 text-white/80">
                    <input id="co-loss-theft-authorisation" data-testid="loss-theft-authorisation-checkbox" type="checkbox" checked={lossTheftAgreed} disabled={!agreementQuoteReady} onChange={e => setLossTheftAgreed(e.target.checked)} />
                    <span data-testid="loss-theft-authorisation-text"><strong>Separate Loss, Theft &amp; Unreturned-Equipment Saved-Card Authorisation.</strong> I separately authorise DB Cinema Rentals to make off-session charges to my saved card if equipment is not returned within 24 hours after the scheduled return without an approved extension, or is lost or stolen, up to the verified replacement value plus up to 14 days of booked daily late fees. This is separate from the saved-card damage allowance above and is not a card hold.</span>
                  </label>
                )}
                {v39Checkout && (
                  <ul data-testid="checkout-v39-summary" className="ml-7 mt-2 list-disc space-y-1 pl-4 text-xs leading-5 text-white/50">
                    <li>48-hour mediation window: resolving within 48 hours waives the 15% handling fee and downtime.</li>
                    <li>Saved-card payment is optional, not the only way to pay: you can settle by Stripe payment link or UK bank transfer within the mediation window.</li>
                    <li>Report any pre-existing flaw or defect within 2 hours of pickup or delivery, with photo or video evidence.</li>
                    <li>UK-only use unless you disclose the itinerary and get prior written permission.</li>
                    <li>No sub-hiring and never leave equipment unattended in any vehicle.</li>
                    <li>No DIY repairs, modifications or firmware changes.</li>
                  </ul>
                )}
                {membership && !account.me && <p data-testid="checkout-membership-account-consent" className="ml-7 mt-2 text-xs leading-5 text-white/55">Your agreement also records acceptance of the current account Terms and Privacy Notice for membership setup.</p>}
                {!componentSelection && cardHoldPolicy && <details data-testid="hold-return-details" className={`${styles.agreementDetail} group ml-7 mt-2 rounded-lg border border-white/10 bg-white/[.025] px-3 py-2 text-xs text-white/55`}>
                  <summary className="flex cursor-pointer list-none select-none items-center justify-between gap-3 text-accent-300 [&::-webkit-details-marker]:hidden"><span className="inline-flex min-w-0 items-center gap-2"><svg data-testid="hold-return-glyph" className={styles.detailGlyph} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.35" aria-hidden="true"><circle className={styles.glyphOrbit} cx="12" cy="12" r="10" strokeDasharray="4 6"/><path d="M12 3.7 18.5 6v5.1c0 4.2-2.7 7.3-6.5 9.2-3.8-1.9-6.5-5-6.5-9.2V6L12 3.7Z"/><path className={styles.glyphMark} d="m9.3 12 1.8 1.8 3.8-4" strokeLinecap="round" strokeLinejoin="round"/></svg><span>Hold & return details</span></span><svg data-testid="agreement-disclosure-chevron" className="h-4 w-4 shrink-0 transition-transform duration-300 ease-out group-open:rotate-180 motion-reduce:transition-none" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m5 7.5 5 5 5-5"/></svg></summary>
                  <p className="mt-2 leading-relaxed">The temporary card authorisation follows the linked return process. This checkbox does not authorise later off-session charges.</p>
                </details>}
              </div>
              <div className="mt-4">
                <label className={`${label} ${styles.agreementLabel}`} htmlFor="co-sig">Sign by typing your full name *</label>
                <div className={styles.signatureField}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m4 20 4-.8L20 7l-3-3L4.8 16zM14.5 6.5l3 3M4 20h16"/></svg>
                <input
                  id="co-sig"
                  value={signature}
                  disabled={!draftReady || !agreementQuoteReady || busy}
                  onChange={(e) => { signatureLimit.current = futureChargeLimit; signedContext.current = signingContext; setSignature(e.target.value); }}
                  placeholder="Your signature"
                  className="input serif-accent w-full border-b-2 border-b-accent-400/30 !text-xl text-white/90 placeholder:font-sans placeholder:text-sm"
                />
                <button type="button" className={styles.signatureClear} disabled={!signature || busy} aria-label="Clear signature" onClick={() => { setSignature(""); signatureLimit.current = null; signedContext.current = null; document.getElementById("co-sig")?.focus(); }}>Clear</button>
                </div>
                {reuseVerification && reuseVerificationFresh && <p role="status" className="mt-2 text-xs text-emerald-300">Previously verified · eligible for reuse until {new Intl.DateTimeFormat("en-GB",{dateStyle:"medium",timeZone:"Europe/London"}).format(new Date(reuseVerification.expiresAt))}. Other handover checks still apply.</p>}
              </div>
            </StepCard>
            <div hidden={openStep !== "03"} data-testid="checkout-agreement-options" className={styles.agreementOptions}>
              {!promoUnavailable && <CheckoutCode benefitKind={currentQuote?.benefitKind}/>}
              <CheckoutMembership variant="checkout" loading={checkout.enabled && rentalPreview.loading && !quoteError} appliedSavings={membershipDisplayQuote ?? undefined} suggestions={displayedRecommendations} selected={membership} onChange={value=>{setMembership(value); membershipRequest.current=null;}} />
            </div>
          </div>

          {/* summary */}
          <aside data-testid="checkout-summary" className={`${styles.orderSummary} h-fit min-w-0 rounded-2xl p-5 lg:sticky! lg:top-24`}>
            <h2 className={styles.summaryHeading}>Order summary</h2>
            {!componentSelection && <>
              {openStep !== "03" && items.length > 0 && items.every(item => item.start === items[0].start && item.end === items[0].end) && checkoutSummaryDateRange(items[0].start, items[0].end) && <div className={styles.summaryDates} data-testid="checkout-summary-dates">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-13 4h3m3 0h3m-9 3h3"/></svg>
                <div><strong>Dates</strong><span>{checkoutSummaryDateRange(items[0].start, items[0].end)}</span></div>
              </div>}
              {openStep !== "03" && <>
                <div className={styles.summaryFulfilment} data-testid="checkout-summary-fulfilment">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{fulfilment === "pickup" ? <><path d="M12 21s7-7.1 7-12a7 7 0 1 0-14 0c0 4.9 7 12 7 12Z"/><circle cx="12" cy="9" r="2.5"/></> : <><path d="M3 6h11v10H3zM14 10h3l3 3v3h-6M1 10h4M1 13h3"/><circle cx="7" cy="18" r="2"/><circle cx="18" cy="18" r="2"/></>}</svg>
                  <span>Fulfilment</span>
                  <strong>{fulfilment === "pickup" ? "Pick up in Trafalgar Square" : deliveryLegs === "one_way" ? "One-way delivery · return in Trafalgar Square" : "Delivery + collection"}</strong>
                </div>
              </>}
              <CheckoutAccessoryOffers items={items} />
              <section aria-label="Rental price breakdown" data-testid="checkout-calculation" data-quote-current={currentQuote ? "true" : "false"} data-stock-ready={stock.ready ? "true" : "false"} className="text-sm">
                <h3 className={styles.summarySectionTitle}>Items <span>({items.length})</span></h3>
                <ul data-testid="checkout-itemized-subtotal" className={styles.summaryItems}>
                  {items.map((item, index) => {
                    const pricedItem = currentQuote?.items[index];
                    return (
                      <li key={item.key} className="min-w-0">
                        <CheckoutSummaryItem
                          item={item}
                          sharedDates={openStep !== "03" && items.every(line => line.start === items[0].start && line.end === items[0].end) && !!checkoutSummaryDateRange(items[0].start, items[0].end)}
                          dailyRate={openStep !== "03" && pricedItem?.dailyRate !== undefined && Number.isFinite(pricedItem.dailyRate) ? formatGbp(pricedItem.dailyRate) : undefined}
                          title={<>
                            {displayListingTitle(pricedItem?.title ?? item.title)}
                            {item.offerType === CHECKOUT_ACCESSORY_OFFER
                              ? <span className="ml-1 text-[10px] text-emerald-200/75">· accessory offer</span>
                              : item.offerType ? " (offer)" : ""}
                          </>}
                          price={<span className="flex flex-wrap items-baseline justify-end gap-x-1.5 gap-y-0.5 whitespace-nowrap font-mono">
                            {pricedItem?.accessoryOffer && (
                              <span className="text-[10px] text-white/50 line-through">{formatGbp(pricedItem.accessoryOffer.originalTotal)}</span>
                            )}
                            <span>{formatGbp(pricedItem?.total ?? item.total)}</span>
                          </span>}
                        />
                      </li>
                    );
                  })}
                </ul>
                {openStep === "03" && <>
                  <div className={styles.summaryFulfilment} data-testid="checkout-summary-fulfilment">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{fulfilment === "pickup" ? <><path d="M12 21s7-7.1 7-12a7 7 0 1 0-14 0c0 4.9 7 12 7 12Z"/><circle cx="12" cy="9" r="2.5"/></> : <><path d="M3 6h11v10H3zM14 10h3l3 3v3h-6M1 10h4M1 13h3"/><circle cx="7" cy="18" r="2"/><circle cx="18" cy="18" r="2"/></>}</svg>
                    <span>Fulfilment</span>
                    <strong>{fulfilment === "pickup" ? "Pick up in Trafalgar Square" : deliveryLegs === "one_way" ? "One-way delivery · return in Trafalgar Square" : "Delivery + collection"}</strong>
                  </div>
                </>}
                <hr className="receipt-sep" />
                <div className={styles.summarySubtotal}>
                  <Row label={currentQuote || checkout.enabled ? "Rental subtotal" : "Estimated rental subtotal"} value={currentQuote?.subtotal ?? subtotal} />
                </div>
                {!!currentQuote && currentQuote.totalReduction - currentQuote.membershipSignupOfferSaving > 0 && (
                  <Row label={currentQuote.reductionLabel ?? "Rental discount"} value={currentQuote.membershipSignupOfferSaving - currentQuote.totalReduction} saving />
                )}
                {fulfilment === "delivery" && (currentQuote?.deliveryGroups ?? (deliveryQuoteCurrent ? dq.groups : [])).map((group: {start:number;end:number;fee:number}, index:number) => <Row key={`${group.start}-${group.end}-${index}`} label={`${deliveryLegs === "one_way" ? "One-way delivery" : "Delivery & collection"} · ${deliveryPeriodLabel(group.start,group.end)}`} value={group.fee} />)}
                {!!currentQuote?.sameDayFee && <Row label="Same-day booking fee (10%)" value={currentQuote.sameDayFee} />}
                {creditAvailability?.status==="unavailable"&&<p className="mb-4 rounded-xl border border-amber-300/20 bg-amber-300/[.04] p-3 text-xs text-amber-100/80" role="status">Account credit unavailable. Contact us if you need to use it.</p>}
                {canChooseAccountCredit && <label className="mb-4 block rounded-xl border border-emerald-300/20 bg-emerald-300/[.04] p-3 text-xs leading-5 text-white/75"><span className="flex items-center gap-2"><input data-testid="checkout-use-credit" type="checkbox" checked={useAccountCredit} disabled={busy} onChange={e=>{setUseAccountCredit(e.target.checked);if(e.target.checked)window.dispatchEvent(new CustomEvent("dbc:credit:selected",{detail:{accountId:account.me?._id}}));}}/>Use account credit · {formatGbp(currentQuote?.availableAccountCredit ?? liveCreditAmount)} available</span></label>}
                {!!currentQuote?.membershipSignupOfferSaving && <Row label="One-time joining credit" value={-currentQuote.membershipSignupOfferSaving} saving />}
                {!!currentQuote?.membershipCreditApplied && <Row label="Subscription credit applied" value={-currentQuote.membershipCreditApplied} saving />}
                {!!currentQuote && currentQuote.creditApplied - currentQuote.membershipCreditApplied > 0 && (
                  <Row label={currentQuote.refundCreditApplied>0&&currentQuote.earnedCreditApplied>0?"Refund + earned credit":currentQuote.refundCreditApplied>0?"Refund credit":"Earned credit"} value={currentQuote.membershipCreditApplied-currentQuote.creditApplied} saving />
                )}
                <hr className="receipt-sep" />
                <div data-testid="checkout-secondary-charges" className="space-y-2">
                  {!!membership && <Row label={membership.intro === "trial" ? "Subscription · first 7 days free" : "First subscription month"} value={currentQuote?.membershipFee ?? 0} muted />}
                  {!(savedCardQuoteReady && setupIntentPolicy) && (
                    <section data-testid="refundable-security" data-quote-current={currentQuote ? "true" : "false"}>
                      {!checkout.enabled ? (
                        <p data-testid="checkout-security-quote-status">Checkout paused</p>
                      ) : !savedCardQuoteReady ? (
                        <p role="status" data-testid="checkout-security-quote-status" className="text-xs text-white/60">
                          {quoteBlockedByUnavailableItems ? "Review the unavailable items above." : currentQuote ? "Checkout unavailable" : quoteUnavailable ? "Price unavailable" : quoteNeedsPostcode ? "Enter a delivery postcode" : "Updating price…"}
                        </p>
                      ) : cardHoldPolicy ? (
                        <Row label="Temporary card hold · not charged" value={currentQuote?.depositHoldAmount ?? 0} muted />
                      ) : (
                        <>
                          {refundablePolicy && <Row label="Refundable deposit" value={currentQuote?.depositAmount ?? 0} />}
                          {!assessmentPolicy && <Row label="Later card limit · not charged" value={futureChargeLimit} muted />}
                        </>
                      )}
                    </section>
                  )}
                </div>
                {checkoutShowsFreeCancellation && (
                  <div data-testid="checkout-free-cancellation" className={styles.protectionRow}>
                    <CancellationProtectionLink version={checkoutCancellationVersion} />
                  </div>
                )}
              </section>
              <div className={styles.summaryTotal}>
                <span className={styles.summaryTotalLabel}>
                  <svg data-testid="checkout-money-glyph" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path className={styles.moneyTrail} d="M3 16a13 13 0 0 1 11-13m15 13a13 13 0 0 1-11 13" strokeWidth="1.15" strokeDasharray="2 3" />
                    <g className={styles.moneyCoin}>
                      <path d="M22 8c5 1 7 6 6 10-1 5-6 8-11 7" strokeWidth="1.35" opacity=".55" />
                      <circle cx="15" cy="16" r="9" strokeWidth="1.55" />
                      <path d="M18 12a2.8 2.8 0 0 0-5 1.5v4.3c0 1.1-.6 2-1.6 2.2h7M11.5 16h5" strokeWidth="1.55" />
                    </g>
                    <path className={styles.moneyGlint} d="M25 2.5v5m-2.5-2.5h5" strokeWidth="1.4" />
                  </svg>
                  {unsignedDeliveryEstimate ? "Estimated total" : "Total due"}
                </span>
                <span data-testid="checkout-due" data-calculating={displayedTotalDue === "Calculating…" || undefined}>{displayedTotalDue}</span>
              </div>
            </>}
            {componentSelection && (replacementSummary ? <div data-testid="replacement-summary-accepted" className="mt-4 rounded-xl border border-accent-300/20 bg-white/[.035] p-3 text-sm leading-6 text-white/70">
              {checkoutShowsFreeCancellation && <div data-testid="checkout-free-cancellation" className={styles.protectionRow}>
                <CancellationProtectionLink version={checkoutCancellationVersion} />
              </div>}
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span>Accepted kit change · total due</span><strong className="text-white">{formatGbp(replacementSummary.amounts.totalDuePence / 100)}</strong>
              </div>
              <p className="mt-1 text-xs">{replacementCheckout ? "We’ll check availability again before payment." : "Contact the team to complete this kit change."}</p>
            </div> : <p data-testid="replacement-summary-pending" className="mt-4 rounded-xl border border-accent-300/20 bg-white/[.035] p-3 text-sm leading-6 text-white/70">Review the updated quote below.</p>)}
            {checkOverlap && overlapUnavailable && <section data-testid="checkout-overlap-recovery" className={styles.overlapCallout} aria-label="Existing rentals">
              <p role="status" className="text-sm text-white/75">We couldn’t check your existing rentals. You can retry or continue with a separate booking.</p>
              <button type="button" className={styles.overlapSeparate} data-testid="checkout-overlap-retry" onClick={() => setOverlapReadAttempt(attempt => attempt + 1)}>Check existing rentals</button>
            </section>}
            {overlapScope && <section data-testid="checkout-overlap" aria-labelledby="checkout-overlap-title" className={styles.overlapCallout}>
              <header className={styles.overlapHeader}>
                <span className={styles.overlapGlyph} aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3.5" y="6" width="12" height="13" rx="2.5"/><path d="M7 4v4M12 4v4M4 10.5h11.5M18 7h.5a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9"/>
                  </svg>
                </span>
                <div>
                  <h3 id="checkout-overlap-title">Overlapping rental dates</h3>
                  <p>Your basket overlaps {overlappingRentals.length === 1 ? "a rental" : "rentals"} on your account.</p>
                </div>
              </header>
              <ul className={styles.overlapRentals}>
                {overlappingRentals.map(rental => {
                  const href = `/account?rental=${encodeURIComponent(rental.bookingId)}#chat`;
                  const enquiryLines = (rental.enquiryLineIndexes ?? []).flatMap(index => {
                    const item = items[index];
                    const range = overlapLines[index];
                    return item && range && !item.marketingOnly
                      ? [{ ...range, key: item.key, listingId: item.listingId, title: item.title }]
                      : [];
                  });
                  return <li key={rental.bookingId} className={styles.overlapRental}>
                    <div className={styles.overlapRentalDetails}>
                      <strong>{rentalDate(rental.start, rental.end)}</strong>
                      <p>{rental.status === "pending_verification" ? "Verification pending" : rental.status === "active" ? "On hire" : "Confirmed"}</p>
                    </div>
                    <Link href={href} className={styles.overlapLink}>
                      {enquiryLines.length || rental.status === "pending_verification" ? "Open existing rental" : "Discuss adding gear"}
                      <IconArrowRight aria-hidden="true" />
                    </Link>
                    {!!enquiryLines.length && <CheckoutEquipmentEnquiry
                      key={JSON.stringify([overlapScope, rental.bookingId, enquiryLines, account.token])}
                      token={account.token!} bookingId={rental.bookingId} href={href} lines={enquiryLines} disabled={busy} />}
                  </li>;
                })}
              </ul>
              <div className={styles.overlapDecision}>
                {overlapNeedsDecision
                  ? <button type="button" className={styles.overlapSeparate} data-testid="checkout-overlap-separate" disabled={busy} onClick={() => setSeparateBookingChoice(overlapScope)}>Book separately</button>
                  : <p role="status" data-testid="checkout-overlap-separate-confirmed"><IconCheck aria-hidden="true" /> Booking separately</p>}
              </div>
            </section>}
            {checkout.enabled && promoUnavailable && <div data-testid="checkout-promo-recovery" className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200/20 bg-amber-100/[.045] p-3">
              <p id={previousPaymentSession ? "checkout-existing-payment-status" : undefined} role="alert" className="text-xs leading-relaxed text-amber-100">{previousPaymentSession ? "Check your existing payment before changing the code." : CHECKOUT_PROMO_UNAVAILABLE_MESSAGE}</p>
              {existingPaymentPath ? <Link href={existingPaymentPath} className="inline-flex min-h-11 items-center rounded-lg border border-amber-200/25 px-3 text-xs font-medium text-amber-100 hover:bg-amber-100/[.08] focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">Check existing payment</Link> : <button type="button" disabled={promo.pending || busy} onClick={() => {
                const savedSession = draftScope ? checkoutBoundPaymentSession(browserCheckoutStorage(), items, membership, promo.applied, draftScope) : null;
                if (savedSession) { refreshBoundCheckoutPayment(); return; }
                resetRentalAcceptance();
                membershipRequest.current = null;
                void promo.remove();
              }} className="min-h-11 rounded-lg border border-amber-200/25 px-3 text-xs font-medium text-amber-100 transition hover:bg-amber-100/[.08] focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100 disabled:opacity-60">{promo.pending ? "Removing code…" : "Remove code"}</button>}
              {promo.error && <p role="alert" className="w-full text-xs leading-relaxed text-amber-100">{promo.error}</p>}
            </div>}
            {existingPaymentPath && (!promoUnavailable || !checkout.enabled) && (
              <div data-testid="checkout-existing-payment" className="mt-3 rounded-xl border border-amber-200/25 bg-amber-100/[.04] px-4 py-3">
                <p id="checkout-existing-payment-status" className="text-sm text-white/80">You have an existing Stripe checkout for this kit.</p>
                <Link href={existingPaymentPath} className="inline-flex min-h-11 items-center text-sm font-medium text-amber-100 underline underline-offset-4">Check existing payment</Link>
              </div>
            )}
            {checkout.enabled && !quotePaused && !componentSelection && !promoUnavailable && (quoteError || quoteProofUnavailable || hasUnavailableListings) && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rec-500/20 bg-rec-500/10 px-3 py-2 text-xs text-red-300">
                <p role="alert">{quoteError ?? (hasUnavailableListings ? "Some gear can no longer be rented. Choose an available alternative." : "We can’t secure this quote right now.")}</p>
                {hasUnavailableListings && openStep !== "02" && <button type="button" className="min-h-11 rounded-lg border border-white/25 px-3 text-white hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white" onClick={() => setOpenStep("02")}>See replacement options</button>}
                {(quoteFailure?.retryable || quoteProofUnavailable || hasUnavailableListings && rentalPreview.retry) && <button type="button" className="min-h-11 rounded-lg border border-white/25 px-3 text-white hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white" onClick={() => {
                  if (hasUnavailableListings) rentalPreview.refreshUnavailablePrice?.();
                  setQuoteRefreshRevision(revision => revision + 1);
                }}>Retry rental price</button>}
              </div>
            )}
            {checkout.enabled && deliveryQuoteRetryable && openStep === "03" && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rec-500/20 bg-rec-500/10 px-3 py-2 text-xs text-red-300">
                <p role="alert">{dq.reason}</p>
                <button type="button" className="min-h-11 rounded-lg border border-white/25 px-3 text-white hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white" onClick={() => void quoteDelivery()}>Retry delivery price</button>
              </div>
            )}
            {!componentSelection && deliveryEstimateNeedsAddress && <p role="status" className="mt-3 text-xs text-white/65">Add your delivery address to continue.</p>}
            {!componentSelection && deliveryEstimateNeedsTimes && <p role="status" data-testid="checkout-delivery-estimate-times" className="mt-3 text-xs text-white/65">Choose your pickup and return times to confirm the delivery price.</p>}
            {err && <div ref={paymentErrorRef} id="checkout-payment-error" role="alert" tabIndex={-1} className={styles.paymentError}>{err}</div>}
            {checkout.enabled && <CheckoutAccessoryRecovery recovery={accessoryRecovery} items={items} scope={draftScope} removeMany={removeManyAsync} onRemoved={() => { setAccessoryRecovery(null); setQuoteFailure(null); setErr(null); }} />}
            {checkout.enabled && stock.error && !canRecover && !replacementCheckout && <p role="alert" className="mt-3 text-xs text-amber-100">Couldn’t load current stock. <button type="button" className="min-h-11 underline underline-offset-4" onClick={() => void stock.recheck()}>Try again</button></p>}
            {((checkout.enabled && quoteError && !quotePaused && !promoUnavailable) || err || stock.error || quoteProofUnavailable) && <p className="mt-3 text-xs text-white/70">Need help? <Link href={account.token ? "/account?conversation=general#chat" : "/contact"} className="underline underline-offset-4">{account.token ? "Open your chat with the team" : "Contact the team"}</Link>.</p>}
            {invalidTimeOrder&&<p role="status" className="mt-4 text-sm text-amber-200">Choose a return time later than pickup, or a later return date in your basket.</p>}
            {unavailableLineIndices.length > 0 && !hasUnavailableListings && !stock.needsTimes && !invalidTimeOrder && !canRecover && !stock.error && !stock.checking && <p role="status" className="mt-4 text-sm text-red-300">Some gear is unavailable for these dates. Choose a checked replacement below or shift it to the next available time. The rest of your basket stays in place.</p>}
            {checkout.enabled&&unavailableLineIndices.length>0&&!canRecover&&<section id="checkout-unavailable-alternatives" className="mt-4 rounded-xl border border-amber-300/20 bg-amber-300/[.04] p-4" aria-label="Other available rental times">
              <h3 className="text-sm font-semibold text-amber-100">Try another rental time</h3>
              <NextAvailableRentalOptions lineIndices={unavailableLineIndices} quoteEnabled={checkout.enabled} />
              <p className="mt-2 text-xs leading-5 text-white/55">Any replacement suggestions appear directly under the affected item above. Your other basket items stay in place.</p>
            </section>}
            {reviewComponent && replacementInput && replacementInputKey && <div ref={replacementReviewRef} id="checkout-kit-change-quote" tabIndex={-1} className="scroll-mt-24 rounded-[24px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-200">
              <ComponentReplacementReview key={replacementInputKey} input={replacementInput} onAccepted={quote => { if (activeReplacementInputKey.current === replacementInputKey) setAcceptedReplacement(quote ? { inputKey: replacementInputKey, quote } : null); }} onClose={() => { setAcceptedReplacement(null); setComponentSelection(null); }} />
            </div>}
            {componentSelection && (!reviewComponent || !replacementInput) && <p role="status" className="mt-3 text-xs text-amber-200">Your kit change needs updated details. <button type="button" onClick={() => setComponentSelection(null)} className="underline">Remove kit change</button></p>}
            {canRecover&&!previousPaymentSession&&<p role="status" className="mt-3 text-sm text-white/65">This checkout has reserved your kit. Resume the same payment session.</p>}
            {!previousPaymentSession && (!checkout.enabled || quotePaused) && <CheckoutPauseNotice loading={checkout.loading || retryingPausedQuote} retry={checkout.retry ?? (checkout.enabled && quotePaused && !retryingPausedQuote ? () => setQuoteRefreshRevision(revision => revision + 1) : undefined)} quotePaused={quotePaused} />}
            {openStep === "03" && !previousPaymentSession && checkout.enabled && !quotePaused && paymentUnavailable &&
              <p id="checkout-payment-unavailable" role="status" className="mt-3 rounded-xl border border-amber-300/20 bg-amber-300/5 px-4 py-3 text-sm text-amber-100/85">
                Secure payment is temporarily unavailable. Your basket is saved. <Link href="/contact" className="underline underline-offset-4">Contact the team</Link>
              </p>}
            {depositTotal === null && <p role="status" className="mt-4 text-xs text-amber-200">Checking item details. If we can’t confirm them, please contact the team.</p>}
            {openStep === "03" && !previousPaymentSession && !signDone && agreementGuidance.length > 0 && <p id="checkout-step-guidance-03" role="status" className="mt-4 text-xs leading-relaxed text-amber-100/80">To continue, add: {agreementGuidance.join(", ")}.</p>}
            <div hidden={openStep !== "03"}>
              <div data-testid="checkout-step-actions-03" className={`${styles.stepActions} mt-5 grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2 lg:block`}>
                <div data-testid="checkout-mobile-total" aria-hidden="true" className="col-span-2 flex items-center justify-between gap-3 px-1 pb-1 text-xs text-white/65 sm:hidden">
                  <span>{unsignedDeliveryEstimate ? "Estimated total" : "Total due"}</span>
                  <span data-testid="checkout-mobile-due" className="font-mono font-semibold text-amber-100">{displayedTotalDue}</span>
                </div>
                <button type="button" aria-label="Back to fulfilment" data-testid="checkout-summary-back-03" onClick={() => setOpenStep("02")} className={`${styles.backButton} min-h-12 min-w-0 px-2 py-2 lg:hidden`}>
                  Back
                </button>
                {agreementActionTarget && !previousPaymentSession && !busy && <button type="button" className={`${styles.continueButton} flex min-h-12 min-w-0 items-center justify-center px-2 py-2 sm:hidden`} data-testid="checkout-mobile-agreement-action" aria-describedby={agreementGuidance.length > 0 ? "checkout-step-guidance-03" : undefined} onClick={() => {
                  const field = document.getElementById(agreementActionTarget);
                  field?.scrollIntoView({ block: "center", behavior: "instant" });
                  field?.focus({ preventScroll: true });
                }}>{agreementActionTarget === "co-sig" ? "Sign to continue" : "Review and agree"}</button>}
                <button type="button" data-testid="checkout-pay-button" onClick={pay} aria-describedby={[
                  overlapNeedsDecision && "checkout-overlap-title",
                  previousPaymentSession && "checkout-existing-payment-status",
                  checkout.enabled && !quotePaused && paymentUnavailable && !previousPaymentSession && "checkout-payment-unavailable",
                  openStep === "03" && !previousPaymentSession && !signDone && agreementGuidance.length > 0 && "checkout-step-guidance-03",
                  err && "checkout-payment-error",
                ].filter(Boolean).join(" ") || undefined} aria-busy={busy || undefined} disabled={openStep !== "03" || !!previousPaymentSession || !checkout.enabled || quotePaused || paymentUnavailable || !valid || busy || overlapNeedsDecision || (availabilityBlocked&&!canRecover&&!replacementCheckout)} className={`${styles.continueButton} ${agreementActionTarget && !previousPaymentSession && !busy ? "hidden sm:flex" : "flex"} min-h-12 w-full min-w-0 items-center justify-center gap-2 px-3 py-3 lg:px-4`}>
                  {!busy && <IconLock className="h-4 w-4 shrink-0" aria-hidden="true" />}
                  <span>{previousPaymentSession ? "Payment already started" : !checkout.enabled || quotePaused || paymentUnavailable ? "Checkout temporarily paused" : busy ? (retryPaymentStart ? "Checking payment…" : "Preparing checkout…") : retryPaymentStart ? "Check payment attempt" : canRecover ? "Retry secure checkout" : cardSetupOnly ? "Save card to book" : "Pay now"}</span>
                </button>
              </div>
              <p className="mt-3 text-center font-mono text-[10px] uppercase tracking-[0.12em] text-white/55">
                Secured by Stripe
              </p>
            </div>
          </aside>
        </div>
        <BasketRecoveryStatus />
      </main>
    </>
  );
}

function CancellationProtectionLink({ version }: { version: string }) {
  return (
    <Link href={`/legal/cancellation?version=${encodeURIComponent(version)}`} target="_blank" rel="noopener noreferrer">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 3 5 6v5c0 4 2.8 7.7 7 10 4.2-2.3 7-6 7-10V6l-7-3Z"/><path d="m9 12 2 2 4-4"/>
      </svg>
      <span>Cancellation protection</span><strong>Free</strong>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
    </Link>
  );
}

function Row({ label, value, muted, saving }: { label: string; value: number; muted?: boolean; saving?: boolean }) {
  return (
    <div data-secondary-charge={muted ? "true" : undefined} className={`grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 ${saving ? "text-emerald-300" : muted ? "text-[11px] text-white/40" : "text-white/60"}`}>
      <span className="[overflow-wrap:anywhere]">{label}</span>
      <span className="whitespace-nowrap text-right font-mono">{saving && value < 0 ? `−${formatGbp(-value)}` : formatGbp(value)}</span>
    </div>
  );
}
