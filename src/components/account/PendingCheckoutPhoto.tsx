"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import { convexHttpSiteUrl } from "@/lib/convexHttpSite";

export function PendingCheckoutPhoto({ token }: { token: string }) {
  const pending = useQuery((api as any).checkoutPhotoAdoption.pending, { token });
  const decide = useMutation((api as any).checkoutPhotoAdoption.decide);
  const [preview, setPreview] = useState<{ key: string; url: string } | null>(null);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const previewKey = JSON.stringify([token, pending?.bookingId ?? null]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!pending) return;
    const controller = new AbortController();
    let objectUrl: string | undefined;
    let active = true;
    setError(null);
    setPreview(null);
    const origin = convexHttpSiteUrl();
    if (!origin) { setError("Your photo is temporarily unavailable."); return; }
    const timeout = window.setTimeout(() => controller.abort("timeout"), 15000);
    void fetch(`${origin}/checkout-profile-photo-preview`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "X-Checkout-Booking": pending.bookingId }, signal: controller.signal })
      .then(response => { if (!response.ok) throw Error("Preview unavailable"); return response.blob(); })
      .then(blob => {
        if (active && !controller.signal.aborted) {
          objectUrl = URL.createObjectURL(blob);
          setPreview({ key: previewKey, url: objectUrl });
        }
      })
      .catch(() => { if (active) setError("Your photo is temporarily unavailable."); })
      .finally(() => window.clearTimeout(timeout));
    return () => {
      active = false;
      window.clearTimeout(timeout);
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [pending?.bookingId, token, previewKey, previewAttempt]);
  const currentPreview = preview?.key === previewKey ? preview.url : null;
  if (!pending) return null;
  async function choose(accept: boolean) {
    if (!pending || busy) return;
    setBusy(true); setError(null);
    try { await decide({ token, bookingId: pending.bookingId, accept }); }
    catch { setError("We couldn’t update your photo. Please try again."); }
    finally { setBusy(false); }
  }
  return <section className="mx-auto my-4 flex max-w-3xl flex-wrap items-center gap-4 rounded-2xl border border-amber-200/20 bg-white/[.04] p-4 text-sm text-white/85" aria-label="Confirm your checkout photo">
    {currentPreview && <img src={currentPreview} alt="Your selected profile photo" onError={() => {
      setPreview(null);
      setError("Your photo is temporarily unavailable.");
    }} className="h-16 w-16 rounded-full object-cover" />}
    <div className="min-w-0 flex-1"><h2 className="font-semibold text-white">Use your checkout photo?</h2><p className="mt-1 text-xs leading-5 text-white/65">It appears on your account and chat. Public reviews show it only with your permission.</p>{error && <p role="alert" className="mt-2 text-xs text-amber-200">{error}</p>}
      {error && !currentPreview && <button type="button" onClick={() => { setError(null); setPreview(null); setPreviewAttempt(value => value + 1); }} className="mt-1 min-h-11 text-xs text-amber-100 underline">Retry photo preview</button>}
    </div>
    <div className="flex flex-wrap gap-2"><button type="button" onClick={() => void choose(true)} disabled={busy || !currentPreview} className="btn-primary min-h-11 px-4 text-xs disabled:opacity-40">Use photo</button><button type="button" onClick={() => void choose(false)} disabled={busy} className="btn-secondary min-h-11 px-4 text-xs disabled:opacity-40">Remove photo</button></div>
  </section>;
}
