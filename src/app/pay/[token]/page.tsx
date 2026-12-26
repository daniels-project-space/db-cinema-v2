"use client";

import { use, useEffect, useState } from "react";
import { useAction } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";

const gbp = (value: number | null | undefined) => typeof value === "number" ? new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(value) : "—";
const day = (value: number | null) => value ? new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "Europe/London" }).format(new Date(value)) : "";

export default function PayerLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const { data } = useOptionalConvexQuery(api.payerLinks.view, { payerToken: token });
  const acceptAndPay = useAction(api.payerLinks.acceptAndPay);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [terms, setTerms] = useState(false);
  const [savedCard, setSavedCard] = useState(false);
  const [lossTheft, setLossTheft] = useState(false);
  const [audit, setAudit] = useState<{ ip?: string | null; userAgent?: string | null }>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    fetch("/api/acceptance-audit", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(d => { if (d) setAudit(d); }).catch(() => {});
  }, []);
  async function pay() {
    setBusy(true); setError("");
    try {
      const result = await acceptAndPay({ payerToken: token, payerName: name, payerEmail: email, acceptedTerms: terms, savedCardAuthorisation: savedCard, lossTheftSavedCardConsent: lossTheft, ...(audit.ip ? { ip: audit.ip } : {}), ...(audit.userAgent ? { userAgent: audit.userAgent } : {}) });
      window.location.assign(result.url);
    } catch (e: any) { setError(e?.message ?? "Payment could not be started."); setBusy(false); }
  }
  if (data === undefined) return <main className="mx-auto max-w-2xl px-4 py-12 text-white/70">Loading booking…</main>;
  if (data.state !== "valid") return <main className="mx-auto max-w-2xl px-4 py-12 text-white/80" data-testid="payer-link-unavailable"><h1 className="text-2xl font-semibold text-white">This payment link is {data.state === "paid" ? "already completed" : data.state}</h1><p className="mt-3">Ask the renter for a new link if payment is still needed.</p></main>;
  const s = data.summary;
  const ready = terms && savedCard && lossTheft && name.trim().length >= 3 && email.includes("@") && !busy;
  return <main className="mx-auto max-w-2xl px-4 py-10 text-white/80" data-testid="payer-link-page">
    <h1 className="text-2xl font-semibold text-white">Pay for rental {s.reference}</h1>
    <p className="mt-2 text-sm text-white/60">You have been asked to pay for this DB Cinema Rentals booking. Review the summary, accept the terms with your own details, then pay securely with Stripe.</p>
    <section className="mt-6 rounded-2xl border border-white/10 bg-white/[.03] p-4" aria-label="Booking summary">
      <ul className="space-y-1 text-sm">{s.items.map((item: any, i: number) => <li key={i}>{item.qty}× {item.title} {item.start ? "· " + day(item.start) + " – " + day(item.end) : ""}</li>)}</ul>
      <p className="mt-3 text-sm">Renter: {s.customerName ?? "—"} · {s.fulfilment ?? ""} {s.pickupTime ?? ""} – {s.returnTime ?? ""}</p>
      <p className="mt-2 text-lg font-semibold text-white">Total {gbp(s.total)}</p>
      {typeof s.savedCardLimit === "number" && <p className="mt-1 text-xs text-white/55">Saved-card allowance £{s.savedCardLimit.toFixed(2)}. No funds are reserved.</p>}
    </section>
    <section className="mt-6 grid gap-3">
      <label className="grid gap-1 text-sm">Your full name<input value={name} onChange={e => setName(e.target.value)} className="input" autoComplete="name" data-testid="payer-name" /></label>
      <label className="grid gap-1 text-sm">Your email<input value={email} onChange={e => setEmail(e.target.value)} className="input" type="email" autoComplete="email" data-testid="payer-email" /></label>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={terms} onChange={e => setTerms(e.target.checked)} data-testid="payer-terms" /><span>I accept the <a className="underline" href={"/legal/terms?version=" + data.legalVersion} target="_blank" rel="noreferrer">rental terms ({data.legalVersion})</a>, including joint and several liability with the renter.</span></label>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={savedCard} onChange={e => setSavedCard(e.target.checked)} data-testid="payer-saved-card" /><span>I authorise the Saved Card &amp; Future Security Payments Agreement for this rental.</span></label>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={lossTheft} onChange={e => setLossTheft(e.target.checked)} data-testid="payer-loss-theft" /><span>{data.lossTheftAuthorisationText}</span></label>
      <button type="button" onClick={pay} disabled={!ready} className="mt-2 rounded-full bg-accent-500 px-5 py-3 text-sm font-medium text-white disabled:opacity-40" data-testid="payer-pay">{busy ? "Opening Stripe…" : "Accept and pay with Stripe"}</button>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
    </section>
  </main>;
}
