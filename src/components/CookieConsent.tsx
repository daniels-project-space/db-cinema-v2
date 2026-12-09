"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { applyConsent, isAdminPath, readConsent, type ConsentChoice } from "@/lib/analytics";
import { onAnalyticsConsentChange } from "@/lib/firstPartyAnalytics";

export const OPEN_COOKIE_SETTINGS_EVENT = "dbc:open-cookie-settings";

export function CookieSettingsButton({ className = "" }: { className?: string }) {
  return (
    <button
      type="button"
      className={className}
      onClick={() => window.dispatchEvent(new Event(OPEN_COOKIE_SETTINGS_EVENT))}
    >
      Cookie settings
    </button>
  );
}

export function CookieConsent() {
  const path = usePathname() || "/";
  const inline = path === "/checkout";
  const panel = useRef<HTMLDivElement>(null);
  const [choice, setChoice] = useState<ConsentChoice | null | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [coveredByMobileMenu, setCoveredByMobileMenu] = useState(false);

  useEffect(() => {
    setChoice(readConsent());
    const show = () => setOpen(true);
    window.addEventListener(OPEN_COOKIE_SETTINGS_EVENT, show);
    const unsubscribe = onAnalyticsConsentChange(() => setChoice(readConsent()));
    return () => {
      window.removeEventListener(OPEN_COOKIE_SETTINGS_EVENT, show);
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    const updateMenuState = (event: Event) => {
      setCoveredByMobileMenu(Boolean((event as CustomEvent<{ open?: boolean }>).detail?.open));
    };
    window.addEventListener("dbc:mobile-menu-open", updateMenuState);
    return () => window.removeEventListener("dbc:mobile-menu-open", updateMenuState);
  }, []);

  useEffect(() => {
    if (open && inline) panel.current?.focus();
  }, [open, inline]);

  if (isAdminPath(path) || choice === undefined || (choice !== null && !open)) return null;

  function choose(next: ConsentChoice) {
    applyConsent(next);
    setChoice(next);
    setOpen(false);
  }

  return (
    <div className={inline
      ? "relative z-10 mx-auto w-full max-w-xl px-4 py-4"
      : "pointer-events-none fixed bottom-3 left-3 z-[80] w-32 sm:bottom-4 sm:left-auto sm:right-4 sm:w-80"}
      aria-hidden={coveredByMobileMenu}
      inert={coveredByMobileMenu}>
      <div
        ref={panel}
        role={inline ? "region" : "dialog"}
        tabIndex={inline ? -1 : undefined}
        aria-labelledby="cookie-consent-title"
        className="pointer-events-auto rounded-2xl border border-white/10 bg-charcoal-900 p-3 shadow-[0_20px_60px_-24px_rgba(0,0,0,0.85)]"
      >
        <p id="cookie-consent-title" className="hud-label !text-accent-400/90">Cookies</p>
        <p className="mt-1.5 text-xs leading-snug text-white/70">
          Analytics stay off until you choose.{" "}
          <Link href="/legal/privacy" className="text-accent-300 underline underline-offset-2 hover:text-accent-200">
            Privacy policy
          </Link>
        </p>
        <div className="mt-2 flex flex-col gap-1.5 sm:flex-row">
          <button
            type="button"
            className="rounded-full border border-white/15 px-2 py-2 text-xs text-white/80 transition hover:border-white/30 hover:text-white"
            onClick={() => choose("denied")}
          >
            Reject
          </button>
          <button type="button" className="btn-primary px-2 py-2 text-xs" onClick={() => choose("granted")}>
            Accept all
          </button>
        </div>
      </div>
    </div>
  );
}
