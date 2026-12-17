"use client";

import { useEffect, useState } from "react";
import { useConvex } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";

const expiryRetryDelays = [1000, 2000, 4000];

/** A distinct refresh key bypasses the subscription cache. Expiry is still
 * decided by the server, because a reactive query alone has no ticking clock. */
export function useCreditBalance(token: string | null, refreshAt?: number) {
  const client = useConvex();
  const { data: live, failed } = useOptionalConvexQuery(api.accountCredits.balance,
    token ? { token, ...(refreshAt === undefined ? {} : { refreshAt }) } : "skip");
  const key = JSON.stringify([token, refreshAt, live]);
  const [read, setRead] = useState<{ key: string; value: typeof live; retryExpiry?: number } | null>(null);
  const currentRead = read?.key === key ? read : null;
  const balance = currentRead ? currentRead.value : live;
  const expiry = currentRead?.retryExpiry ?? balance?.nextExpiry;

  useEffect(() => {
    if (!token || !expiry) return;
    let active = true;
    let refreshing = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout>;

    const refresh = async () => {
      if (!active || refreshing || Date.now() < expiry) return;
      clearTimeout(timer);
      refreshing = true;
      let value: typeof live;
      try {
        value = await client.query(api.accountCredits.balance, { token, refreshAt: Date.now() });
      } catch {
        value = undefined;
      }
      refreshing = false;
      if (!active) return;

      const needsRetry = !value || value.status === "unavailable" || value.nextExpiry === expiry;
      setRead({ key, value, retryExpiry: needsRetry ? expiry : undefined });
      if (needsRetry && attempt < expiryRetryDelays.length) {
        timer = setTimeout(() => void refresh(), expiryRetryDelays[attempt++]);
      }
    };

    const scheduleExpiry = () => {
      timer = setTimeout(() => {
        if (Date.now() < expiry) scheduleExpiry();
        else void refresh();
      }, Math.min(2147483647, Math.max(1, expiry - Date.now() + 1)));
    };
    scheduleExpiry();

    const resume = () => {
      if (document.visibilityState !== "visible" || refreshing || Date.now() < expiry) return;
      attempt = 0;
      void refresh();
    };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    return () => {
      active = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
    };
  }, [token, key, expiry, client]);

  return failed ? {
    accountId: null,
    status: "unavailable" as const,
    available: null,
    refundAvailable: null,
    earnedAvailable: null,
    nextExpiry: null,
    recentIssue: null,
  } : balance;
}
