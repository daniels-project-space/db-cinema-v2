"use client";
import { useEffect, useId, useRef, useState } from "react";
import { useAction, useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import type { Id } from "@cvx/_generated/dataModel";
import { ChatAperture } from "@/components/rentals/ChatAperture";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { renterFacingError } from "@/lib/renterFacingError";
import { withActionDeadline } from "@/lib/withActionDeadline";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import { useRecoverablePhoto } from "./useRecoverablePhoto";

type BookingReviewProps = {
  bookingId: string; reviewed?: boolean; token: string; inline?: boolean;
};

export function BookingReview(props: BookingReviewProps) {
  return <BookingReviewForRental key={JSON.stringify([props.token, props.bookingId])} {...props} />;
}

function ReviewAperture({ side = false }: { side?: boolean }) {
  const id = useId();
  return <div data-testid="review-aperture" aria-hidden="true" className={side
    ? "relative col-start-2 row-start-1 grid size-16 @min-[29rem]/review-form:row-span-2 place-items-center @min-[19rem]/review-form:size-20 @min-[29rem]/review-form:size-28 @min-[40rem]/review-form:size-36"
    : "relative mx-auto grid size-24 place-items-center @min-[23rem]/review-form:size-28 @min-[36rem]/review-form:size-40"}>
    <span className="absolute -inset-7 rounded-full bg-[radial-gradient(ellipse,rgba(244,173,79,.21),rgba(176,106,38,.06)_48%,transparent_69%)]" />
    {side && <svg aria-hidden="true" viewBox="0 0 160 160" className="absolute inset-0 size-full overflow-visible">
      <g transform="rotate(-20 80 80)" fill="none" stroke="#e9b765">
        <ellipse cx="80" cy="80" rx="77" ry="29" strokeOpacity=".48" strokeWidth="1.1" />
        <circle cx="7" cy="70" r="2" fill="#ffe4ab" stroke="none" className="drop-shadow-[0_0_5px_#ffcc7b] motion-safe:animate-pulse" />
      </g>
    </svg>}
    <svg data-testid="chat-aperture-orbit" viewBox="0 0 160 160" className="absolute inset-0 size-full overflow-visible motion-safe:animate-[spin_22s_linear_infinite_reverse]">
      <defs>
        <linearGradient id={id + "-orbit"} x1="20" x2="145" y1="18" y2="144" gradientUnits="userSpaceOnUse">
          <stop stopColor="#9b642d" stopOpacity=".25" />
          <stop offset=".31" stopColor="#ffde9a" />
          <stop offset=".57" stopColor="#a16333" stopOpacity=".3" />
          <stop offset=".8" stopColor="#fff1ba" />
          <stop offset="1" stopColor="#a2632e" stopOpacity=".2" />
        </linearGradient>
      </defs>
      <path d="M56 5A79 79 0 0 0 4 60M157 79a78 78 0 0 1-41 70M18 127a78 78 0 0 0 33 25" stroke={`url(#${id}-orbit)`} strokeWidth="1.25" fill="none" strokeLinecap="round" />
      <g fill="#ffe1a1" className="drop-shadow-[0_0_4px_#ffcc7b]">
        <circle cx="56" cy="5" r="1.6" />
        <circle cx="157" cy="79" r="1.8" />
        <circle cx="16" cy="121" r="1.1" />
      </g>
    </svg>
    {side && <svg aria-hidden="true" viewBox="0 0 160 160" className="pointer-events-none absolute inset-0 size-full overflow-visible">
      <g transform="rotate(-20 80 80)" fill="none">
        <path d="M3 80a77 29 0 0 0 154 0" stroke="#efbc72" strokeOpacity=".75" strokeWidth="1.15" />
        <circle cx="147" cy="94" r="1.8" fill="#ffe4ab" className="drop-shadow-[0_0_5px_#ffcc7b] motion-safe:animate-pulse" />
      </g>
    </svg>}
    <svg data-testid="chat-aperture-blades" viewBox="0 0 128 128" className="relative size-[85%] overflow-visible drop-shadow-[0_0_12px_rgba(219,153,67,.4)] motion-safe:animate-[spin_34s_linear_infinite]">
      <defs>
        <linearGradient id={id + "-blade"} x1="26" x2="87" y1="12" y2="69" gradientUnits="userSpaceOnUse">
          <stop stopColor="#40372e" />
          <stop offset=".5" stopColor="#9f7748" />
          <stop offset=".73" stopColor="#f8d78e" />
          <stop offset=".83" stopColor="#996b38" />
          <stop offset="1" stopColor="#49311d" />
        </linearGradient>
        <radialGradient id={id + "-core"} cx=".37" cy=".35">
          <stop stopColor="#171513" />
          <stop offset=".86" stopColor="#161310" />
          <stop offset="1" stopColor="#47321d" />
        </radialGradient>
      </defs>
      <circle cx="64" cy="64" r="59" fill={`url(#${id}-core)`} stroke="#dbb171" strokeOpacity=".48" />
      {Array.from({ length: 6 }, (_, index) => <path key={index} transform={`rotate(${index * 60} 64 64)`} d="M57 5.4A59 59 0 0 1 115 34C94 24 63 33 46 49C54 34 58 19 57 5.4Z" fill={`url(#${id}-blade)`} stroke="#ffe0a2" strokeOpacity=".61" strokeWidth=".65" />)}
    </svg>
    <span className="absolute -left-2 top-[38%] size-0.5 rounded-full bg-amber-100 shadow-[0_0_6px_2px_#f3bf6b] motion-safe:animate-[pulse_4.4s_ease-in-out_infinite]" />
    <span className="absolute -right-2 bottom-[26%] size-0.5 rounded-full bg-amber-100 shadow-[0_0_8px_2px_#efb86a] motion-safe:animate-[pulse_3.4s_ease-in-out_infinite]" />
  </div>;
}

function BookingReviewForRental({ bookingId, reviewed = false, token, inline = false }: BookingReviewProps) {
  const [readAttempt, setReadAttempt] = useState(0);
  const { data: eligibility, failed: eligibilityReadFailed } = useOptionalConvexQuery(api.reviewInvitations.eligibility, {
    token,
    bookingId: bookingId as any,
    ...(readAttempt ? { readAttempt } : {}),
  });
  const check = useAction(api.reviewActions.checkEligibility);
  const eligibilityTimedOut = useChatReadTimeout(eligibility === undefined && !eligibilityReadFailed ? String(readAttempt) : null);
  const eligibilityUnavailable = eligibilityReadFailed || eligibilityTimedOut;
  const submit = useMutation(api.reviews.submitNative);
  const withdrawPhoto = useMutation(api.reviews.withdrawNativePhoto);
  const sharePhoto = useMutation(api.reviews.shareNativePhoto);
  const checked = useRef("");
  const focusAfterAction = useRef<"form" | "invitation" | "receipt" | null>(null);
  function focusOnArrival(target: NonNullable<typeof focusAfterAction.current>, node: HTMLElement | null) {
    if (!node || focusAfterAction.current !== target) return;
    focusAfterAction.current = null;
    if (document.activeElement === document.body || !document.activeElement) node.focus();
  }
  const reviewInputId = useId();
  const reviewLengthHintId = `${reviewInputId}-length`;
  const receiptTrailId = `review-receipt-trail-${reviewInputId.replace(/:/g, "")}`;
  const submissionInFlight = useRef(false);
  const submissionSequence = useRef(0);
  const [open, setOpen] = useState(inline), [rating, setRating] = useState(0), [text, setText] = useState("");
  const [done, setDone] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const [selectedPhotoId, setSelectedPhotoId] = useState<string | null>(null);
  const [photoChoiceChanged, setPhotoChoiceChanged] = useState(false);
  const [unconfirmedSubmission, setUnconfirmedSubmission] = useState(false);
  const [photoRemoval, setPhotoRemoval] = useState<"idle" | "saving" | "removed" | "failed">("idle");
  const photoRemovalInFlight = useRef(false);
  const [photoShare, setPhotoShare] = useState<"idle" | "saving" | "failed">("idle");
  const photoShareInFlight = useRef(false);
  const [loadedRevision, setLoadedRevision] = useState<number | null>(null);
  const wasEligible = useRef(false);
  const [lastReviewReceipt, setLastReviewReceipt] = useState<{ reviewed: boolean; published: boolean } | null>();
  const lastPhoto = useRef<{ id: Id<"_storage"> | null; url: string | null }>({ id: null, url: null });
  const profilePhotoId = eligibility ? eligibility.profilePhotoId : lastPhoto.current.id;
  const profilePhotoUrl = eligibility ? eligibility.profilePhotoUrl : lastPhoto.current.url;
  const photo = useRecoverablePhoto(profilePhotoUrl);
  const showProfilePhoto = photo.loaded && !!profilePhotoId && selectedPhotoId === profilePhotoId;
  const rejectedReview = eligibility?.rejectedReview;
  const rejectedSubmission = rejectedReview?.submissionDate ?? null;
  const isRevision = eligibility?.reviewStatus === "rejected" || (eligibility === undefined && loadedRevision !== null);
  const revisionReady = !isRevision || (loadedRevision !== null && loadedRevision === rejectedSubmission);
  const newerRevisionAvailable = rejectedSubmission !== null && loadedRevision !== null && rejectedSubmission !== loadedRevision;
  const reviewDraft = JSON.stringify([rating,text,showProfilePhoto,showProfilePhoto?profilePhotoId:null]);
  const currentReviewDraft = useRef(reviewDraft);
  currentReviewDraft.current=reviewDraft;
  const latestRejection = useRef(rejectedSubmission);
  if (rejectedSubmission !== null) latestRejection.current = rejectedSubmission;
  useEffect(()=>()=>{submissionSequence.current++;},[]);
  async function verify() {
    setBusy(true); setErr(null);
    try { await withActionDeadline(check({ token, bookingId: bookingId as any }), "Review eligibility check timed out"); }
    catch { setErr("We couldn't check whether your rental is ready for a review. Please try again shortly."); }
    finally { setBusy(false); }
  }
  useEffect(() => {
    if (eligibility?.canCheck && !eligibility.eligible && checked.current !== bookingId) {
      checked.current = bookingId; void verify();
    }
  }, [eligibility?.canCheck, eligibility?.eligible, bookingId]);
  useEffect(() => { if (inline) setOpen(true); }, [inline]);
  useEffect(() => {
    if (eligibility !== undefined) setLastReviewReceipt(eligibility && {
      reviewed: eligibility.reviewed,
      published: eligibility.reviewStatus === "approved",
    });
    if (eligibility) {
      wasEligible.current = eligibility.eligible;
      lastPhoto.current = { id: eligibility.profilePhotoId, url: eligibility.profilePhotoUrl };
      if (eligibility.eligible && selectedPhotoId && selectedPhotoId !== eligibility.profilePhotoId) {
        setSelectedPhotoId(null);
        setPhotoChoiceChanged(true);
      }
    }
  }, [eligibility, selectedPhotoId]);
  useEffect(() => {
    if (!rejectedReview || loadedRevision !== null) return;
    setLoadedRevision(rejectedReview.submissionDate);
    setDone(false);
    setRating(rejectedReview.rating);
    setText(rejectedReview.text);
    setSelectedPhotoId(rejectedReview.showProfilePhoto ? profilePhotoId : null);
    setOpen(true);
  }, [loadedRevision, profilePhotoId, rejectedReview]);
  async function removeReviewPhoto() {
    if (photoRemovalInFlight.current) return;
    photoRemovalInFlight.current = true;
    setPhotoRemoval("saving");
    try {
      const result = await withActionDeadline(withdrawPhoto({ token, bookingId: bookingId as any }), "Review photo removal timed out");
      if (result?.photoPublic !== false) throw Error("Couldn’t confirm photo removal.");
      setPhotoRemoval("removed");
    } catch {
      setPhotoRemoval("failed");
    } finally {
      photoRemovalInFlight.current = false;
    }
  }
  async function shareReviewPhoto() {
    const consent = eligibility?.reviewPhotoConsent;
    if (photoShareInFlight.current || !consent || !profilePhotoId || !photo.loaded) return;
    photoShareInFlight.current = true;
    setPhotoShare("saving");
    try {
      const result = await withActionDeadline(sharePhoto({ token, bookingId: bookingId as any, profilePhotoId: profilePhotoId as Id<"_storage">,
        reviewDate: consent.reviewDate, photoRevision: consent.photoRevision }), "Review photo sharing timed out");
      if (result?.photoPublic !== true) throw Error("Couldn’t confirm photo sharing.");
      setPhotoRemoval("idle");
      setPhotoShare("idle");
    } catch {
      setPhotoShare("failed");
    } finally {
      photoShareInFlight.current = false;
    }
  }
  const receiptReviewed = eligibility === undefined ? lastReviewReceipt?.reviewed : eligibility?.reviewed;
  if (receiptReviewed || (done && !newerRevisionAvailable) || (!isRevision && reviewed && eligibility === undefined && lastReviewReceipt === undefined)) {
    const published = eligibility === undefined ? lastReviewReceipt?.published : eligibility?.reviewStatus === "approved";
    const photoPublic = eligibility?.photoPublic === true && photoRemoval !== "removed";
    return <section role="status" data-testid="rental-review-receipt" aria-label={published ? "Review published" : "Review received"} className="renter-chat-glass relative isolate mt-3 grid min-w-0 w-full max-w-[860px] justify-items-center gap-2 overflow-hidden rounded-[20px] p-4 text-center text-white sm:gap-3 sm:rounded-[24px] sm:p-6">
      <svg aria-hidden="true" data-testid={inline ? "review-receipt-trail" : undefined} viewBox="0 0 280 140" className={`pointer-events-none absolute right-0 z-0 sm:h-28 sm:w-64 ${inline ? "-bottom-5 h-14 w-32 opacity-60 sm:bottom-0" : "bottom-0 h-20 w-40 opacity-35"}`}>
        <defs><linearGradient id={receiptTrailId} x1="0%" y1="100%" x2="100%" y2="0%">
          <stop stopColor="#e5ad5c" stopOpacity="0"/>
          {inline ? <><stop offset=".55" stopColor="#d08836" stopOpacity=".3"/><stop offset=".78" stopColor="#ffe2a3"/><stop offset="1" stopColor="#d08836" stopOpacity=".24"/></> : <><stop offset=".68" stopColor="#e5ad5c" stopOpacity=".78"/><stop offset="1" stopColor="#ffe2a3"/></>}
        </linearGradient></defs>
        <path d={inline ? "M96 140C147 87 212 44 280 36" : "M278 139C230 70 182 34 130 27 81 20 38 43 4 112"} fill="none" stroke={`url(#${receiptTrailId})`} strokeWidth={inline ? "1.4" : "1.2"} strokeLinecap="round"/>
        {inline ? <g className="motion-safe:animate-[pulse_5s_ease-in-out_infinite]"><circle cx="210" cy="56" r="2" fill="#ffe2a3"/><circle cx="248" cy="27" r="1.7" fill="#edbd75"/><circle cx="152" cy="90" r="1" fill="#f3c583"/></g>
          : <><circle cx="211" cy="72" r="1.5" fill="#ffe2a3"/><circle cx="237" cy="91" r="1" fill="#edbd75"/></>}
      </svg>
      {!inline && <aside className="relative z-10 inline-flex items-center gap-2 text-center">
        <span data-testid="review-receipt-aperture" className="grid h-8 w-8 place-items-center sm:hidden"><ChatAperture small /></span>
        <span className="hidden sm:block"><ChatAperture compact /></span>
        <span className="text-xs font-semibold tracking-wide text-white/85 sm:text-sm">Gaffer</span>
      </aside>}
      <div className="relative z-10 grid w-full min-w-0 justify-items-center py-1">
        {inline && <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[.2em] text-[#f4c581] sm:text-xs">Post-rental</p>}
        <h3 tabIndex={-1} ref={node => focusOnArrival("receipt", node)} className="break-words text-lg font-semibold leading-tight tracking-tight text-white sm:text-3xl">{inline ? "Thank you for your feedback" : "Thanks for reviewing"}</h3>
        <span className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-emerald-200/20 bg-emerald-200/[.07] px-2.5 py-1 text-[10px] font-semibold text-emerald-100 sm:text-xs"><span aria-hidden="true" className="grid h-4 w-4 place-items-center rounded-full border border-emerald-200/50">✓</span>{published ? "Review published" : "Review received"}</span>
        <p className="mt-2 max-w-2xl text-[13px] leading-relaxed text-white/75 sm:text-lg">{published ? "Your review is now visible on the site." : "The team will check it before it appears on the site."}</p>
        {photoPublic && <button type="button" disabled={photoRemoval === "saving"} onClick={() => void removeReviewPhoto()} className="mt-2 min-h-11 rounded-xl border border-white/15 px-3 text-xs font-medium text-white/85 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">{photoRemoval === "saving" ? "Removing photo…" : "Remove photo from review"}</button>}
        {!photoPublic && eligibility?.reviewPhotoConsent && profilePhotoId && profilePhotoUrl && <div className="mt-2 grid w-full max-w-sm justify-items-center gap-2 rounded-xl border border-white/10 bg-white/[.04] p-3">
          {photo.loaded && <img src={profilePhotoUrl} alt="Current uploaded profile photo" className="size-14 rounded-full object-cover" />}
          <button type="button" disabled={!photo.loaded || photoShare === "saving"} onClick={() => void shareReviewPhoto()} className="min-h-11 rounded-xl border border-amber-200/30 px-3 text-xs font-medium text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100 disabled:opacity-50">{photoShare === "saving" ? "Sharing photo…" : "Use this photo on this review"}</button>
          <p className="text-xs text-white/65">This makes the photo public with this review.</p>
          {photoShare === "failed" && <p role="alert" className="text-xs text-amber-100">Couldn’t confirm sharing. Refresh and try again.</p>}
        </div>}
        {photoRemoval === "removed" && !photoPublic && <p className="mt-2 text-xs text-emerald-100">Photo removed from this review.</p>}
        {photoRemoval === "failed" && photoPublic && <p role="alert" className="mt-2 text-xs text-amber-100">Couldn’t confirm photo removal. Try again.</p>}
      </div>
    </section>;
  }
  const recoveringSubmission = unconfirmedSubmission && eligibility === undefined;
  const waitingForEligibility = eligibility === undefined && (recoveringSubmission || (open && wasEligible.current));
  const draftLocked = busy || waitingForEligibility;
  const needsEligibilityRetry = !waitingForEligibility && (eligibilityUnavailable || (readAttempt > 0 && eligibility === undefined));
  if (needsEligibilityRetry || (!eligibility?.eligible && err && eligibility?.canCheck)) {
    const retrying = needsEligibilityRetry ? !eligibilityUnavailable : busy;
    return <section className="renter-chat-glass mt-3 min-w-0 w-full max-w-[860px] rounded-[20px] p-4 text-white sm:p-5" aria-label="Rental review">
      <p role="status" className="text-sm text-white/75">{retrying ? "Checking review availability…" : "Couldn’t check your review just now."}</p>
      <button type="button" data-testid="review-read-retry" aria-disabled={retrying} onClick={() => {
        if (retrying) return;
        if (needsEligibilityRetry) setReadAttempt(attempt => attempt + 1);
        else void verify();
      }} className="mt-2 inline-flex min-h-11 items-center rounded-xl border border-amber-100/25 bg-amber-100/[.07] px-3 text-xs font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 aria-disabled:cursor-wait">{retrying ? "Checking…" : "Retry review check"}</button>
    </section>;
  }
  if (!eligibility?.eligible && !waitingForEligibility) return null;
  if (!open) return <section data-testid="rental-review-invitation" className="@container/review-invitation relative isolate mt-3 min-w-0 w-full max-w-[860px] overflow-hidden rounded-[24px] border border-[#e2d9ce]/35 bg-[radial-gradient(ellipse_at_100%_100%,#ad783e30,transparent_45%),radial-gradient(ellipse_at_0%_0%,#d1cbc525,transparent_54%),linear-gradient(145deg,#2c2d2f,#191b1d_61%,#292624)] text-white shadow-[inset_0_1px_5px_#fff6ea24,0_14px_38px_#0005]">
    <div aria-hidden="true" data-testid="review-invitation-trail" className="pointer-events-none absolute inset-y-0 right-0 -z-10 w-1/2 overflow-hidden [contain:paint]">
      <span className="absolute -bottom-[95%] -right-[72%] aspect-square w-[168%] -rotate-12 rounded-[50%] border border-[#f4bd6f]/45 shadow-[0_0_21px_#ffc67540]" />
      <span className="absolute bottom-[39%] right-[21%] h-0.5 w-7 -rotate-[28deg] rounded-full bg-gradient-to-r from-transparent via-[#ffe0ac] to-transparent shadow-[0_0_18px_2px_#ffcc7b72] motion-safe:animate-[pulse_4.4s_ease-in-out_infinite]" />
      <span className="absolute right-[12%] top-[35%] size-[3px] rounded-full bg-[#ffe6b7] shadow-[0_0_7px_2px_#ffc77985] motion-safe:animate-[pulse_3.4s_ease-in-out_infinite]" />
      <span className="absolute right-[33%] bottom-[21%] size-[2px] rounded-full bg-[#ffe6b7] shadow-[0_0_7px_2px_#ffc7796b] motion-safe:animate-[pulse_5s_ease-in-out_infinite]" />
    </div>
    <div className="relative grid min-w-0 justify-items-start gap-3 p-4 text-left @min-[29rem]/review-invitation:gap-4 @min-[29rem]/review-invitation:p-6">
      <div className="min-w-0">
        <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[.2em] text-[#f0bd70] @min-[29rem]/review-invitation:text-xs">Post-rental</p>
        <h3 className="break-words text-[clamp(20px,5.7cqw,30px)] font-bold leading-tight tracking-tight text-[#fff7ec]">Your rental is complete</h3>
        <p className="mt-2 max-w-xl text-sm leading-5 text-white/80 @min-[29rem]/review-invitation:text-base @min-[29rem]/review-invitation:leading-6">Share a quick review of the gear and service.</p>
      </div>
      <button data-testid="review-invitation-action" type="button" ref={node => focusOnArrival("invitation", node)} onClick={event => { if (document.activeElement === event.currentTarget) focusAfterAction.current = "form"; setOpen(true); }} className="min-h-11 w-full rounded-xl border border-[#f1bd6b]/65 bg-[linear-gradient(135deg,rgba(198,137,61,.38),rgba(107,73,43,.38))] px-4 py-2 text-sm font-semibold text-[#ffdc9b] shadow-[inset_0_1px_0_rgba(255,255,255,.16),0_0_22px_rgba(214,157,83,.12)] transition-[background-color,box-shadow,transform] hover:bg-[#bd8544]/35 hover:shadow-[0_0_28px_rgba(226,169,94,.22)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-200 @min-[19rem]/review-invitation:w-fit @min-[19rem]/review-invitation:min-w-44 @min-[29rem]/review-invitation:text-base">Leave a review</button>
    </div>
  </section>;
  async function send() {
    if (busy || submissionInFlight.current || !eligibility?.eligible || !rating || text.trim().length < 10 || !revisionReady) return;
    submissionInFlight.current = true;
    const attempt=++submissionSequence.current;
    const originalRejection=latestRejection.current;
    setBusy(true); setErr(null); setUnconfirmedSubmission(false);
    try {
      const request=submit({ token, bookingId: bookingId as any, rating, text, showProfilePhoto, ...(showProfilePhoto && profilePhotoId ? { profilePhotoId } : {}), ...(isRevision && loadedRevision !== null ? { revisionOf: loadedRevision } : {}) }).then(receipt=>{
        if (receipt?.ok !== true || receipt.status !== "pending") throw Error("We couldn’t confirm your review. Your draft is still here.");
      });
      void request.then(()=>{
        if(submissionSequence.current!==attempt || currentReviewDraft.current!==reviewDraft ||
          (latestRejection.current!==null && latestRejection.current!==originalRejection))return;
        setUnconfirmedSubmission(false);
        setErr(null);
        setDone(true);
      },()=>{});
      await withActionDeadline(request,"Review submission timed out");
    }
    catch (error: unknown) {
      const photoChanged = typeof error === "object" && error !== null && "data" in error &&
        typeof error.data === "object" && error.data !== null && "message" in error.data &&
        typeof error.data.message === "string" && error.data.message.startsWith("Your profile photo changed or is unavailable.");
      setUnconfirmedSubmission(!photoChanged);
      if (photoChanged) {
        setSelectedPhotoId(null);
        setPhotoChoiceChanged(true);
      }
      const message = error instanceof Error && error.message === "Review submission timed out"
        ? "We’re checking whether your review was saved. Your draft is still here."
        : renterFacingError(error, "We couldn’t confirm your review. Your draft is still here.");
      setErr(message);
      setReadAttempt(attempt => attempt + 1);
    }
    finally { submissionInFlight.current = false; setBusy(false); }
  }
  const reviewLength = text.trim().length;
  const remainingToMinimum = 10 - reviewLength;
  const remainingToMaximum = 2000 - text.length;
  const lengthHint = remainingToMinimum > 0
    ? reviewLength === 0 ? "10 characters minimum" : `${remainingToMinimum} more character${remainingToMinimum === 1 ? "" : "s"}`
    : remainingToMaximum <= 100 ? `${remainingToMaximum} character${remainingToMaximum === 1 ? "" : "s"} left` : "";
  return <div data-testid="rental-review-form" className={`renter-chat-glass @container/review-form relative mt-3 min-w-0 w-full ${inline ? "max-w-[860px]" : "max-w-md"} overflow-hidden rounded-[26px] p-4 text-white sm:p-6 lg:p-7`}>
    <div className="pointer-events-none absolute inset-0 rounded-[inherit] bg-[linear-gradient(125deg,rgba(255,255,255,.035),transparent_35%,transparent_72%,rgba(255,188,96,.045))]" />
    <header data-testid="review-header" className="relative mb-3 grid min-w-0 grid-cols-1 items-center justify-items-center gap-2 text-center sm:mb-4 sm:gap-3">
      <ReviewAperture />
      <div className="min-w-0">
        <p className="text-[10px] font-semibold uppercase tracking-[.2em] text-[#f0bd70] sm:text-xs">{isRevision ? "Your feedback · update" : "Your feedback"}</p>
        <h3 tabIndex={-1} ref={node => focusOnArrival("form", node)} className="mt-1 break-words text-[22px] font-semibold leading-tight tracking-tight text-[#faf1e6] [overflow-wrap:anywhere] sm:text-[28px] md:text-[34px]">{isRevision ? "Please revise your review" : "How was your rental?"}</h3>
      <p className="mx-auto mt-1.5 max-w-[42rem] text-sm leading-5 text-white/68 sm:text-base md:text-lg">{isRevision ? "Edit your review and send it back to the team." : "A quick rating helps us improve."}</p>
        {isRevision && rejectedReview?.feedback && !newerRevisionAvailable && <p className="mt-3 max-w-[34rem] whitespace-pre-wrap rounded-xl border border-amber-200/20 bg-amber-200/[.05] px-3 py-2 text-sm leading-5 text-amber-100 [overflow-wrap:anywhere]">{rejectedReview.feedback}</p>}
      </div>
        <div className="mt-2 flex min-w-0 flex-wrap items-center justify-center @min-[20rem]/review-form:gap-0.5" role="radiogroup" aria-label="Rental rating">
          <svg aria-hidden="true" className="absolute size-0">
            <defs>
              <linearGradient id={`${reviewInputId}-star`} x2="0" y2="1"><stop stopColor="#ffedb6" /><stop offset="1" stopColor="#ba8649" /></linearGradient>
            </defs>
          </svg>
          {[1,2,3,4,5].map(n => <button key={n} type="button" role="radio" disabled={draftLocked} onClick={() => setRating(n)} aria-label={`${n} star${n === 1 ? "" : "s"}`} aria-checked={rating === n} tabIndex={n === (rating || 1) ? 0 : -1}
            onKeyDown={event => {
              const next = event.key === "Home" ? 1 : event.key === "End" ? 5
                : ["ArrowRight", "ArrowDown"].includes(event.key) ? n % 5 + 1
                : ["ArrowLeft", "ArrowUp"].includes(event.key) ? (n + 3) % 5 + 1 : null;
              if (next === null || draftLocked) return;
              event.preventDefault();
              setRating(next);
              event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next - 1]?.focus();
            }} className="grid size-11 place-items-center rounded-xl text-[#f4c679] transition-[background-color,color] motion-reduce:transition-none enabled:hover:bg-[#ffc879]/10 enabled:hover:text-[#ffe4a3] focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-200 disabled:cursor-wait @min-[20rem]/review-form:size-14">
            <svg aria-hidden="true" viewBox="0 0 28 28" className="size-8 drop-shadow-[0_0_6px_rgba(255,193,98,.24)] @min-[20rem]/review-form:size-9 @min-[28rem]/review-form:size-10">
              <path d="m14 2 3.5 7.7 8.5 1-6.3 5.7 1.8 8.3-7.5-4.2-7.5 4.2 1.8-8.3L2 10.7l8.5-1Z" fill={n <= rating ? `url(#${reviewInputId}-star)` : "none"} stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
            </svg>
          </button>)}
        </div>
    </header>
    <p className="sr-only" aria-live="polite">{rating ? `${rating} of 5 stars selected` : "Choose a rating from 1 to 5 stars"}</p>
    <div className="relative flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs sm:text-sm">
      <label className="font-medium text-white/85" htmlFor={reviewInputId}>Your rental review</label>
      <span className="text-white/65" id={reviewLengthHintId}>{lengthHint}</span>
      <span className="sr-only" aria-live="polite">
        {reviewLength >= 10 ? "Review text meets the minimum length." : "Review text needs at least 10 characters."}
      </span>
    </div>
    <textarea id={reviewInputId} aria-label="Your rental review" aria-describedby={reviewLengthHintId} readOnly={draftLocked} required minLength={10} maxLength={2000} value={text} onChange={e => { if (!draftLocked) setText(e.target.value); }} rows={2} placeholder="How was the gear and service?" className="relative mt-2 min-h-20 w-full resize-none rounded-2xl border border-white/15 bg-[linear-gradient(145deg,rgba(255,255,255,.075),rgba(0,0,0,.24))] px-4 py-3 text-base text-white shadow-[inset_0_1px_rgba(255,255,255,.07)] transition-colors placeholder:text-white/50 focus:border-[#e9b86f]/65 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 sm:min-h-24"/>
    {profilePhotoId && profilePhotoUrl && <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-2.5 text-xs text-white/70">
      <input type="checkbox" disabled={draftLocked || !photo.loaded} checked={showProfilePhoto} onChange={event => { setSelectedPhotoId(event.target.checked ? profilePhotoId : null); setPhotoChoiceChanged(false); }} className="h-4 w-4 accent-[#d5a474]" />
      <span className="size-7 shrink-0 overflow-hidden rounded-full bg-white/10">
        {!photo.failed && <img ref={photo.imageRef} onLoad={photo.onLoad} onError={photo.onError} src={profilePhotoUrl} alt="" referrerPolicy="no-referrer" className={`size-full object-cover ${photo.loaded ? "" : "opacity-0"}`} />}
      </span>
      <span>{photo.failed ? "Profile photo unavailable" : "Show my profile photo with this review"}</span>
    </label>}
    {photoChoiceChanged && <p role="status" className="mt-1 text-xs text-amber-100">Your profile photo changed. Choose the new photo if you want to share it with this review.</p>}
    {err && <p role="alert" className="mt-2 text-xs text-rose-300">{err}</p>}
    {newerRevisionAvailable && rejectedReview && <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-100/20 bg-amber-100/[.05] p-3 text-xs text-amber-100">
      <p role="status">There’s a newer review. Loading it replaces this draft.</p>
      <button type="button" disabled={busy} onClick={() => {
        submissionSequence.current++;
        setLoadedRevision(rejectedReview.submissionDate);
        setDone(false);
        setRating(rejectedReview.rating);
        setText(rejectedReview.text);
        setSelectedPhotoId(rejectedReview.showProfilePhoto ? profilePhotoId : null);
        setErr(null);
        setUnconfirmedSubmission(false);
      }} className="min-h-11 rounded-lg border border-amber-100/25 px-3 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100 disabled:opacity-55">Load latest review</button>
    </div>}
    {waitingForEligibility && eligibilityUnavailable && <button type="button" onClick={() => setReadAttempt(attempt => attempt + 1)} className="min-h-11 rounded-lg px-2 text-xs font-semibold text-amber-100 underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">Check review status again</button>}
    <p className="relative mt-1 text-[10px] leading-4 text-white/58 sm:text-xs">Approved reviews show your display name. Ratings may count toward Encore after a qualifying clean rental.</p>
    <div className="relative mt-3 flex flex-wrap gap-2"><button type="button" disabled={!eligibility?.eligible || !rating || remainingToMinimum > 0 || !revisionReady} aria-disabled={busy} onClick={event => {
      if (busy) return;
      focusAfterAction.current = document.activeElement === event.currentTarget ? "receipt" : null;
      void send();
    }} className={`${inline ? "w-full" : "flex-1"} min-h-12 rounded-2xl border border-[#f5cb86]/80 bg-[linear-gradient(110deg,#f3c274_0%,#ffe09b_48%,#c88e49_100%)] px-4 text-base font-semibold text-[#1d140b] shadow-[inset_0_1px_0_rgba(255,255,255,.5),0_8px_28px_rgba(212,160,91,.2)] transition-[filter,opacity,box-shadow] enabled:hover:brightness-105 enabled:hover:shadow-[0_0_28px_rgba(239,185,101,.26)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:brightness-75 disabled:opacity-80 aria-disabled:brightness-75 aria-disabled:opacity-80`}>{busy ? "Saving…" : waitingForEligibility ? eligibilityUnavailable ? "Review check needed" : "Checking review status…" : unconfirmedSubmission ? "Send review again" : "Send review"}</button>{!inline && <button type="button" disabled={draftLocked} onClick={event => { focusAfterAction.current = document.activeElement === event.currentTarget ? "invitation" : null; setOpen(false); }} className="min-h-12 rounded-2xl border border-white/15 bg-white/[.035] px-4 text-xs text-white/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:opacity-55">Cancel</button>}</div>
  </div>;
}
