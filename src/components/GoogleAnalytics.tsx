"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { contactLinkFromHref, ensureGoogleAnalytics, isAdminPath, trackContactClick, trackPageView } from "@/lib/analytics";

import { onAnalyticsConsentChange } from "@/lib/firstPartyAnalytics";

/** SPA page views and contact-link clicks after explicit analytics consent. */
export function GoogleAnalytics() {
  const path = usePathname() || "/";

  useEffect(() => {
    let viewed = false;
    const update = () => {
      ensureGoogleAnalytics();
      if (!viewed && !isAdminPath(path)) viewed = trackPageView(path);
    };
    update();
    return onAnalyticsConsentChange(update);
  }, [path]);

  useEffect(() => {
    function onClick(event: MouseEvent) {
      if (isAdminPath(window.location.pathname)) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest("a[href]");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      const link = contactLinkFromHref(anchor.getAttribute("href") || "");
      if (link) trackContactClick(link);
    }
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  return null;
}
