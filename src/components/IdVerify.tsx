"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";
import { useAction } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useAccount } from "@/components/account/AccountProvider";
import { IconCheck } from "@/components/icons";
import styles from "./IdVerify.module.css";
import { getDiditEmbeddedUrl, getDiditLayoutHeight, getDiditStandaloneUrl } from "@/lib/diditEmbed";
import { diditRenterOpenFailure, DIDIT_RECOVERY_PENDING_MESSAGE } from "@/lib/diditRenterError";
import { withActionDeadline } from "@/lib/withActionDeadline";
import { withVerificationDeadline } from "@/lib/withVerificationDeadline";
import { customerDiditFailureNote, customerDiditRetryAvailable, DIDIT_FAILURE_SUPPORT, DIDIT_RETRY_UNAVAILABLE, isDiditDocumentExpiredNote, needsDiditSessionRestart } from "../../shared/diditFailureReason";
import { DIDIT_RETRY_LIMIT_MESSAGE } from "../../shared/diditRenterRetryLimit";

const LABEL: Record<string, string> = {
  required: "Verify your identity, selfie and address",
  processing: "Verification in progress",
  manual_review: "Your verification needs review",
  requires_input: "Verification needs your attention — follow the instructions below",
  rejected: "Verification could not be completed",
  verified: "Identity and address verified",
};
const linkedStatusUnavailable = "We couldn’t check the other rental’s verification right now. Try checking again.";

type IdVerifyProps = {
  bookingId: string;
  status: string;
  note?: string | null;
  compact?: boolean;
  autoStart?: boolean;
  checkoutSessionId?: string | null;
  shadowProposal?: boolean;
  laterHandover?: boolean;
  uploadAttemptKey?: string;
  linkedVerificationBookingId?: string | null;
  documentActionLabel?: string;
  retryLimitReached?: boolean;
};

export function IdVerify(props: IdVerifyProps) {
  const account = useAccount();
  // Keep the frame scoped to the renter and rental. The opening action can
  // itself update the upload attempt before its URL arrives.
  return <IdVerifySession key={JSON.stringify([props.bookingId, account.token, props.checkoutSessionId, !!props.shadowProposal, !!props.laterHandover, props.linkedVerificationBookingId])} {...props} accountToken={account.token} switchAccount={account.me ? account.signOut : undefined} />;
}

function IdVerifySession({ bookingId, status, note, compact, autoStart = false, checkoutSessionId, accountToken, shadowProposal = false, laterHandover = false, uploadAttemptKey, linkedVerificationBookingId, documentActionLabel, retryLimitReached, switchAccount }: IdVerifyProps & {accountToken: string | null; switchAccount?: () => Promise<boolean>}) {
  const getSession = useAction(api.didit.bookingSession);
  const getShadowSession = useAction((api.didit as any).shadowBookingSession);
  const getLaterSession = useAction((api.didit as any).laterHandoverSession);
  const retryRejected = useAction(api.didit.retryRejected);
  const refreshProgress = useAction(api.didit.refreshProgress);
  const [sessionUrl, setSessionUrl] = useState<string | null>(null);
  const [frameHeight, setFrameHeight] = useState(700);
  const [frameAttempt, setFrameAttempt] = useState(0);
  const [delayedFrameUrl, setDelayedFrameUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [offline, setOffline] = useState(false);
  const [openingFailure, setFailure] = useState<(ReturnType<typeof diditRenterOpenFailure> & { sourceBookingId?: string }) | null>(null);
  const [switchingAccount, setSwitchingAccount] = useState(false);
  const [switchAccountMessage, setSwitchAccountMessage] = useState("");
  const recoverySignInHref = `/account?rental=${encodeURIComponent(bookingId)}&next=verification`;
  const [reused, setReused] = useState(false);
  const [openingWaitingForBookingId, setWaitingForBookingId] = useState<string | null>(null);
  const waitingForBookingId = linkedVerificationBookingId ?? openingWaitingForBookingId;
  const failure = openingFailure?.sourceBookingId && openingFailure.sourceBookingId !== waitingForBookingId ? null : openingFailure;
  const err = failure?.message ?? (retryLimitReached && !waitingForBookingId && !busy && !sessionUrl ? DIDIT_RETRY_LIMIT_MESSAGE : undefined);
  const [updated, setUpdated] = useState(false);
  const mounted = useRef(false);
  const flight = useRef<number | null>(null);
  const flightSequence = useRef(0);
  const statusEpoch = useRef(0);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const standaloneLinkRef = useRef<HTMLAnchorElement>(null);
  const openButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const failureRef = useRef<HTMLDivElement>(null);
  const followOpeningFocus = useRef(false);
  const followStatusFocus = useRef(false);
  const restoreOpenFocus = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    const updateConnection = () => setOffline(!navigator.onLine);
    updateConnection();
    window.addEventListener("online", updateConnection);
    window.addEventListener("offline", updateConnection);
    return () => {
      window.removeEventListener("online", updateConnection);
      window.removeEventListener("offline", updateConnection);
    };
  }, []);

  const attempted = useRef<string | null>(null);
  useEffect(() => { setSessionUrl(null); setFailure(null); setFrameHeight(700); attempted.current = null; }, [bookingId]);
  useEffect(() => {
    if (retryLimitReached === false)
      setFailure(current => current?.message === DIDIT_RETRY_LIMIT_MESSAGE ? null : current);
  }, [retryLimitReached]);
  const previousAttempt = useRef({ status, note, uploadAttemptKey });
  useEffect(() => {
    const previous = previousAttempt.current;
    previousAttempt.current = { status, note, uploadAttemptKey };
    if (previous.status === status && previous.uploadAttemptKey === uploadAttemptKey) return;
    // Both session creation and renter resubmission publish live progress before
    // returning the hosted URL. Keep that opening request alive across its own
    // transition while still abandoning it after a different retry or decision.
    const openingAdvanced = (flight.current !== null || sessionUrl) && (
      status === "processing" && (previous.status === "required" || previous.status === "requires_input") ||
      status === "requires_input" && !needsDiditSessionRestart(note) &&
        (previous.status === "rejected" || isDiditDocumentExpiredNote(previous.note) && !isDiditDocumentExpiredNote(note))
    );
    if (openingAdvanced) return;
    statusEpoch.current += 1;
    flight.current = null;
    followOpeningFocus.current = false;
    followStatusFocus.current = false;
    setBusy(false);
    setReused(false); setWaitingForBookingId(null); setUpdated(false); setFailure(null);
    if (status !== "processing") {
      setSessionUrl(null); setFrameHeight(700); attempted.current = null;
    }
  }, [status, note, uploadAttemptKey, sessionUrl]);
  useEffect(() => {
    if (!sessionUrl) return;
    const timer = window.setTimeout(() => setDelayedFrameUrl(sessionUrl), 12_000);
    const frame = iframeRef.current;
    // Browsers also fire iframe load events for failed navigations. Wait for
    // a layout message from the active Didit frame before clearing recovery.
    const onMessage = (event: MessageEvent) => {
      const height = getDiditLayoutHeight(event, frame && iframeRef.current === frame ? frame.contentWindow : null);
      if (height !== null) {
        window.clearTimeout(timer);
        setDelayedFrameUrl(current => current === sessionUrl ? null : current);
        setFrameHeight(height);
      }
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      setDelayedFrameUrl(current => current === sessionUrl ? null : current);
    };
  }, [sessionUrl, frameAttempt]);
  useEffect(() => {
    if (!sessionUrl && restoreOpenFocus.current) {
      restoreOpenFocus.current = false;
      openButtonRef.current?.focus();
    }
  }, [sessionUrl]);
  function closeFrame() {
    restoreOpenFocus.current = true;
    setSessionUrl(null);
    setFrameHeight(700);
  }
  function reloadFrame() {
    if (!sessionUrl || !navigator.onLine) return;
    standaloneLinkRef.current?.focus({ preventScroll: true });
    setDelayedFrameUrl(null);
    setFrameHeight(700);
    setFrameAttempt(attempt => attempt + 1);
  }

  useEffect(() => {
    if (followOpeningFocus.current && document.activeElement === document.body) {
      if (sessionUrl) closeButtonRef.current?.focus({ preventScroll: true });
      else if (failure?.retryable === false) failureRef.current?.focus({ preventScroll: true });
    }
    if (failure || sessionUrl || reused || updated || waitingForBookingId) followOpeningFocus.current = false;
  }, [failure, sessionUrl, reused, updated, waitingForBookingId]);
  useEffect(() => {
    if (!followStatusFocus.current || busy) return;
    followStatusFocus.current = false;
    if (failure && !failure.next && document.activeElement === document.body)
      failureRef.current?.focus({ preventScroll: true });
  }, [busy, failure]);

  const open = useCallback(async () => {
    if (flight.current !== null || sessionUrl || reused || !navigator.onLine) return;
    const requestId = ++flightSequence.current;
    flight.current = requestId;
    const openingEpoch = statusEpoch.current;
    setBusy(true);
    setFailure(null);
    setUpdated(false);
    const isCurrentRequest = () => mounted.current && flight.current === requestId && openingEpoch === statusEpoch.current;
    // The server may still finish the request. A retry checks the existing
    // creation claim, and the timed-out response no longer controls this view.
    const waitTimer = window.setTimeout(() => {
      if (!isCurrentRequest()) return;
      flight.current = null;
      setBusy(false);
      setFailure({
        message: waitingForBookingId
          ? linkedStatusUnavailable
          : DIDIT_RECOVERY_PENDING_MESSAGE,
        retryable: true,
        ...(waitingForBookingId ? { sourceBookingId: waitingForBookingId } : {}),
      });
    }, 45_000);
    try {
      if (waitingForBookingId) {
        if (!accountToken) throw Error("Please sign in to verify this booking.");
        const progress = await refreshProgress({ bookingId: waitingForBookingId as any, accountToken });
        if (!isCurrentRequest()) return;
        if (progress.status === "closed") {
          if (!linkedVerificationBookingId) setWaitingForBookingId(null);
          setFailure({ message: "That verification is no longer open. Check this rental’s current instructions or message the team.", retryable: true });
        } else if (progress.status === "late_approved" || progress.status === "late") {
          setFailure({
            message: progress.status === "late_approved"
              ? "Didit approved after the other rental’s verification deadline. Message the team so we can help you with this rental."
              : "The other rental’s verification deadline passed before approval. Message the team so we can help you with this rental.",
            retryable: false,
            sourceBookingId: waitingForBookingId,
          });
        } else if (progress.status === "stale" || progress.status === "decision_uncertain")
          setFailure({ message: "We couldn’t confirm the latest status of your existing verification. Try checking again or message the team.", retryable: true });
        else if (progress.status === "throttled")
          setFailure({ message: "The latest status was checked recently. Please wait a moment before checking again.", retryable: true });
        else if (progress.status === "not_started")
          setFailure({ message: "The existing verification is still getting ready. Open that rental to continue when it’s available.", retryable: true });
        else setUpdated(true);
        return;
      }
      const shouldResubmit = status === "rejected" || (status === "requires_input" && isDiditDocumentExpiredNote(note));
      if ((shadowProposal || laterHandover) && !accountToken) throw Error("Please sign in to verify this booking.");
      const result = laterHandover ? await getLaterSession({bookingId:bookingId as any,accountToken}) : shadowProposal ? await getShadowSession({bookingId:bookingId as any,accountToken}) : await (shouldResubmit ? retryRejected : getSession)({
        bookingId: bookingId as any,
        accountToken: accountToken ?? undefined,
        checkoutSessionId: checkoutSessionId ?? undefined,
      });
      if (!isCurrentRequest()) return;
      if ("reused" in result && result.reused) setReused(true);
      else if ("waitingForBookingId" in result && result.waitingForBookingId) setWaitingForBookingId(result.waitingForBookingId);
      else if ("updated" in result && result.updated) setUpdated(true);
      else if (result.url) {
        const embeddedUrl = getDiditEmbeddedUrl(result.url);
        if (embeddedUrl) setSessionUrl(embeddedUrl);
        else setFailure({ message: "We couldn’t open a secure verification link. No new payment was taken. Contact the team below.", retryable: false });
      }
      else setFailure(diditRenterOpenFailure(null));
    }
    catch (error) {
      if (isCurrentRequest()) {
        const failure = diditRenterOpenFailure(error);
        setFailure(waitingForBookingId && !failure.next
          ? {
            message: linkedStatusUnavailable,
            retryable: true,
            sourceBookingId: waitingForBookingId,
          }
          : failure);
      }
    }
    finally {
      window.clearTimeout(waitTimer);
      if (flight.current === requestId) { flight.current = null; if (mounted.current) setBusy(false); }
    }
  }, [sessionUrl, reused, waitingForBookingId, linkedVerificationBookingId, refreshProgress, getSession, getShadowSession, getLaterSession, retryRejected, shadowProposal, laterHandover, status, note, bookingId, accountToken, checkoutSessionId]);

  useEffect(() => {
    const key = bookingId;
    if (autoStart && !retryLimitReached && !offline && navigator.onLine && !linkedVerificationBookingId && attempted.current !== key && !["verified", "rejected", "manual_review"].includes(status)) { attempted.current = key; void open(); }
  }, [autoStart, retryLimitReached, offline, linkedVerificationBookingId, status, bookingId, open]);

  if (status === "verified")
    return <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-3 py-1 text-xs text-emerald-300"><IconCheck className="h-3 w-3" /> Identity and address verified</span>;

  const restart = status === "requires_input" && (needsDiditSessionRestart(note) || /renewing/i.test(note ?? ""));
  const canRetry = (!retryLimitReached || !!waitingForBookingId) && customerDiditRetryAvailable(status, note);
  const canCheckStatus = !!(accountToken || checkoutSessionId) && failure?.next === "check_status";
  const supportLink = accountToken
    ? { href: `/account?rental=${encodeURIComponent(bookingId)}#chat`, label: "Open this rental’s chat" }
    : { href: "/contact", label: "Contact the team" };
  // Keep the stored provider note unchanged: it is also used to decide whether
  // retry is safe. Only adapt the presentation for checkout-session guests.
  const supportNote = (value: string | null | undefined) => accountToken ? value
    : value === DIDIT_FAILURE_SUPPORT ? "We could not complete the verification. You can retry the unsuccessful steps or contact the team for help."
    : value === DIDIT_RETRY_UNAVAILABLE ? "Didit cannot offer another attempt for this decision. Contact the team for help."
    : value;
  async function checkStatus() {
    if (!canCheckStatus || flight.current !== null || !navigator.onLine) return;
    const requestId = ++flightSequence.current;
    const openingEpoch = statusEpoch.current;
    flight.current = requestId;
    setBusy(true);
    let message: string;
    let canCheckAgain = true;
    try {
      const progress = await withVerificationDeadline(refreshProgress({
        bookingId: bookingId as any,
        accountToken: accountToken ?? undefined,
        checkoutSessionId: checkoutSessionId ?? undefined,
      }));
      if (progress.status === "closed" || progress.status === "late") {
        message = "This verification can no longer continue. Contact the team for help with this rental.";
        canCheckAgain = false;
      } else if (progress.status === "late_approved") {
        message = "Didit approved after the verification deadline. Contact the team to check the rental before pickup.";
        canCheckAgain = false;
      } else if (progress.status === "stale" || progress.status === "decision_uncertain" || progress.status === "not_started")
        message = "We couldn’t confirm the latest verification status yet. Try checking again or contact the team.";
      else if (progress.status === "throttled")
        message = "Verification was checked recently. Wait a moment before checking again.";
      else
        message = "We checked your verification. This page will show the latest status as soon as it’s available.";
    } catch {
      message = "We couldn’t check verification right now. Try checking the status again.";
    }
    if (!mounted.current || flight.current !== requestId || statusEpoch.current !== openingEpoch) return;
    flight.current = null;
    setBusy(false);
    setFailure({ message, retryable: false, ...(canCheckAgain ? { next: "check_status" } : {}) });
  }

  return (
    <div className={compact ? "" : "rounded-xl border border-accent-400/20 bg-accent-400/[0.06] p-4"}>
      {!compact && <div className="text-sm text-white/70">{restart ? "Verification needs restarting" : LABEL[status] ?? LABEL.required}</div>}
      {note && (status === "requires_input" || status === "manual_review") && <p className="mt-1 text-xs text-amber-200">{supportNote(note)}</p>}
      {status === "rejected" && customerDiditFailureNote(note) && <p className="mt-1 text-xs text-amber-200">{supportNote(customerDiditFailureNote(note))}</p>}
      {status === "processing" && <p className="mt-1 text-xs text-white/45">Continue verification if any steps remain. This page updates when a result is available.</p>}
      {status === "manual_review" && <p className="mt-1 text-xs text-white/45">Need help with this review?</p>}
      {status === "rejected" && canRetry && failure?.retryable !== false && <p className="mt-1 text-xs text-white/60">Try the unsuccessful steps again. Approved steps stay saved; some results may need a team review. If a retry is available, we’ll also email you a secure link.</p>}
      {reused && <p role="status" className="mt-2 text-sm text-emerald-300">Your recent verification has been reused. We’re updating your rental progress.</p>}
      {updated && <p role="status" className="mt-2 text-sm text-emerald-300">We checked your existing verification. Your rental progress is updating.</p>}
      {waitingForBookingId && <div className="mt-3">
        {!linkedVerificationBookingId && <p role="status" className="mb-3 text-sm text-white/70">Your verification is in progress on another rental.</p>}
        <Link href={`/account/verification/${encodeURIComponent(waitingForBookingId)}`} className="btn-primary text-sm">Open that rental’s verification</Link>
      </div>}
      {status !== "manual_review" && canRetry && !sessionUrl && !reused && failure?.retryable !== false && (
        <button ref={openButtonRef} type="button" onClick={event => {
          if (busy || offline) return;
          followOpeningFocus.current = document.activeElement === event.currentTarget;
          void open();
        }} aria-disabled={busy || offline} className={waitingForBookingId ? "mt-3 min-h-11 text-sm text-accent-200 underline underline-offset-4 aria-disabled:opacity-50" : "btn-primary mt-2 px-5 py-2 text-sm aria-disabled:opacity-50"}>
          {offline ? "Reconnect to continue verification" : busy ? waitingForBookingId ? "Checking…" : "Opening…" : waitingForBookingId ? "Check status" : err === DIDIT_RECOVERY_PENDING_MESSAGE ? "Check again" : status === "rejected" ? "Try verification again" : err ? "Try again" : updated ? "Check again" : documentActionLabel ?? (restart ? "Restart verification" : "Continue verification")}
        </button>
      )}
      {!err && (status === "manual_review" || (status === "rejected" && !canRetry)) && (
        <Link href={supportLink.href} className="btn-primary mt-2 inline-flex text-sm">{supportLink.label}</Link>
      )}
      {sessionUrl && status !== "manual_review" && (
        <div className={styles.frameShell}>
          <div className={styles.mobileBar}>
            <button ref={closeButtonRef} type="button" onClick={closeFrame} className={styles.backButton}>Back to rental</button>
            <a ref={standaloneLinkRef} href={getDiditStandaloneUrl(sessionUrl) ?? sessionUrl} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className={styles.mobileStandaloneLink} data-testid="didit-mobile-standalone" aria-label="Open Didit verification in a new browser tab">Open in browser ↗</a>
            {delayedFrameUrl === sessionUrl && <div className={styles.frameRecovery}>
              <p className={styles.frameDelay} role="status">Having trouble? Open in browser to continue the same check.</p>
              <button type="button" className={styles.backButton} onClick={reloadFrame} disabled={offline} data-testid="didit-reload-frame">Reload verification</button>
            </div>}
          </div>
          <iframe
            key={frameAttempt}
            ref={iframeRef}
            src={sessionUrl}
            title="Identity, selfie and address verification"
            allow="camera; microphone; geolocation; clipboard-write; fullscreen; autoplay; encrypted-media; digital-credentials-get"
            className={styles.frame}
            style={{ "--didit-content-height": `${frameHeight}px` } as CSSProperties}
          />
          <p className={styles.fallback}>Your result will update here automatically.</p>
        </div>
      )}
      {err && <div ref={failureRef} tabIndex={-1} role="alert" className="mt-3 grid min-w-0 justify-items-start gap-2 rounded-xl border border-amber-100/20 bg-amber-100/[.055] p-3 text-xs leading-relaxed text-amber-50/90">
        <p>{err}</p>
        {canCheckStatus && (
          <button type="button" className={styles.backButton} aria-disabled={busy || offline} onClick={event => {
            if (busy || offline) return;
            followStatusFocus.current = document.activeElement === event.currentTarget;
            void checkStatus();
          }}>
            {offline ? "Reconnect to check status" : busy ? "Checking verification…" : "Check verification status"}
          </button>
        )}
        {failure?.next === "sign_in" && switchAccount ? <button type="button" disabled={switchingAccount} className={styles.backButton} onClick={async () => {
          setSwitchingAccount(true);
          setSwitchAccountMessage("");
          try {
            if (!await withActionDeadline(switchAccount(), "Sign-out timed out")) {
              setSwitchingAccount(false);
              setSwitchAccountMessage("Your sign-in changed. This tab kept your more recent sign-in.");
              return;
            }
            window.location.assign(recoverySignInHref);
          } catch {
            setSwitchingAccount(false);
            setSwitchAccountMessage("Couldn’t sign out. Try switching accounts again.");
          }
        }}>{switchingAccount ? "Signing out…" : "Switch account"}</button> :
          <Link href={failure?.next === "sign_in" ? recoverySignInHref : supportLink.href} className={styles.backButton}>{failure?.next === "sign_in" ? "Sign in to continue verification" : supportLink.label}</Link>}
        {failure?.next === "sign_in" && switchAccountMessage && <p>{switchAccountMessage}</p>}
      </div>}
    </div>
  );
}
