"use client";

import { useEffect, useState } from "react";
import { londonDateKey, nextLondonDay } from "../../../shared/sameDayRentalFee";

const HOUR_MS = 60 * 60 * 1000;
const pickupClockHour = (now: number) => now - now % HOUR_MS;
const nextPickupClockHour = (now: number) => pickupClockHour(now) + HOUR_MS;

function useRentalClock<T>(valueAt: (now: number) => T, nextUpdate: (now: number) => number) {
  const [value, setValue] = useState(() => valueAt(Date.now()));

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      clearTimeout(timer);
      const now = Date.now();
      setValue(valueAt(now));
      timer = setTimeout(refresh, Math.max(1, nextUpdate(now) - now));
    };
    refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [valueAt, nextUpdate]);

  return value;
}

export function useLondonRentalDay() {
  return useRentalClock(londonDateKey, nextLondonDay);
}

export function useRentalPickupClockHour() {
  return useRentalClock(pickupClockHour, nextPickupClockHour);
}
