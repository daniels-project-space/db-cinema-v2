"use client";
import { useEffect } from "react";
import { useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";

/** While an open chat is visible, tell the server the renter is here (pauses reply emails and nudges). */
export function useChatPresence(token: string | null | undefined, bookingId: string | null | undefined, open: boolean) {
  const mark = useMutation(api.unifiedContact.markChatActive);
  useEffect(() => {
    if (!token || !open) return;
    let stopped = false;
    const beat = () => {
      if (stopped || document.visibilityState !== "visible") return;
      void mark({ token, ...(bookingId ? { bookingId: bookingId as any } : {}) }).catch(() => {});
    };
    beat();
    const timer = setInterval(beat, 60_000);
    document.addEventListener("visibilitychange", beat);
    return () => { stopped = true; clearInterval(timer); document.removeEventListener("visibilitychange", beat); };
  }, [token, bookingId, open, mark]);
}
