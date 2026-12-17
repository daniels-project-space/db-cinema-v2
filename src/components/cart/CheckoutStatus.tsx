"use client";
import { useEffect, useState } from "react";
import { api } from "@cvx/_generated/api";
import Link from "next/link";
import { legalVersionForPolicy } from "../../../shared/legalVersioning";
import { RENTAL_CHECKOUT_PAUSED_MESSAGE } from "../../../shared/checkoutQuoteGate";
import { COMPANY_CANCELLATION_GUARANTEE_LEGAL_VERSIONS } from "@/lib/legal";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { CHECKOUT_READ_TIMEOUT_MS } from "@/lib/withCheckoutReadDeadline";
export const CHECKOUT_PAUSED_MESSAGE = RENTAL_CHECKOUT_PAUSED_MESSAGE;
export function useCheckoutStatus(mode: "rental" | "membership" = "rental") {
  const [readAttempt, setReadAttempt] = useState(0);
  const { data: config, failed } = useOptionalConvexQuery(api.settings.get, readAttempt ? { readAttempt } : {});
  const [timedOutAttempt, setTimedOutAttempt] = useState<number | null>(null);
  useEffect(() => {
    if (failed || config !== undefined) return;
    setTimedOutAttempt(null);
    const timer = setTimeout(() => setTimedOutAttempt(readAttempt), CHECKOUT_READ_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [config, failed, readAttempt]);
  const retryAvailable = failed || (config === undefined && timedOutAttempt === readAttempt);
  const version = config ? legalVersionForPolicy(config) : null;
  const cancellationProtection = !!config && !!version && (
    config.cancellationProtectionEnabled === true ||
    (COMPANY_CANCELLATION_GUARANTEE_LEGAL_VERSIONS as readonly string[]).includes(version)
  );
  return {
    settings: config,
    enabled: mode === "membership" ? config?.checkoutEnabled === true : config?.rentalCheckoutEnabled === true,
    loading: config === undefined && !retryAvailable,
    retry: retryAvailable ? () => setReadAttempt(attempt => attempt + 1) : undefined,
    cancellationProtection,
    cancellationPolicyVersion: version,
  };
}
export function CheckoutPauseNotice({ loading = false, retry, quotePaused = false }: { loading?: boolean; retry?: () => void; quotePaused?: boolean }) {
  if (retry) return <div data-testid="checkout-paused-notice" className="mt-3 rounded-xl border border-amber-300/20 bg-amber-300/5 px-4 py-3 text-sm text-amber-100/85">
    <p role="status">{quotePaused ? CHECKOUT_PAUSED_MESSAGE : "We couldn’t check whether checkout is available. Your basket is saved."}</p>
    <button type="button" onClick={retry} className="min-h-11 font-medium underline underline-offset-4">Retry checkout status</button>
    <Link href="/contact" className="ml-3 inline-flex min-h-11 items-center underline underline-offset-4">Contact the team</Link>
  </div>;
  return <p data-testid="checkout-paused-notice" role="status" className="mt-3 rounded-xl border border-amber-300/20 bg-amber-300/5 px-4 py-3 text-sm leading-relaxed text-amber-100/85">{loading ? (quotePaused ? "Rechecking checkout availability…" : "Checking checkout availability…") : <>{CHECKOUT_PAUSED_MESSAGE} <Link href="/contact" className="underline underline-offset-4">Contact the team</Link> if you need help.</>}</p>;
}

export function CancellationProtectionSummary({
  enabled,
  version,
  testId = "cancellation-protection-summary",
}: {
  enabled: boolean;
  version?: string | null;
  testId?: string;
}) {
  if (!enabled) return null;
  return <p data-testid={testId} className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-300/15 bg-sky-300/[.045] px-3 py-2 text-xs">
    <Link href={`/legal/cancellation${version ? `?version=${encodeURIComponent(version)}` : ""}`} className="inline-flex min-h-11 items-center gap-1 font-medium text-sky-300 underline decoration-sky-300/50 underline-offset-4 hover:text-sky-200 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-sky-200">Cancellation protection <strong className="font-semibold">Free</strong></Link>
  </p>;
}
