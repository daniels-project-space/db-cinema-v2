"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import { firstPartySessionId, onAnalyticsConsentChange, trackFirstPartyEvent } from "@/lib/firstPartyAnalytics";

/** Fire a first-party pageview on every route change. */
export function AnalyticsTracker() {
  const track = useMutation(api.analytics.track);
  const path = usePathname();
  useEffect(() => {
    let reported = false;
    const record = () => {
      if (reported || !firstPartySessionId(path)) return;
      reported = true;
      void trackFirstPartyEvent(track, { type: "view", path }).catch(() => { reported = false; });
    };
    record();
    return onAnalyticsConsentChange(record);
  }, [path, track]);
  return null;
}
