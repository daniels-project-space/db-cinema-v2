"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";

function when(ms: number | null | undefined) {
  return ms ? new Date(ms).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" }) : "—";
}

const btn = "rounded-full px-3 py-1 text-xs disabled:opacity-40";

export function CreatorsAdmin({ token }: { token: string }) {
  const applications = useQuery(api.creators.adminList, { token });
  const posts = useQuery(api.creators.adminListPosts, { token });
  const review = useMutation(api.creators.adminReview);
  const setStudent = useMutation(api.creators.adminSetStudent);
  const flagTakenDown = useMutation(api.creators.adminFlagTakenDown);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(key: string, action: () => Promise<unknown>) {
    setBusy(key);
    setError(null);
    try {
      await action();
    } catch (e: any) {
      setError(e?.data?.message ?? e?.message ?? "Action failed");
    } finally {
      setBusy(null);
    }
  }

  if (!applications) return <p className="text-sm text-white/50">Loading creators…</p>;
  const items: any[] = (applications as any).items ?? [];
  const postItems: any[] = (posts as any)?.items ?? [];

  return (
    <div className="space-y-8">
      {error && <p role="alert" className="rounded-xl border border-red-400/30 bg-red-500/10 p-3 text-sm text-red-200">{error}</p>}
      <section>
        <h2 className="font-display text-lg font-semibold text-white/80">Creator applications ({items.length})</h2>
        {items.length === 0 && <p className="mt-2 text-sm text-white/45">No applications yet.</p>}
        <div className="mt-3 space-y-3">
          {items.map((app) => {
            const verdict = app.studentVerdict;
            const note = notes[app._id] ?? "";
            return (
              <article key={app._id} className="rounded-2xl glass p-4 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <a href={app.instagramUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-accent-300 underline-offset-2 hover:underline">@{app.instagramHandle}</a>
                    <span className="ml-2 text-white/50">{app.name ?? ""} {app.email ? "· " + app.email : ""}</span>
                    <p className="mt-1 text-xs text-white/40">Applied {when(app.createdAt)}{app.profile?.affiliateCode ? " · code " + app.profile.affiliateCode.toUpperCase() : ""}</p>
                  </div>
                  <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] text-white/70">{app.status}</span>
                </div>
                <p className="mt-3 whitespace-pre-wrap text-white/65">{app.pitch}</p>
                {(app.tiktokUrl || app.youtubeUrl || app.portfolioLinks?.length > 0) && (
                  <p className="mt-2 flex flex-wrap gap-3 text-xs">
                    {[app.tiktokUrl, app.youtubeUrl, ...(app.portfolioLinks ?? [])].filter(Boolean).map((link: string) => (
                      <a key={link} href={link} target="_blank" rel="noopener noreferrer" className="break-all text-accent-300 underline-offset-2 hover:underline">{link}</a>
                    ))}
                  </p>
                )}
                {app.studentTrack && (
                  <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.02] p-3 text-xs">
                    <p className="text-white/70">
                      Student track · AI verdict: <span className="text-white/90">{verdict?.status ?? "not checked"}</span>
                      {verdict?.reason ? " — " + verdict.reason : ""}
                      {verdict?.institution ? " · " + verdict.institution : ""}
                      {verdict?.expiryDate ? " · expires " + verdict.expiryDate : ""}
                    </p>
                    {app.studentIdUrl ? (
                      <a href={app.studentIdUrl} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-accent-300 underline-offset-2 hover:underline">Open Student ID</a>
                    ) : (
                      <p className="mt-1 text-white/40">No Student ID uploaded.</p>
                    )}
                    <div className="mt-2 flex gap-2">
                      <button disabled={busy !== null} onClick={() => run("sv-" + app._id, () => setStudent({ token, applicationId: app._id, verified: true }))} className={btn + " bg-emerald-500/20 text-emerald-300"}>Verify student</button>
                      <button disabled={busy !== null} onClick={() => run("sr-" + app._id, () => setStudent({ token, applicationId: app._id, verified: false }))} className={btn + " bg-white/10 text-white/60"}>Reject student ID</button>
                      {app.profile && <span className="self-center text-white/45">{app.profile.studentVerified ? "Student Creator 30%" : "Creator 20%"}</span>}
                    </div>
                  </div>
                )}
                {app.adminNotes && <p className="mt-2 text-xs text-white/45">Notes: {app.adminNotes}</p>}
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <input
                    value={note}
                    onChange={(e) => setNotes((n) => ({ ...n, [app._id]: e.target.value }))}
                    placeholder="Notes (optional)"
                    aria-label={"Notes for @" + app.instagramHandle}
                    className="min-w-[12rem] flex-1 rounded-lg bg-white/[0.04] px-3 py-1.5 text-xs text-white/80 outline-none"
                  />
                  {app.status !== "approved" && (
                    <button disabled={busy !== null} onClick={() => run("a-" + app._id, () => review({ token, id: app._id, action: "approve", ...(note.trim() ? { notes: note.trim() } : {}) }))} className={btn + " bg-emerald-500/20 text-emerald-300"}>Approve</button>
                  )}
                  {app.status !== "rejected" && (
                    <button disabled={busy !== null} onClick={() => run("r-" + app._id, () => review({ token, id: app._id, action: "reject", ...(note.trim() ? { notes: note.trim() } : {}) }))} className={btn + " bg-white/10 text-white/60"}>Reject</button>
                  )}
                  {app.status === "approved" && (
                    <button disabled={busy !== null} onClick={() => run("s-" + app._id, () => review({ token, id: app._id, action: "suspend", ...(note.trim() ? { notes: note.trim() } : {}) }))} className={btn + " bg-red-500/15 text-red-200"}>Suspend</button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section>
        <h2 className="font-display text-lg font-semibold text-white/80">Monthly posts ({postItems.length})</h2>
        <div className="mt-3 space-y-2">
          {postItems.map((post) => (
            <article key={post._id} className="rounded-xl glass p-4 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  {post.url ? (
                    <a href={post.url} target="_blank" rel="noopener noreferrer" className="break-all text-accent-300 underline-offset-2 hover:underline">{post.url}</a>
                  ) : (
                    <span className="text-white/70">Screenshot proof</span>
                  )}
                  <p className="mt-1 text-xs text-white/40">{post.email ?? ""} · {post.month} · {post.method} · submitted {when(post.submittedAt)}</p>
                </div>
                <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] text-white/70">{post.status}</span>
              </div>
              {post.reason && <p className="mt-2 text-xs text-white/55">{post.reason}</p>}
              {post.screenshotUrl && <a href={post.screenshotUrl} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-xs text-accent-300 underline-offset-2 hover:underline">View screenshot</a>}
              <p className="mt-2 text-xs text-white/45">24h: {post.check24hStatus ?? "—"} · 72h: {post.check72hStatus ?? "—"}{post.takenDownAt ? " · taken down " + when(post.takenDownAt) + " (" + (post.takenDownSource ?? "") + ")" : ""}</p>
              {post.checkLog?.length > 0 && (
                <ul className="mt-2 space-y-0.5 text-xs text-white/40">
                  {post.checkLog.map((log: any, i: number) => (
                    <li key={post._id + "-" + i}>{when(log.at)} · {log.stage} · {log.status}{log.detail ? " · " + log.detail : ""}</li>
                  ))}
                </ul>
              )}
              {post.status === "approved" && (
                <button disabled={busy !== null} onClick={() => run("t-" + post._id, () => flagTakenDown({ token, postId: post._id }))} className={btn + " mt-3 bg-red-500/15 text-red-200"}>Flag taken down</button>
              )}
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
