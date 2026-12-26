"use client";

import { useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";

/** Renter (or admin) creates a shareable link so a client, producer or cardholder can accept v39 and pay. */
export function PayerLinkButton({ token, bookingId, admin = false }: { token: string; bookingId: string; admin?: boolean }) {
  const createAsRenter = useMutation(api.payerLinks.create);
  const createAsAdmin = useMutation(api.payerLinks.createByAdmin);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function generate() {
    setBusy(true); setError("");
    try {
      const args = { token, bookingId: bookingId as any };
      const result = admin ? await createAsAdmin(args) : await createAsRenter(args);
      setUrl(window.location.origin + result.path);
    } catch (e: any) { setError(e?.message ?? "Could not create a payer link."); }
    finally { setBusy(false); }
  }
  return <div data-testid={admin ? "admin-payer-link" : "payer-link"} className="mt-3 text-xs text-white/70">
    <button type="button" onClick={generate} disabled={busy} className="rounded-full border border-white/15 px-4 py-2 text-white/80 hover:bg-white/10 disabled:opacity-40">{busy ? "Creating…" : url ? "Create a new payer link" : "Get a link for someone else to pay"}</button>
    {url && <p className="mt-2 break-all"><a href={url} className="underline" data-testid="payer-link-url">{url}</a> <button type="button" className="ml-2 underline" onClick={() => navigator.clipboard?.writeText(url)}>Copy</button></p>}
    {error && <p role="alert" className="mt-2 text-rose-300">{error}</p>}
  </div>;
}
