import { useId, type ReactNode } from "react";
import { customerDiditFailureNote, customerDiditRetryAvailable, DIDIT_GENERIC_RESUBMISSION_NOTE, diditSessionRestartNote, needsDiditSessionRestart, projectDiditAddressMismatchNote } from "../../../shared/diditFailureReason";
import { verificationValidUntil } from "../../../shared/verificationPickupValidity";
import { renterVerificationNote, VERIFICATION_APPROVAL_EXPIRED_NOTE, VERIFICATION_FRESH_CHECK_NOTE } from "../../../shared/verificationProgress";
import { ChatAperture } from "./ChatAperture";
import styles from "./RentalVerificationMessageCard.module.css";

const documentChecks = [
  ["identity", "Photo ID"],
  ["selfie", "Selfie & face match"],
  ["address", "Proof of address"],
] as const;

const checkLabels = {
  waiting: "Waiting",
  processing: "Checking",
  approved: "Passed",
  requires_input: "Upload needed",
  review: "Needs review",
  rejected: "Failed",
} as const;

type VerificationStatus = "processing" | "verified" | "manual_review" | "requires_input" | "rejected";
type CheckState = keyof typeof checkLabels;
type Checks = Partial<Record<(typeof documentChecks)[number][0], CheckState>>;

type Props = {
  bookingId: string;
  status: VerificationStatus;
  windowClosed: boolean;
  providerChecking?: boolean;
  paidPendingVerification?: boolean;
  bookingConfirmationPending?: boolean;
  pickupAttention: boolean;
  checks?: Checks;
  failureNote?: string | null;
  detail: ReactNode;
  onReply: () => void;
  handoverActions?: ReactNode;
  approval?: { approvedAt: number; expiresAt: number };
  senderArtwork?: boolean;
};

const londonDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" });

function VerificationShield() {
  const gradient = useId();
  return <svg className={styles.shield} viewBox="0 0 100 100" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id={gradient} x1="25" y1="18" x2="77" y2="79" gradientUnits="userSpaceOnUse">
        <stop stopColor="#fff5dc" />
        <stop offset=".38" stopColor="currentColor" />
        <stop offset=".72" stopColor="currentColor" stopOpacity=".4" />
        <stop offset="1" stopColor="#fff5dc" stopOpacity=".85" />
      </linearGradient>
      <linearGradient id={`${gradient}-iris`} x1="33" y1="31" x2="65" y2="64" gradientUnits="userSpaceOnUse">
        <stop stopColor="#fbe8b6" />
        <stop offset=".35" stopColor="#c49555" />
        <stop offset=".67" stopColor="#3a2a19" />
        <stop offset="1" stopColor="#efcd89" />
      </linearGradient>
      <linearGradient id={`${gradient}-beam`}>
        <stop stopColor="#ffdc97" stopOpacity="0" />
        <stop offset=".48" stopColor="#ffe4a8" />
        <stop offset="1" stopColor="#ffdc97" stopOpacity="0" />
      </linearGradient>
    </defs>
    <g className={styles.orbit}>
      <circle cx="50" cy="50" r="46" stroke="currentColor" strokeOpacity=".10" />
      <path className={styles.lightStroke} d="M4 57a46 46 0 0 1 43-53M96 45a46 46 0 0 1-41 51" stroke={`url(#${gradient}-beam)`} strokeWidth=".8" />
      <circle cx="95.7" cy="45" r=".65" fill="#ffe1a3" />
    </g>
    <g className={styles.counterOrbit}>
      <path d="M6 57c1 15 13 29 24 33m56-57A41 41 0 0 0 68 13" stroke="currentColor" strokeOpacity=".36" strokeLinecap="round" />
      <circle cx="12" cy="43" r=".65" fill="currentColor" />
      <circle cx="84" cy="63" r=".55" fill="currentColor" />
    </g>
    <path className={styles.lightStroke} d="M50 20c6.7 5.2 14.8 8.3 24 10v13c0 17-9.3 29-24 38-14.7-9-24-21-24-38V30c9.2-1.7 17.3-4.8 24-10Z" fill="#20201f" stroke={`url(#${gradient})`} strokeWidth="1.55" />
    <path d="M50 23c6 4.7 13.2 7.3 21 9v12c0 14-8 26-21 34-13-8-21-20-21-34V32c7.8-1.7 15-4.3 21-9Z" stroke="currentColor" strokeOpacity=".38" />
    <g className={styles.iris}>
      <circle cx="50" cy="49" r="18" fill="#17181a" stroke="#f4d28d" strokeOpacity=".6" strokeWidth=".45" />
      {Array.from({ length: 6 }, (_, index) => <path key={index} transform={`rotate(${index * 60} 50 49)`} d="M50 31A18 18 0 0 1 65.59 40L57.39 50.3L54.82 43.25Z" fill={`url(#${gradient}-iris)`} stroke="#e9c282" strokeOpacity=".56" strokeWidth=".43" />)}
    </g>
    <g className={styles.scan} strokeLinecap="round">
      <path className={styles.lightStroke} d="M18 31v-4h7m50 0h7v4M18 66v6h7m50 0h7v-6" stroke="currentColor" strokeWidth="1.1" />
      <path className={styles.lightStroke} d="M7 53h86" stroke={`url(#${gradient}-beam)`} strokeWidth="1.2" />
      <circle cx="83" cy="34" r=".55" fill="currentColor" />
      <circle cx="22" cy="65" r=".65" fill="currentColor" />
    </g>
  </svg>;
}

function VerificationDocumentGlyph() {
  const gradient = useId();
  return <svg viewBox="0 0 64 64" fill="none" aria-hidden="true">
    <path d="M18 8.5h18l12 12v34a2.5 2.5 0 0 1-2.5 2.5h-27a2.5 2.5 0 0 1-2.5-2.5V11a2.5 2.5 0 0 1 2.5-2.5Z" fill={`url(#${gradient}-fill)`} stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" />
    <path d="M36 9v12h12M23 31h18M23 39h18M23 47h12" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
    <defs><linearGradient id={`${gradient}-fill`} x1="17" y1="10" x2="49" y2="55" gradientUnits="userSpaceOnUse"><stop stopColor="currentColor" stopOpacity=".24"/><stop offset="1" stopColor="currentColor" stopOpacity=".04"/></linearGradient></defs>
  </svg>;
}

function VerificationArtwork({ kind }: { kind: "secure" | "shield" | "approved" | "document" | "review" }) {
  return <div className={styles.artwork} data-art={kind} aria-hidden="true">
    <span className={styles.artHalo} />
    <span className={styles.artOrbit} />
    <span className={styles.artDust} />
    <span className={styles.artCore}>
      {kind === "document" ? <VerificationDocumentGlyph /> : kind === "review" ?
        <svg viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
          <path d="M8 20v-9h9m30 0h9v9M8 44v9h9m30 0h9v-9" />
          <circle cx="32" cy="26" r="8" /><path d="M18 46c1-8 7-12 14-12s13 4 14 12" />
        </svg> : <VerificationShield />}
    </span>
    {kind === "approved" && <span className={styles.artApproved}>
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><path d="m4 10 4 4 8-8" /></svg>
    </span>}
  </div>;
}

function VerificationActionGlyph({ kind }: { kind: "open" | "review" | "message" }) {
  return <svg className={styles.actionIcon} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {kind === "open" ? <path d="M7 4h9v9m0-9L6.5 13.5M13 16H4V7" />
      : kind === "review" ? <><circle cx="10" cy="10" r="7" /><path d="M10 6v4l2.8 1.8" /></>
      : <><path d="M16.5 9.5a6.5 6.5 0 0 1-6.5 6.5H4l1.3-3a6.5 6.5 0 1 1 11.2-3.5Z" /><path d="M7.5 9h5m-5 2.5h3" /></>}
  </svg>;
}

export function GafferVerificationShortcut({ href, windowClosed, providerChecking, detail, onReply }: {
  href: string;
  windowClosed: boolean;
  providerChecking: boolean;
  detail: ReactNode;
  onReply: () => void;
}) {
  const title = windowClosed ? "Verification window closed" : providerChecking ? "Verification update pending" : "Verification and uploads";
  const liveDetails = !windowClosed && !providerChecking ? detail : null;
  return <section data-testid="gaffer-verification-action" aria-label="Verification" className={`${styles.card} ${styles.shortcut} renter-chat-glass`} data-tone={providerChecking && !windowClosed ? "pending" : "gold"}>
    <header className={`${styles.header} ${styles.heading}`}><h4 data-gaffer-verification-title tabIndex={-1} className="rounded-sm focus:outline focus:outline-2 focus:outline-amber-100">{title}</h4></header>
    {liveDetails && <div className={styles.shortcutAnswer}>{liveDetails}</div>}
    {!liveDetails && <p className={styles.description}>{windowClosed
      ? "Ask the team what options are available for this rental."
      : providerChecking ? "We’re checking the latest result. We’ll post an update if you need to do anything." : "Check the latest status and available next steps."}</p>}
    <footer className={styles.footer} data-layout="shortcut">
      {windowClosed && <button type="button" className={styles.primary} onClick={onReply}>Message the team<VerificationActionGlyph kind="message" /></button>}
      <a data-testid="gaffer-verification-open" href={href} className={windowClosed ? styles.secondary : styles.primary}>
        {windowClosed || providerChecking ? "View verification status" : "View verification"}<VerificationActionGlyph kind="open" />
      </a>
    </footer>
  </section>;
}

export function RentalVerificationHistoryCard({ currentHref }: { currentHref?: string }) {
  return <section data-testid="verification-history-card" aria-label="Past verification update" className={`${styles.card} ${styles.history} renter-chat-glass`}>
    <div className={styles.historyRow}>
      <span className={styles.historyMark}><VerificationActionGlyph kind="review" /></span>
      <div>
        <h4>Past verification update</h4>
        <p>The status has changed.</p>
      </div>
    </div>
    {currentHref && <a className={styles.secondary} href={currentHref}>View current verification<VerificationActionGlyph kind="open" /></a>}
  </section>;
}

export function RentalVerificationMessageCard({ bookingId, status, windowClosed, providerChecking = false, paidPendingVerification = false, bookingConfirmationPending = false, pickupAttention, checks, failureNote, detail, onReply, handoverActions, approval }: Props) {
  const href = `/account/verification/${encodeURIComponent(bookingId)}`;
  if (providerChecking && !windowClosed) {
    return <section className={`${styles.card} renter-chat-glass`} data-tone="gold" data-testid="verification-result-checking-card" aria-label="Verification update pending">
      <header className={`${styles.header} ${styles.visualHeader} ${styles.referenceComposition}`}>
        <div className={styles.heading}>
          <p className={styles.eyebrow}>Gaffer · Verification</p>
          <h4>We’re checking your latest result</h4>
          <span className={styles.badge}>In progress</span>
          <p className={styles.description}>We’ll post an update here if you need to do anything.</p>
        </div>
        <div className={styles.referenceArt} data-testid="verification-checking-artwork" aria-hidden="true"><VerificationArtwork kind="shield" /></div>
      </header>
      <footer className={styles.footer} data-layout="checking"><a className={styles.primary} href={href}>View verification status<span aria-hidden="true">↗</span></a></footer>
    </section>;
  }
  const passed = status === "verified" && !pickupAttention;
  const now = Date.now();
  const currentApproval = passed && approval && approval.approvedAt <= now &&
    approval.expiresAt > now && approval.expiresAt <= 8.64e15 &&
    verificationValidUntil({ verifiedAt: approval.approvedAt }) === approval.expiresAt ? approval : null;
  const safeFailureNote = customerDiditFailureNote(failureNote) || projectDiditAddressMismatchNote(typeof failureNote === "string" ? failureNote : "", status) || null;
  const actionClosed = windowClosed && !passed && !pickupAttention;
  const renewalRequired = status === "requires_input" && failureNote === VERIFICATION_APPROVAL_EXPIRED_NOTE;
  const freshCheckRequired = status === "requires_input" && failureNote === VERIFICATION_FRESH_CHECK_NOTE;
  const restartRequired = status === "requires_input" && needsDiditSessionRestart(failureNote);
  const checkRows = (renewalRequired || freshCheckRequired || restartRequired ? [] : documentChecks).flatMap(([key, label]) => {
    const state = checks?.[key];
    return state && Object.hasOwn(checkLabels, state) ? [{ key, label, state }] : [];
  });
  const flaggedChecks = checkRows.filter(row => row.state === "requires_input" || row.state === "rejected");
  const replacementCheck = flaggedChecks.length === 1 ? flaggedChecks[0] : undefined;
  const resubmissionNote = status === "requires_input" && failureNote !== DIDIT_GENERIC_RESUBMISSION_NOTE
    ? renterVerificationNote(failureNote, status) : null;
  const replacementRequested = status === "requires_input" && !restartRequired && flaggedChecks.length > 0;
  const processingAttention = status === "processing" && flaggedChecks.length > 0;
  const processingProviderCheck = status === "processing" && checkRows.find(row => row.state === "review");
  const renterDetail = typeof detail === "string" && detail.trim() ? detail : null;
  const canReopenAfterLoadFailure = status === "processing" || status === "requires_input";
  const verificationOpenFailed = canReopenAfterLoadFailure && !restartRequired && !!renterDetail && /(?:\bverification\b|\bupload page\b|\bsecure check\b).{0,80}\b(?:could not|couldn't|cannot|can't|unable to|failed to|did not|didn't|wouldn't|won't)\s+(?:open|load)\b|\b(?:could not|couldn't|cannot|can't|unable to|failed to|did not|didn't|wouldn't|won't)\s+(?:open|load)\b.{0,80}(?:\bverification\b|\bupload page\b|\bsecure check\b)|(?:\bverification\b|\bupload page\b|\bsecure check\b).{0,80}\b(?:blank|crash(?:ed|es|ing)?)\b/i.test(renterDetail);
  const retryAvailable = customerDiditRetryAvailable(status, safeFailureNote);
  const requestedLabels = flaggedChecks.map(row => row.label);
  const replacementAction = replacementCheck?.key === "identity" ? "Replace photo ID"
    : replacementCheck?.key === "address" ? "Replace proof of address"
    : replacementCheck?.key === "selfie" ? "Redo selfie check"
    : flaggedChecks.length > 1 ? "Review requested steps" : "Continue verification";
  const recoveryReason = status === "requires_input" && replacementRequested
    ? resubmissionNote ?? safeFailureNote
    : status === "rejected" && retryAvailable ? safeFailureNote : null;
  const processing = checkRows.some(row => row.state === "processing");
  const startPaidVerification = paidPendingVerification && !actionClosed && !pickupAttention && status === "processing" &&
    !verificationOpenFailed && !processingAttention && !processingProviderCheck && !processing;
  const display = actionClosed ? { title: "Window passed", badge: "Closed", description: "Online verification is closed for this rental. Message the team for next steps." }
    : pickupAttention ? { title: "Verification needs attention", badge: "Check before pickup", description: detail }
    : passed ? { title: currentApproval ? "You’re verified" : "Verification approved", badge: "Approved", description: bookingConfirmationPending ? "Your documents passed. Booking confirmation is still pending. We’ll update you here." : currentApproval ? "Valid for 90 days from approval. It must still be valid at pickup." : "Your verification checks have passed." }
    : status === "manual_review" ? { title: "Verification under review", badge: "In review", description: "We’ll post an update here. No action needed now." }
    : status === "rejected" && !retryAvailable ? { title: "Didit needs team help", badge: "No retry available", description: safeFailureNote ?? "Didit did not approve this check. Message the team for next steps." }
    : status === "rejected" ? { title: "Didit did not approve verification", badge: "Try again", description: "Review Didit’s reason and retry only if the secure check offers another attempt." }
    : verificationOpenFailed ? { title: "Verification page didn’t open", badge: "Try again", description: replacementRequested ? "Reopen the secure check to update " + requestedLabels.map(label => label.toLowerCase()).join(" and ") + ". If it still fails, ask the team for help." : "Open the secure check again. If it still fails, message our team here." }
    : renewalRequired ? { title: "Renew your verification", badge: "New check needed", description: VERIFICATION_APPROVAL_EXPIRED_NOTE }
    : freshCheckRequired ? { title: "Complete a new verification check", badge: "New check needed", description: "The team has requested a new check for this rental." }
    : restartRequired ? {
      title: failureNote === diditSessionRestartNote("Expired") ? "Verification link expired" : "Verification wasn’t completed",
      badge: "New check needed",
      description: "Have your photo ID and proof of address ready for the new check.",
    }
    : replacementRequested ? { title: flaggedChecks.length === 1 ? (replacementCheck?.label ?? "Document") + " needed" : "Documents need updates", badge: "Update needed", description: "Open the secure check and follow Didit’s current instructions." }
    : status === "requires_input" ? { title: "Continue verification", badge: "Step required", description: resubmissionNote ?? "Didit requested another step. Continue in the secure check." }
    : processingAttention ? { title: flaggedChecks.length === 1 ? `${flaggedChecks[0].label} needs attention` : "Documents need attention", badge: "Check status", description: safeFailureNote ?? renterDetail ?? "Open the secure check for the current instruction." }
    : processingProviderCheck ? { title: "Didit is checking a document", badge: "Awaiting result", description: renterDetail ?? `Didit is checking your ${processingProviderCheck.label.toLowerCase()}. We’ll update you when the result is ready.` }
    : startPaidVerification ? { title: "Finish verification", badge: "Payment received", description: "Complete the secure identity check before we can confirm your rental." }
    : { title: "Verification in progress", badge: processing ? "Checking documents" : "In progress", description: processing ? "Didit is checking your documents." : "Open your secure verification to see the next step." };

  const link = (testId: string, label: string) => <a data-testid={testId} className={styles.primary} href={href}>{label}<VerificationActionGlyph kind="open" /></a>;
  const reply = (testId: string, label: string) => <button type="button" className={styles.secondary} data-testid={testId} onClick={onReply}>{label}</button>;
  const action = actionClosed
    ? reply(status === "processing" ? "verification-window-closed-reply" : "verification-expired-reply", "Message the team")
    : status === "manual_review" ? reply("verification-review-help", "Ask the team")
    : pickupAttention ? link("verification-pickup-attention-link", "View verification")
    : verificationOpenFailed ? link("verification-open-retry", replacementRequested ? replacementAction : "Open verification again")
    : processingAttention ? link("verification-continue-link", "Review next step")
    : processingProviderCheck ? link("verification-continue-link", "View status")
    : status === "processing" ? link("verification-continue-link", startPaidVerification ? "Continue verification" : "Open verification")
    : status === "requires_input" ? link("verification-resubmit-link", renewalRequired || freshCheckRequired ? "Open verification" : restartRequired ? "Restart verification" : replacementRequested ? replacementAction : "Continue verification")
    : status === "rejected" ? retryAvailable ? link("verification-rejected-next-steps", "Try verification again") : null : null;

  const testId = status === "processing" ? actionClosed ? "verification-window-closed-card" : "verification-continue-card" : `verification-${status}-card`;
  const replacementView = replacementRequested && !actionClosed && !passed && !pickupAttention;
  const statusBoard = replacementView && checkRows.length > 1;
  const documentCheckingView = !!processingProviderCheck && !actionClosed && !verificationOpenFailed && !processingAttention;
  const reviewView = status === "manual_review" && !actionClosed;
  const referenceHeader = passed || replacementView || documentCheckingView;
  const compact = replacementView || reviewView;
  const renderChecks = (rows: typeof checkRows, label: string) => rows.length > 0 && (
    <ul aria-label={label} data-testid="chat-verification-checks" className={styles.checks}>
      {rows.map(({ key, label: checkLabel, state }) => <li key={key} data-check={state}>
        <span className={styles.checkIcon} aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            {state === "approved" ? <path d="m4 10 4 4 8-9" /> : state === "requires_input" || state === "rejected"
              ? <><circle cx="10" cy="10" r="7" /><path d="M10 6.5v4m0 3h.01" /></>
              : <><circle cx="10" cy="10" r="7" /><path d="M10 6v4l2.5 1.5" /></>}
          </svg>
        </span>
        <span>{checkLabel}</span><strong>{statusBoard && state === "requires_input" && key === "address" && /clear|read|blur/i.test(safeFailureNote ?? "") ? "Needs a clearer photo" : status === "processing" && state === "review" ? "Awaiting result" : checkLabels[state]}</strong>
      </li>)}
    </ul>
  );

  return <section className={`${styles.card} renter-chat-glass`} data-tone={passed ? "approved" : status === "manual_review" || documentCheckingView ? "pending" : "gold"} data-composition={replacementView ? "document" : documentCheckingView ? "document-checking" : reviewView ? "review" : startPaidVerification ? "paid-start" : undefined} data-status-board={statusBoard || undefined} data-recovery={restartRequired && !actionClosed && !passed ? "fresh_link" : undefined} data-testid={testId} aria-label={display.title}>
    <header className={`${styles.header} ${styles.visualHeader} ${referenceHeader ? styles.referenceHeader : ""} ${passed ? styles.referenceComposition : ""}`}>
      {!passed && !documentCheckingView && !startPaidVerification && <div className={styles.centeredArtwork} data-testid="verification-centered-artwork" aria-hidden="true">
        <ChatAperture />
        {passed && <span className={styles.artApproved}><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><path d="m4 10 4 4 8-8" /></svg></span>}
      </div>}
      <div className={styles.heading}>
        {passed && <p className={styles.eyebrow}>Automatic update</p>}
        {startPaidVerification && <span className={styles.eyebrow}>Payment received</span>}
        <h4>{statusBoard ? "Verification status" : display.title}</h4>
        {referenceHeader && (currentApproval || replacementView || documentCheckingView) && <div className={styles.statusHeader}>
          {currentApproval && <span className={styles.approvalBadge} data-testid="verification-approval-badge">
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="10" cy="10" r="7.5" /><path d="m6.8 10 2.2 2.2 4.2-4.4" /></svg>
            Approved
          </span>}
          {(replacementView || documentCheckingView) && !statusBoard && <span className={styles.badge} role="status">{statusBoard ? "Didit requested an update" : replacementView ? "Action needed" : display.badge}</span>}
        </div>}
        {!passed && !replacementRequested && !documentCheckingView && !startPaidVerification && (!restartRequired || actionClosed) && <span className={styles.badge}>{display.badge}</span>}
        {!compact && <div className={styles.description}>{display.description}</div>}
        {replacementView && !statusBoard && <div className={styles.description} data-testid={recoveryReason ? "verification-recovery-reason" : undefined} role={recoveryReason ? "note" : undefined}>{recoveryReason ?? display.description}</div>}
        {statusBoard && <div className={styles.description}>Complete the requested checks to continue.</div>}
        {reviewView && <div className={styles.description}>{display.description}</div>}
      </div>
      {passed && <div className={styles.referenceArt} data-testid="verification-approved-artwork" aria-hidden="true"><VerificationArtwork kind="approved" /></div>}
    </header>
    {currentApproval && <ol className={styles.timeline} aria-label="Verification validity">
      <li>
        <span className={styles.timelineMarker} aria-hidden="true"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="m5 10 3.2 3.2L15 6.4" /></svg></span>
        <span>Approval date</span><time dateTime={new Date(currentApproval.approvedAt).toISOString()}>{londonDate.format(currentApproval.approvedAt)}</time>
      </li>
      <li>
        <span className={styles.timelineMarker} aria-hidden="true" />
        <span>Verify again by</span><time dateTime={new Date(currentApproval.expiresAt).toISOString()}>{londonDate.format(currentApproval.expiresAt)}</time>
      </li>
    </ol>}
    {documentCheckingView && <div data-testid="verification-document-scanner" className={styles.documentScanner} aria-hidden="true"><ChatAperture /></div>}
    {!actionClosed && !passed && renderChecks(documentCheckingView ? checkRows.filter(row => row.state !== "approved") : checkRows, "Current document checks")}
    {statusBoard && <div className={styles.boardNotes}>
      {!recoveryReason && <p>Complete the requested checks to continue.</p>}
      {recoveryReason && <div className={styles.reason} role="note" data-testid="verification-recovery-reason">
        <span className={styles.reasonGlyph} aria-hidden="true"><VerificationDocumentGlyph /></span>
        <div className={styles.reasonCopy}><span className={styles.reasonLabel}>Didit’s requested update</span><p>{recoveryReason}</p></div>
      </div>}
    </div>}
    {recoveryReason && !replacementView && !actionClosed && !passed && <div className={styles.reason} data-testid="verification-recovery-reason" role="note">
      <span className={styles.reasonGlyph} aria-hidden="true"><VerificationDocumentGlyph /></span>
      <div className={styles.reasonCopy}><span className={styles.reasonLabel}>{status === "rejected" ? "Didit’s reason" : "Why this step is needed"}</span><p>{recoveryReason}</p></div>
    </div>}
    {status === "manual_review" && !windowClosed && detail && <details className={styles.details} data-testid="verification-update-details">
      <summary>Read update<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg></summary>
      <div className={styles.updateCopy}>{detail}</div>
    </details>}
    {(action || handoverActions || status === "rejected") && <footer className={styles.footer} data-layout={replacementRequested || restartRequired && !actionClosed || verificationOpenFailed || status === "rejected" ? "recovery" : "default"}>{actionClosed ? action : status === "requires_input" ? <>{action}{reply("verification-help-reply", "Ask the team")}</> : status === "rejected" ? <>{action}{reply("verification-rejected-reply", "Ask the team")}</> : verificationOpenFailed ? <>{action}{reply("verification-open-help-reply", "Message the team")}</> : <>{handoverActions}{action}</>}</footer>}
  </section>;
}
