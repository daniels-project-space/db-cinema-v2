"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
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
  const accountInline = path === "/account";
  const inline = path === "/checkout" || accountInline;
  const [accountTarget, setAccountTarget] = useState<HTMLElement | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const [choice, setChoice] = useState<ConsentChoice | null | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [coveredByMobileMenu, setCoveredByMobileMenu] = useState(false);
  const [coveredByChat, setCoveredByChat] = useState(false);

  useEffect(() => {
    if (!accountInline) { setAccountTarget(null); return; }
    const update = () => setAccountTarget(document.getElementById("account-cookie-consent"));
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [accountInline]);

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
    const updateChatState = (event: Event) => setCoveredByChat(Boolean((event as CustomEvent<{ open?: boolean }>).detail?.open));
    window.addEventListener("dbc:gaffer-chat-open", updateChatState);
    return () => window.removeEventListener("dbc:gaffer-chat-open", updateChatState);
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

  useEffect(() => {
    const element = container.current;
    if (!element || inline || coveredByMobileMenu || coveredByChat) return;
    const updateSpace = () => {
      document.documentElement.style.setProperty("--cookie-consent-space", `${Math.ceil(element.getBoundingClientRect().height + 24)}px`);
      window.dispatchEvent(new Event("dbc:cookie-consent-layout"));
    };
    updateSpace();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(updateSpace);
    observer?.observe(element);
    window.addEventListener("resize", updateSpace);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", updateSpace);
      document.documentElement.style.removeProperty("--cookie-consent-space");
      window.dispatchEvent(new Event("dbc:cookie-consent-layout"));
    };
  }, [inline, coveredByMobileMenu, coveredByChat, choice, open]);

  if ((accountInline && !accountTarget) || isAdminPath(path) || choice === undefined || (choice !== null && !open)) return null;

  function choose(next: ConsentChoice) {
    applyConsent(next);
    setChoice(next);
    setOpen(false);
  }

  const notice = (
    <div ref={container} className={inline
      ? "relative z-10 mx-auto w-full max-w-xl px-4 py-4"
      : "pointer-events-none fixed inset-x-3 z-[80] sm:inset-x-auto sm:right-4 sm:w-80"
    }
      style={inline ? undefined : { bottom: "calc(max(0.75rem, env(safe-area-inset-bottom)) + var(--cookie-consent-dock-offset, 0px))" }}
      data-testid="cookie-consent-container"
      aria-hidden={coveredByMobileMenu || coveredByChat}
      inert={coveredByMobileMenu || coveredByChat}
      hidden={coveredByMobileMenu || coveredByChat}>
      <div
        ref={panel}
        role={inline ? "region" : "dialog"}
        tabIndex={inline ? -1 : undefined}
        aria-labelledby="cookie-consent-title"
        className="pointer-events-auto rounded-2xl border border-white/10 bg-charcoal-900 p-3 shadow-[0_20px_60px_-24px_rgba(0,0,0,0.85)] sm:p-4"
      >
        <p id="cookie-consent-title" className="hud-label !text-accent-400/90">Cookies</p>
        <p className="mt-1.5 text-xs leading-snug text-white/70">
          Analytics stay off until you choose.{" "}
          <Link href="/legal/privacy" className="text-accent-300 underline underline-offset-2 hover:text-accent-200">
            Privacy policy
          </Link>
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            className="min-h-11 flex-1 rounded-full border border-white/15 px-3 py-2 text-sm text-white/80 transition hover:border-white/30 hover:text-white sm:flex-none"
            onClick={() => choose("denied")}
          >
            Reject
          </button>
          <button type="button" className="btn-primary min-h-11 flex-1 justify-center px-3 py-2 text-sm sm:flex-none" onClick={() => choose("granted")}>
            Accept all
          </button>
        </div>
      </div>
    </div>
  );
  return accountInline && accountTarget ? createPortal(notice, accountTarget) : notice;
}
