"use client";
import { useEffect, useRef, useState } from "react";

export function SmartImage({ src, fallbackSources = [], alt = "", className = "", imgClassName = "", fit = "contain", loading = "lazy" }: {
  src: string | null | undefined; fallbackSources?: readonly string[]; alt?: string; className?: string; imgClassName?: string; fit?: "contain" | "cover"; loading?: "lazy" | "eager";
}) {
  const sources = [...new Set([src, ...fallbackSources].filter((s): s is string => typeof s === "string" && !!s.trim()).map(s => s.trim()))];
  return <ImageSources key={JSON.stringify(sources)} sources={sources} alt={alt} className={className} imgClassName={imgClassName} fit={fit} loading={loading} />;
}
function ImageSources({ sources, alt, className, imgClassName, fit, loading }: { sources: string[]; alt: string; className: string; imgClassName: string; fit: "contain" | "cover"; loading: "lazy" | "eager" }) {
  const ref = useRef<HTMLImageElement>(null);
  const [index, setIndex] = useState(0);
  const [loadedSource, setLoadedSource] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const src = sources[index];
  const advance = () => setIndex(current => current === index ? current + 1 : current);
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
      else setIndex(current => current === index ? current + 1 : current);
    } else if (typeof image.decode === "function") {
      void image.decode().then(markLoaded).catch(() => {});
    }
    return () => {
      active = false;
      image.removeEventListener("load", markLoaded);
    };
  }, [index, src]);
  useEffect(() => {
    if (!sources.length || index < sources.length) return;
    const retry = () => {
      setLoadedSource(null);
      setIndex(0);
    };
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [index, sources.length]);
  const loaded = !!src && loadedSource === src;
  return <div aria-busy={hydrated && !!src && !loaded} className={`relative overflow-hidden bg-charcoal-800 ${className}`}>
    {src && !loaded && <div aria-hidden="true" className="absolute inset-0 bg-white/[0.035] motion-safe:animate-pulse" />}
    {!src ? <div role="img" aria-label={alt ? `${alt} — photo unavailable` : "Photo unavailable"} className="absolute inset-0 flex items-center justify-center px-2 text-center text-[10px] text-white/30">
      <span>Listing photo unavailable</span>
    </div> : (
      // eslint-disable-next-line @next/next/no-img-element
      <img key={src} ref={ref} src={src} alt={alt} loading={loading} decoding="async" referrerPolicy="no-referrer" data-image-pending={hydrated && !loaded ? "true" : undefined} style={{ objectFit: fit }} onLoad={(event) => { const image = event.currentTarget; if (image.complete && image.naturalWidth > 0) setLoadedSource(src); }}
        onError={advance}
        className={`smart-img ${loaded ? "loaded" : ""} absolute inset-0 h-full w-full object-cover ${imgClassName}`} />
    )}
  </div>;
}
