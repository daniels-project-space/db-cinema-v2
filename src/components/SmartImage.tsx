"use client";
import { useCallback, useEffect, useRef, useState } from "react";

export function SmartImage({ src, fallbackSources = [], alt = "", className = "", imgClassName = "", fit = "contain", loading = "lazy", compactFallback = false }: {
  src: string | null | undefined; fallbackSources?: readonly string[]; alt?: string; className?: string; imgClassName?: string; fit?: "contain" | "cover"; loading?: "lazy" | "eager"; compactFallback?: boolean;
}) {
  const sources = [...new Set([src, ...fallbackSources].filter((s): s is string => typeof s === "string" && !!s.trim()).map(s => s.trim()))];
  return <ImageSources key={JSON.stringify(sources)} sources={sources} alt={alt} className={className} imgClassName={imgClassName} fit={fit} loading={loading} compactFallback={compactFallback} />;
}
function ImageSources({ sources, alt, className, imgClassName, fit, loading, compactFallback }: { sources: string[]; alt: string; className: string; imgClassName: string; fit: "contain" | "cover"; loading: "lazy" | "eager"; compactFallback: boolean }) {
  const ref = useRef<HTMLImageElement>(null);
  const [index, setIndex] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [loadedSource, setLoadedSource] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const src = sources[index];
  const handledFailure = useRef<string | null>(null);
  const failureKey = `${index}:${src ?? ""}:${attempt}`;
  const advance = useCallback(() => {
    if (!src || handledFailure.current === failureKey) return;
    handledFailure.current = failureKey;
    setLoadedSource(null);
    if (attempt === 0) {
      // Storage/CDN URLs can fail transiently while the renter is online.
      // Retry the same real listing photo once before falling back to another
      // catalogue angle or showing the unavailable state.
      setAttempt(1);
      return;
    }
    setAttempt(0);
    setIndex(current => current === index ? current + 1 : current);
  }, [attempt, failureKey, index, src]);
  useEffect(() => {
    setHydrated(true);
    const image = ref.current;
    if (!image) return;
    let active = true;
    const markLoaded = () => {
      if (active && image.complete && image.naturalWidth > 0) setLoadedSource(src);
    };
    image.addEventListener("load", markLoaded);
    if (image.complete) {
      if (image.naturalWidth > 0) markLoaded();
      else advance();
    } else if (typeof image.decode === "function") {
      void image.decode().then(markLoaded).catch(() => {});
    }
    return () => {
      active = false;
      image.removeEventListener("load", markLoaded);
    };
  }, [advance, index, src, attempt]);
  useEffect(() => {
    if (!sources.length || index < sources.length) return;
    const retry = () => {
      setLoadedSource(null);
      setAttempt(0);
      handledFailure.current = null;
      setIndex(0);
    };
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [index, sources.length]);
  const loaded = !!src && loadedSource === src;
  return <div aria-busy={hydrated && !!src && !loaded} className={`relative overflow-hidden bg-charcoal-800 ${className}`}>
    {src && !loaded && <div aria-hidden="true" className="absolute inset-0 bg-white/[0.035] motion-safe:animate-pulse" />}
    {!src ? <div role="img" aria-label={alt ? `${alt} — photo unavailable` : "Photo unavailable"} className={`absolute inset-0 flex justify-center text-center ${compactFallback ? "items-start px-0.5 pt-1.5 text-[9px] leading-none text-white/65" : "items-center px-2 text-[10px] text-white/30"}`}>
      <span>{compactFallback ? "No photo" : "Listing photo unavailable"}</span>
    </div> : (
      // eslint-disable-next-line @next/next/no-img-element
      <img key={`${src}:${attempt}`} ref={ref} src={src} alt={alt} loading={loading} decoding="async" referrerPolicy="no-referrer" data-image-pending={hydrated && !loaded ? "true" : undefined} style={{ objectFit: fit }} onLoad={(event) => { const image = event.currentTarget; if (image.complete && image.naturalWidth > 0) setLoadedSource(src); }}
        onError={advance}
        className={`smart-img ${loaded ? "loaded" : ""} absolute inset-0 h-full w-full object-cover ${imgClassName}`} />
    )}
  </div>;
}
