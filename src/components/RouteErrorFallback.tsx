"use client";

import { useEffect } from "react";
import { reportClientError } from "@/lib/reportClientError";

type Action = { label: string; href: string };

/** Shared route-level error screen: reports the crash once, then offers a retry and safe exits. */
export function RouteErrorFallback({ error, reset, title, body, actions }: {
  error: Error & { digest?: string };
  reset: () => void;
  title: string;
  body: string;
  actions: Action[];
}) {
  useEffect(() => {
    reportClientError("route", error, { digest: error.digest });
  }, [error]);

  return (
    <div role="alert" className="flex min-h-[60vh] flex-col items-center justify-center px-6 text-center">
      <div className="font-display text-2xl font-bold text-white/90">{title}</div>
      <p className="mt-2 max-w-md text-sm text-white/50">{body}</p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          onClick={reset}
          className="press rounded-full bg-accent-500 px-5 py-2 text-sm font-medium text-white hover:bg-accent-600"
        >
          Try again
        </button>
        {actions.map(action => (
          <a key={action.href} href={action.href} className="rounded-full border border-white/15 px-5 py-2 text-sm font-medium text-white/70 hover:text-white">
            {action.label}
          </a>
        ))}
      </div>
    </div>
  );
}
