"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useAction } from "convex/react";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import { api } from "@cvx/_generated/api";
import { useAccount } from "@/components/account/AccountProvider";
import { IdVerify } from "@/components/IdVerify";
import { formatGbp } from "@/lib/pricing";
import {
  verificationCanStart,
  bookingVerificationExpired,
  verificationValidUntil,
  verificationPickupIssue,
  verificationSessionCanOpen,
} from "../../../shared/verificationProgress";
import { verificationJourney, verificationLinkLabel } from "../../../shared/verificationJourney";
import { hasBookingDiditApproval, hasValidPaidCheckoutTimestamp } from "../../../shared/renterRentalActionGate";
import { customerDiditRetryAvailable, isDiditDocumentExpiredNote, needsDiditSessionRestart } from "../../../shared/diditFailureReason";
import { DIDIT_RETRY_STATUS_PENDING } from "../../../shared/diditRenterRetryPending";
import type { VerificationBooking } from "../../../shared/rentalReadiness";
import { SmartImage } from "@/components/SmartImage";
import { IconCheck, IconLock } from "@/components/icons";
import { ManagementShell } from "@/components/management/ManagementShell";
import styles from "./VerificationProgress.module.css";
import { DroneLicenceUpload } from "./DroneLicence";
import { useVerificationRefresh } from "./useVerificationRefresh";
import type { Id } from "@cvx/_generated/dataModel";
import { withActionDeadline } from "@/lib/withActionDeadline";
import {isSavedCardRental} from '../../../shared/savedCardSecurity';

function SavedCardSetup({ token, booking, paymentConfirmed, chat }: {
  token?: string | null;
  paymentConfirmed: boolean;
  chat: string;
  booking: { _id: Id<"bookings">; savedCardStatus?: string | null; depositAmount: number; savedCardLimit?: number | null };
}) {
  const retry = useAction(api.checkout.retrySavedCard);
  const inFlight = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [state, setState] = useState<"idle" | "checking" | "delayed" | "checked" | "uncertain">("idle");
  const [readAttempt, setReadAttempt] = useState(0);
  const { data: refreshed, failed: readFailed } = useOptionalConvexQuery(
    api.bookings.verificationProgress,
    token && readAttempt ? { token, bookingId: booking._id, readAttempt } : "skip",
  );
  const readTimedOut = useChatReadTimeout(
    token && readAttempt && refreshed === undefined && !readFailed
      ? JSON.stringify([token, booking._id, readAttempt])
      : null,
  );
  const readUnavailable = readFailed || readTimedOut;
  const reading = readAttempt > 0 && refreshed === undefined && !readUnavailable;
  const saved = booking.savedCardStatus === "saved" || refreshed?.savedCardStatus === "saved";
  const needsSetup = paymentConfirmed && !saved;
  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current);
  }, []);
  async function check() {
    if (!token || inFlight.current) return;
    inFlight.current = true;
    setReadAttempt(0);
    setState("checking");
    timer.current = setTimeout(() => setState("delayed"), 45_000);
    try {
      await retry({ token, bookingId: booking._id });
      setState("checked");
    } catch {
      setState("uncertain");
    } finally {
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
      inFlight.current = false;
    }
  }
  return (
    <section id="saved-card-setup" className={`${styles.hold} scroll-mt-24`} aria-label="Rental saved-card setup">
      <strong>{saved ? "Checkout card saved" : needsSetup ? "Saved-card setup needs attention" : "Card confirmation pending"}</strong>
      <p>{booking.depositAmount > 0 ? <>Refundable deposit paid: {formatGbp(booking.depositAmount)}. Any retained amount reduces later collections. </> : <>No security money is taken or blocked. </>}The combined limit for post-return damage and late fees is {formatGbp(booking.savedCardLimit ?? 0)}.</p>
      {needsSetup && (token ? <button type="button" className={styles.refreshButton}
        aria-disabled={state === "checking" || reading}
        onClick={() => {
          if (state !== "delayed") void check();
          else if (!reading) setReadAttempt(attempt => attempt + 1);
        }}>
        {state === "delayed" ? (reading ? "Refreshing…" : "Refresh card status") :
          state === "checking" ? "Checking…" : "Check saved card again"}
      </button> : <Link href={`/account?rental=${encodeURIComponent(booking._id)}`} className={styles.link}>Sign in to check saved-card setup</Link>)}
      {needsSetup && state === "delayed" && <p role="status">
        {readUnavailable ? "We couldn’t load the latest card status." : "The original card check is still pending."}
      </p>}
      {needsSetup && state === "checked" && <p role="status">Check finished. If this still needs attention, <Link href={chat} className="underline underline-offset-2">message the team</Link>.</p>}
      {needsSetup && state === "uncertain" && <p role="alert">We couldn’t confirm the card check. Try again or <Link href={chat} className="underline underline-offset-2">message the team</Link>.</p>}
    </section>
  );
}

function useVerificationClock(booking?: (VerificationBooking & { verificationDeadlineAt?: number | null; verificationRetryLimitUntil?: number | null }) | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
  }, [booking?.checkoutPaidAt, booking?.paidConfirmedAt]);
  useEffect(() => {
    const refresh = () => setNow(Date.now());
    const verificationExpiry = booking ? verificationValidUntil(booking) : null;
    const deadlines = [
      verificationExpiry,
      booking?.depositHoldExpiresAt,
      booking?.verificationDeadlineAt,
      booking?.verificationRetryLimitUntil,
    ].filter((at): at is number => typeof at === "number" && at > now);
    const timer = deadlines.length
      ? setTimeout(
          refresh,
          Math.min(
            2147483647,
            Math.max(1, Math.min(...deadlines) - Date.now() + 1),
          ),
        )
      : undefined;
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [
    booking?.idVerifiedAt,
    booking?.verificationExpiresAt,
    booking?.depositHoldExpiresAt,
    booking?.verificationDeadlineAt,
    booking?.verificationRetryLimitUntil,
    now,
  ]);
  return now;
}
export function VerificationBar({
  booking,
  now: providedNow,
  compact = false,
}: {
  booking: VerificationBooking;
  now?: number;
  compact?: boolean;
}) {
  const clock = useVerificationClock(booking);
  const { steps, current } = verificationJourney(booking, providedNow ?? clock);
  return (
    <ol
      aria-label="Verification progress"
      className={`${styles.steps} ${compact ? styles.stepsCompact : ""}`}
      style={compact ? undefined : { gridTemplateColumns: `repeat(${steps.length},minmax(0,1fr))` }}
    >
      {steps.map((step, i) => (
        <li
          key={step.label}
          aria-current={i === current ? "step" : undefined}
          className={`${styles.step} ${compact ? styles.stepCompact : ""} ${step.done ? styles.stepDone : i === current ? styles.stepCurrent : ""}`}
        >
          <span aria-hidden className={styles.circle}>
            {step.done ? <IconCheck className="h-4 w-4" /> : i + 1}
          </span>
          <strong>
            {step.label}
            {step.done && <span className="sr-only"> complete</span>}
          </strong>
          <small>{step.detail}</small>
        </li>
      ))}
    </ol>
  );
}
export function VerificationLink({
  booking,
  compact = false,
}: {
  booking: VerificationBooking & { _id: string };
  compact?: boolean;
}) {
  const now = useVerificationClock(booking);
  const approved = verificationJourney(booking, now).reviewed;
  const label = booking.laterPickupStatus === "needs_verification" ? "Verify for later pickup" : booking.laterPickupStatus === "unknown" ? "Check handover verification" : verificationLinkLabel(booking, approved, now);
  return (
    <section
      className={
        compact
          ? "mb-4"
          : "mb-4 rounded-2xl border border-accent-400/20 bg-accent-400/[.04] p-4"
      }
    >
      {!compact && <VerificationBar booking={booking} />}
      <Link
        href={`/account/verification/${encodeURIComponent(booking._id)}`}
        className={`${compact ? "" : "mt-3"} inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-sm text-sm font-medium text-accent-300 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-300`}
      >
        <span className="min-w-0 break-words">{label}</span><span aria-hidden="true">↗</span>
      </Link>
    </section>
  );
}
const checkLabels: Record<string, string> = {
  waiting: "Waiting for upload",
  processing: "Processing",
  approved: "Check passed",
  requires_input: "Action needed",
  review: "Team review",
  rejected: "Needs attention",
};
const statusLabels: Record<string, string> = {
  required: "Verify your identity",
  processing: "Verification in progress",
  manual_review: "Your verification needs review",
  requires_input: "Continue verification",
  rejected: "Verification needs attention",
  verified: "Verification approved",
};
function CheckIllustration({
  kind,
}: {
  kind: "identity" | "selfie" | "address";
}) {
  const paths = {
    identity:
      "M5 10h54v39H5z M5 19h54 M14 40v-3a7 7 0 0 1 14 0v3 M17 28a4 4 0 1 0 8 0 4 4 0 0 0-8 0 M35 28h16 M35 35h12 M35 42h10",
    selfie:
      "M6 18V6h12 M46 6h12v12 M58 46v12H46 M18 58H6V46 M22 24a10 10 0 1 0 20 0 10 10 0 0 0-20 0 M15 53a17 17 0 0 1 34 0",
    address:
      "M10 4h31l12 12v44H10z M41 4v13h12 M19 18h13 M19 26h23 M19 34h14 M26 48l10-9 10 9 M29 46v10h14V46 M34 56v-6h5v6",
  };
  return (
    <svg
      className={styles.illustration}
      aria-hidden
      viewBox="0 0 64 64"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[kind]} />
    </svg>
  );
}
function dateLabel(date: number) {
  return new Date(date).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function VerificationSignInRecovery({ bookingId, signedIn, signOut }: {
  bookingId: string;
  signedIn: boolean;
  signOut: () => Promise<boolean>;
}) {
  const [switchState, setSwitchState] = useState<"idle" | "signing_out" | "superseded" | "failed">("idle");
  const signInHref = `/account?rental=${encodeURIComponent(bookingId)}&next=verification`;
  async function switchAccount() {
    setSwitchState("signing_out");
    try {
      if (!await withActionDeadline(signOut(), "Sign-out timed out")) {
        setSwitchState("superseded");
        return;
      }
      window.location.assign(signInHref);
    } catch {
      setSwitchState("failed");
    }
  }
  return (
    <section aria-label="Rental verification" className={`${styles.panel} ${styles.signInRecovery}`}>
      <h2>{signedIn ? "This rental is not available in this account" : "Sign in to view this rental"}</h2>
      <p className={styles.intro}>{signedIn
        ? "If you checked out as a guest with this email, check My rentals for a confirmation link."
        : "Use the account linked to this rental to continue verification."}</p>
      {signedIn ? (
        <div className={styles.signInActions}>
          <Link href="/account#rentals" className={styles.signInAction}>Go to My rentals</Link>
          <button type="button" className={`${styles.signInAction} ${styles.switchAccountAction}`} disabled={switchState === "signing_out"} onClick={switchAccount}>
            {switchState === "signing_out" ? "Signing out…" : "Switch account"}
          </button>
        </div>
      ) : (
        <Link href={signInHref} className={styles.signInAction}>Sign in to continue verification</Link>
      )}
      {switchState === "failed" && <p role="status" className={styles.intro}>Couldn’t sign out. Try switching accounts again.</p>}
      {switchState === "superseded" && <p role="status" className={styles.intro}>Your sign-in changed. This tab kept your more recent sign-in.</p>}
    </section>
  );
}

export function VerificationProgress({
  bookingId,
  checkoutSessionId,
  autoStart = false,
  presentation = "embedded",
}: {
  bookingId: string;
  checkoutSessionId?: string | null;
  autoStart?: boolean;
  presentation?: "embedded" | "page";
}) {
  const account = useAccount(),
    router = useRouter();
  const [readAttempt, setReadAttempt] = useState(0);
  const { data: booking, failed: bookingReadFailed } = useOptionalConvexQuery(
    api.bookings.verificationProgress,
    account.token || checkoutSessionId
      ? {
          bookingId: bookingId as any,
          token: account.token ?? undefined,
          checkoutSessionId: checkoutSessionId ?? undefined,
          ...(readAttempt ? { readAttempt } : {}),
        }
      : "skip",
  );
  const bookingReadTimedOut = useChatReadTimeout(
    !account.loading && (account.token || checkoutSessionId) && booking === undefined && !bookingReadFailed
      ? JSON.stringify([bookingId, account.token, checkoutSessionId, readAttempt])
      : null,
  );
  const bookingReadUnavailable = bookingReadFailed || bookingReadTimedOut;
  const [laterHandoverReadAttempt, setLaterHandoverReadAttempt] = useState(0);
  const canCheckLaterHandover = !!account.token && booking?.status === "active" &&
    !booking.returnPending && !booking.cancellationPending;
  const { data: laterHandoverAvailable, failed: laterHandoverReadFailed } = useOptionalConvexQuery(
    api.laterHandoverAuthority.renterAvailability,
    canCheckLaterHandover && account.token
      ? {bookingId:bookingId as any,token:account.token,...(laterHandoverReadAttempt ? {readAttempt:laterHandoverReadAttempt} : {})}
      : "skip",
  );
  const laterHandoverReadTimedOut = useChatReadTimeout(
    canCheckLaterHandover && laterHandoverAvailable === undefined && !laterHandoverReadFailed
      ? JSON.stringify([bookingId, account.token, laterHandoverReadAttempt])
      : null,
  );
  const laterHandoverUnavailable = laterHandoverReadFailed || laterHandoverReadTimedOut;
  const laterHandoverRetrying = canCheckLaterHandover && laterHandoverReadAttempt > 0 &&
    laterHandoverAvailable === undefined && !laterHandoverUnavailable;
  const now = useVerificationClock(booking);
  const checkedDeadline = useRef<string | null>(null);
  const deadlineAt = booking?.verificationDeadlineAt;
  const needsDeadlineRead = booking?.status === "pending_verification" &&
    booking.idVerifyStatus !== "verified" && !booking.verificationWindowClosed &&
    typeof deadlineAt === "number" && deadlineAt <= now;
  useEffect(() => {
    if (!needsDeadlineRead) return;
    const key = `${bookingId}:${deadlineAt}`;
    if (checkedDeadline.current === key) return;
    checkedDeadline.current = key;
    setReadAttempt(attempt => attempt + 1);
  }, [bookingId, deadlineAt, needsDeadlineRead]);
  const providerChecking = booking?.diditProviderPendingRevision != null;
  const dateCorrectionRequired = booking?.status === "pending_verification" && booking.verificationConfirmationIssue === "rental_window_expired";
  const verifiedResultNeedsRead = !!booking && !providerChecking && booking.idVerifyStatus === "verified" &&
    booking.idVerificationSource !== "reused_didit" && !hasBookingDiditApproval(booking, now);
  const confirmationRecoveryPending = !!booking &&
    booking.status === "pending_verification" &&
    !dateCorrectionRequired &&
    !booking.noHandoverClosurePending &&
    booking.idVerifyStatus === "verified" &&
    booking.verificationProvider === "didit" &&
    hasBookingDiditApproval(booking, now) &&
    hasValidPaidCheckoutTimestamp(booking, now);
  const verificationRefresh = useVerificationRefresh(
    bookingId,
    account.token,
    checkoutSessionId,
    false,
    confirmationRecoveryPending || (!!booking && !booking.noHandoverClosurePending &&
      (booking.idVerifyStatus !== "verified" && (booking.verificationAvailable || booking.verificationSyncAvailable) ||
        verifiedResultNeedsRead && booking.verificationSyncAvailable)),
    confirmationRecoveryPending ? "booking_confirmation" : booking?.verificationWindowClosed ? "closed_window" : null,
  );
  const progressHeading = useRef<HTMLHeadingElement>(null);
  const bookingReadRetryButton = useRef<HTMLButtonElement>(null);
  const bookingReadFocusScope = useRef<string | null>(null);
  const bookingReadScope = JSON.stringify([bookingId, account.token, checkoutSessionId]);
  useEffect(() => {
    if (bookingReadFocusScope.current !== bookingReadScope) {
      bookingReadFocusScope.current = null;
      return;
    }
    if (!booking) return;
    bookingReadFocusScope.current = null;
    if (document.activeElement === document.body || document.activeElement === bookingReadRetryButton.current) {
      progressHeading.current?.focus({ preventScroll: true });
    }
  }, [booking, bookingReadScope]);
  const handoverRetryButton = useRef<HTMLButtonElement>(null);
  const handoverFocusScope = useRef<string | null>(null);
  useEffect(() => {
    if (handoverFocusScope.current !== bookingReadScope) {
      handoverFocusScope.current = null;
      return;
    }
    if (laterHandoverAvailable === undefined) return;
    handoverFocusScope.current = null;
    if (document.activeElement === document.body || document.activeElement === handoverRetryButton.current) {
      progressHeading.current?.focus({ preventScroll: true });
    }
  }, [bookingReadScope, laterHandoverAvailable]);
  const showRefreshNotice = !!(verificationRefresh?.error || verificationRefresh?.offline);
  const showBookingStatusCheck = confirmationRecoveryPending && !!booking?.verificationSyncAvailable;
  const showManualReviewStatusCheck = !!booking?.verificationSyncAvailable &&
    !booking.noHandoverClosurePending && !booking.cancellationPending && !booking.returnPending &&
    !booking.lateVerificationApprovalBlocked && (booking.idVerifyStatus === "manual_review" || booking.verificationRetryPending);
  const setRefreshControl = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return;
    return () => {
      if (document.activeElement === button) progressHeading.current?.focus({ preventScroll: true });
    };
  }, []);
  const setVerificationUpload = useCallback((section: HTMLDivElement | null) => {
    if (!section) return;
    return () => {
      const heading = progressHeading.current;
      if (!heading || !section.contains(document.activeElement)) return;
      queueMicrotask(() => {
        if (progressHeading.current === heading && document.activeElement === document.body) heading.focus({ preventScroll: true });
      });
    };
  }, []);
  // A checkout-session guest can view this page without an account session.
  // Send them to a route they can actually use to reach the team.
  const chat = account.token ? `/account?rental=${encodeURIComponent(bookingId)}#chat` : "/contact";
  if (bookingReadUnavailable || (readAttempt > 0 && booking === undefined && (account.token || checkoutSessionId))) {
    return <section aria-label="Rental verification" className={styles.panel}>
      <h2>Verification status</h2>
      <p role="status" className={styles.intro}>{bookingReadUnavailable ? "We couldn’t load your verification status." : "Checking verification status…"}</p>
      <div className={styles.signInActions}>
        <button ref={bookingReadRetryButton} type="button" className={styles.signInAction} aria-disabled={!bookingReadUnavailable} onClick={event => {
          if (bookingReadUnavailable) {
            bookingReadFocusScope.current = document.activeElement === event.currentTarget ? bookingReadScope : null;
            setReadAttempt(attempt => attempt + 1);
          }
        }}>{bookingReadUnavailable ? "Retry verification status" : "Checking…"}</button>
        <Link href={account.token ? chat : "/contact"} className={`${styles.signInAction} ${styles.switchAccountAction}`}>
          {account.token ? "Message the team" : "Contact support"}
        </Link>
      </div>
    </section>;
  }
  if (
    account.loading ||
    ((account.token || checkoutSessionId) && booking === undefined)
  )
    return (
      <p role="status" className="py-6 text-sm text-white/50">
        Loading verification progress…
      </p>
    );
  if (!booking)
    return (
      <VerificationSignInRecovery key={JSON.stringify([bookingId, account.token])} bookingId={bookingId} signedIn={!!account.me} signOut={account.signOut} />
    );
  const canContinueLaterPickup = !!account.token && !!laterHandoverAvailable &&
    booking.status === "active" && !booking.returnPending && !booking.cancellationPending &&
    booking.laterPickupStatus !== "unknown" && booking.diditProviderPendingRevision == null;
  const journeyBooking = canContinueLaterPickup ? { ...booking, laterPickupStatus: "needs_verification" as const } : booking;
  const journey = verificationJourney(journeyBooking, now);
  const noHandoverStatus = booking.status === "no_handover_closed" ? "closed" : booking.noHandoverClosurePending ? "closing" : null;
  const wide = presentation === "page";
  const laterHandover = booking.fulfilment === "delivery" ? "delivery" : "pickup";
  const laterPickupHeading = journey.laterPickupStatus === "unknown"
    ? "Handover verification needs checking"
    : journey.laterPickupStatus === "needs_verification"
      ? `Later ${laterHandover} needs verification`
      : null;
  const ready = booking.verificationAvailable && verificationCanStart(booking);
  const linkedVerificationBookingId = ready && !journey.closed ? booking.verificationWaitingForBookingId : null;
  const linkedVerificationIntro = "Continue with the check you started on your other rental. This rental will update once Didit’s result is applied.";
  const verificationWindowPassed = !journey.closed && !!booking.verificationWindowClosed && booking.idVerifyStatus !== "verified";
  const approved = journey.reviewed;
  const expired = bookingVerificationExpired(booking, now);
  const approvalEvidenceIncomplete = booking.idVerifyStatus === "verified" && !approved && !expired;
  const pickupIssue = ["pending_verification", "confirmed"].includes(booking.status) && booking.idVerifyStatus === "verified" ? verificationPickupIssue(booking) : null;
  const proposedRenewal = booking.verificationRenewalProposalReady;
  const pickupNeedsRenewal = pickupIssue === "expires" || proposedRenewal;
  const pickupRenewalAvailable = proposedRenewal || pickupNeedsRenewal && verificationSessionCanOpen(booking, now);
  const showVerificationAction = ready && !journey.closed && !dateCorrectionRequired && !providerChecking && !booking.verificationRetryPending &&
    (pickupRenewalAvailable || !approvalEvidenceIncomplete && !pickupIssue) && !laterPickupHeading;
  const retryLimitReached = (booking.verificationRetryLimitUntil ?? 0) > now &&
    (booking.idVerifyStatus === "rejected" || booking.idVerifyStatus === "requires_input" && isDiditDocumentExpiredNote(booking.verificationNote));
  const canContinueVerification = showVerificationAction && !retryLimitReached &&
    (booking.idVerifyStatus !== "manual_review" && booking.idVerifyStatus !== "rejected" ||
      customerDiditRetryAvailable(booking.idVerifyStatus, booking.verificationNote));
  const declineNeedsTeam = booking.idVerifyStatus === "rejected" &&
    (!customerDiditRetryAvailable(booking.idVerifyStatus, booking.verificationNote) || retryLimitReached);
  const rejectedDocuments = ([
    ["identity", "photo ID"],
    ["selfie", "selfie"],
    ["address", "proof of address"],
  ] as const).filter(([key]) => booking.verificationChecks?.[key] === "rejected").map(([,label]) => label);
  const declineHelp = rejectedDocuments.length
    ? `Didit did not approve your ${rejectedDocuments.join(", ")}. Message the team for help.`
    : "Verification could not be completed. Message the team for help.";
  const uploadStatus =
    booking.verificationRestartRequested || (expired || pickupRenewalAvailable) && booking.idVerifyStatus === "verified"
      ? "requires_input"
      : booking.idVerifyStatus;
  const documentActions = [
    ["identity", "Replace photo ID"],
    ["selfie", "Redo selfie check"],
    ["address", "Replace proof of address"],
  ] as const;
  const freshSessionNeeded = uploadStatus === "requires_input" &&
    (booking.verificationRestartRequested || needsDiditSessionRestart(booking.verificationNote));
  const approvalEvidenceMessage = "We couldn’t confirm every verification check. Message the team for help without restarting verification or paying again.";
  const verificationStatusHeading = freshSessionNeeded
    ? "Restart your verification"
    : statusLabels[booking.idVerifyStatus] ?? "Verify your identity";
  const requestedActions = uploadStatus === "requires_input" && !expired && !pickupRenewalAvailable && !freshSessionNeeded
    ? documentActions.filter(([key]) => booking.verificationChecks?.[key] === "requires_input" || booking.verificationChecks?.[key] === "rejected")
    : [];
  const documentActionLabel = freshSessionNeeded ? "Restart verification" : requestedActions.length > 1 ? "Review requested steps" : requestedActions[0]?.[1];
  const descriptions = {
    identity: "A valid government-issued photo ID.",
    selfie: "A quick selfie to match your photo ID.",
    address: "A recent bill, bank statement or official address document.",
  };
  const managerCapacityConflict = booking.verificationConfirmationIssue === "manager_capacity_conflict";
  const exposureReview = booking.verificationConfirmationIssue === "renter_exposure_review";
  const localCapacityConflict = booking.checkoutLocalStockStatus === "capacity_conflict";
  const localStockReview = localCapacityConflict || booking.checkoutLocalStockStatus === "unknown";
  const paymentUnconfirmed = booking.status === "pending_verification" && !hasValidPaidCheckoutTimestamp(booking, now);
  const content = (
    <section aria-label="Rental verification" className={styles.journey}>
      <div className={wide ? styles.layout : undefined}>
        <div className={styles.main}>
          <VerificationBar booking={journeyBooking} now={now} />
          {(laterHandoverUnavailable || laterHandoverRetrying) && (
            <div className={styles.refresh}>
              <p role="status">{laterHandoverRetrying ? "Checking verification for your later handover…" : "We couldn’t check verification for your later handover."}</p>
              <button ref={handoverRetryButton} type="button" aria-disabled={laterHandoverRetrying} onClick={event => {
                if (laterHandoverRetrying) return;
                handoverFocusScope.current = document.activeElement === event.currentTarget ? bookingReadScope : null;
                setLaterHandoverReadAttempt(attempt => attempt + 1);
              }} className={styles.refreshButton}>{laterHandoverRetrying ? "Checking…" : "Retry handover check"}</button>
            </div>
          )}
          {(showRefreshNotice || showBookingStatusCheck || showManualReviewStatusCheck) && (
            <div className={styles.refresh}>
              {showRefreshNotice && <p role="status">{verificationRefresh?.offline ? "You’re offline. We’ll check again when you reconnect. Your saved progress is shown." : "The latest check is delayed. Your saved progress is shown."}</p>}
              {!linkedVerificationBookingId && <button type="button" ref={setRefreshControl} aria-disabled={verificationRefresh?.offline || verificationRefresh?.checking} onClick={() => {
                if (!verificationRefresh?.offline && !verificationRefresh?.checking) verificationRefresh?.retry();
              }} className={styles.refreshButton}>
                {verificationRefresh?.offline ? "Waiting for connection" : verificationRefresh?.checking ? "Checking status…" : showBookingStatusCheck ? "Check booking status" : showManualReviewStatusCheck ? "Check verification status" : "Check status again"}
              </button>}
            </div>
          )}
          <div className={styles.panel}>
            <h2 ref={progressHeading} tabIndex={-1}>
              {noHandoverStatus
                ? noHandoverStatus === "closed" ? "Rental closed without pickup" : "Rental is closing without pickup"
                : paymentUnconfirmed
                ? "Payment hasn’t been confirmed"
                : verificationWindowPassed
                ? "This rental’s verification window has passed"
                : journey.closed
                ? booking.cancellationPending
                  ? "Cancellation in progress"
                  : booking.returnPending
                    ? "Return being settled"
                    : "Rental closed"
                : dateCorrectionRequired
                  ? "Rental dates need updating"
                : booking.diditProviderPendingRevision != null
                  ? "Verification is being checked"
                : booking.verificationRetryPending
                  ? "Verification retry is being checked"
                : pickupIssue === "unknown"
                  ? "Pickup verification needs checking"
                  : pickupNeedsRenewal
                    ? "Verification needed closer to pickup"
                : booking.status === "pending_verification"
                  ? localStockReview
                    ? "Payment received — stock review"
                    : managerCapacityConflict
                    ? "Payment received — stock reservation needs review"
                    : exposureReview
                    ? "Payment received — insurance capacity review"
                    : booking.rentalManagerSyncPending
                    ? "Payment received — reservation syncing"
                    : booking.verificationConfirmationIssue
                    ? "Payment received — booking not confirmed"
                    : approvalEvidenceIncomplete
                    ? "Verification needs a team check"
                    : approved
                    ? "Didit approved — booking finalizing"
                    : linkedVerificationBookingId
                      ? "Verification already in progress"
                      : booking.idVerifyStatus === "required"
                        ? "Payment received — complete verification"
                        : verificationStatusHeading
                : linkedVerificationBookingId
                  ? "Verification already in progress"
                : laterPickupHeading
                  ? laterPickupHeading
                : approvalEvidenceIncomplete
                  ? "Verification needs a team check"
                  : approved
                    ? "Your documents are approved"
                    : expired
                      ? "Renew your verification"
                      : verificationStatusHeading}
            </h2>
            <p role="status" aria-live="polite" className={styles.intro}>
              {noHandoverStatus
                ? "You can’t continue verification for this rental. This does not affect verification for future rentals."
                : paymentUnconfirmed
                ? "This rental is still unconfirmed. If you already paid, message the team to check before trying another payment."
                : verificationWindowPassed
                ? "Verification closed two hours after the scheduled start. Your paid rental remains pending; this does not affect future rentals."
                : journey.closed
                ? "This rental no longer accepts document uploads."
                : dateCorrectionRequired
                ? "Didit passed, but your pickup time has passed. Message the team to arrange new dates. You don’t need to pay again."
          : booking.diditProviderPendingRevision != null
            ? "We’re checking the latest verification result. We’ll update this rental when it’s confirmed."
          : booking.verificationRetryPending
            ? DIDIT_RETRY_STATUS_PENDING
          : booking.status === "confirmed" && proposedRenewal
            ? "Verify for the proposed date. Your existing booking and payment are unchanged; the new date is not reserved and still needs a request and team approval."
          : booking.status === "confirmed" && pickupIssue
            ? pickupIssue === "unknown"
              ? "We cannot confirm that your verification covers pickup. Please contact the team."
              : (verificationValidUntil(booking) ?? 0) <= now && !pickupRenewalAvailable
                ? "Your verification has expired. Please contact the team to arrange a new check; your booking and payment are unchanged."
              : (verificationValidUntil(booking) ?? 0) <= now
                ? "Your verification has expired. Verify again now; your booking and payment are unchanged."
              : pickupRenewalAvailable
                ? "Your approval expires before pickup. Verify again now; your booking and payment are unchanged."
                : "Your approval expires before pickup. Please verify again closer to pickup; your booking and payment are unchanged."
          : booking.status === "pending_verification"
                  ? pickupIssue === "unknown"
                    ? "We cannot confirm that your verification covers pickup. Please contact the team; your rental remains unconfirmed and you do not need to pay again."
                    : pickupNeedsRenewal
                    ? pickupRenewalAvailable
                      ? "Your previous approval expires before pickup. Verify again now; your rental remains unconfirmed and you do not need to pay again."
                      : "Your previous approval expires before pickup. Please verify again closer to pickup; your rental remains unconfirmed and you do not need to pay again."
                    : localStockReview
                    ? localCapacityConflict
                      ? "We couldn’t reserve all the equipment you requested. Your rental is not confirmed yet. Message us about alternatives and please do not pay again."
                      : "We’re checking your equipment reservation. Your rental is not confirmed yet. We’ll update you here, so please do not pay again."
                    : managerCapacityConflict
                    ? "Rental Manager could not reserve the selected equipment after payment. This rental is not confirmed; our team is checking stock and payment. Please do not pay again."
                    : exposureReview
                    ? "We’re checking insurance capacity for the equipment across your rental dates. Your payment is recorded. Please do not pay again."
                    : booking.rentalManagerSyncPending
                    ? approved
                      ? "Didit approved your verification. We’re still syncing the paid reservation with our equipment system. This rental is not confirmed yet; please do not pay again."
                      : approvalEvidenceIncomplete
                        ? "We’re syncing the paid reservation and checking your verification. This rental is not confirmed yet. Please do not pay again."
                      : linkedVerificationBookingId
                        ? "Your payment is recorded. We’re syncing the reservation while verification finishes on your other rental."
                        : canContinueVerification
                          ? "Your payment is recorded. We’re still confirming your equipment reservation. Continue verification below and please do not pay again."
                          : booking.idVerifyStatus === "manual_review"
                            ? "Your payment is recorded. We’re still confirming your reservation and Didit is reviewing your verification. We’ll update you here."
                            : booking.idVerifyStatus === "rejected"
                              ? "Your payment is recorded. Didit hasn’t approved verification. Message the team for help before making another booking."
                              : "Your payment is recorded. We’re still confirming your equipment reservation. Verification will appear here when it’s available. Please do not pay again."
                    : booking.verificationConfirmationIssue === "inventory_unavailable"
                    ? "Equipment availability needs a team check. This rental is not confirmed yet. We will update you here; please do not pay again."
                    : booking.verificationConfirmationIssue
                      ? "The booking could not be finalized automatically. The team has been alerted. This rental is not confirmed yet; please do not pay again."
                      : approvalEvidenceIncomplete
                        ? approvalEvidenceMessage
                      : approved
                    ? "Didit has approved your verification. We are finishing booking confirmation; this rental is not confirmed yet. Please do not pay again."
                    : linkedVerificationBookingId
                      ? linkedVerificationIntro
                    : booking.idVerifyStatus === "manual_review"
                      ? "Your payment is recorded, but Didit has paused verification for review. This rental is not confirmed yet; we will update you here."
                      : booking.idVerifyStatus === "requires_input"
                        ? canContinueVerification
                          ? "Your payment is recorded, but this rental is not confirmed yet. Follow Didit’s instructions below to continue verification. Please do not pay again."
                          : "Your payment is recorded, but this rental is not confirmed yet. The requested verification steps will appear here when they’re available. Please do not pay again."
                        : booking.idVerifyStatus === "rejected"
                          ? canContinueVerification
                            ? "Didit has not approved verification, so this rental is not confirmed. See the options below."
                            : declineHelp
                        : canContinueVerification
                          ? "Your payment is recorded, but this rental is not confirmed until Didit approves verification. Continue below; you do not need to pay again."
                          : "Your payment is recorded, but this rental is not confirmed yet. Verification will appear here when it’s available. You do not need to pay again."
                : journey.laterPickupStatus === "unknown"
                  ? "The team needs to check which verification applies to your handover."
                : journey.laterPickupStatus === "needs_verification"
                  ? canContinueLaterPickup
                    ? `Complete a new check before your later ${laterHandover}.`
                    : "Message the team to arrange verification for your remaining equipment."
                : linkedVerificationBookingId
                  ? linkedVerificationIntro
                : approvalEvidenceIncomplete
                  ? approvalEvidenceMessage
                : approved
                    ? booking.verificationReused
                      ? "Your recent verified documents have been reused for this rental."
                      : "Your identity and address checks are complete."
                  : declineNeedsTeam
                    ? declineHelp
                  : !ready
                    ? booking.status === "pending_payment"
                      ? "Complete your rental payment before verification can begin."
                      : "Verification is unavailable right now. Message the team for help."
                    : expired
                      ? "Your previous verification has expired. Complete a new check."
                    : booking.idVerifyStatus === "manual_review"
                      ? "Your verification needs review. Message the team if you need an update."
                      : booking.idVerifyStatus === "processing"
                        ? "Open verification to continue, or return later for an update."
                        : booking.idVerifyStatus === "requires_input"
                          ? "Follow Didit's instructions to continue verification."
                          : booking.idVerifyStatus === "rejected"
                            ? canContinueVerification
                              ? "Verification could not be completed. See the options below."
                              : declineHelp
                      : "Have your photo ID and proof of address ready."}
            </p>
            {ready && !journey.closed && !linkedVerificationBookingId && (
              <div className={styles.checks}>
                {(
                  [
                    ["identity", "Photo ID"],
                    ["selfie", "Selfie check"],
                    ["address", "Proof of address"],
                  ] as const
                ).map(([key, label]) => {
                  const check = providerChecking
                    ? "processing"
                    : expired || freshSessionNeeded
                    ? "waiting"
                    : (booking.verificationChecks?.[key] ??
                      (journey.documents ? "approved" : booking.idVerifyStatus === "required" ? "waiting" : "unknown"));
                  return (
                    <div
                      key={key}
                      className={`${styles.check} ${check === "approved" ? styles.checkApproved : ""}`}
                    >
                      <span className={styles.checkStatus}>
                        {check === "waiting"
                          ? "Required"
                          : (checkLabels[check] ?? "Pending")}
                      </span>
                      <CheckIllustration kind={key} />
                      <h3>{label}</h3>
                      <p>{descriptions[key]}</p>
                    </div>
                  );
                })}
              </div>
            )}
            {canContinueLaterPickup && <div ref={setVerificationUpload} className={styles.action}>
              <IdVerify bookingId={bookingId} compact status="requires_input" laterHandover />
            </div>}
            {showVerificationAction && (
              <div id="verification-upload" ref={setVerificationUpload} className={styles.action}>
                <IdVerify
                  bookingId={bookingId}
                  compact
                  status={uploadStatus}
                  retryLimitReached={retryLimitReached}
                  documentActionLabel={documentActionLabel}
                  uploadAttemptKey={uploadStatus === "requires_input" || uploadStatus === "rejected" ? JSON.stringify([booking.verificationChecks?.identity ?? null, booking.verificationChecks?.selfie ?? null, booking.verificationChecks?.address ?? null, booking.verificationNote ?? null]) : undefined}
                  note={
                    booking.verificationRestartRequested ? "The team requested a fresh verification." : expired || pickupRenewalAvailable
                      ? "Your verification needs renewing for this pickup. Complete a new check."
                      : booking.verificationNote
                  }
                  checkoutSessionId={checkoutSessionId}
                  linkedVerificationBookingId={linkedVerificationBookingId}
                  shadowProposal={proposedRenewal}
                  autoStart={autoStart && !approved && !expired && !freshSessionNeeded}
                />
                <p className={styles.secure}>
                  <IconLock />
                  Secure verification with Didit
                </p>
              </div>
            )}
            {ready && !journey.closed && booking.requiresDroneLicence && (
              <div className="mt-5">
                <DroneLicenceUpload
                  bookingId={bookingId}
                  token={account.token ?? undefined}
                  checkoutSessionId={checkoutSessionId ?? undefined}
                  status={booking.droneLicenceStatus}
                  note={booking.droneLicenceNote}
                />
              </div>
            )}
            {booking.verificationUpdatedAt && (
              <p className={styles.timestamp}>
                Updated{" "}
                {new Date(booking.verificationUpdatedAt).toLocaleString(
                  "en-GB",
                  { timeZone: "Europe/London" },
                )}{" "}
                · London time
              </p>
            )}
            {!wide && (
              <Link href={chat} className={`${styles.link} mt-5`}>
                Message the team
              </Link>
            )}
          </div>
        </div>
        {wide && (
          <aside className={styles.aside} aria-label="Your rental summary">
            <div className={`${styles.panel} ${styles.booking}`}>
              <div className={styles.bookingHead}>
                <h2>Your rental</h2>
                <Link href={`/account?rental=${encodeURIComponent(bookingId)}&view=rental`} className={styles.link}>
                  View rental
                </Link>
              </div>
              {booking.lineItems.map((item, index) => (
                <div className={styles.kit} key={index}>
                  <SmartImage
                    src={item.images[0]}
                    fallbackSources={item.images.slice(1)}
                    alt={item.title}
                    className={styles.photo}
                    imgClassName="!object-contain"
                  />
                  <div>
                    <h3>
                      {item.qty > 1 ? `${item.qty} × ` : ""}
                      {item.title}
                    </h3>
                    <p>
                      {dateLabel(item.start)} – {dateLabel(item.end)}
                      <br />
                      {booking.fulfilment === "delivery"
                        ? "Delivery"
                        : "Pickup"}{" "}
                      {item.pickupTime ?? "To be agreed"} ·{" "}
                      {booking.fulfilment === "delivery"
                        ? "Collection"
                        : "Return"}{" "}
                      {item.returnTime ?? "To be agreed"}
                    </p>
                  </div>
                </div>
              ))}
              <dl className={styles.money}>
                <div>
                  <dt>Rental subtotal</dt>
                  <dd>{formatGbp(booking.subtotal)}</dd>
                </div>
                {booking.discount > 0 && (
                  <div>
                    <dt>Discount</dt>
                    <dd>−{formatGbp(booking.discount)}</dd>
                  </div>
                )}
                {booking.creditApplied > 0 && (
                  <div>
                    <dt>Account credit</dt>
                    <dd>−{formatGbp(booking.creditApplied)}</dd>
                  </div>
                )}
                {booking.membershipCreditApplied > 0 && (
                  <div>
                    <dt>Subscription credit</dt>
                    <dd>−{formatGbp(booking.membershipCreditApplied)}</dd>
                  </div>
                )}
                {booking.deliveryFee > 0 && (
                  <div>
                    <dt>Delivery</dt>
                    <dd>{formatGbp(booking.deliveryFee)}</dd>
                  </div>
                )}
                {booking.depositAmount>0&&<div>
                  <dt>Refundable deposit</dt>
                  <dd>{formatGbp(booking.depositAmount)}</dd>
                </div>}
                <div className={styles.total}>
                  <dt>Booking total</dt>
                  <dd>{formatGbp(booking.total)}</dd>
                </div>
              </dl>
              {!noHandoverStatus && isSavedCardRental(booking) && <SavedCardSetup
                key={JSON.stringify([account.token, booking._id])}
                token={account.token}
                booking={booking}
                chat={chat}
                paymentConfirmed={booking.status === "confirmed" || booking.status === "active" ||
                  (booking.status === "pending_verification" && !paymentUnconfirmed)}
              />}
              {booking.depositHoldAmount > 0 && (!noHandoverStatus || booking.depositHoldStatus !== "scheduled") && (
                <div className={styles.hold}>
                  <div className={styles.holdTop}>
                    <span>
                      {booking.depositHoldStatus === "scheduled"
                        ? booking.fulfilment === "delivery" ? "Card hold at delivery" : "Card hold at pickup"
                        : "Card authorisation"}
                    </span>
                    <strong>{formatGbp(booking.depositHoldAmount)}</strong>
                  </div>
                  <p>
                    {booking.depositHoldStatus === "scheduled"
                      ? `Scheduled${booking.securityHoldDueAt ? ` for ${new Date(booking.securityHoldDueAt).toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} London time` : ""}. Authorisation only · not a charge.`
                      : booking.depositHoldStatus === "held" &&
                          booking.depositHoldExpiresAt != null &&
                          booking.depositHoldExpiresAt <= now
                        ? "This card authorisation has expired. Open your rental to check the renewed hold."
                        : booking.depositHoldStatus === "held"
                          ? "Authorised · not charged. Your bank may reduce the available balance while the hold is active."
                          : booking.depositHoldStatus === "requires_action"
                            ? "Your bank needs approval. Open this rental to complete the card authorisation."
                            : booking.depositHoldStatus === "captured"
                              ? "This authorisation was captured. Open your rental conversation for the settlement details."
                              : booking.depositHoldStatus === "released"
                                ? "The uncaptured card hold has been released."
                                : "The card hold is not active. Message the team if you need help."}
                  </p>
                </div>
              )}
            </div>
            <div className={`${styles.panel} ${styles.support}`}>
              <h2>Need a hand?</h2>
              <p>Ask the team about your rental or verification.</p>
              <Link href={chat} className={styles.link}>
                Message the team
              </Link>
            </div>
          </aside>
        )}
      </div>
    </section>
  );
  if (!wide) return content;
  return (
    <div className={styles.page}>
      <ManagementShell
        role="renter"
        name={account.me?.name || "My rental"}
        title={
          journey.closed
            ? "Your rental"
            : booking.status === "pending_verification"
              ? "Rental not confirmed"
            : !journey.paid
              ? "Your payment is pending"
              : laterPickupHeading
                ? laterPickupHeading
              : journey.ready
                ? "Your rental is ready"
                : "Your kit is reserved"
        }
        subtitle={
          journey.closed
            ? "View your rental details and conversation."
            : paymentUnconfirmed
              ? "Message the team if you already paid."
            : dateCorrectionRequired
              ? "Message the team to arrange new dates and finish confirming your booking."
            : booking.diditProviderPendingRevision != null
              ? "We’re checking the latest verification result and will update your rental."
            : booking.verificationRetryPending
              ? "We’ll update your rental once the verification retry is confirmed."
            : declineNeedsTeam
              ? "Message the team about the verification decision."
            : booking.status === "pending_verification"
              ? approved
                ? "Didit approval is recorded. We will confirm the rental after final checks."
                : approvalEvidenceIncomplete
                  ? "We’re checking your verification before confirming this rental."
                : linkedVerificationBookingId
                  ? "Your payment is recorded. This rental is waiting for verification."
                  : booking.idVerifyStatus === "manual_review"
                    ? "Your payment is recorded. We’ll update your rental after Didit’s review."
                    : "Payment is recorded. Complete verification; we will confirm the rental only after Didit approval."
            : pickupIssue
              ? "Your booking is reserved. Verification must cover the pickup time."
            : journey.laterPickupStatus === "unknown"
              ? "Check the remaining handover details with the team."
            : journey.laterPickupStatus === "needs_verification"
              ? "The new check applies to equipment still to be handed over."
            : approved
              ? `Your documents are approved. Check your ${booking.fulfilment === "delivery" ? "delivery" : "pickup"} details below.`
              : approvalEvidenceIncomplete
                ? "Your verification needs attention. Message the team for an update."
              : `Complete verification to get ready for ${booking.fulfilment === "delivery" ? "delivery" : "pickup"}.`
        }
        active="rentals"
        nav={[
          { key: "rentals", label: "My rentals" },
          { key: "calendar", label: "Calendar", icon: "calendar" },
          { key: "chat", label: "Messages", icon: "messages" },
          { key: "invoices", label: "Invoices", icon: "documents" },
          { key: "plans", label: "Shoot lists", icon: "calendar" },
          { key: "membership", label: "Membership", icon: "people" },
          { key: "profile", label: "Account", icon: "settings" },
        ]}
        onNavigate={(key) =>
          router.push(
            `/account${key === "chat" ? `?rental=${encodeURIComponent(bookingId)}` : ""}#${key}`,
          )
        }
      >
        {content}
      </ManagementShell>
    </div>
  );
}
