"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
  CHAT_ATTACHMENT_LIMIT,
  CHAT_ATTACHMENT_TYPES,
  CHAT_IMAGE_TYPES,
  chatAttachmentSizeLimit,
  isChatAttachmentNameMatched,
  isChatAttachmentType,
  isChatImageType,
} from "../../../shared/chatAttachmentPolicy";
import { convexHttpSiteUrl } from "@/lib/convexHttpSite";
import { withActionDeadline } from "@/lib/withActionDeadline";

function endpoint(scope: { bookingId?: string; accountId?: string; admin?: boolean }, key: string, value: string) {
  const origin = convexHttpSiteUrl();
  if (!origin) throw Error("Attachment is unavailable.");
  const params = new URLSearchParams({ ...(scope.bookingId ? { bookingId: scope.bookingId } : {}), ...(scope.accountId ? { accountId: scope.accountId } : {}), ...(scope.admin ? { admin: "1" } : {}), [key]: value });
  return `${origin}/chat-attachment?${params}`;
}

type AttachmentProps = {
  token: string; id: string; name: string; contentType?: string; bookingId?: string; accountId?: string; admin: boolean;
};

type AttachmentFetchState = "idle" | "loading" | "retry" | "unavailable";
type PreviewFetchState = AttachmentFetchState | "unsupported";

function focusedAttachmentControl(element: HTMLElement | null) {
  const focused = document.activeElement;
  return focused instanceof HTMLElement && element?.contains(focused) ? focused : null;
}

function attachmentAccessUnavailable(status: number) {
  return status === 401 || status === 403 || status === 404 || status === 410;
}

async function fetchAttachment(url: string, token: string, controller: AbortController) {
  try {
    return await withActionDeadline((async () => {
      const response = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${token}` }, signal: controller.signal });
      return { status: response.status, blob: response.ok ? await response.blob() : null };
    })(), "Attachment request timed out");
  } catch (error) {
    controller.abort();
    throw error;
  }
}

export function ChatAttachmentPreview(props: AttachmentProps) {
  return <ScopedChatAttachmentPreview key={JSON.stringify([props.token,props.id,props.bookingId,props.accountId,props.admin])} {...props}/>;
}

function ScopedChatAttachmentPreview({ token, id, name, contentType, bookingId, accountId, admin }: AttachmentProps) {
  const filenameId = useId();
  const host = useRef<HTMLDivElement>(null);
  const previewRetryButton = useRef<HTMLButtonElement>(null);
  const previewLink = useRef<HTMLAnchorElement>(null);
  const downloadButton = useRef<HTMLButtonElement>(null);
  const unavailableNotice = useRef<HTMLParagraphElement>(null);
  const unavailableFocusOrigin = useRef<HTMLElement | null>(null);
  const active = useRef(true), pendingDownload = useRef(false), downloadController = useRef<AbortController | null>(null);
  useEffect(() => { active.current = true; return () => { active.current = false; downloadController.current?.abort(); }; }, []);
  const [preview, setPreview] = useState<{ scope: string; url: string } | null>(null);
  const [state, setState] = useState<PreviewFetchState>("idle");
  const [downloadState, setDownloadState] = useState<AttachmentFetchState>("idle");
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const [announcement, setAnnouncement] = useState("");
  const isImage = contentType
    ? isChatImageType(contentType)
    : CHAT_IMAGE_TYPES.some(type => isChatAttachmentNameMatched(name, type));
  const previewRetryLoading = state === "loading" && previewAttempt > 0;
  const previewRetryLabel = previewRetryLoading ? "Loading image…" : "Try loading image again";
  const downloadLabel = downloadState === "loading" ? "Preparing download…" : downloadState === "retry" ? "Retry download"
    : `Download ${isImage && state !== "unsupported" ? "image" : "file"}`;
  const previewScope = JSON.stringify([id, token, bookingId, accountId, admin]);
  const attachmentUnavailable = state === "unavailable" || downloadState === "unavailable";
  const imageUrl = isImage && !attachmentUnavailable && preview?.scope === previewScope ? preview.url : null;

  useLayoutEffect(() => {
    if (!attachmentUnavailable || !unavailableFocusOrigin.current) return;
    const formerControl = unavailableFocusOrigin.current;
    unavailableFocusOrigin.current = null;
    if (!formerControl.isConnected && document.activeElement === document.body) {
      unavailableNotice.current?.focus({ preventScroll: true });
    }
  }, [attachmentUnavailable]);

  useEffect(() => {
    if (!isImage || attachmentUnavailable) return;
    const element = host.current;
    if (!element) return;
    let cancelled = false;
    const controller = new AbortController();
    let objectUrl: string | null = null;
    const load = async () => {
      setState("loading");
      try {
        const { status, blob } = await fetchAttachment(endpoint({ bookingId, accountId, admin }, "preview", id), token, controller);
        if (cancelled) return;
        if (attachmentAccessUnavailable(status)) {
          unavailableFocusOrigin.current = focusedAttachmentControl(element);
          downloadController.current?.abort();
          setAnnouncement("");
          setState("unavailable");
          return;
        }
        if (status === 415) {
          if (previewRetryButton.current && document.activeElement === previewRetryButton.current) {
            downloadButton.current?.focus({ preventScroll: true });
          }
          if (previewAttempt > 0) setAnnouncement(`Preview unavailable for ${name}. You can still download the file.`);
          setState("unsupported");
          return;
        }
        if (!blob || !isChatImageType(blob.type) || !blob.size || blob.size > CHAT_ATTACHMENT_LIMIT) throw Error("Unsupported image");
        objectUrl = URL.createObjectURL(blob);
        setPreview({ scope: previewScope, url: objectUrl });
      } catch {
        if (!cancelled) {
          if (previewAttempt > 0) setAnnouncement(`Couldn’t load ${name}. Try again.`);
          setState("retry");
        }
      }
    };
    if (typeof IntersectionObserver === "undefined") void load();
    else {
      const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { observer.disconnect(); void load(); } }, { rootMargin: "160px 0px" });
      observer.observe(element);
      return () => { cancelled = true; controller.abort(); observer.disconnect(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
    }
    return () => { cancelled = true; controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [id, token, bookingId, accountId, admin, isImage, name, previewAttempt, previewScope, attachmentUnavailable]);

  function showPreviewUnavailable() {
    if (!imageUrl) return;
    URL.revokeObjectURL(imageUrl);
    setPreview(null);
    if (previewAttempt > 0) setAnnouncement(`Couldn’t display ${name}. Try again.`);
    setState("retry");
  }

  function showLoadedPreview() {
    const retryStillFocused = previewRetryButton.current && document.activeElement === previewRetryButton.current;
    if (retryStillFocused) {
      previewLink.current?.focus({ preventScroll: true });
    }
    if (previewAttempt > 0) setAnnouncement(retryStillFocused ? "" : `Image ready for ${name}.`);
    setState("idle");
  }

  async function download() {
    if (pendingDownload.current || attachmentUnavailable) return;
    pendingDownload.current = true;
    const controller = new AbortController();
    downloadController.current = controller;
    setAnnouncement(`Preparing ${name} for download.`);
    setDownloadState("loading");
    try {
      const { status, blob } = await fetchAttachment(endpoint({ bookingId, accountId, admin }, "download", id), token, controller);
      if (!active.current || controller.signal.aborted) return;
      if (attachmentAccessUnavailable(status)) {
        unavailableFocusOrigin.current = focusedAttachmentControl(host.current);
        setAnnouncement("");
        setDownloadState("unavailable");
        return;
      }
      if (!blob) throw Error("Unavailable");
      const expectedType = contentType && isChatAttachmentType(contentType)
        ? contentType
        : CHAT_ATTACHMENT_TYPES.find(type => isChatAttachmentNameMatched(name, type));
      const downloadType = blob.type.split(";")[0];
      const sizeLimit = expectedType ? chatAttachmentSizeLimit(expectedType) : CHAT_ATTACHMENT_LIMIT;
      if (!blob.size || blob.size > sizeLimit || (downloadType !== "application/octet-stream" && downloadType !== expectedType)) {
        throw Error("Invalid attachment response");
      }
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
      if (active.current) {
        setAnnouncement(`Download started for ${name}.`);
        setDownloadState("idle");
      }
    } catch {
      if (active.current && downloadController.current === controller) {
        setAnnouncement(`Couldn’t download ${name}. Try again.`);
        setDownloadState("retry");
      }
    } finally {
      pendingDownload.current = false;
      if (downloadController.current === controller) downloadController.current = null;
    }
  }

  return <div ref={host} className="mt-3 grid min-w-0 max-w-full gap-3 overflow-hidden rounded-[20px] border border-white/15 bg-[linear-gradient(145deg,rgba(42,43,46,.94),rgba(23,24,27,.96))] p-3 shadow-[inset_0_1px_rgba(255,255,255,.08),0_12px_28px_rgba(0,0,0,.2)] backdrop-blur-xl" data-testid={`chat-attachment-${id}`}>
    {imageUrl && <a ref={previewLink} href={imageUrl} target="_blank" rel="noreferrer" aria-label={`Open ${name}`} className="block max-w-full overflow-hidden rounded-xl border border-white/10 bg-black/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100"><img src={imageUrl} alt={name} loading="lazy" onLoad={showLoadedPreview} onError={showPreviewUnavailable} className="max-h-64 max-w-full object-contain" /></a>}
    <div className="flex min-w-0 items-center gap-3">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-[#e5c18a]/20 bg-[#e5c18a]/[.06] text-[#f0cb96]" aria-hidden="true"><svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M7 3.5h7l4 4v13H7a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2Z"/><path d="M14 3.5v4h4M8.5 13h7M8.5 16h5"/></svg></span>
      <div className="min-w-0 flex-1"><p id={filenameId} className="break-all text-xs font-medium leading-relaxed text-white/90">{name}</p>{isImage && !attachmentUnavailable && state !== "idle" && !previewRetryLoading && <p className="mt-0.5 text-[11px] text-white/55">{state === "loading" ? "Loading image…" : state === "unsupported" ? "Preview unavailable" : "Image unavailable"}</p>}{!attachmentUnavailable && <span data-testid="chat-attachment-security-checked" className="mt-1 inline-flex items-center gap-1.5 text-[10px] font-medium text-emerald-100/75"><span aria-hidden="true">✓</span>Security checked</span>}</div>
    </div>
    {!attachmentUnavailable && <div className="flex flex-wrap gap-2">
      {isImage && (state === "retry" || previewRetryLoading) && <button ref={previewRetryButton} type="button" aria-label={`${previewRetryLabel} for ${name}`} aria-disabled={state === "loading"} onClick={() => {
        if (state !== "retry") return;
        setAnnouncement(`Loading image for ${name}.`);
        setState("loading");
        setPreviewAttempt(attempt => attempt + 1);
      }} className="min-h-11 rounded-xl border border-white/15 bg-white/[.035] px-3 text-xs font-medium text-white/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 aria-disabled:opacity-50">{previewRetryLabel}</button>}
      <button ref={downloadButton} type="button" aria-label={`${downloadLabel} · ${name}`} aria-disabled={downloadState === "loading"} onClick={() => void download()} className="min-h-11 rounded-xl border border-[#e5c18a]/25 bg-[#e5c18a]/[.08] px-3 text-xs font-semibold text-[#f5d5a4] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 aria-disabled:opacity-50">{downloadLabel}</button>
    </div>}
    {!attachmentUnavailable && downloadState === "retry" && <p className="text-xs text-white/55">Download unavailable. Please try again.</p>}
    <span role="status" className="sr-only" data-testid="chat-attachment-announcement">{attachmentUnavailable ? "" : announcement}</span>
    {attachmentUnavailable && <p ref={unavailableNotice} tabIndex={-1} role="status" aria-describedby={filenameId} className="rounded text-xs text-white/55 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">This attachment is no longer available.</p>}
  </div>;
}
