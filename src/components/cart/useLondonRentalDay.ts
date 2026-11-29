"use client";

import { useEffect, useState } from "react";
import { londonDateKey, nextLondonDay } from "../../../shared/sameDayRentalFee";

export function useLondonRentalDay() {
  const [day, setDay] = useState(() => londonDateKey(Date.now()));

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      clearTimeout(timer);
      const now = Date.now();
      setDay(londonDateKey(now));
      timer = setTimeout(refresh, Math.max(1, nextLondonDay(now) - now));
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
  }, []);

  return day;
}
