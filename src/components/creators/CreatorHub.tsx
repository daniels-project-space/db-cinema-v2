"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useAccount } from "@/components/account/AccountProvider";
import { CreatorProofForm } from "./CreatorProofForm";

const POST_STATUS: Record<string, string> = {
  pending: "Checking",
  pending_admin: "Awaiting team review",
  approved: "Verified",
  rejected: "Not verified",
  taken_down: "Taken down",
};

function checkLabel(status: string | null | undefined) {
  if (!status) return "—";
  const map: Record<string, string> = {
    scheduled: "Scheduled",
    live: "Still live",
    taken_down: "Taken down",
    unknown: "Could not confirm, will retry",
    unverifiable_manual: "Screenshot only",
  };
  return map[status] ?? status;
}

function dateLabel(ms: number | null | undefined) {
  return ms ? new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Europe/London" }) : "";
}

export function CreatorHub() {
  const { token } = useAccount();
  const mine = useQuery(api.creators.myCreator, token ? { token } : "skip");
  const [copied, setCopied] = useState<"code" | "link" | null>(null);

  if (!token) {
    return (
      <div className="glass rounded-2xl p-6">
        <h2 className="font-display text-2xl font-semibold text-white/90">Sign in to open your creator hub</h2>
        <Link href="/account" className="btn-primary mt-5 inline-flex px-6 py-2.5">Sign in</Link>
      </div>
    );
  }
  if (mine === undefined) return <p className="text-sm text-white/50">Loading your creator hub…</p>;

  const profile = mine?.profile;
  if (!profile) {
    const status = mine?.application?.status;
    return (
      <div className="glass rounded-2xl p-6">
        <h2 className="font-display text-2xl font-semibold text-white/90">
          {status === "pending" ? "Your application is under review" : "You're not a creator yet"}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-white/55">
          {status === "pending"
            ? "We'll email you as soon as our team has reviewed your application."
            : "Apply to the Creators Program to get your badge, monthly progress and affiliate link."}
        </p>
        {status !== "pending" && <Link href="/creators#apply" className="btn-primary mt-5 inline-flex px-6 py-2.5">Apply to the Creators Program</Link>}
      </div>
    );
  }

  const required = mine?.postsRequired ?? 5;
  const count = Math.min(mine?.verifiedCountThisMonth ?? 0, required);
  const posts = mine?.posts ?? [];
  const affiliate = mine?.affiliate;
  const slots = Array.from({ length: required }, (_, i) => posts[i] ?? null);

  async function copy(kind: "code" | "link", value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(kind);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      setCopied(null);
    }
  }

  return (
    <div className="space-y-6">
      <section className="spot gradient-border rounded-2xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="hud-label !text-accent-400/80">@{profile.instagramHandle}</span>
            <h2 className="mt-2 font-display text-2xl font-semibold text-white/90">
              <span className="rounded-full border border-accent-400/40 bg-accent-500/10 px-3 py-1 text-base text-accent-300">{mine?.badge}</span>
            </h2>
          </div>
          <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-white/70">{mine?.statusPill}</span>
        </div>
        {profile.status === "suspended" && (
          <p className="mt-3 text-sm text-red-200">Your Creators Program access is suspended.</p>
        )}
        <div className="mt-6">
          <div className="flex items-center justify-between text-sm">
            <span className="text-white/60">Verified posts this month ({mine?.currentMonth})</span>
            <span className="font-medium text-white/90">{count} / {required}</span>
          </div>
          <div
            className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-white/10"
            role="progressbar"
            aria-label="Verified posts this month"
            aria-valuemin={0}
            aria-valuemax={required}
            aria-valuenow={count}
          >
            <div className="h-full rounded-full bg-accent-500 transition-[width]" style={{ width: `${(count / required) * 100}%` }} />
          </div>
        </div>
      </section>

      {affiliate && (
        <section className="glass rounded-2xl p-6">
          <h2 className="font-display text-lg font-semibold text-white/85">Your affiliate link · 10% off</h2>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <code className="rounded-lg bg-white/[0.05] px-3 py-2 font-mono text-sm uppercase text-white/85">{affiliate.code}</code>
            <button type="button" onClick={() => copy("code", affiliate.code.toUpperCase())} className="rounded-full bg-white/10 px-3 py-1.5 text-xs text-white/75 hover:text-white">
              {copied === "code" ? "Copied" : "Copy code"}
            </button>
            <button type="button" onClick={() => copy("link", affiliate.link)} className="rounded-full bg-white/10 px-3 py-1.5 text-xs text-white/75 hover:text-white">
              {copied === "link" ? "Copied" : "Copy link"}
            </button>
          </div>
          <p className="mt-2 break-all text-xs text-white/45">{affiliate.link}</p>
          <p className="mt-3 text-sm text-white/60">
            Used {affiliate.usedCount} / {affiliate.maxUses} · {affiliate.remaining} remaining
            {!affiliate.active && " · Ended"}
          </p>
        </section>
      )}

      <section className="glass rounded-2xl p-6">
        <h2 className="font-display text-lg font-semibold text-white/85">Monthly proof</h2>
        <p className="mt-1 text-sm text-white/50">Submit each post, reel or video that features DB Cinema Rentals and tags @dbcinemarentals. Keep posts live — we re-check them after 24h and 72h.</p>
        <ol className="mt-4 grid gap-2 sm:grid-cols-5">
          {slots.map((post, i) => (
            <li key={post?._id ?? `slot-${i}`} className={`rounded-xl border p-3 text-xs ${post?.status === "approved" ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-200" : "border-white/10 bg-white/[0.03] text-white/50"}`}>
              <span className="block font-medium">Post {i + 1}</span>
              <span className="mt-1 block">{post ? POST_STATUS[post.status] ?? post.status : "Empty"}</span>
            </li>
          ))}
        </ol>
        {posts.length > required && <p className="mt-2 text-xs text-white/40">{posts.length - required} extra submission{posts.length - required === 1 ? "" : "s"} this month.</p>}

        {posts.length > 0 && (
          <ul className="mt-5 space-y-2">
            {posts.map((post) => (
              <li key={post._id} className="rounded-xl border border-white/10 bg-white/[0.02] p-4 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {post.url ? (
                    <a href={post.url} target="_blank" rel="noopener noreferrer" className="break-all text-accent-300 underline-offset-2 hover:underline">{post.url}</a>
                  ) : (
                    <span className="text-white/70">Screenshot proof</span>
                  )}
                  <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] text-white/70">{POST_STATUS[post.status] ?? post.status}</span>
                </div>
                <p className="mt-1 text-xs text-white/40">Submitted {dateLabel(post.submittedAt)}{post.platform ? ` · ${post.platform}` : ""}</p>
                {post.reason && post.status !== "approved" && <p className="mt-2 text-xs text-white/60">{post.reason}</p>}
                {post.status === "approved" || post.status === "taken_down" ? (
                  <p className="mt-2 text-xs text-white/45">24h check: {checkLabel(post.check24hStatus)} · 72h check: {checkLabel(post.check72hStatus)}</p>
                ) : null}
                {post.screenshotUrl && (
                  <a href={post.screenshotUrl} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-xs text-accent-300 underline-offset-2 hover:underline">View screenshot</a>
                )}
              </li>
            ))}
          </ul>
        )}

        {profile.status === "approved" && token && <CreatorProofForm token={token} />}
      </section>
    </div>
  );
}
