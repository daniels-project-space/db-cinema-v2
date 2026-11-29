"use client";

import { useEffect, useRef, useState } from "react";

export function useRecoverablePhoto(url?: string | null) {
  const [status, setStatus] = useState({ url, failed: false, retried: false });
  const currentUrl = useRef(url);
  currentUrl.current = url;
  const failed = status.url === url && status.failed;
  const retried = status.url === url && status.retried;

  useEffect(() => {
    setStatus(previous => previous.url === url ? previous : { url, failed: false, retried: false });
  }, [url]);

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

  return { failed, onError: () => {
    if (currentUrl.current !== url) return;
    setStatus(previous => previous.url === url ? { ...previous, failed: true } : { url, failed: true, retried: false });
  } };
}
