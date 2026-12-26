"use client";

import { useState, type FormEvent } from "react";
import { useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import type { Id } from "@cvx/_generated/dataModel";
import { renterFacingError } from "@/lib/renterFacingError";
import { CREATOR_SCREENSHOT_ACCEPT, creatorFileProblem, uploadCreatorFile } from "./uploadCreatorFile";

type Method = "url" | "screenshot" | "combined";

const METHODS: { key: Method; label: string }[] = [
  { key: "url", label: "Post link" },
  { key: "screenshot", label: "Screenshot" },
  { key: "combined", label: "Link + screenshot" },
];

const field = "input w-full";
const labelCls = "mb-1 block text-xs font-medium uppercase tracking-wide text-white/40";

export function CreatorProofForm({ token, onSubmitted }: { token: string; onSubmitted?: () => void }) {
  const submitProof = useMutation(api.creators.submitProof);
  const generateUploadUrl = useMutation(api.creators.generateUploadUrl);
  const [method, setMethod] = useState<Method>("url");
  const [url, setUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [caption, setCaption] = useState("");
  const [platform, setPlatform] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const needsUrl = method === "url" || method === "combined";
  const needsShot = method === "screenshot" || method === "combined";

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError(null);
    setDone(false);
    if (needsUrl && !url.trim()) return setError("Add the link to your post.");
    if (needsShot && !file) return setError("Upload a screenshot of your post.");
    if (needsShot && file) {
      const problem = creatorFileProblem(file, CREATOR_SCREENSHOT_ACCEPT);
      if (problem) return setError(problem.replace(" or PDF", ""));
    }
    setBusy(true);
    try {
      let screenshotStorageId: Id<"_storage"> | undefined;
      if (needsShot && file) {
        const uploadUrl = await generateUploadUrl({ token });
        screenshotStorageId = await uploadCreatorFile(uploadUrl, file);
      }
      await submitProof({
        token,
        method,
        ...(needsUrl ? { url: url.trim() } : {}),
        ...(screenshotStorageId ? { screenshotStorageId } : {}),
        ...(caption.trim() ? { caption: caption.trim() } : {}),
        ...(platform ? { platform } : {}),
      });
      setUrl("");
      setFile(null);
      setCaption("");
      setDone(true);
      onSubmitted?.();
    } catch (e) {
      setError(renterFacingError(e, "We couldn't submit this post. Please try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="glass mt-4 space-y-4 rounded-2xl p-5" noValidate>
      <div className="admin-section-tabs flex flex-wrap gap-2" role="group" aria-label="Proof method">
        {METHODS.map((m) => (
          <button
            key={m.key}
            type="button"
            aria-pressed={method === m.key}
            onClick={() => setMethod(m.key)}
            className={`rounded-full px-3.5 py-1.5 text-xs transition-colors ${method === m.key ? "bg-accent-500/20 text-accent-300" : "bg-white/[0.05] text-white/55 hover:text-white"}`}
          >
            {m.label}
          </button>
        ))}
      </div>
      {needsUrl && (
        <div>
          <label htmlFor="proof-url" className={labelCls}>Post link</label>
          <input id="proof-url" className={field} type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.instagram.com/p/…" />
        </div>
      )}
      {needsShot && (
        <div>
          <label htmlFor="proof-shot" className={labelCls}>Screenshot</label>
          <input id="proof-shot" type="file" accept={CREATOR_SCREENSHOT_ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block w-full text-sm text-white/60 file:mr-3 file:rounded-full file:border-0 file:bg-white/10 file:px-4 file:py-2 file:text-sm file:text-white/80" />
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="proof-platform" className={labelCls}>Platform (optional)</label>
          <select id="proof-platform" className={`${field} [color-scheme:dark]`} value={platform} onChange={(e) => setPlatform(e.target.value)}>
            <option value="">Choose…</option>
            <option value="instagram">Instagram</option>
            <option value="tiktok">TikTok</option>
            <option value="youtube">YouTube</option>
          </select>
        </div>
        <div>
          <label htmlFor="proof-caption" className={labelCls}>Caption (optional)</label>
          <input id="proof-caption" className={field} value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="Paste your caption, including tags" />
        </div>
      </div>
      {error && <p role="alert" className="rounded-xl border border-red-400/30 bg-red-500/10 p-3 text-sm text-red-200">{error}</p>}
      {done && <p role="status" className="text-sm text-emerald-300">Post submitted. We&apos;ll check it and update its status here.</p>}
      <button type="submit" disabled={busy} className="btn-primary px-6 py-2.5 disabled:opacity-50">{busy ? "Submitting…" : "Submit post proof"}</button>
    </form>
  );
}
