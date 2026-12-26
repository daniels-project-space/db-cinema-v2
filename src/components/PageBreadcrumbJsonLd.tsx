"use client";

import { usePathname } from "next/navigation";
import { breadcrumbJsonLd, breadcrumbTrail } from "@/lib/breadcrumbs";
import { SITE_URL } from "@/lib/site";

/** BreadcrumbList JSON-LD for public non-gear pages, rendered into each page's static HTML. */
export function PageBreadcrumbJsonLd() {
  const trail = breadcrumbTrail(usePathname() || "/");
  if (!trail) return null;
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd(trail, SITE_URL)).replace(/</g, "\\u003c") }} />;
}
