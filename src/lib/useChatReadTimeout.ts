"use client";

import { useEffect, useState } from "react";

export function useChatReadTimeout(waitingFor: string | null) {
  const [expiredRead, setExpiredRead] = useState<string | null>(null);
  useEffect(() => {
    setExpiredRead(null);
    if (!waitingFor) return;
    const timer = setTimeout(() => setExpiredRead(waitingFor), 15_000);
    return () => clearTimeout(timer);
  }, [waitingFor]);
  return waitingFor !== null && waitingFor === expiredRead;
}
