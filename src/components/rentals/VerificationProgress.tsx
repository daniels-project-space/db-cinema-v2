"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useAction } from "convex/react";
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
import { customerDiditRetryAvailable } from "../../../shared/diditFailureReason";
import { rentalStageLabel, type VerificationBooking } from "../../../shared/rentalReadiness";
import { SmartImage } from "@/components/SmartImage";
import { IconCheck, IconLock } from "@/components/icons";
import { ManagementShell } from "@/components/management/ManagementShell";
import styles from "./VerificationProgress.module.css";
import { DroneLicenceUpload } from "./DroneLicence";
import { VerificationReuseClaim } from "./VerificationReuseClaim";
import { useVerificationRefresh } from "./useVerificationRefresh";
import {isSavedCardRental} from '../../../shared/savedCardSecurity';

function SavedCardSetup({token,booking}:{token?:string|null;booking:any}) {
  const retry=useAction(api.checkout.retrySavedCard);
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
  return <section className={styles.hold} aria-label="Rental saved-card setup"><strong>{booking.savedCardStatus==='saved'?'Checkout card saved':'Saved-card setup needs attention'}</strong><p>{booking.depositAmount>0?<>Refundable deposit paid: {formatGbp(booking.depositAmount)}. Unused deposit returns to your original card after completion, and any retained deposit reduces later collections. </>:<>No security money is taken or blocked. </>}Your combined post-return damage and late-fee claim ceiling is {formatGbp(booking.savedCardLimit??0)}; it is not held on your card.</p>{booking.savedCardStatus==='needs_setup'&&(token?<button disabled={busy} onClick={async()=>{setBusy(true);setError('');setMessage('');try{await retry({token,bookingId:booking._id});setMessage('Check finished. Review the saved-card status above; ask the team if it still needs attention.');}catch{setError('We couldn’t confirm the result of the card check. Review the status above or contact the team in your rental conversation.');}finally{setBusy(false);}}}>{busy?'Checking…':'Check saved card again'}</button>:<Link href={`/account?rental=${encodeURIComponent(booking._id)}`} className={styles.link}>Sign in to check saved-card setup</Link>)}{booking.savedCardStatus==='needs_setup'&&message&&<p role="status">{message}</p>}{booking.savedCardStatus==='needs_setup'&&error&&<p role="alert">{error}</p>}</section>;
}

function useVerificationClock(booking?: VerificationBooking | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const refresh = () => setNow(Date.now());
    const verificationExpiry = booking ? verificationValidUntil(booking) : null;
    const deadlines = [
      verificationExpiry,
      booking?.depositHoldExpiresAt,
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
        href={`/account/verification/${booking._id}`}
        className={`${compact ? "" : "mt-3"} inline-block text-sm font-medium text-accent-300 hover:underline`}
      >
        {label} ↗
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
  const booking = useQuery(
    api.bookings.verificationProgress,
    account.token || checkoutSessionId
      ? {
          bookingId: bookingId as any,
          token: account.token ?? undefined,
          checkoutSessionId: checkoutSessionId ?? undefined,
        }
      : "skip",
  );
  const laterHandoverAvailable = useQuery(
    (api as any).laterHandoverAuthority?.renterAvailability,
    account.token ? {bookingId:bookingId as any,token:account.token} : "skip",
  );
  const now = useVerificationClock(booking);
  const refreshError = useVerificationRefresh(
    bookingId,
    account.token,
    checkoutSessionId,
    false,
    !!booking &&
      booking.idVerifyStatus !== "verified" &&
      (booking.verificationAvailable || booking.verificationSyncAvailable),
    !!booking?.verificationWindowClosed,
  );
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
      <div className="rounded-2xl border border-white/10 p-6">
        <h2 className="font-display text-xl text-white">
          {account.me ? "This rental is not available in this account" : "Sign in to view this rental"}
        </h2>
        <p className="mt-2 text-sm text-white/50">
          {account.me ? "Check that you are using the account linked to this booking, or contact the team for help." : "Use the account linked to your booking to see its verification and upload documents."}
        </p>
        <Link
          href={account.me ? "/account" : `/account?rental=${encodeURIComponent(bookingId)}&next=verification`}
          className="btn-primary mt-4 px-5 py-2"
        >
          Go to my account
        </Link>
      </div>
    );
  const canContinueLaterPickup = !!account.token && !!laterHandoverAvailable &&
    booking.status === "active" && !booking.returnPending && !booking.cancellationPending &&
    booking.laterPickupStatus !== "unknown" && booking.diditProviderPendingRevision == null;
  const journeyBooking = canContinueLaterPickup ? { ...booking, laterPickupStatus: "needs_verification" as const } : booking;
  const journey = verificationJourney(journeyBooking, now);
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
  const verificationWindowPassed = !!booking.verificationWindowClosed && booking.idVerifyStatus !== "verified";
  const approved = journey.reviewed;
  const approvalUnknown =
    booking.idVerifyStatus === "verified" &&
    verificationValidUntil(booking) == null;
  const expired = bookingVerificationExpired(booking, now);
  const pickupIssue = ["pending_verification", "confirmed"].includes(booking.status) && booking.idVerifyStatus === "verified" ? verificationPickupIssue(booking) : null;
  const proposedRenewal = booking.verificationRenewalProposalReady;
  const pickupNeedsRenewal = pickupIssue === "expires" || proposedRenewal;
  const pickupRenewalAvailable = proposedRenewal || pickupNeedsRenewal && verificationSessionCanOpen(booking, now);
  const providerApproved = booking.idVerifyStatus === "verified" && !expired && !approvalUnknown && journey.documents;
  const uploadStatus =
    booking.verificationRestartRequested || (expired || pickupRenewalAvailable) && booking.idVerifyStatus === "verified"
      ? "requires_input"
      : booking.idVerifyStatus;
  const chat = `/account?rental=${encodeURIComponent(bookingId)}#chat`;
  const descriptions = {
    identity: "A valid government-issued photo ID.",
    selfie: "A quick selfie to match your photo ID.",
    address: "A recent bill, bank statement or official address document.",
  };
  const managerCapacityConflict = booking.verificationConfirmationIssue === "manager_capacity_conflict";
  const exposureReview = booking.verificationConfirmationIssue === "renter_exposure_review";
  const localStockReview = booking.checkoutLocalStockStatus === "capacity_conflict" || booking.checkoutLocalStockStatus === "unknown";
  const stage =
    booking.status === "pending_verification" && (booking.verificationConfirmationIssue || localStockReview)
      ? managerCapacityConflict
        ? "Equipment reservation needs review"
        : booking.verificationConfirmationIssue === "inventory_unavailable" || localStockReview
          ? "Booking availability needs review"
          : booking.verificationConfirmationIssue === "rental_window_expired"
            ? "Rental dates need updating"
            : exposureReview ? "Insurance capacity needs review" : "Booking confirmation needs review"
      : approvalUnknown && !journey.closed
        ? "Verification needs review"
        : booking.cancellationPending
          ? "Cancellation in progress"
          : booking.returnPending
            ? "Return being settled"
            : !journey.closed && !approved && ready
              ? booking.idVerifyStatus === "manual_review"
                ? "Verification needs review"
                : booking.idVerifyStatus === "processing"
                  ? "Verification in progress"
                  : expired || booking.idVerifyStatus === "requires_input"
                    ? "Documents needed"
                    : booking.idVerifyStatus === "rejected"
                      ? "Verification needs attention"
                      : booking.idVerifyStatus === "verified"
                        ? journey.documents ? "Document storage not confirmed" : "Verification needs attention"
                        : "Verification needed"
              : rentalStageLabel(booking);
  const content = (
    <section aria-label="Rental verification" className={styles.journey}>
      {account.token && booking.idVerifyStatus === "verified" && <VerificationReuseClaim bookingId={bookingId} />}
      <div className={wide ? styles.layout : undefined}>
        <div className={styles.main}>
          <VerificationBar booking={journeyBooking} now={now} />
          {refreshError && (
            <p role="status" className={styles.refresh}>
              The latest check is delayed. Your saved progress is shown; we'll
              retry automatically.
            </p>
          )}
          <div className={styles.panel}>
            <h2>
              {verificationWindowPassed
                ? "This rental’s verification window has passed"
                : journey.closed
                ? booking.cancellationPending
                  ? "Cancellation in progress"
                  : booking.returnPending
                    ? "Return being settled"
                    : "Rental closed"
                : booking.diditProviderPendingRevision != null
                  ? "Verification is being checked"
                : pickupIssue === "unknown"
                  ? "Pickup verification needs checking"
                  : pickupNeedsRenewal
                    ? "Verification needed closer to pickup"
                : booking.status === "pending_verification"
                  ? pickupIssue === "unknown"
                    ? "Pickup verification needs checking"
                    : pickupNeedsRenewal
                    ? "Verification needed closer to pickup"
                    : localStockReview
                    ? "Payment received — stock review"
                    : managerCapacityConflict
                    ? "Payment received — stock reservation needs review"
                    : exposureReview
                    ? "Payment received — insurance capacity review"
                    : booking.rentalManagerSyncPending
                    ? "Payment received — reservation syncing"
                    : booking.verificationConfirmationIssue
                    ? "Payment received — booking not confirmed"
                    : booking.idVerifyStatus === "verified"
                    ? "Didit approved — booking finalizing"
                    : linkedVerificationBookingId
                      ? "Verification already in progress"
                      : "Payment received — complete verification"
                : linkedVerificationBookingId
                  ? "Verification already in progress"
                : laterPickupHeading
                  ? laterPickupHeading
                : approvalUnknown
                  ? "Verification needs a team check"
                  : approved
                    ? "Your documents are approved"
                    : expired
                      ? "Renew your verification"
                      : (statusLabels[booking.idVerifyStatus] ??
                        "Verify your identity")}
            </h2>
            <p role="status" aria-live="polite" className={styles.intro}>
              {verificationWindowPassed
                ? "Verification closed two hours after the scheduled start. Your paid rental remains pending; this does not affect future rentals."
                : journey.closed
                ? "This rental no longer accepts document uploads."
          : booking.diditProviderPendingRevision != null
            ? "We’re checking the latest verification result. We’ll update this rental when it’s confirmed."
          : verificationWindowPassed
            ? "This rental’s verification window has passed. Future rentals can still be verified normally."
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
                    ? "Your rental is not confirmed yet. The team is checking equipment availability; please do not pay again. Any verification already started remains available."
                    : managerCapacityConflict
                    ? "Rental Manager could not reserve the selected equipment after payment. This rental is not confirmed; our team is checking stock and payment. Please do not pay again."
                    : exposureReview
                    ? "Your verification passed. We’re checking insurance capacity for the equipment across your rental dates. Your payment is recorded. Please do not pay again."
                    : booking.rentalManagerSyncPending
                    ? booking.idVerifyStatus === "verified"
                      ? "Didit approved your verification. We’re still syncing the paid reservation with our equipment system. This rental is not confirmed yet; please do not pay again."
                      : linkedVerificationBookingId
                        ? "Your payment is recorded. We’re syncing the reservation while verification finishes on your other rental."
                        : "Your payment is recorded. We’re syncing the paid reservation with our equipment system. This rental is not confirmed yet; continue verification below and please do not pay again."
                    : booking.verificationConfirmationIssue === "inventory_unavailable"
                    ? "Didit approved your verification, but equipment availability needs a team check. This rental is not confirmed yet. We will update you here; please do not pay again."
                    : booking.verificationConfirmationIssue === "rental_window_expired"
                      ? "Your scheduled rental dates have passed, so this booking is not confirmed. Contact the rental team about new dates; please do not pay again."
                    : booking.verificationConfirmationIssue
                      ? "Didit approved your verification, but the booking could not be finalized automatically. The team has been alerted. This rental is not confirmed yet; please do not pay again."
                      : booking.idVerifyStatus === "verified"
                    ? "Didit has approved your verification. We are finishing booking confirmation; this rental is not confirmed yet. Please do not pay again."
                    : linkedVerificationBookingId
                      ? linkedVerificationIntro
                    : booking.idVerifyStatus === "manual_review"
                      ? "Your payment is recorded, but Didit has paused verification for review. This rental is not confirmed yet; we will update you here."
                      : booking.idVerifyStatus === "requires_input"
                        ? "Your payment is recorded, but this rental is not confirmed yet. Follow Didit's instructions below to continue verification. Please do not pay again."
                        : booking.idVerifyStatus === "rejected"
                          ? customerDiditRetryAvailable(booking.idVerifyStatus, booking.verificationNote) ? "Didit has not approved verification, so this rental is not confirmed. Try again below or message the team for help." : "Didit has not approved verification, so this rental is not confirmed. Message the team for help."
                          : "Your payment is recorded, but this rental is not confirmed until Didit approves verification. Continue below; you do not need to pay again."
                : journey.laterPickupStatus === "unknown"
                  ? "The team needs to check which verification applies to your handover."
                : journey.laterPickupStatus === "needs_verification"
                  ? canContinueLaterPickup
                    ? `Complete a new check before your later ${laterHandover}.`
                    : "Message the team to arrange verification for your remaining equipment."
                : linkedVerificationBookingId
                  ? linkedVerificationIntro
                : !ready
                  ? booking.status === "pending_payment"
                    ? "Complete your rental payment before verification can begin."
                    : "Verification is unavailable right now. Message the team for help."
                  : approved
                    ? booking.verificationReused
                      ? "Your recent verified documents have been reused for this rental."
                      : "Your identity and address checks are complete."
                    : expired
                      ? "Your previous verification has expired. Complete a new check."
                    : booking.idVerifyStatus === "verified"
                      ? providerApproved
                        ? "Your identity and address verification is approved. Document storage has not yet been confirmed. Message the team for an update."
                        : "We can't confirm all verification details yet. Message the team for an update."
                    : booking.idVerifyStatus === "manual_review"
                      ? "Your verification needs review. Message the team if you need an update."
                      : booking.idVerifyStatus === "processing"
                        ? "Open verification to continue, or return later for an update."
                        : booking.idVerifyStatus === "requires_input"
                          ? "Follow Didit's instructions to continue verification."
                          : booking.idVerifyStatus === "rejected"
                            ? customerDiditRetryAvailable(booking.idVerifyStatus, booking.verificationNote) ? "Verification could not be completed. Try again below or message the team for help." : "Verification could not be completed. Message the team for help."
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
                  const check = expired
                    ? "requires_input"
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
            {canContinueLaterPickup && <div className={styles.action}>
              <IdVerify bookingId={bookingId} compact status="requires_input" laterHandover />
            </div>}
            {ready && !journey.closed && !(!pickupRenewalAvailable && pickupIssue) && !laterPickupHeading && (
              <div id="verification-upload" className={styles.action}>
                <IdVerify
                  bookingId={bookingId}
                  compact
                  status={uploadStatus}
                  uploadAttemptKey={uploadStatus === "requires_input" ? JSON.stringify([booking.verificationChecks?.identity ?? null, booking.verificationChecks?.selfie ?? null, booking.verificationChecks?.address ?? null, booking.verificationNote ?? null]) : undefined}
                  note={
                    booking.verificationRestartRequested ? "The team requested a fresh verification." : expired || pickupRenewalAvailable
                      ? "Your verification needs renewing for this pickup. Complete a new check."
                      : booking.verificationNote
                  }
                  checkoutSessionId={checkoutSessionId}
                  linkedVerificationBookingId={linkedVerificationBookingId}
                  shadowProposal={proposedRenewal}
                  autoStart={autoStart && !approved && !expired}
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
                <Link href={chat} className={styles.link}>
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
              {isSavedCardRental(booking)&&<SavedCardSetup key={JSON.stringify([account.token,booking._id])} token={account.token} booking={booking}/>}
              {booking.depositHoldAmount > 0 && (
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
            : booking.diditProviderPendingRevision != null
              ? "We’re checking the latest verification result and will update your rental."
            : booking.status === "pending_verification"
              ? booking.idVerifyStatus === "verified"
                ? "Didit approval is recorded. We will confirm the rental after final checks."
                : linkedVerificationBookingId
                  ? "Your payment is recorded. This rental is waiting for verification."
                  : "Payment is recorded. Complete verification; we will confirm the rental only after Didit approval."
            : pickupIssue
              ? "Your booking is reserved. Verification must cover the pickup time."
            : journey.laterPickupStatus === "unknown"
              ? "Check the remaining handover details with the team."
            : journey.laterPickupStatus === "needs_verification"
              ? "The new check applies to equipment still to be handed over."
            : approved
              ? isSavedCardRental(booking) ? `Your documents are approved. Check your ${booking.fulfilment === "delivery" ? "delivery" : "pickup"} and saved-card setup below.` : `Your documents are approved. Check your ${booking.fulfilment === "delivery" ? "delivery" : "pickup"} and card hold below.`
              : providerApproved
                ? "Your verification is approved. Document storage is not yet confirmed."
              : booking.idVerifyStatus === "verified" && !expired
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
