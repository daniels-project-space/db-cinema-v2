"use client";

import { useEffect, useState } from "react";
import { useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";

export function PrivateVerificationPortrait({ token, accountId, className }: { token: string; accountId: string; className?: string }) {
  const [refresh, setRefresh] = useState(() => Math.floor(Date.now() / 60000));
  const portrait = useQuery(api.privateVerificationPortrait.selected, { token, accountId: accountId as any, refresh });
  const documentId = portrait?.documentId;
  useEffect(() => {
    const timer = setInterval(() => setRefresh(Math.floor(Date.now() / 60000)), 60000);
    return () => clearInterval(timer);
  }, []);
  return documentId ? <PrivatePortraitImage
    key={JSON.stringify([token, accountId, documentId])} token={token}
    accountId={accountId} documentId={documentId} className={className}
  /> : null;
}

function PrivatePortraitImage({ token, accountId, documentId, className }: {
  token: string;
  accountId: string;
  documentId: string;
  className?: string;
}) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const origin = process.env.NEXT_PUBLIC_CONVEX_SITE_URL;
    if (!origin) return;
    const controller = new AbortController();
    let objectUrl: string | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    async function readPortrait(canRetry: boolean) {
      try {
        const response = await fetch(`${origin}/admin-private-portrait`, {
          method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ accountId, documentId }), cache: "no-store",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        });
        if (!response.ok) {
          if (response.status < 500 && response.status !== 429) return;
          throw new Error("Portrait is temporarily unavailable");
        }
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        const preview = new Image();
        preview.src = objectUrl;
        await preview.decode();
        if (!controller.signal.aborted) setUrl(objectUrl);
      } catch {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        objectUrl = undefined;
        if (canRetry && !controller.signal.aborted) retry = setTimeout(() => void readPortrait(false), 1000);
      }
    }
    void readPortrait(true);
    return () => {
      controller.abort();
      clearTimeout(retry);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [token, accountId, documentId]);
  return url ? <img src={url} alt="Private verification portrait" className={className} /> : null;
}
