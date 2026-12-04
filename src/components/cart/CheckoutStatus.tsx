"use client";
import { useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import Link from "next/link";
import { legalVersionForPolicy } from "../../../shared/legalVersioning";
import { RENTAL_CHECKOUT_PAUSED_MESSAGE } from "../../../shared/checkoutQuoteGate";
import { COMPANY_CANCELLATION_GUARANTEE_LEGAL_VERSIONS } from "@/lib/legal";
export const CHECKOUT_PAUSED_MESSAGE = RENTAL_CHECKOUT_PAUSED_MESSAGE;
export function useCheckoutStatus(mode: "rental" | "membership" = "rental") {
  const config = useQuery(api.settings.get, {});
  const version = config ? legalVersionForPolicy(config) : null;
  const cancellationProtection = !!config && !!version && (
    config.cancellationProtectionEnabled === true ||
    (COMPANY_CANCELLATION_GUARANTEE_LEGAL_VERSIONS as readonly string[]).includes(version)
  );
  return {
    enabled: mode === "membership" ? config?.checkoutEnabled === true : config?.rentalCheckoutEnabled === true,
    loading: config === undefined,
    cancellationProtection,
    cancellationPolicyVersion: version,
  };
}
export function CheckoutPauseNotice({ loading = false }: { loading?: boolean }) {
  return <p data-testid="checkout-paused-notice" role="status" className="mt-3 rounded-xl border border-amber-300/20 bg-amber-300/5 px-4 py-3 text-sm leading-relaxed text-amber-100/85">{loading ? "Checking checkout availability…" : <>{CHECKOUT_PAUSED_MESSAGE} <Link href="/contact" className="underline underline-offset-4">Contact the team</Link> if you need help.</>}</p>;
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
