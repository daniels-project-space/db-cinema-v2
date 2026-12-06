"use client";

import { useRef, useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useAccount } from "@/components/account/AccountProvider";
import { useRecoverablePhoto } from "@/components/account/useRecoverablePhoto";
import { createCleanChatImage } from "@/lib/chatImageCopy";
import { convexHttpSiteUrl } from "@/lib/convexHttpSite";
import { CHAT_PHONE_IMAGE_SOURCE_LIMIT, isConvertiblePhoneImage } from "../../../shared/chatAttachmentPolicy";

function initials(name?: string | null, email?: string) {
  const n = (name ?? "").trim();
  if (n) {
    const p = n.split(/\s+/);
    return ((p[0]?.[0] ?? "") + (p[1]?.[0] ?? "")).toUpperCase() || n[0]!.toUpperCase();
  }
  return (email?.[0] ?? "?").toUpperCase();
}

function ProfilePhoto({ url, name, email }: { url?: string | null; name?: string | null; email?: string }) {
  const photo = useRecoverablePhoto(url);
  const [loaded, setLoaded] = useState(false);
  return (
    <span className="relative flex h-full w-full items-center justify-center bg-accent-500/20 font-display text-lg font-bold text-accent-200">
      {!loaded && initials(name, email)}
      {url && !photo.failed && <img src={url} alt="Profile" decoding="async" referrerPolicy="no-referrer" onLoad={() => setLoaded(true)} onError={() => { setLoaded(false); photo.onError(); }} className="absolute inset-0 h-full w-full object-cover" style={{ opacity: loaded ? 1 : 0 }} />}
    </span>
  );
}

export function AvatarUpload() {
  const account = useAccount();
  const me = account.me;
  const setAvatar = useMutation(api.accounts.setAvatar);
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const url = me?.avatarUrl;

  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setErr(null);
    setNotice(null);
    const phonePhoto = isConvertiblePhoneImage(file.type, file.name);
    const convertPhoto = phonePhoto || (file.type === "image/jpeg" && file.size > 5 * 1024 * 1024);
    if (!file.size || (!phonePhoto && !["image/jpeg", "image/png", "image/webp"].includes(file.type)) || file.size > (convertPhoto ? CHAT_PHONE_IMAGE_SOURCE_LIMIT : 5 * 1024 * 1024)) {
      setErr("Choose a JPG or supported phone photo up to 25 MB, or a PNG or WebP up to 5 MB.");
      e.target.value = "";
      return;
    }
    setBusy(true);
    try {
      let upload = file;
      if (convertPhoto) {
        try { upload = await createCleanChatImage(file, "profile", 5 * 1024 * 1024); }
        catch { throw new Error("This browser could not prepare that photo. Save it as a JPG or PNG under 5 MB and try again."); }
      }
      const origin = convexHttpSiteUrl();
      if (!origin) throw new Error("Photo upload is unavailable.");
      const res = await fetch(`${origin}/renter-avatar`, { method: "POST", headers: { "Content-Type": upload.type, Authorization: `Bearer ${account.token!}` }, body: upload });
      if (!res.ok) throw new Error("Upload failed");
      setNotice("Photo saved to your account.");
    } catch (e: any) {
      setErr(e?.message ?? "Upload failed");
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  async function remove() {
    setErr(null);
    setNotice(null);
    setBusy(true);
    try {
      await setAvatar({ token: account.token! });
      setNotice("Photo removed from your account.");
    } catch {
      setErr("Could not remove your photo. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-center gap-4">
      <button
        onClick={() => inputRef.current?.click()}
        disabled={busy}
        className="group relative h-16 w-16 shrink-0 overflow-hidden rounded-full ring-2 ring-white/10"
        aria-label="Change profile photo"
      >
        <ProfilePhoto key={url ?? ""} url={url} name={me?.name} email={me?.email} />
        <span data-testid="profile-photo-hover-cue" aria-hidden="true" className="pointer-events-none absolute bottom-0.5 right-0.5 grid h-5 w-5 place-items-center rounded-full border border-white/40 bg-black/80 text-white shadow-[0_2px_8px_#000a] transition-transform duration-200 group-hover:scale-110 group-focus-visible:scale-110">
          <svg viewBox="0 0 20 20" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6.5h3l1-2h5l1 2h4v9H3z"/><circle cx="10" cy="11" r="2.8"/></svg>
        </span>
      </button>
      <div className="min-w-0 flex-1">
        <button onClick={() => inputRef.current?.click()} disabled={busy} className="btn-ghost px-3 py-1.5 text-xs">
          {busy ? "Uploading…" : url ? "Change photo" : "Upload photo"}
        </button>
        {url && (
          <button onClick={remove} disabled={busy} className="ml-2 text-xs text-white/40 hover:text-white">
            Remove
          </button>
        )}
        {err && <div role="alert" className="mt-1 text-xs text-red-300">{err}</div>}
        {notice && <p data-testid="profile-photo-saved" role="status" className="mt-1 text-xs text-emerald-200">{notice}</p>}
      </div>
      <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif,.heic,.heif,.avif" aria-label="Choose a profile photo" className="hidden" onChange={onPick} />
    </div>
  );
}
