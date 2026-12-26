"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { HOURS_SENTENCE } from "@/lib/site";
import { IconPin, IconX } from "@/components/icons";

export const TRAFALGAR_ADDRESS = "Trafalgar Square, London WC2N 5DN";
const query = encodeURIComponent(TRAFALGAR_ADDRESS);
export const TRAFALGAR_MAP_EMBED_URL = `https://www.google.com/maps?q=${query}&z=16&output=embed`;
export const TRAFALGAR_MAP_OPEN_URL = `https://www.google.com/maps/search/?api=1&query=${query}`;
export const TRAFALGAR_TUBE_STATIONS = ["Charing Cross", "Leicester Square", "Embankment"] as const;

function OpenInMapsLink({ className = "" }: { className?: string }) {
  return (
    <a
      data-testid="trafalgar-open-maps"
      href={TRAFALGAR_MAP_OPEN_URL}
      target="_blank"
      rel="noopener noreferrer"
      className={`inline-flex min-h-11 items-center gap-2 rounded-xl border border-accent-300/35 bg-accent-300/10 px-4 py-2 text-sm font-medium text-accent-100 transition hover:border-accent-200/70 hover:bg-accent-300/20 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent-300 ${className}`}
    >
      Open in Google Maps
      <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="size-4 shrink-0">
        <path d="M6 14 14 6M7 6h7v7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </a>
  );
}

function TrafalgarMapDialog({ onClose }: { onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      previous?.focus();
    };
  }, [onClose]);

  return createPortal(
    <div
      data-testid="trafalgar-map-overlay"
      className="fixed inset-0 z-[160] flex items-center justify-center bg-black/80 p-3 backdrop-blur-xl sm:p-6"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="trafalgar-map-title"
        className="relative w-full max-w-4xl overflow-hidden rounded-3xl border border-white/10 bg-[#0d0f12] shadow-[0_28px_90px_-40px_rgba(0,0,0,.95)]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 p-4 sm:p-6">
          <div>
            <div className="hud-label !text-accent-400/90">Pickup &amp; return</div>
            <h2 id="trafalgar-map-title" className="mt-1 font-display text-xl font-semibold text-white sm:text-2xl">Trafalgar Square, central London</h2>
            <p className="mt-1 text-sm text-white/60">{TRAFALGAR_ADDRESS} · {HOURS_SENTENCE}</p>
          </div>
          <button
            ref={closeRef}
            type="button"
            data-testid="trafalgar-map-close"
            onClick={onClose}
            aria-label="Close map"
            className="shrink-0 rounded-full border border-white/15 bg-black/40 p-2 text-white/75 transition hover:border-white/35 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-300"
          >
            <IconX className="h-5 w-5" />
          </button>
        </div>
        <iframe
          title="Map of Trafalgar Square, London WC2N"
          src={TRAFALGAR_MAP_EMBED_URL}
          loading="lazy"
          referrerPolicy="no-referrer-when-downgrade"
          className="h-[55vh] min-h-[280px] w-full border-y border-white/10 bg-[#101013]"
          allowFullScreen
        />
        <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <p data-testid="trafalgar-tube-stations" className="text-xs leading-5 text-white/60 sm:text-sm">
            <span className="font-mono uppercase tracking-[.14em] text-white/45">Nearest Tube</span>{" "}
            {TRAFALGAR_TUBE_STATIONS.join(" · ")}
          </p>
          <OpenInMapsLink />
        </div>
      </div>
    </div>,
    document.body,
  );
}

function useMapOverlay() {
  const [open, setOpen] = useState(false);
  const close = useRef(() => setOpen(false)).current;
  return { open, show: () => setOpen(true), dialog: open ? <TrafalgarMapDialog onClose={close} /> : null };
}

/** Full-tile hit area for the top Trafalgar Square trust tile. */
export function TrafalgarMapTrigger({ children }: { children?: ReactNode }) {
  const { open, show, dialog } = useMapOverlay();
  return (
    <>
      <button
        type="button"
        data-testid="trafalgar-tile-trigger"
        onClick={show}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Open a larger London map of our Trafalgar Square pickup point"
        className="absolute inset-0 z-20 cursor-zoom-in rounded-2xl focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-300"
      >
        {children}
      </button>
      {dialog}
    </>
  );
}

/** Lazy, framed map card near the bottom of the landing page. */
export function TrafalgarMapCutout() {
  const { open, show, dialog } = useMapOverlay();
  return (
    <section aria-labelledby="trafalgar-cutout-title" data-testid="trafalgar-map-cutout" className="section-window px-4 pb-12 sm:px-6 sm:pb-20">
      <div className="mx-auto grid max-w-6xl overflow-hidden rounded-[2rem] border border-white/10 bg-[#0d0f12] shadow-[0_28px_90px_-48px_rgba(0,0,0,.9)] lg:grid-cols-[.8fr_1.2fr]">
        <div className="p-5 sm:p-10">
          <div className="hud-label !text-accent-400/90">Find us</div>
          <h2 id="trafalgar-cutout-title" className="mt-2 font-display text-2xl font-semibold text-white sm:text-3xl">
            Pick up at <span className="serif-accent gradient-text">Trafalgar Square</span>
          </h2>
          <p className="mt-3 flex items-start gap-2 text-sm text-white/70"><IconPin className="mt-0.5 h-4 w-4 shrink-0 text-accent-300" />{TRAFALGAR_ADDRESS}</p>
          <p className="mt-2 text-sm text-white/60">Pickup &amp; return {HOURS_SENTENCE}. Exact meeting point follows confirmation.</p>
          <p className="mt-2 text-xs text-white/45">Nearest Tube: {TRAFALGAR_TUBE_STATIONS.join(" · ")}</p>
          <div className="mt-6 flex flex-wrap gap-3">
            <button
              type="button"
              data-testid="trafalgar-cutout-expand"
              onClick={show}
              aria-haspopup="dialog"
              aria-expanded={open}
              className="inline-flex min-h-11 items-center rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-sm font-medium text-white/85 transition hover:border-white/35 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent-300"
            >
              Expand map
            </button>
            <OpenInMapsLink />
          </div>
        </div>
        <div className="relative min-h-[260px] border-t border-white/10 lg:border-l lg:border-t-0">
          <iframe
            title="Map of Trafalgar Square pickup area, London WC2N"
            src={TRAFALGAR_MAP_EMBED_URL}
            loading="lazy"
            referrerPolicy="no-referrer-when-downgrade"
            className="absolute inset-0 h-full w-full bg-[#101013] [filter:grayscale(.35)_contrast(1.05)_brightness(.85)]"
          />
        </div>
      </div>
      {dialog}
    </section>
  );
}
