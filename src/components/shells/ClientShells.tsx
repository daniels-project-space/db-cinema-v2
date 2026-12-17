"use client";

import { useEffect, useState } from "react";
import GearDetailClient from "@/app/gear/[slug]/GearDetailClient";
import { KitPlanner } from "@/components/plans/KitPlanner";
import { EmailedCart } from "@/components/cart/EmailedCart";
import AdminPage from "@/app/admin/page";
import { NativeReviewModeration } from "@/components/admin/NativeReviewModeration";
import { SiteHeader } from "@/components/SiteHeader";
import Link from "next/link";
import AccountAccess from "@/app/account/access/page";
import AccountSetup from "@/app/account/setup/page";
import VerificationClaimPage from "@/app/account/verification-claim/page";
import VerificationPage from "@/app/account/verification/[bookingId]/page";
import VerifyReturnPage from "@/app/verify/return/page";

function usePath() {
  const [path, setPath] = useState<string | null>(null);
  useEffect(() => setPath(window.location.pathname), []);
  return path;
}

export function GearShell() {
  const path = usePath();
  const slug = path?.split("/").filter(Boolean)[1];
  if (!slug || slug === "shell") return <p role="status" className="px-6 py-16 text-white/60">Loading this listing…</p>;
  return <GearDetailClient slug={decodeURIComponent(slug)} />;
}

export function KitShell() {
  const path = usePath();
  const key = path?.startsWith("/kit/") ? decodeURIComponent(path.split("/").filter(Boolean)[1] ?? "") : "";
  if (!key) return <p role="status" className="px-6 py-16 text-white/60">Loading the shared kit…</p>;
  return <KitPlanner shareKey={key} />;
}

export function CartQuoteShell() {
  const path = usePath();
  const parts = path?.split("/").filter(Boolean) ?? [];
  const key = parts[0] === "cart" && parts[1] === "quote" ? decodeURIComponent(parts[2] ?? "") : "";
  if (!key) return <p role="status" className="px-6 py-16 text-white/60">Loading your quote…</p>;
  return <EmailedCart shareKey={key} />;
}

export function AdminShell() {
  const path = usePath();
  if (!path) return <p role="status" className="px-6 py-16 text-white/60">Loading admin…</p>;
  if (path.startsWith("/admin/reviews")) {
    return <><SiteHeader /><main className="mx-auto min-h-[70vh] w-full max-w-4xl px-4 pb-16 pt-8 sm:px-6"><Link href="/admin" className="text-xs text-white/50">← Admin</Link><NativeReviewModeration /></main></>;
  }
  return <AdminPage />;
}

export function AccountShell() {
  const path = usePath();
  if (!path) return <p role="status" className="px-6 py-16 text-white/60">Loading your account…</p>;
  if (path.startsWith("/account/verification/")) return <VerificationPage />;
  if (path.startsWith("/account/access")) return <AccountAccess />;
  if (path.startsWith("/account/setup")) return <AccountSetup />;
  if (path.startsWith("/account/verification-claim")) return <VerificationClaimPage />;
  return <p role="status" className="px-6 py-16 text-white/60">Loading your account…</p>;
}

export function VerifyShell() {
  return <VerifyReturnPage />;
}
