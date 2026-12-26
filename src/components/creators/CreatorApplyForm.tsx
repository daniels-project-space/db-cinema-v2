"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import type { Id } from "@cvx/_generated/dataModel";
import { useAccount } from "@/components/account/AccountProvider";
import { renterFacingError } from "@/lib/renterFacingError";
import { CREATOR_TERMS_VERSION } from "../../../shared/creatorProgram";
import { CREATOR_UPLOAD_ACCEPT, creatorFileProblem, uploadCreatorFile } from "./uploadCreatorFile";

const field = "input w-full";
const labelCls = "mb-1 block text-xs font-medium uppercase tracking-wide text-white/40";

const STATUS_COPY: Record<string, string> = {
  pending: "Your application is under review. We'll email you with the decision.",
  approved: "You're an approved creator.",
  rejected: "Your previous application wasn't approved. You can apply again below.",
  suspended: "Your Creators Program access is suspended. Contact us if you think this is a mistake.",
};

export function CreatorApplyForm() {
  const { token } = useAccount();
  const mine = useQuery(api.creators.myCreator, token ? { token } : "skip");
  const apply = useMutation(api.creators.apply);
  const generateUploadUrl = useMutation(api.creators.generateUploadUrl);

  const [instagram, setInstagram] = useState("");
  const [pitch, setPitch] = useState("");
  const [tiktokUrl, setTiktokUrl] = useState("");
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [portfolio, setPortfolio] = useState("");
  const [student, setStudent] = useState(false);
  const [studentFile, setStudentFile] = useState<File | null>(null);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  if (!token) {
    return (
      <div className="glass rounded-2xl p-6">
        <h2 className="font-display text-2xl font-semibold text-white/90">Sign in to apply</h2>
        <p className="mt-2 text-sm leading-relaxed text-white/55">
          Creator applications are linked to your DB Cinema Rentals account, so your discount can apply automatically at checkout.
        </p>
        <Link href="/account" className="btn-primary mt-5 inline-flex px-6 py-2.5">Sign in or create an account</Link>
      </div>
    );
  }

  const status = mine?.application?.status as string | undefined;
  if (sent || (status && status !== "rejected")) {
    return (
      <div className="glass rounded-2xl p-6" role="status">
        <span className="hud-label !text-accent-400/80">Application status</span>
        <h2 className="mt-2 font-display text-2xl font-semibold text-white/90">
          {sent && !status ? "Application received" : status === "approved" ? "Approved" : status === "suspended" ? "Suspended" : "Under review"}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-white/55">
          {sent && (!status || status === "rejected") ? STATUS_COPY.pending : STATUS_COPY[status ?? "pending"]}
        </p>
        {mine?.application?.adminNotes && status !== "pending" && (
          <p className="mt-3 text-sm text-white/45">Note from our team: {mine.application.adminNotes}</p>
        )}
        {status === "approved" && (
          <Link href="/creators/hub" className="btn-primary mt-5 inline-flex px-6 py-2.5">Open your creator hub</Link>
        )}
      </div>
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!token || busy) return;
    setError(null);
    if (pitch.trim().length < 20) return setError("Tell us a little more about the content you make (20+ characters).");
    if (!agree) return setError("Please accept the Creator Program Terms to apply.");
    if (student && studentFile) {
      const problem = creatorFileProblem(studentFile, CREATOR_UPLOAD_ACCEPT);
      if (problem) return setError(problem);
    }
    setBusy(true);
    try {
      let studentIdStorageId: Id<"_storage"> | undefined;
      if (student && studentFile) {
        const uploadUrl = await generateUploadUrl({ token });
        studentIdStorageId = await uploadCreatorFile(uploadUrl, studentFile);
      }
      const portfolioLinks = portfolio.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
      await apply({
        token,
        instagram: instagram.trim(),
        pitch: pitch.trim(),
        ...(tiktokUrl.trim() ? { tiktokUrl: tiktokUrl.trim() } : {}),
        ...(youtubeUrl.trim() ? { youtubeUrl: youtubeUrl.trim() } : {}),
        ...(portfolioLinks.length ? { portfolioLinks } : {}),
        studentTrack: student,
        ...(studentIdStorageId ? { studentIdStorageId } : {}),
        termsAccepted: true,
        termsVersion: CREATOR_TERMS_VERSION,
      });
      setSent(true);
    } catch (e) {
      setError(renterFacingError(e, "We couldn't send your application. Please try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="glass space-y-4 rounded-2xl p-6" noValidate>
      <div>
        <span className="hud-label !text-accent-400/80">Application</span>
        <h2 className="mt-2 font-display text-2xl font-semibold text-white/90">Apply to the Creators Program</h2>
      </div>
      {status === "rejected" && <p className="text-sm text-white/55">{STATUS_COPY.rejected}</p>}
      <div>
        <label htmlFor="creator-instagram" className={labelCls}>Instagram handle</label>
        <input id="creator-instagram" className={field} value={instagram} onChange={(e) => setInstagram(e.target.value)} placeholder="@yourhandle" required autoComplete="off" />
      </div>
      <div>
        <label htmlFor="creator-pitch" className={labelCls}>What content do you make?</label>
        <textarea id="creator-pitch" className={field} rows={4} value={pitch} onChange={(e) => setPitch(e.target.value)} placeholder="Tell us about your films, reels or channel (20+ characters)." required />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="creator-tiktok" className={labelCls}>TikTok URL (optional)</label>
          <input id="creator-tiktok" className={field} type="url" value={tiktokUrl} onChange={(e) => setTiktokUrl(e.target.value)} placeholder="https://www.tiktok.com/@you" />
        </div>
        <div>
          <label htmlFor="creator-youtube" className={labelCls}>YouTube URL (optional)</label>
          <input id="creator-youtube" className={field} type="url" value={youtubeUrl} onChange={(e) => setYoutubeUrl(e.target.value)} placeholder="https://www.youtube.com/@you" />
        </div>
      </div>
      <div>
        <label htmlFor="creator-portfolio" className={labelCls}>Portfolio links (optional)</label>
        <textarea id="creator-portfolio" className={field} rows={2} value={portfolio} onChange={(e) => setPortfolio(e.target.value)} placeholder="One link per line" />
      </div>
      <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-4">
        <input type="checkbox" checked={student} onChange={(e) => setStudent(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-accent-500" />
        <span className="text-sm leading-relaxed text-white/60">I&apos;m a student — verify my Student ID for 30% off instead of 20%.</span>
      </label>
      {student && (
        <div>
          <label htmlFor="creator-student-id" className={labelCls}>Student ID (optional, image or PDF)</label>
          <input id="creator-student-id" type="file" accept={CREATOR_UPLOAD_ACCEPT} onChange={(e) => setStudentFile(e.target.files?.[0] ?? null)} className="block w-full text-sm text-white/60 file:mr-3 file:rounded-full file:border-0 file:bg-white/10 file:px-4 file:py-2 file:text-sm file:text-white/80" />
          <p className="mt-1 text-xs text-white/40">Checked automatically. If it can&apos;t be confirmed, our team reviews it by hand.</p>
        </div>
      )}
      <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-4">
        <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-accent-500" />
        <span className="text-sm leading-relaxed text-white/60">
          I&apos;ve read and agree to the{" "}
          <Link href="/creators/terms" target="_blank" className="text-accent-300 underline-offset-2 hover:underline">Creator Program Terms</Link>.
        </span>
      </label>
      {error && <p role="alert" className="rounded-xl border border-red-400/30 bg-red-500/10 p-3 text-sm text-red-200">{error}</p>}
      <button type="submit" disabled={busy || !instagram.trim()} className="btn-primary w-full py-3.5 disabled:opacity-50">
        {busy ? "Sending…" : "Apply to the Creators Program"}
      </button>
    </form>
  );
}
