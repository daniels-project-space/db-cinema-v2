"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export function useRecoverablePhoto(url?: string | null) {
  const [status, setStatus] = useState({ url, loaded: false, failed: false, retried: false });
  const imageRef = useRef<HTMLImageElement>(null);
  const currentUrl = useRef(url);
  currentUrl.current = url;
  const loaded = status.url === url && status.loaded;
  const failed = status.url === url && status.failed;
  const retried = status.url === url && status.retried;

  useEffect(() => {
    setStatus(previous => previous.url === url ? previous : { url, loaded: false, failed: false, retried: false });
  }, [url]);

  const markImage = useCallback((loaded: boolean) => {
    if (currentUrl.current !== url) return;
    setStatus(previous => {
      if (previous.url === url && previous.loaded === loaded && previous.failed === !loaded) return previous;
      return { url, loaded, failed: !loaded, retried: previous.url === url && previous.retried };
    });
  }, [url]);

  useEffect(() => {
    const image = imageRef.current;
    // A cached image can finish before React attaches the load handler.
    if (url && image?.currentSrc && image.complete && !loaded && !failed) {
      markImage(image.naturalWidth > 0);
    }
  }, [url, loaded, failed, markImage]);

  useEffect(() => {
    if (!failed || !url) return;
    const retry = () => setStatus(previous => previous.url === url ? { ...previous, failed: false } : previous);
    const onVisible = () => { if (document.visibilityState === "visible") retry(); };
    window.addEventListener("online", retry);
    document.addEventListener("visibilitychange", onVisible);
    const timer = retried ? null : window.setTimeout(() => {
      setStatus(previous => previous.url === url ? { ...previous, retried: true, failed: false } : previous);
    }, 1500);
    return () => {
      window.removeEventListener("online", retry);
      document.removeEventListener("visibilitychange", onVisible);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [failed, url, retried]);

  return { imageRef, loaded, failed, onLoad: () => markImage(true), onError: () => markImage(false) };
}
