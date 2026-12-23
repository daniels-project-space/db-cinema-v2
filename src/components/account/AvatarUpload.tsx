"use client";

import { convertProfilePhoto, profilePhotoConversionError, profilePhotoFileHint, profilePhotoPreparation } from "@/lib/profilePhoto";
import { useLayoutEffect, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useAccount } from "@/components/account/AccountProvider";
import { useRecoverablePhoto } from "@/components/account/useRecoverablePhoto";
import { convexHttpSiteUrl } from "@/lib/convexHttpSite";
import { withActionDeadline } from "@/lib/withActionDeadline";

function initials(name?: string | null, email?: string) {
  const n = (name ?? "").trim();
  if (n) {
    const p = n.split(/\s+/);
    return ((p[0]?.[0] ?? "") + (p[1]?.[0] ?? "")).toUpperCase() || n[0]!.toUpperCase();
  }
  return (email?.[0] ?? "?").toUpperCase();
}

function ProfilePhoto({ url, name, email }: { url?: string | null; name?: string | null; email?: string }) {
  const { imageRef, loaded, failed, onLoad, onError } = useRecoverablePhoto(url);
  return (
    <span className="relative flex h-full w-full items-center justify-center bg-accent-500/20 font-display text-lg font-bold text-accent-200">
      {!loaded && initials(name, email)}
      {url && !failed && <img ref={imageRef} src={url} alt="Profile" decoding="async" referrerPolicy="no-referrer" onLoad={onLoad} onError={onError} className="absolute inset-0 h-full w-full object-cover" style={{ opacity: loaded ? 1 : 0 }} />}
    </span>
  );
}

type ProfileAccount = NonNullable<ReturnType<typeof useAccount>["me"]>;

export function AvatarUpload({ description }: { description?: ReactNode } = {}) {
  const { me, token } = useAccount();
  if (!me || !token) return null;
  return <AvatarControls key={JSON.stringify([token, me._id])} me={me} token={token} description={description} />;
}

function AvatarControls({ me, token, description }: { me: ProfileAccount; token: string; description?: ReactNode }) {
  const setAvatar = useMutation(api.accounts.setAvatar);
  const inputRef = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const url = me.avatarUrl;

  useLayoutEffect(() => () => request.current?.abort(), []);

  function startOperation() {
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    return controller;
  }

  function finishOperation(controller: AbortController) {
    request.current = null;
    if (!controller.signal.aborted) setBusy(false);
  }

  async function onPick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || request.current) return;
    setErr(null);
    setNotice(null);
    const preparation = profilePhotoPreparation(file);
    if (!preparation) {
      setErr(profilePhotoFileHint);
      e.target.value = "";
      return;
    }

    const controller = startOperation();
    try {
      let upload = file;
      if (preparation === "convert") {
        try { upload = await convertProfilePhoto(file); }
        catch { throw new Error(profilePhotoConversionError); }
      }
      if (controller.signal.aborted) return;
      const origin = convexHttpSiteUrl();
      if (!origin) throw new Error("Photo upload is unavailable.");
      const uploadController = new AbortController();
      const cancelUpload = () => uploadController.abort();
      controller.signal.addEventListener("abort", cancelUpload, { once: true });
      let res: Response;
      try {
        res = await withActionDeadline(fetch(`${origin}/renter-avatar`, {
          method: "POST",
          headers: { "Content-Type": upload.type, Authorization: `Bearer ${token}` },
          body: upload,
          signal: uploadController.signal,
        }), "Photo upload timed out. Check your profile before trying again.");
      } finally {
        controller.signal.removeEventListener("abort", cancelUpload);
        uploadController.abort();
      }
      if (!res.ok) throw new Error("Upload failed");
      if (!controller.signal.aborted) setNotice("Photo saved to your account.");
    } catch (error) {
      if (!controller.signal.aborted) setErr(error instanceof Error ? error.message : "Upload failed");
    } finally {
      if (inputRef.current) inputRef.current.value = "";
      finishOperation(controller);
    }
  }

  async function remove() {
    if (request.current) return;
    setErr(null);
    setNotice(null);
    const controller = startOperation();
    try {
      await setAvatar({ token });
      if (!controller.signal.aborted) setNotice("Photo removed from your account.");
    } catch {
      if (!controller.signal.aborted) setErr("Could not remove your photo. Please try again.");
    } finally {
      finishOperation(controller);
    }
  }

  return (
    <div className="flex items-center gap-4">
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={busy}
        className={`group relative shrink-0 overflow-hidden rounded-full ring-2 ring-white/10 ${description ? "h-11 w-11" : "h-16 w-16"}`}
        aria-label="Change profile photo"
      >
        <ProfilePhoto key={url ?? ""} url={url} name={me.name} email={me.email} />
        <span data-testid="profile-photo-hover-cue" aria-hidden="true" className="pointer-events-none absolute bottom-0.5 right-0.5 grid h-5 w-5 place-items-center rounded-full border border-white/40 bg-black/80 text-white shadow-[0_2px_8px_#000a] transition-transform duration-200 group-hover:scale-110 group-focus-visible:scale-110">
          <svg viewBox="0 0 20 20" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6.5h3l1-2h5l1 2h4v9H3z"/><circle cx="10" cy="11" r="2.8"/></svg>
        </span>
      </button>
      <div className="min-w-0 flex-1">
        {description ?? <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => inputRef.current?.click()} disabled={busy} className="btn-ghost min-h-11 px-3 py-1.5 text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">
            {busy ? "Uploading…" : url ? "Change photo" : "Upload photo"}
          </button>
          {url && <button type="button" onClick={remove} disabled={busy} aria-label="Remove profile photo" className="min-h-11 min-w-11 rounded-lg px-2 text-xs text-white/65 hover:bg-white/5 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">
            Remove
          </button>}
        </div>}
        {description && busy && <p role="status" className="mt-1 text-xs text-white/65">Updating photo…</p>}
        {err && <div role="alert" className="mt-1 text-xs text-red-300">{err}</div>}
        {notice && <p data-testid="profile-photo-saved" role="status" className="mt-1 text-xs text-emerald-200">{notice}</p>}
      </div>
      {url && description && <button type="button" onClick={remove} disabled={busy} className="grid size-11 shrink-0 place-items-center rounded-lg text-white/65 hover:bg-white/5 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100" aria-label="Remove profile photo" title="Remove profile photo">
        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-[1.125rem]" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5"/></svg>
      </button>}
      <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif,.heic,.heif,.avif" aria-label="Choose a profile photo" className="hidden" onChange={onPick} />
    </div>
  );
}
