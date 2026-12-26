"use client";

import { useEffect, useState } from "react";
import { api } from "@cvx/_generated/api";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { resolveHolidayHours, type HolidayHoursConfig, type HolidayHoursStored } from "@/lib/holidayHours";

/** Live holiday config from Convex settings, falling back to the built-in values until loaded or when unset. */
export function useHolidayHours(): HolidayHoursConfig {
  const { data } = useOptionalConvexQuery(api.settings.get, {});
  const stored = (data as { holidayHours?: HolidayHoursStored } | null | undefined)?.holidayHours ?? null;
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const read = () => setNow(new Date());
    read();
    const id = window.setInterval(read, 60_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") read();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  // Before mount, hide so a static build cannot freeze the notice on.
  const config = resolveHolidayHours(stored, now ?? new Date());
  return now ? config : { ...config, visible: false };
}
