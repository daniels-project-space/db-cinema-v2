"use client";

import { chooseFilmSource, switchToWebmAfterMediaError } from "@/lib/filmMedia";

import { useCallback, useEffect, useRef } from "react";

export function LoopingBannerVideo({
  src,
  mobileSrc,
  webmSrc,
  mobileWebmSrc,
  poster,
}: {
  src: string;
  mobileSrc?: string;
  webmSrc?: string;
  mobileWebmSrc?: string;
  poster: string;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const sourceGeneration = useRef(0);
  const failedMp4Sources = useRef(new Set<string>());

  const getViewportSources = useCallback(() => {
    const mobile = window.matchMedia("(max-width: 767px)").matches;
    return {
      mp4: mobile ? mobileSrc ?? src : src,
      webm: mobile ? mobileWebmSrc ?? webmSrc : webmSrc,
    };
  }, [mobileSrc, mobileWebmSrc, src, webmSrc]);

  const ensureViewportSource = useCallback((video: HTMLVideoElement) => {
    const { mp4, webm } = getViewportSources();
    const nextSrc = failedMp4Sources.current.has(mp4) && webm
      ? webm
      : chooseFilmSource(video, mp4, webm);
    if (video.dataset.activeSrc !== nextSrc) {
      sourceGeneration.current++;
      video.dataset.activeSrc = nextSrc;
      video.src = nextSrc;
      video.load();
    }
  }, [getViewportSources]);

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const viewport = window.matchMedia("(max-width: 767px)");
    let visible = false;
    let canPlayRetryRegistered = false;
    let retryTimer: number | null = null;
    let retryCount = 0;
    const clearPlaybackRetry = () => {
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      retryTimer = null;
    };
    const playbackStarted = () => {
      clearPlaybackRetry();
      retryCount = 0;
      if (!visible || document.hidden || motion.matches) {
        video.pause();
      }
    };
    const retryPlayback = () => {
      if (!visible || document.hidden || motion.matches || retryTimer !== null || retryCount >= 3) return;
      retryTimer = window.setTimeout(() => {
        retryTimer = null;
        if (visible && !document.hidden && !motion.matches) playVisibleVideo();
      }, [300, 900, 2000][retryCount++]);
    };
    const retryAfterCanPlay = () => {
      canPlayRetryRegistered = false;
      if (!visible || document.hidden || !video.paused || motion.matches) return;
      const generation = ++sourceGeneration.current;
      void video.play().then(() => { if (sourceGeneration.current === generation) playbackStarted(); }).catch(() => {
        if (sourceGeneration.current === generation) retryPlayback();
      });
    };
    const playVisibleVideo = () => {
      video.muted = true;
      video.playsInline = true;
      video.setAttribute("webkit-playsinline", "true");
      video.autoplay = true;
      if (!video.paused && !video.ended) {
        playbackStarted();
        return;
      }
      if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA && !canPlayRetryRegistered) {
        canPlayRetryRegistered = true;
        video.addEventListener("canplay", retryAfterCanPlay, { once: true });
      }
      const generation = ++sourceGeneration.current;
      void video.play().then(() => { if (sourceGeneration.current === generation) playbackStarted(); }).catch(() => {
        // A ready source can still reject autoplay transiently. Retry a
        // bounded number of times while visible, keeping the poster underneath.
        if (sourceGeneration.current === generation) retryPlayback();
      });
    };
    const sync = () => {
      if (visible && !document.hidden && !motion.matches) {
        ensureViewportSource(video);
        playVisibleVideo();
      } else {
        sourceGeneration.current++;
        clearPlaybackRetry();
        retryCount = 0;
        video.autoplay = false;
        video.pause();
      }
    };
    const onMotionChange = sync;
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync(); }, { threshold: 0.05 });
    observer.observe(video);
    video.addEventListener("playing", playbackStarted);
    const onMediaError = () => {
      const { mp4, webm } = getViewportSources();
      if (!switchToWebmAfterMediaError(video, mp4, webm)) return;
      failedMp4Sources.current.add(mp4);
      sourceGeneration.current++;
      clearPlaybackRetry();
      video.removeEventListener("canplay", retryAfterCanPlay);
      canPlayRetryRegistered = false;
      if (visible && !document.hidden && !motion.matches) playVisibleVideo();
    };
    video.addEventListener("error", onMediaError);
    motion.addEventListener("change", onMotionChange);
    const onViewportChange = () => {
      sync();
    };
    viewport.addEventListener("change", onViewportChange);
    document.addEventListener("visibilitychange", sync);
    return () => {
      sourceGeneration.current++;
      clearPlaybackRetry();
      observer.disconnect();
      video.removeEventListener("canplay", retryAfterCanPlay);
      video.removeEventListener("playing", playbackStarted);
      video.removeEventListener("error", onMediaError);
      motion.removeEventListener("change", onMotionChange);
      viewport.removeEventListener("change", onViewportChange);
      document.removeEventListener("visibilitychange", sync);
      video.pause();
    };
  }, [ensureViewportSource, getViewportSources]);

  return (
    <video ref={ref} className="absolute inset-0 h-full w-full object-cover object-center" poster={poster} muted loop playsInline preload="none" aria-hidden="true" />
  );
}
