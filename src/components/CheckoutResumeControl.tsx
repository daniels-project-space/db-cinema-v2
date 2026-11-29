"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useAccount } from "@/components/account/AccountProvider";
import { useCart } from "@/components/cart/CartProvider";
import { browserCheckoutStorage } from "@/lib/checkoutDraft";
import { canResumeCheckout, checkoutBasketFingerprint, checkoutResumeExpiresAt, clearCheckoutResume, markCheckoutStarted } from "@/lib/checkoutResume";

export function CheckoutResumeControl() {
  const { items, hydrated } = useCart();
  const account = useAccount();
  const pathname = usePathname();
  const [visible, setVisible] = useState(false);
  const basketFingerprint = checkoutBasketFingerprint(items);
  useEffect(() => {
    if (!hydrated || account.loading || (account.token && !account.me)) { setVisible(false); return; }
    const storage = browserCheckoutStorage();
    const scope = account.me ? `account:${account.me._id}` : "guest";
    if (!items.length) clearCheckoutResume(storage);
    else if (pathname === "/checkout") markCheckoutStarted(storage, scope, items);
    const allowed = pathname !== "/checkout" && !pathname.startsWith("/checkout/success") && pathname !== "/admin" && !pathname.startsWith("/admin/");
    let timer: number | undefined;
    const refresh = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      setVisible(allowed && canResumeCheckout(storage, scope, items));
      const expiresAt = allowed ? checkoutResumeExpiresAt(storage, scope, items) : null;
      timer = expiresAt === null ? undefined : window.setTimeout(refresh, Math.max(0, expiresAt - Date.now()));
    };
    refresh();
    window.addEventListener("pageshow", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => { if (timer !== undefined) window.clearTimeout(timer); window.removeEventListener("pageshow", refresh); document.removeEventListener("visibilitychange", refresh); };
  }, [pathname, account.loading, account.token, account.me?._id, hydrated, basketFingerprint]);
  if (!visible || !hydrated || account.loading || (account.token && !account.me) || !items.length || pathname === "/checkout" || pathname.startsWith("/checkout/success") || pathname === "/admin" || pathname.startsWith("/admin/")) return null;
  return <div className="mx-auto flex max-w-7xl justify-end px-3 pb-2 sm:px-4 2xl:max-w-none 2xl:px-9"><Link href="/checkout" data-testid="continue-checkout" className="rounded-full border border-[#d4a66f]/70 bg-[#8c5d34]/30 px-3 py-2 text-xs font-semibold text-[#ffe0b5] shadow-[0_0_20px_rgba(215,160,96,0.25)] transition hover:bg-[#8c5d34]/50 motion-safe:animate-pulse focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f5ce99]">Continue checkout</Link></div>;
}
