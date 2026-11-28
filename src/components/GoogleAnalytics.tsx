"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { contactLinkFromHref, ensureGoogleAnalytics, isAdminPath, trackContactClick, trackPageView } from "@/lib/analytics";

/** SPA page views and contact-link clicks. The root layout loads the tag. */
export function GoogleAnalytics() {
  const path = usePathname() || "/";

  useEffect(() => {
    if (isAdminPath(path)) return;
    ensureGoogleAnalytics();
    trackPageView(path);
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
