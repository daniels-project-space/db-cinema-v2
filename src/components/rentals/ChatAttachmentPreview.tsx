"use client";

import { useEffect, useRef, useState } from "react";
import { CHAT_ATTACHMENT_LIMIT, CHAT_IMAGE_TYPES, isChatAttachmentNameMatched, isChatImageType } from "../../../shared/chatAttachmentPolicy";
import { convexHttpSiteUrl } from "@/lib/convexHttpSite";

function endpoint(scope: { bookingId?: string; accountId?: string; admin?: boolean }, key: string, value: string) {
  const origin = convexHttpSiteUrl();
  if (!origin) throw Error("Attachment is unavailable.");
  const params = new URLSearchParams({ ...(scope.bookingId ? { bookingId: scope.bookingId } : {}), ...(scope.accountId ? { accountId: scope.accountId } : {}), ...(scope.admin ? { admin: "1" } : {}), [key]: value });
  return `${origin}/chat-attachment?${params}`;
}

type AttachmentProps = {
  token: string; id: string; name: string; contentType?: string; bookingId?: string; accountId?: string; admin: boolean;
};

export function ChatAttachmentPreview(props: AttachmentProps) {
  return <ScopedChatAttachmentPreview key={JSON.stringify([props.token,props.id,props.bookingId,props.accountId,props.admin])} {...props}/>;
}

function ScopedChatAttachmentPreview({ token, id, name, contentType, bookingId, accountId, admin }: AttachmentProps) {
  const host = useRef<HTMLDivElement>(null);
  const active = useRef(true), pendingDownload = useRef(false), downloadController = useRef<AbortController | null>(null);
  useEffect(() => { active.current = true; return () => { active.current = false; downloadController.current?.abort(); }; }, []);
  const [preview, setPreview] = useState<{ scope: string; url: string } | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "unavailable">("idle");
  const [downloadState, setDownloadState] = useState<"idle" | "loading" | "unavailable">("idle");
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const isImage = contentType
    ? isChatImageType(contentType)
    : CHAT_IMAGE_TYPES.some(type => isChatAttachmentNameMatched(name, type));
  const previewScope = JSON.stringify([id, token, bookingId, accountId, admin]);
  const imageUrl = isImage && preview?.scope === previewScope ? preview.url : null;

  useEffect(() => {
    if (!isImage) return;
    const element = host.current;
    if (!element) return;
    let cancelled = false;
    const controller = new AbortController();
    let objectUrl: string | null = null;
    const load = async () => {
      setState("loading");
      try {
        const response = await fetch(endpoint({ bookingId, accountId, admin }, "preview", id), { method: "POST", headers: { Authorization: `Bearer ${token}` }, signal: controller.signal });
        if (!response.ok) throw Error("Unavailable");
        const blob = await response.blob();
        if (!isChatImageType(blob.type) || !blob.size || blob.size > CHAT_ATTACHMENT_LIMIT) throw Error("Unsupported image");
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setPreview({ scope: previewScope, url: objectUrl });
        setState("idle");
      } catch {
        if (!cancelled) setState("unavailable");
      }
    };
    if (typeof IntersectionObserver === "undefined") void load();
    else {
      const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { observer.disconnect(); void load(); } }, { rootMargin: "160px 0px" });
      observer.observe(element);
      return () => { cancelled = true; controller.abort(); observer.disconnect(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
    }
    return () => { cancelled = true; controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [id, token, bookingId, accountId, admin, isImage, previewAttempt, previewScope]);

  function showPreviewUnavailable() {
    if (!imageUrl) return;
    URL.revokeObjectURL(imageUrl);
    setPreview(null);
    setState("unavailable");
  }

  async function download() {
    if (pendingDownload.current) return;
    pendingDownload.current = true;
    const controller = new AbortController();
    downloadController.current = controller;
    setDownloadState("loading");
    try {
      const response = await fetch(endpoint({ bookingId, accountId, admin }, "download", id), { method: "POST", headers: { Authorization: `Bearer ${token}` }, signal: controller.signal });
      if (!response.ok) throw Error("Unavailable");
      const blob = await response.blob();
      if (!active.current || controller.signal.aborted) return;
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
      if (active.current) setDownloadState("idle");
    } catch {
      if (active.current && !controller.signal.aborted) setDownloadState("unavailable");
    } finally {
      pendingDownload.current = false;
      if (downloadController.current === controller) downloadController.current = null;
    }
  }

  return <div ref={host} className="mt-3 grid min-w-0 max-w-full gap-3 overflow-hidden rounded-[20px] border border-white/15 bg-[linear-gradient(145deg,rgba(42,43,46,.94),rgba(23,24,27,.96))] p-3 shadow-[inset_0_1px_rgba(255,255,255,.08),0_12px_28px_rgba(0,0,0,.2)] backdrop-blur-xl" data-testid={`chat-attachment-${id}`}>
    {imageUrl && <a href={imageUrl} target="_blank" rel="noreferrer" aria-label={`Open ${name}`} className="block max-w-full overflow-hidden rounded-xl border border-white/10 bg-black/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100"><img src={imageUrl} alt={name} loading="lazy" onError={showPreviewUnavailable} className="max-h-64 max-w-full object-contain" /></a>}
    <div className="flex min-w-0 items-center gap-3">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-[#e5c18a]/20 bg-[#e5c18a]/[.06] text-[#f0cb96]" aria-hidden="true"><svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M7 3.5h7l4 4v13H7a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2Z"/><path d="M14 3.5v4h4M8.5 13h7M8.5 16h5"/></svg></span>
      <div className="min-w-0 flex-1"><p className="break-all text-xs font-medium leading-relaxed text-white/90">{name}</p>{isImage && state !== "idle" && <p className="mt-0.5 text-[11px] text-white/55">{state === "loading" ? "Loading image…" : "Image unavailable"}</p>}<span data-testid="chat-attachment-security-checked" className="mt-1 inline-flex items-center gap-1.5 text-[10px] font-medium text-emerald-100/75"><span aria-hidden="true">✓</span>Security checked</span></div>
    </div>
    <div className="flex flex-wrap gap-2">
      {isImage && state === "unavailable" && <button type="button" onClick={() => setPreviewAttempt(attempt => attempt + 1)} className="min-h-11 rounded-xl border border-white/15 bg-white/[.035] px-3 text-xs font-medium text-white/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Try loading image again</button>}
      <button type="button" disabled={downloadState === "loading"} onClick={() => void download()} className="min-h-11 rounded-xl border border-[#e5c18a]/25 bg-[#e5c18a]/[.08] px-3 text-xs font-semibold text-[#f5d5a4] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:opacity-50">{downloadState === "loading" ? "Preparing download…" : downloadState === "unavailable" ? "Retry download" : `Download ${isImage ? "image" : "file"}`}</button>
    </div>
    {downloadState === "unavailable" && <p role="status" className="text-xs text-white/55">Download unavailable. Please try again.</p>}
  </div>;
}
