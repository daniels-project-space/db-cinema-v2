"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { fetchRentalDocument } from "@/lib/fetchRentalDocument";
import { withActionDeadline } from "@/lib/withActionDeadline";

type BookingDownloadProps = {
  bookingId: string;
  token: string;
  label: string;
  className?: string;
  ariaLabel?: string;
  expectedAccountId?: string;
  fetchIdentityToken?: () => Promise<string | null>;
} & ({ kind: "price-adjustment"; adjustmentId: string; receiptId?: never } | { kind: "delivery" | "delivery-receipt"; receiptId: string; adjustmentId?: never } | { kind: "invoice" | "return" | "calendar"; adjustmentId?: never; receiptId?: never });

export function AuthenticatedBookingDownload(props: BookingDownloadProps) {
  const { bookingId, token, kind, expectedAccountId, adjustmentId, receiptId } = props;
  const scope = JSON.stringify([bookingId, token, kind, expectedAccountId, adjustmentId, receiptId]);
  return <ScopedBookingDownload key={scope} {...props} />;
}

function ScopedBookingDownload({ bookingId, token, kind, label, className, ariaLabel, expectedAccountId, adjustmentId, receiptId, fetchIdentityToken }: BookingDownloadProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    return () => { request.current?.abort(); request.current = null; };
  }, []);

  async function download() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError(null);
    let responseStatus: number | undefined;
    try {
      const calendar = kind === "calendar";
      const path = calendar ? "booking-ics" : "invoice";
      const params = new URLSearchParams();
      if (kind === "return") params.set("phase", "return");
      if (kind === "price-adjustment" && adjustmentId) {
        params.set("phase", kind);
        params.set("adjustmentId", adjustmentId);
      }
      if (kind === "delivery" || kind === "delivery-receipt") {
        params.set("phase", kind === "delivery" ? "staff-delivery-receipt" : "delivery-receipt");
        params.set("receiptId", receiptId);
      }
      if (!calendar && expectedAccountId) params.set("expectedAccountId", expectedAccountId);
      const suffix = params.size ? `?${params}` : "";
      let requestHeaders: HeadersInit | undefined;
      if (kind === "delivery" && fetchIdentityToken) {
        const identity = await withActionDeadline(fetchIdentityToken(), "Document sign-in check timed out");
        controller.signal.throwIfAborted();
        if (!identity) { responseStatus = 401; throw Error("Admin session unavailable"); }
        requestHeaders = { Authorization: `Bearer ${identity}`, "X-DBC-Admin-Session": token };
      }
      const blob = await fetchRentalDocument(
        `/api/${path}/${encodeURIComponent(bookingId)}${suffix}`, token, controller, calendar ? "calendar" : "pdf",
        response => { responseStatus = response.status; }, requestHeaders,
      );
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `DB-Cinema-${kind}-${(adjustmentId ?? receiptId ?? bookingId).slice(-8)}.${calendar ? "ics" : "pdf"}`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      if (request.current === controller) {
        const detail = responseStatus === 401
          ? "Sign in again before downloading."
          : responseStatus === 403 || responseStatus === 404
            ? "This file is unavailable. Check the rental or sign in again."
            : controller.signal.reason?.name === "TimeoutError" || (error instanceof Error && error.message === "Document sign-in check timed out")
              ? "The download timed out. Try again."
              : "Could not download. Please try again.";
        setError(detail);
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  return <span className="inline-flex flex-wrap items-center gap-2">
    <button type="button" onClick={download} aria-disabled={busy} aria-label={ariaLabel} aria-busy={busy} className={`${className ?? ""} aria-disabled:cursor-wait aria-disabled:opacity-70`}>{busy ? "Preparing…" : label}</button>
    {busy && <span role="status" className="sr-only">Preparing download.</span>}
    {error && <span role="alert" className="text-xs text-rose-300">{error}</span>}
  </span>;
}
