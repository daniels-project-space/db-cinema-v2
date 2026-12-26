"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { onAnalyticsConsentChange } from "@/lib/firstPartyAnalytics";
import { trackMetaEvent } from "@/lib/metaPixel";

/** Meta PageView per route after consent. The layout renders this only when a Pixel ID is configured. */
export function MetaPixel() {
  const path = usePathname() || "/";
  useEffect(() => {
    let viewed = false;
    const update = () => { if (!viewed) viewed = trackMetaEvent("PageView"); };
    update();
    return onAnalyticsConsentChange(update);
  }, [path]);
  return null;
}
