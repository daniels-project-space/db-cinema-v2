"use client";

import { useEffect, useState } from "react";
import { useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { api } from "@cvx/_generated/api";
import { SiteHeader } from "@/components/SiteHeader";
import { useCart } from "@/components/cart/CartProvider";

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const money = (amount: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(amount);

export function MarketingOfferShell() {
  const [slug, setSlug] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [expired, setExpired] = useState(false);
  const { items, hydrated, setPromoAsync } = useCart();
  const router = useRouter();
  useEffect(() => {
    const match = /^\/offer\/([^/]+)\/?$/.exec(window.location.pathname);
    const value = match?.[1] ?? "";
    setSlug(value.length <= 48 && slugPattern.test(value) ? value : "");
  }, []);
  const offer = useQuery(api.promo.marketingOfferBySlug, slug ? { slug } : "skip");
  useEffect(() => {
    setExpired(false);
    if (offer?.expiry == null) return;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      const remaining = offer.expiry! - Date.now();
      if (remaining <= 0) setExpired(true);
      else timer = setTimeout(check, Math.min(remaining, 2_147_483_647));
    };
    check();
    return () => clearTimeout(timer);
  }, [offer?.expiry]);
  const unavailable = slug === "" || (slug !== null && offer === null) || expired;

  async function apply(code: string) {
    if (saving || !hydrated || expired || (offer?.expiry != null && offer.expiry <= Date.now())) return;
    setSaving(true);
    setError("");
    try {
      await setPromoAsync(code);
      router.push(items.length ? "/cart" : "/gear");
    } catch {
      setError("We couldn't save that code to your basket. Please try again.");
      setSaving(false);
    }
  }

  return <><SiteHeader /><main id="main-content" className="mx-auto min-h-[70vh] max-w-3xl px-4 py-12 sm:py-20">
    {unavailable ? <section><h1 className="text-3xl font-semibold">Offer unavailable</h1><p className="mt-3 text-white/65">This offer may have ended or the link may be incorrect.</p><Link className="mt-6 inline-block underline" href="/gear">Browse equipment</Link></section>
      : !offer ? <p role="status" className="text-white/65">Loading offer…</p>
      : <section className="rounded-3xl border border-white/10 bg-[#101116] p-7 sm:p-12">
        <p className="text-xs font-semibold uppercase tracking-[0.24em] text-accent-300">DB Cinema Rentals · Campaign offer</p>
        <h1 className="mt-5 text-4xl font-semibold sm:text-5xl">{offer.campaignName}</h1>
        <p className="mt-5 text-2xl">{offer.type === "percent" ? `${offer.value}%` : money(offer.value)} off eligible rentals</p>
        {offer.minSubtotal !== null && offer.minSubtotal > 0 && <p className="mt-3 text-sm text-white/65">Minimum eligible rental subtotal: {money(offer.minSubtotal)}.</p>}
        {offer.expiry !== null && <p className="mt-2 text-sm text-white/65">Use by {new Date(offer.expiry).toLocaleDateString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "long", year: "numeric" })}.</p>}
        {offer.onceOnly && <p className="mt-2 text-sm text-white/65">One use per customer email.</p>}
        <div className="mt-8 rounded-2xl border border-white/10 bg-white/[0.04] p-5"><p className="text-xs uppercase tracking-[0.18em] text-white/45">Your code</p><p className="mt-2 break-all font-mono text-2xl font-bold">{offer.code.toUpperCase()}</p></div>
        <button type="button" className="btn-primary mt-8 px-6 py-3" disabled={saving || !hydrated} onClick={() => void apply(offer.code)}>{saving ? "Saving…" : !hydrated ? "Loading basket…" : items.length ? "Apply code to your basket" : "Apply code and browse gear"}</button>
        {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}
        <p className="mt-6 text-xs leading-5 text-white/45">The checkout quote checks eligibility and shows the final saving. The offer applies to eligible rental charges only, does not reduce security amounts, and cannot be combined with another price offer. Standard rental and availability terms apply.</p>
        <Link href="/gear" className="mt-7 inline-flex text-sm text-white/70 underline">Browse equipment</Link>
      </section>}
  </main></>;
}
