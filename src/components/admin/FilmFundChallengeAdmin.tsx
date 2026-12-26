"use client";
import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";

const STATUSES = ["submitted", "under_review", "shortlisted", "approved_online", "rejected", "info_requested"];
const TICKETS = ["standard", "student", "subscription_included"];

function ticketLabel(t: string) {
  if (t === "student") return "£8 Student";
  if (t === "subscription_included") return "Sub Included";
  return "Standard";
}

export function FilmFundChallengeAdmin({ token }: { token: string }) {
  const [status, setStatus] = useState("");
  const [ticketType, setTicketType] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [message, setMessage] = useState("");
  const tiles = useQuery(api.filmFundChallenge.adminApplications, { token, ...(status ? { status } : {}), ...(ticketType ? { ticketType } : {}) });
  const detail = useQuery(api.filmFundChallenge.adminApplication, selected ? { token, applicationId: selected as any } : "skip");
  const review = useMutation(api.filmFundChallenge.reviewApplication);
  const setPublished = useMutation(api.filmFundChallenge.setPublished);

  async function act(reviewStatus: string) {
    if (!selected) return;
    setMessage("");
    try { await review({ token, applicationId: selected as any, reviewStatus, note: note || undefined }); setMessage("Review saved and applicant emailed."); }
    catch (e: any) { setMessage(e.message); }
  }

  return (
    <div className="admin-tool-panel">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg text-white">Film Fund Challenge</h2>
          <p className="text-xs text-white/50">Review submitted challenge packages, then publish approved entries online.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <select aria-label="Filter by status" className="rounded-lg border border-white/15 bg-black/30 px-2 py-1 text-xs text-white" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {STATUSES.map((s) => <option key={s} value={s}>{s.replaceAll("_", " ")}</option>)}
          </select>
          <select aria-label="Filter by ticket type" className="rounded-lg border border-white/15 bg-black/30 px-2 py-1 text-xs text-white" value={ticketType} onChange={(e) => setTicketType(e.target.value)}>
            <option value="">All tickets</option>
            {TICKETS.map((s) => <option key={s} value={s}>{ticketLabel(s)}</option>)}
          </select>
        </div>
      </div>
      {tiles === null && <p className="mt-4 text-sm text-white/50">Admin access required.</p>}
      {tiles && tiles.length === 0 && <p className="mt-4 text-sm text-white/50">No submitted challenge applications.</p>}
      <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {tiles?.map((t: any) => (
          <button key={t.id} type="button" onClick={() => { setSelected(t.id); setNote(""); }} className="rounded-2xl border border-white/10 bg-white/[.03] p-3 text-left hover:border-accent-300/40">
            <div className="flex gap-3">
              {t.profileImageUrl ? <img src={t.profileImageUrl} alt="" className="h-14 w-14 rounded-xl object-cover" /> : <div className="h-14 w-14 rounded-xl bg-white/5" />}
              <div className="min-w-0">
                <p className="truncate text-sm text-white">{t.fullName}</p>
                <p className="truncate text-xs text-white/60">{t.projectTitle}</p>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-1 text-[10px] text-white/70">
              <span className="rounded-full bg-white/5 px-2 py-0.5">{ticketLabel(t.ticketType)}</span>
              <span className="rounded-full bg-white/5 px-2 py-0.5">{t.ticketStatus}</span>
              <span className="rounded-full bg-white/5 px-2 py-0.5">{t.eligibilityBasis === "subscriber" ? "Subscriber" : t.eligibilityBasis === "past_renter" ? "Past Renter" : "Eligibility —"}</span>
              <span className="rounded-full bg-white/5 px-2 py-0.5">ID {t.studentIdVerdict ?? "n/a"} · Didit {t.diditNameMatchStatus ?? "n/a"}</span>
              <span className="rounded-full bg-white/5 px-2 py-0.5">IG {t.instagramVerdict ?? "n/a"}</span>
              <span className="rounded-full bg-white/5 px-2 py-0.5">{String(t.reviewStatus).replaceAll("_", " ")}</span>
              {t.publishedOnline && <span className="rounded-full bg-emerald-400/15 px-2 py-0.5 text-emerald-100">Published</span>}
            </div>
          </button>
        ))}
      </div>

      {selected && detail && (
        <div className="mt-5 rounded-2xl border border-white/15 bg-black/30 p-4">
          <div className="flex items-start justify-between gap-3">
            <h3 className="text-base text-white">Full package · {detail.projectTitle}</h3>
            <button type="button" className="text-xs text-white/60" onClick={() => setSelected(null)}>Close</button>
          </div>
          <div className="mt-3 flex gap-3">
            {detail.profileImageUrl && <img src={detail.profileImageUrl} alt="Profile" className="h-20 w-20 rounded-xl object-cover" />}
            <div className="text-sm text-white/75">
              <p>{detail.fullName} · {detail.email}</p>
              <p>@{detail.instagramHandle}</p>
              <p>{ticketLabel(detail.ticketType)} · {detail.ticketStatus}</p>
            </div>
          </div>
          <dl className="mt-3 grid gap-2 text-xs text-white/70 sm:grid-cols-2">
            <div><dt className="text-white/40">Logline</dt><dd>{detail.logline}</dd></div>
            <div><dt className="text-white/40">Synopsis</dt><dd>{detail.synopsis}</dd></div>
            <div><dt className="text-white/40">Roles and credits</dt><dd>{detail.roleCredits}</dd></div>
            <div><dt className="text-white/40">Portfolio</dt><dd><a className="underline" href={detail.portfolioUrl} target="_blank" rel="noreferrer">{detail.portfolioUrl}</a></dd></div>
            <div><dt className="text-white/40">Criteria</dt><dd>{(detail.criteria ?? []).join(", ")}</dd></div>
            <div><dt className="text-white/40">Stripe ticket</dt><dd>{detail.ticketSessionId ?? "—"} / {detail.ticketPaymentIntentId ?? "—"}</dd></div>
            <div><dt className="text-white/40">Student ID</dt><dd>{detail.studentIdCheck?.verdict ?? "n/a"} · name match {String(detail.studentIdCheck?.nameMatchesAccount ?? "n/a")} · Didit {detail.diditNameMatchStatus ?? "n/a"}</dd></div>
            <div><dt className="text-white/40">Instagram</dt><dd>{detail.instagramProofUrl ?? "screenshot"} · {detail.instagramCheck?.verdict ?? "n/a"} · {detail.instagramCheck?.details ?? ""}</dd></div>
          </dl>
          {detail.studentIdImageUrl && <img src={detail.studentIdImageUrl} alt="Student ID" className="mt-3 max-h-48 rounded-xl" />}
          {detail.instagramProofImageUrl && <img src={detail.instagramProofImageUrl} alt="Instagram proof" className="mt-3 max-h-48 rounded-xl" />}
          <label className="mt-3 block text-xs text-white/50">Review note<textarea className="mt-1 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white" value={note} onChange={(e) => setNote(e.target.value)} placeholder={detail.reviewNote ?? ""} /></label>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="rounded-full border border-white/15 px-3 py-1 text-xs text-white" onClick={() => void act("under_review")}>Mark under review</button>
            <button type="button" className="rounded-full border border-white/15 px-3 py-1 text-xs text-white" onClick={() => void act("shortlisted")}>Shortlist</button>
            <button type="button" className="rounded-full border border-white/15 px-3 py-1 text-xs text-white" onClick={() => void act("approved_online")}>Approve online</button>
            <button type="button" className="rounded-full border border-white/15 px-3 py-1 text-xs text-white" onClick={() => void act("info_requested")}>Request info</button>
            <button type="button" className="rounded-full border border-white/15 px-3 py-1 text-xs text-white" onClick={() => void act("rejected")}>Reject</button>
            <button type="button" className="rounded-full border border-accent-300/40 px-3 py-1 text-xs text-accent-100" onClick={async () => {
              try { await setPublished({ token, applicationId: selected as any, published: !detail.publishedOnline }); setMessage(detail.publishedOnline ? "Unpublished." : "Published online."); }
              catch (e: any) { setMessage(e.message); }
            }}>{detail.publishedOnline ? "Unpublish" : "Publish Online"}</button>
          </div>
          <p role="status" className="mt-2 text-xs text-accent-200">{message}</p>
        </div>
      )}
    </div>
  );
}
