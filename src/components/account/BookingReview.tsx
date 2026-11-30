"use client";
import { useEffect, useId, useRef, useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import { IconStar } from "@/components/icons";
import { ReviewEye } from "@/components/ReviewEye";

export function BookingReview({ bookingId, reviewed = false, token, inline = false }: {
  bookingId: string; reviewed?: boolean; token: string; inline?: boolean;
}) {
  const eligibility = useQuery(api.reviewInvitations.eligibility, { token, bookingId: bookingId as any });
  const check = useAction(api.reviewActions.checkEligibility);
  const submit = useMutation(api.reviews.submitNative);
  const checked = useRef("");
  const reviewInputId = useId();
  const [open, setOpen] = useState(inline), [rating, setRating] = useState(0), [text, setText] = useState("");
  const [done, setDone] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null), [showProfilePhoto, setShowProfilePhoto] = useState(false);
  async function verify() {
    setBusy(true); setErr(null);
    try { await check({ token, bookingId: bookingId as any }); }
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
    if (eligibility?.reviewStatus === "rejected" && eligibility.rejectedReview) {
      setRating(eligibility.rejectedReview.rating);
      setText(eligibility.rejectedReview.text);
      setShowProfilePhoto(eligibility.rejectedReview.showProfilePhoto);
      setOpen(true);
    }
  }, [eligibility?.reviewStatus, bookingId]);
  if (reviewed || done || eligibility?.reviewed) {
    const published = eligibility?.reviewStatus === "approved";
    return <div role="status" className="mt-3 flex items-center gap-3 rounded-xl border border-emerald-300/20 bg-emerald-300/[.06] p-3 text-xs text-emerald-100"><span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-emerald-300/30 text-base">✓</span><span>{published ? "Review published — thank you!" : "Review received. It will appear after a team review."}</span></div>;
  }
  if (!eligibility?.eligible) return err && eligibility?.canCheck ? <div className="text-xs text-white/50"><p>{err}</p><button type="button" disabled={busy} onClick={verify} className="mt-2 text-accent-300">{busy ? "Checking…" : "Check if I can review"}</button></div> : null;
  if (!open) return <button type="button" onClick={() => setOpen(true)} className="text-xs font-medium text-accent-400">Leave a review</button>;
  async function send() {
    if (busy || !rating) return;
    setBusy(true); setErr(null);
    try { await submit({ token, bookingId: bookingId as any, rating, text, showProfilePhoto }); setDone(true); }
    catch (e: any) { setErr(e.message ?? "Review could not be submitted."); }
    finally { setBusy(false); }
  }
  return <div data-testid="rental-review-form" className={`mt-3 min-w-0 w-full ${inline ? "max-w-[784px]" : "max-w-md"} overflow-hidden rounded-[24px] border border-white/20 bg-[radial-gradient(ellipse_at_top,rgba(202,153,98,.16),transparent_48%),radial-gradient(ellipse_at_bottom_right,rgba(202,153,98,.12),transparent_45%),linear-gradient(145deg,#292a2d,#17181b_58%,#1b1a1a)] p-4 shadow-[inset_0_1px_rgba(255,255,255,.12),0_16px_40px_rgba(0,0,0,.25)] backdrop-blur-xl sm:p-7`}>
    <div className="mb-4 text-center"><span aria-hidden="true" className="relative mx-auto grid h-20 w-20 place-items-center rounded-full bg-[radial-gradient(circle,rgba(228,174,103,.18),transparent_68%)] shadow-[0_0_35px_rgba(225,175,111,.14)]"><span data-testid="review-orbit" className="absolute inset-0 rounded-full border border-transparent border-t-[#e9c58d]/75 border-r-[#e9c58d]/35 motion-safe:animate-[spin_12s_linear_infinite]"/><ReviewEye /></span><p className="mt-2 text-[10px] font-semibold uppercase tracking-[.16em] text-[#dfb57f]">{eligibility?.reviewStatus === "rejected" ? "A quick edit" : "Trust that is earned"}</p><p className="mt-2 text-xl font-semibold leading-tight tracking-tight text-[#faf1e6] sm:text-3xl">{eligibility?.reviewStatus === "rejected" ? "Please revise your review" : "How was your rental?"}</p><p className="mt-2 text-sm leading-5 text-white/65">Your feedback helps us improve.</p></div>
    <p className="text-center text-[10px] font-semibold uppercase tracking-[.13em] text-[#c8b6a3]">Your rating</p>
    <div className="mt-1 flex flex-wrap items-center justify-center gap-0.5" role="group" aria-label="Rental rating">
      {[1,2,3,4,5].map(n => <button key={n} type="button" onClick={() => setRating(n)} aria-label={`${n} star${n === 1 ? "" : "s"}`} aria-pressed={rating === n} className={`grid h-11 w-11 place-items-center rounded-xl transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-200 ${n <= rating ? "text-[#efc57d]" : "text-[#d9b987]/45 hover:text-[#e3af72]"}`}><IconStar filled className="h-8 w-8"/></button>)}
    </div>
    <p className="mt-1 text-center text-xs text-[#d6c6b2]" aria-live="polite">{rating ? `${rating} of 5` : "Choose 1 to 5 stars"}</p>
    <label className="mt-3 block text-[10px] font-semibold uppercase tracking-[.13em] text-[#c8b6a3]" htmlFor={reviewInputId}>Your review</label>
    <textarea id={reviewInputId} aria-label="Your rental review" maxLength={2000} value={text} onChange={e => setText(e.target.value)} rows={3} placeholder="How was the gear and service?" className="mt-2 w-full resize-none rounded-xl border border-white/10 bg-gradient-to-br from-white/[.06] to-black/25 px-4 py-3 text-base text-white shadow-[inset_0_1px_rgba(255,255,255,.05)] transition-colors placeholder:text-white/45 focus:border-[#d5a474]/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100"/>
    <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-2.5 text-xs text-white/70">
      <input type="checkbox" checked={showProfilePhoto} onChange={event => setShowProfilePhoto(event.target.checked)} className="h-4 w-4 accent-[#d5a474]" />
      <span>Show my profile photo with this review</span>
    </label>
    {err && <p role="alert" className="mt-2 text-xs text-rose-300">{err}</p>}
    <p className="mt-1 text-[11px] leading-5 text-white/60">Your name and review may appear publicly after team review. Your photo is optional. An honest review may count toward Encore after a qualifying clean rental. Every rating counts.</p>
    <div className="mt-4 flex flex-wrap gap-2"><button type="button" disabled={busy || !rating || text.trim().length < 10} onClick={send} className={`${inline ? "w-full" : "flex-1"} min-h-11 rounded-xl bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 text-xs font-semibold text-[#21170e] shadow-[inset_0_1px_rgba(255,255,255,.35)] transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:opacity-40`}>{busy ? "Saving…" : "Submit review"}</button>{!inline && <button type="button" onClick={() => setOpen(false)} className="min-h-11 rounded-xl border border-white/15 bg-white/[.035] px-4 text-xs text-white/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Cancel</button>}</div>
  </div>;
}
