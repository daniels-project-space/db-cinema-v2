"use client";
import { useEffect, useState } from "react";
import { useCart } from "@/components/cart/CartProvider";
import { cartCompatibilityWarnings } from "../../../shared/gearCompatibility";
import { SHOOT_KIT_NOTICE_KEY } from "@/lib/shootKitNotice";

/** Instant basket kit check shown above the checkout button. Never blocks checkout. */
export function CartMismatchWarnings() {
  const { items } = useCart();
  const warnings = cartCompatibilityWarnings(items);
  if (!warnings.length) return null;
  return (
    <div data-testid="cart-mismatch-warnings" className="mt-4 space-y-2" aria-label="Kit check">
      {warnings.map((w) => (
        <p key={w.text} role={w.level === "mismatch" ? "alert" : "note"} data-level={w.level}
          className={`flex gap-2 rounded-xl border px-3 py-2 text-xs leading-5 ${w.level === "mismatch" ? "border-amber-400/40 bg-amber-500/[0.08] text-amber-100" : "border-white/10 bg-white/[0.03] text-white/60"}`}>
          <span aria-hidden="true" className={w.level === "mismatch" ? "text-amber-300" : "text-accent-300"}>{w.level === "mismatch" ? "!" : "i"}</span>
          <span><span className="font-medium">{w.level === "mismatch" ? "Won’t fit: " : "Kit tip: "}</span>{w.text}</span>
        </p>
      ))}
    </div>
  );
}

/** One-time confirmation after a 1-tap shoot kit lands in the basket. */
export function ShootKitAddedNotice() {
  const [notice, setNotice] = useState<{ name: string; added: string[]; skipped: string[]; already: number } | null>(null);
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(SHOOT_KIT_NOTICE_KEY);
      if (!raw) return;
      sessionStorage.removeItem(SHOOT_KIT_NOTICE_KEY);
      setNotice(JSON.parse(raw));
    } catch {}
  }, []);
  if (!notice) return null;
  return (
    <div role="status" data-testid="shoot-kit-notice" className="mb-5 rounded-2xl border border-emerald-400/30 bg-emerald-500/[0.06] px-4 py-3 text-xs leading-5 text-emerald-100">
      <p className="font-medium">{notice.name} added: {notice.added.length ? notice.added.join(", ") : "nothing new"}{notice.already ? ` (${notice.already} already in your basket)` : ""}.</p>
      {notice.skipped.length > 0 && <p className="mt-0.5 text-amber-200">Not available for these dates, so skipped: {notice.skipped.join(", ")}.</p>}
      <p className="mt-0.5 text-white/50">Check the dates on each item before checkout.</p>
    </div>
  );
}
