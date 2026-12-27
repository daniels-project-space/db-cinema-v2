"use client";

import { AVC_MP4_VIDEO_TYPE, VP9_WEBM_VIDEO_TYPE } from "@/lib/filmMedia";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { GafferCall } from "@/components/GafferCall";
import { IconArrowRight, IconStar } from "@/components/icons";
import { REVIEW_SOCIAL } from "../../shared/reviewPrize";
import { HeroCategoryCounts, HERO_GEAR_CALLOUTS, heroCalloutLabelStyle, type HeroCategory } from "./HeroCategoryCounts";

type Rating = { ratingValue: number; reviewCountLabel: string };
const STARTUP_PLAYBACK_TIMEOUT_MS = 8000;
const SHOT_FADE_MS = 360;
const NETWORK_RELOAD_DELAY_MS = 650;

function FilmSources({ clip }: { clip: "intro" | "intro2" | "loop" }) {
  const renditions = [
    // Keep phones and portrait devices on lightweight renditions. Wide
    // landscape screens use the full-resolution master for a crisp hero.
    { suffix: "", media: "(min-width: 1024px) and (orientation: landscape)" },
    { suffix: "-mobile" },
  ];
  return renditions.flatMap(({ suffix, media }) => {
    const path = `/${clip}${suffix}`;
    return [
      <source key={`${path}.mp4`} src={`${path}.mp4`} type={AVC_MP4_VIDEO_TYPE} media={media} />,
      <source key={`${path}.webm`} src={`${path}.webm`} type={VP9_WEBM_VIDEO_TYPE} media={media} />,
    ];
  });
}

export function HeroCinematic({ categories = [], categoryCallouts, rating }: {
  categories?: HeroCategory[]; categoryCallouts?: ReactNode; rating: Rating;
}) {
  const c1Ref = useRef<HTMLVideoElement>(null);
  const c2Ref = useRef<HTMLVideoElement>(null);
  const loopRef = useRef<HTMLVideoElement>(null);
  const posterRef = useRef<HTMLImageElement>(null);
  const activeVideoRef = useRef<HTMLVideoElement | null>(null);
  const startupWatchdogRef = useRef<number | null>(null);
  const stallWatchdogRef = useRef<number | null>(null);
  const playbackStartedRef = useRef(false);
  const [t, setT] = useState(0);
  const [phase, setPhase] = useState<"c1" | "c2" | "loop">("c1");
  const [reduce, setReduce] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [firstShotReady, setFirstShotReady] = useState(false);
  const [motionPreferenceReady, setMotionPreferenceReady] = useState(false);
  const [posterUnavailable, setPosterUnavailable] = useState(false);

  const recoverPoster = useCallback(() => {
    setPosterUnavailable(true);
  }, []);
  useEffect(() => {
    const poster = posterRef.current;
    // The browser can finish an unsuccessful pre-hydration image request
    // before React attaches the error handler.
    if (poster?.complete && poster.naturalWidth === 0 && poster.currentSrc) recoverPoster();
  }, [recoverPoster]);

  useEffect(() => {
    const c1 = c1Ref.current;
    const c2 = c2Ref.current;
    const loopV = loopRef.current;
    if (!c1 || !c2 || !loopV) return;
    // React's `muted` JSX prop is unreliable for autoplay — set it on the element.
    c1.muted = c2.muted = loopV.muted = true;
    c1.setAttribute("webkit-playsinline", "true");
    c2.setAttribute("webkit-playsinline", "true");
    loopV.setAttribute("webkit-playsinline", "true");
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const networkReloads = new WeakMap<HTMLVideoElement, number>();
    let stablePlaybackTimer: number | null = null;
    const clearStablePlaybackTimer = () => {
      if (stablePlaybackTimer !== null) window.clearTimeout(stablePlaybackTimer);
      stablePlaybackTimer = null;
    };
    activeVideoRef.current = c1;
    const clearStartupWatchdog = () => {
      if (startupWatchdogRef.current !== null) {
        window.clearTimeout(startupWatchdogRef.current);
        startupWatchdogRef.current = null;
      }
    };
    const clearStallWatchdog = () => {
      if (stallWatchdogRef.current !== null) {
        window.clearTimeout(stallWatchdogRef.current);
        stallWatchdogRef.current = null;
      }
    };
    const armStartupWatchdog = () => {
      clearStartupWatchdog();
      playbackStartedRef.current = false;
      startupWatchdogRef.current = window.setTimeout(() => {
        startupWatchdogRef.current = null;
        // A slow first frame can still be downloading. Keep the poster above
        // the video without aborting the pending play() or its network request.
        // The playing event uncovers the same shot when it becomes ready.
        if (!playbackStartedRef.current) setBuffering(true);
      }, STARTUP_PLAYBACK_TIMEOUT_MS);
    };
    const failPlayback = () => {
      clearStablePlaybackTimer();
      clearStartupWatchdog();
      clearStallWatchdog();
      c1.pause();
      c2.pause();
      loopV.pause();
      setBuffering(false);
      setReduce(true);
    };
    const markPlaybackStarted = (video: HTMLVideoElement) => {
      if (video !== activeVideoRef.current) return;
      if (networkFailure === video) networkFailure = null;
      clearStablePlaybackTimer();
      stablePlaybackTimer = window.setTimeout(() => {
        stablePlaybackTimer = null;
        if (video === activeVideoRef.current && !video.paused && !video.error)
          networkReloads.delete(video);
      }, 30_000);
      playbackStartedRef.current = true;
      clearStartupWatchdog();
      clearStallWatchdog();
      setBuffering(false);
      if (motion.matches) {
        c1.pause();
        c2.pause();
        loopV.pause();
        setReduce(true);
        return;
      }
      if (video === c1) setFirstShotReady(true);
      setPhase(video === c1 ? "c1" : video === c2 ? "c2" : "loop");
      setReduce(false);
    };
    const playbackStarted = (event: Event) => markPlaybackStarted(event.currentTarget as HTMLVideoElement);
    const pauseForReducedMotion = () => {
      if (!motion.matches) return;
      clearStartupWatchdog();
      clearStallWatchdog();
      c1.pause();
      c2.pause();
      loopV.pause();
      setReduce(true);
    };
    const showBufferingFallback = (event: Event) => {
      const video = event.currentTarget as HTMLVideoElement | null;
      if (!video || video !== activeVideoRef.current || video.paused || video.ended || !playbackStartedRef.current || stallWatchdogRef.current !== null) return;
      clearStablePlaybackTimer();
      stallWatchdogRef.current = window.setTimeout(() => {
        stallWatchdogRef.current = null;
        if (video !== activeVideoRef.current || video.paused || video.ended || video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) return;
        // Cover the last decoded frame without interrupting native buffering.
        // The next playing event will uncover this same shot.
        setBuffering(true);
      }, 2800);
    };

    // keep the initial load light: don't touch clip 2 / loop until needed.
    // clip 2 starts buffering ~40% into clip 1; the loop lazy-loads only once
    // clip 2 is playing.
    let c2Queued = false;
    let loopQueued = false;
    const onTime = () => {
      setT(c1.currentTime);
      const d = c1.duration || 15;
      if (!c2Queued && c1.currentTime > d * 0.2) {
        c2Queued = true;
        c2.preload = "auto";
        c2.load();
      }
    };
    const toC2 = () => {
      if (activeVideoRef.current !== c1) return;
      if (motion.matches) {
        pauseForReducedMotion();
        return;
      }
      // Keep the last frame of clip 1 visible until clip 2 actually starts.
      // On a slow connection `play()` can wait for enough data to decode.
      armStartupWatchdog();
      activeVideoRef.current = c2;
      void c2.play().then(() => markPlaybackStarted(c2)).catch(error => handlePlayFailure(c2, error));
      if (!loopQueued) {
        loopQueued = true;
        loopV.preload = "auto";
        loopV.load();
      }
    };
    const toLoop = () => {
      if (activeVideoRef.current !== c2) return;
      if (motion.matches) {
        pauseForReducedMotion();
        return;
      }
      // The same buffer-safe handoff applies to the final looping shot.
      armStartupWatchdog();
      activeVideoRef.current = loopV;
      void loopV.play().then(() => markPlaybackStarted(loopV)).catch(error => handlePlayFailure(loopV, error));
    };
    c1.addEventListener("timeupdate", onTime);
    c1.addEventListener("ended", toC2);
    c2.addEventListener("ended", toLoop);
    c1.addEventListener("playing", playbackStarted);
    c2.addEventListener("playing", playbackStarted);
    loopV.addEventListener("playing", playbackStarted);
    const onVideoError = (event: Event) => {
      const current = activeVideoRef.current;
      if (!current || event.currentTarget !== current) return;
      if (current.error?.code === MediaError.MEDIA_ERR_NETWORK) recoverNetworkPlayback(current);
      else if (!motion.matches && !document.hidden &&
        (current.error?.code === MediaError.MEDIA_ERR_DECODE || current.error?.code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED) &&
        recoverAlternateFormat(current)) {
        armStartupWatchdog();
        void current.play().then(() => markPlaybackStarted(current)).catch(error => handlePlayFailure(current, error));
      }
      else {
        if (networkFailure === current) networkFailure = null;
        clearRetry();
        failPlayback();
      }
    };
    c1.addEventListener("error", onVideoError);
    c2.addEventListener("error", onVideoError);
    loopV.addEventListener("error", onVideoError);
    c1.addEventListener("waiting", showBufferingFallback);
    c2.addEventListener("waiting", showBufferingFallback);
    loopV.addEventListener("waiting", showBufferingFallback);
    c1.addEventListener("stalled", showBufferingFallback);
    c2.addEventListener("stalled", showBufferingFallback);
    loopV.addEventListener("stalled", showBufferingFallback);
    let retrying: HTMLVideoElement | null = null;
    let retryTimer: number | null = null;
    let retryCount = 0;
    let networkFailure: HTMLVideoElement | null = null;
    // Bound media reloads per shot. A new offline → online transition grants
    // another recovery window without navigating or discarding the page.
    let sawOffline = !navigator.onLine;
    const formatRetried = new WeakSet<HTMLVideoElement>();
    const disabledSources: { source: HTMLSourceElement; media: string }[] = [];
    const clearRetry = () => {
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      retryTimer = null;
    };
    const recoverNetworkPlayback = (video: HTMLVideoElement) => {
      failPlayback();
      networkFailure = video;
      clearRetry();
      const attempts = networkReloads.get(video) ?? 0;
      if (!navigator.onLine) sawOffline = true;
      if (attempts < 3 && navigator.onLine && !document.hidden && !motion.matches)
        retryTimer = window.setTimeout(resumeActivePlayback, [NETWORK_RELOAD_DELAY_MS, 1500, 3500][attempts]);
    };
    const recoverAlternateFormat = (video: HTMLVideoElement) => {
      if (formatRetried.has(video) || !video.currentSrc) return false;
      const current = new URL(video.currentSrc);
      const alternatePath = current.pathname.replace(/\.(mp4|webm)$/i, (_, extension: string) =>
        extension.toLowerCase() === "mp4" ? ".webm" : ".mp4");
      if (alternatePath === current.pathname) return false;
      const sources = [...video.querySelectorAll("source")];
      const selected = sources.find(source => new URL(source.src).pathname === current.pathname);
      const alternate = sources.find(source => new URL(source.src).pathname === alternatePath);
      if (!selected || !alternate || !video.canPlayType(alternate.type)) return false;
      // Some browsers report a decode error after selecting a supported
      // container and never try the next <source> themselves.
      formatRetried.add(video);
      disabledSources.push({ source: selected, media: selected.media });
      selected.media = "not all";
      video.load();
      return true;
    };
    const handlePlayFailure = (video: HTMLVideoElement, error: unknown) => {
      if (activeVideoRef.current !== video) return;
      if (video.error) {
        if (video.error.code === MediaError.MEDIA_ERR_NETWORK) recoverNetworkPlayback(video);
        else failPlayback();
        return;
      }
      failPlayback();
      if (!(error instanceof DOMException && error.name === "NotSupportedError") && retryCount < 3) {
        clearRetry();
        retryTimer = window.setTimeout(resumeActivePlayback, [300, 900, 2000][retryCount++]);
      }
    };
    const resumeActivePlayback = () => {
      const video = activeVideoRef.current;
      if (!video || document.hidden || motion.matches || retrying === video) return;
      const needsReload = networkFailure === video && (networkReloads.get(video) ?? 0) < 3;
      if (networkFailure === video && !needsReload) return;
      const needsAlternate = !!video.error &&
        (video.error.code === MediaError.MEDIA_ERR_DECODE || video.error.code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED) &&
        recoverAlternateFormat(video);
      if (needsReload && !navigator.onLine) return;
      if (!needsReload && !needsAlternate && (!video.paused || video.ended || video.error)) return;
      clearRetry();
      retrying = video;
      if (needsAlternate) armStartupWatchdog();
      if (needsReload) {
        // A terminal network error leaves no native buffer request to resume.
        networkFailure = null;
        networkReloads.set(video, (networkReloads.get(video) ?? 0) + 1);
        armStartupWatchdog();
        video.load();
      }
      video.muted = true;
      video.playsInline = true;
      video.setAttribute("webkit-playsinline", "true");
      void video.play().then(() => {
        retryCount = 0;
        markPlaybackStarted(video);
      }).catch((error: unknown) => handlePlayFailure(video, error))
        .finally(() => { if (retrying === video) retrying = null; });
    };
    // Mobile browsers can pause a playing video when the tab is backgrounded.
    // Retry the current shot once it is visible or its media becomes ready.
    const onCanPlay = (event: Event) => {
      if (event.currentTarget === activeVideoRef.current) resumeActivePlayback();
    };
    document.addEventListener("visibilitychange", resumeActivePlayback);
    const onOffline = () => { sawOffline = true; };
    const onOnline = () => {
      if (sawOffline && networkFailure) networkReloads.delete(networkFailure);
      sawOffline = false;
      resumeActivePlayback();
    };
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    c1.addEventListener("canplay", onCanPlay);
    c2.addEventListener("canplay", onCanPlay);
    loopV.addEventListener("canplay", onCanPlay);
    const onMotionChange = () => {
      if (motion.matches) {
        pauseForReducedMotion();
        return;
      }
      if (activeVideoRef.current === networkFailure) {
        resumeActivePlayback();
        return;
      }
      if (!activeVideoRef.current || !activeVideoRef.current.paused) return;
      const video = activeVideoRef.current;
      setReduce(false);
      armStartupWatchdog();
      void video.play().then(() => markPlaybackStarted(video)).catch(error => handlePlayFailure(video, error));
    };
    motion.addEventListener("change", onMotionChange);
    setMotionPreferenceReady(true);
    // play from the top. on iOS, seeking a muted autoplay video while it is
    // still loading blacks it out a second in — so never set currentTime here.
    if (motion.matches) {
      pauseForReducedMotion();
    } else {
      setReduce(false);
      armStartupWatchdog();
      void c1.play().then(() => markPlaybackStarted(c1)).catch(error => handlePlayFailure(c1, error));
    }
    return () => {
      for (const { source, media } of disabledSources) source.media = media;
      c1.removeEventListener("timeupdate", onTime);
      c1.removeEventListener("ended", toC2);
      c2.removeEventListener("ended", toLoop);
      c1.removeEventListener("playing", playbackStarted);
      c2.removeEventListener("playing", playbackStarted);
      loopV.removeEventListener("playing", playbackStarted);
      c1.removeEventListener("error", onVideoError);
      c2.removeEventListener("error", onVideoError);
      loopV.removeEventListener("error", onVideoError);
      c1.removeEventListener("waiting", showBufferingFallback);
      c2.removeEventListener("waiting", showBufferingFallback);
      loopV.removeEventListener("waiting", showBufferingFallback);
      c1.removeEventListener("stalled", showBufferingFallback);
      c2.removeEventListener("stalled", showBufferingFallback);
      loopV.removeEventListener("stalled", showBufferingFallback);
      document.removeEventListener("visibilitychange", resumeActivePlayback);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
      clearRetry();
      clearStablePlaybackTimer();
      c1.removeEventListener("canplay", onCanPlay);
      c2.removeEventListener("canplay", onCanPlay);
      loopV.removeEventListener("canplay", onCanPlay);
      motion.removeEventListener("change", onMotionChange);
      clearStartupWatchdog();
      clearStallWatchdog();
      activeVideoRef.current = null;
    };
  }, []);

  const stillOnTop = reduce || buffering || !firstShotReady;
  const gearVisible = !stillOnTop && phase === "c1" && t > 0.5 && t < 4.6;
  const shotFade = reduce ? "none" : `opacity ${SHOT_FADE_MS}ms ease`;
  // Later shots paint above earlier shots. Keep the outgoing frame opaque
  // under the incoming fade so the opening still cannot show through both.
  const holdOutgoingShot = reduce ? "none" : `opacity 0ms linear ${SHOT_FADE_MS}ms`;

  return (
    <>
      <div data-testid="hero-media-frame" className="hero-media-frame">
      {/* Keep the native player eligible for autoplay without letting an
          unready video surface cover the still. Once playback starts the
          same still stays behind the crossfading clips. */}
      <div
        data-testid="hero-poster-backdrop"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_42%,rgba(61,56,52,0.65)_0%,rgba(17,17,18,0.9)_54%,#050506_100%)]"
        style={{ zIndex: stillOnTop ? 1 : undefined }}
        aria-hidden
      />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          ref={posterRef}
          data-testid="hero-static-poster"
          src="/intro-poster.jpg"
          fetchPriority="high"
          alt=""
          aria-hidden
          className={`pointer-events-none absolute inset-0 h-full w-full object-cover object-center${posterUnavailable ? " hidden" : ""}`}
          style={{ zIndex: stillOnTop ? 2 : undefined }}
          onError={recoverPoster}
        />
      {/* Keep the previous frame visible until each next clip can play. */}
      <video
        ref={c1Ref}
        className="absolute inset-0 h-full w-full object-cover object-center"
        // the clip1->clip2 anamorphic match is now baked into intro.mp4 itself
        // (scaleX 1.0325 scaleY 1.0125), so no CSS transform — alignment is in
        // the pixels and immune to window size / sub-pixel rendering.
        data-testid="hero-video-intro"
        style={{ opacity: !reduce && firstShotReady && phase === "c1" ? 1 : 0, transition: phase === "c2" ? holdOutgoingShot : shotFade }} data-motion=";"
        autoPlay={motionPreferenceReady && !reduce && phase === "c1"}
        muted
        playsInline
        preload="auto"
        tabIndex={-1}
        aria-hidden
      >
        <FilmSources clip="intro" />
      </video>
      <video
        ref={c2Ref}
        className="absolute inset-0 h-full w-full object-cover object-center"
        style={{ opacity: !reduce && phase === "c2" ? 1 : 0, transition: phase === "loop" ? holdOutgoingShot : shotFade }} data-motion=";"
        autoPlay={motionPreferenceReady && !reduce && phase === "c2"}
        muted
        playsInline
        preload="none"
        tabIndex={-1}
        aria-hidden
      >
        <FilmSources clip="intro2" />
      </video>
      <video
        ref={loopRef}
        className="absolute inset-0 h-full w-full object-cover object-center"
        style={{ opacity: !reduce && phase === "loop" ? 1 : 0, transition: shotFade }} data-motion=";"
        autoPlay={motionPreferenceReady && !reduce && phase === "loop"}
        muted
        loop
        playsInline
        preload="none"
        tabIndex={-1}
        aria-hidden
      >
        <FilmSources clip="loop" />
      </video>

      {/* Keep the booking actions legible on the poster and through all three shots. */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          zIndex: 2,
          background:
            "radial-gradient(ellipse at 50% 64%, rgba(5,5,10,0.08) 0%, rgba(5,5,10,0.5) 66%, rgba(5,5,10,0.86) 100%)",
        }}
        aria-hidden
      />

      {/* ── minimal gear callouts (desktop) ── */}
      <svg
        data-testid="hero-gear-callouts"
        className="hero-gear-callouts pointer-events-none absolute inset-0 hidden h-full w-full transition-opacity duration-[900ms] min-[1280px]:block"
        viewBox="0 0 1600 900"
        preserveAspectRatio="xMidYMid slice"
        style={{
          opacity: gearVisible ? 1 : 0, zIndex: 6, color: "var(--color-accent-400)",
          "--hero-callout-opacity": gearVisible ? 1 : 0,
          "--hero-callout-transform": gearVisible ? "translateY(0)" : "translateY(9px)",
        } as CSSProperties}
        aria-hidden
      >
        <defs>
          <filter id="hudShadow" x="-30%" y="-30%" width="160%" height="160%">
            <feDropShadow dx="0" dy="1" stdDeviation="3" floodColor="#000" floodOpacity="0.95" />
          </filter>
        </defs>
        {HERO_GEAR_CALLOUTS.map((c, i) => {
          const delay = `${i * 0.13}s`;
          const [lx, ly] = c.label;
          return (
            <g key={c.cat}>
              <line
                x1={c.from[0]}
                y1={c.from[1]}
                x2={c.dot[0]}
                y2={c.dot[1]}
                stroke="currentColor"
                strokeWidth={1.25}
                strokeOpacity={0.65}
                pathLength={1}
                strokeDasharray={1}
                style={{
                  strokeDashoffset: gearVisible ? 0 : 1,
                  transition: "stroke-dashoffset .75s cubic-bezier(0.16,1,0.3,1)",
                  transitionDelay: delay,
                }} data-motion=";"
              />
              <circle cx={c.dot[0]} cy={c.dot[1]} r={3.5} fill="currentColor" />
              <circle
                cx={c.dot[0]}
                cy={c.dot[1]}
                r={8}
                fill="none"
                stroke="currentColor"
                strokeWidth={1.25}
                strokeOpacity={0.45}
              />
              <g
                filter="url(#hudShadow)"
                style={heroCalloutLabelStyle(i)}
              >
                {/* slim accent tick */}
                <rect x={lx - 12} y={ly - 4} width={2} height={42} fill="currentColor" opacity={0.8} />
                <text
                  x={lx}
                  y={ly + 12}
                  fill="#ffffff"
                  fontSize={21}
                  fontWeight={600}
                  letterSpacing={2.5}
                  style={{ fontFamily: "var(--font-display, sans-serif)" }}
                >
                  {c.cat.toUpperCase()}
                </text>
              </g>
            </g>
          );
        })}
        {categoryCallouts ?? <HeroCategoryCounts categories={categories} />}
      </svg>
      </div>

      {/* The booking links are usable while the browser is still loading scripts and video. */}
      <h1 className="sr-only">
        Camera Hire in London — rent cinema cameras, lenses, lighting, audio and drones from Db Cinema Rentals
      </h1>
      <div
        className="hero-actions-stack relative z-20 flex flex-col items-center px-3 py-4 text-center sm:px-6 [@media(min-width:1024px)_and_(orientation:landscape)]:absolute [@media(min-width:1024px)_and_(orientation:landscape)]:inset-x-0 [@media(min-width:1024px)_and_(orientation:landscape)]:bottom-[9%] [@media(min-width:1024px)_and_(orientation:landscape)]:py-0"
      >
        <p
          className="hero-tagline serif-accent text-[clamp(1.05rem,5vw,1.5rem)] text-white/90 lg:text-5xl"
        >
          the gear that <span className="gradient-text">makes the shot.</span>
        </p>
        <div
          className="mt-3 grid w-full max-w-[28rem] grid-cols-[1.15fr_1fr] items-center justify-items-stretch gap-2 sm:mt-4 sm:flex sm:w-auto sm:max-w-none sm:justify-center sm:gap-2.5 lg:mt-6 lg:gap-3"
        >
          {/* all three are the same frosted material, and none of them move:
              no magnetic lean over the footage, just light and colour */}
          <Link href="/gear" prefetch={false} className="btn-glass btn-glass-accent min-h-11 w-full justify-center whitespace-nowrap px-2 py-2 text-xs sm:w-auto sm:px-5 sm:py-2.5 sm:text-sm lg:px-8 lg:py-3 lg:text-base">
            Book rental gear
            <IconArrowRight className="h-4 w-4" />
          </Link>
          <Link href="/how-it-works" prefetch={false} className="btn-glass min-h-11 w-full justify-center whitespace-nowrap px-2 py-2 text-xs sm:w-auto sm:px-5 sm:py-2.5 sm:text-sm lg:px-8 lg:py-3 lg:text-base">
            How it works
          </Link>
          {/* straight into a live voice call with Gaffer */}
          <GafferCall
            variant="glass"
            label="Call us"
            className="col-span-2 min-h-11 justify-self-center !min-h-11 !px-4 !py-2 !text-xs !font-medium sm:!px-5 sm:!py-2.5 sm:!text-sm lg:!px-8 lg:!py-3 lg:!text-base"
          />
        </div>
        <div data-testid="hero-review-row" className="mt-1.5 flex items-center justify-center gap-1">
        <Link
          href="/#reviews"
          data-testid="hero-review-link"
          prefetch={false}
          className="inline-flex items-center justify-center gap-1.5 px-2 py-0.5 text-[11px] text-white/70 transition-colors hover:text-white"
          aria-label={`Rated ${rating.ratingValue.toFixed(2)} out of 5 from ${rating.reviewCountLabel} renter reviews; read all reviews`}
        >
          <span className="inline-flex gap-0.5 text-accent-300" aria-hidden="true">
            {Array.from({ length: 5 }).map((_, index) => <IconStar key={index} className="h-3 w-3" />)}
          </span>
          <span data-testid="hero-review-summary" className="font-mono text-[10px] sm:text-[11px]">
            <span className="font-semibold text-white">{rating.ratingValue.toFixed(2)}</span>
            <span className="text-white/45"> · </span>
            <span>{rating.reviewCountLabel} renter reviews</span>
          </span>
        </Link>
        <a
          href={REVIEW_SOCIAL.url}
          data-testid="hero-instagram-link"
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Follow @${REVIEW_SOCIAL.handle} on Instagram (opens in a new tab)`}
          className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-white/10 bg-black/30 text-white/60 backdrop-blur-sm transition-colors hover:border-accent-300/50 hover:text-accent-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-300"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-3.5 w-3.5">
            <rect x="3" y="3" width="18" height="18" rx="5" />
            <circle cx="12" cy="12" r="4" />
            <circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
          </svg>
        </a>
        </div>
      </div>
    </>
  );
}
