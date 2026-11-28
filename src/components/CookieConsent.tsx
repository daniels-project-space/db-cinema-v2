"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { applyConsent, isAdminPath, readConsent, trackPageView, type ConsentChoice } from "@/lib/analytics";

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
  const [choice, setChoice] = useState<ConsentChoice | null | undefined>(undefined);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setChoice(readConsent());
    const show = () => setOpen(true);
    window.addEventListener(OPEN_COOKIE_SETTINGS_EVENT, show);
    return () => window.removeEventListener(OPEN_COOKIE_SETTINGS_EVENT, show);
  }, []);

  if (isAdminPath(path) || choice === undefined || (choice !== null && !open)) return null;

  function choose(next: ConsentChoice) {
    applyConsent(next);
    setChoice(next);
    setOpen(false);
    if (next === "granted") trackPageView(window.location.pathname || "/");
  }

  return (
    <div className="fixed inset-x-0 bottom-0 z-[80] px-4 pb-4 sm:px-6">
      <div
        role="dialog"
        aria-labelledby="cookie-consent-title"
        className="mx-auto flex max-w-3xl flex-col gap-4 rounded-2xl border border-white/10 bg-charcoal-900 p-4 shadow-[0_20px_60px_-24px_rgba(0,0,0,0.85)] sm:flex-row sm:items-end sm:p-5"
      >
        <div className="min-w-0 flex-1">
          <p id="cookie-consent-title" className="hud-label !text-accent-400/90">Cookies</p>
          <p className="mt-2 text-sm leading-relaxed text-white/70">
            Analytics stay off until you choose. Accept all lets Google Analytics measure page views, your kit, checkout and enquiries. Reject keeps that measurement off.{" "}
            <Link href="/legal/privacy" className="text-accent-300 underline underline-offset-2 hover:text-accent-200">
              Privacy policy
            </Link>
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <button
            type="button"
            className="rounded-full border border-white/15 px-4 py-2.5 text-sm text-white/80 transition hover:border-white/30 hover:text-white"
            onClick={() => choose("denied")}
          >
            Reject
          </button>
          <button type="button" className="btn-primary px-4 py-2.5 text-sm" onClick={() => choose("granted")}>
            Accept all
          </button>
        </div>
      </div>
    </div>
  );
}
