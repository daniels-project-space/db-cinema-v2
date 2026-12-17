"use client";
import { Suspense, useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { VerificationProgress } from "@/components/rentals/VerificationProgress";
function Inner() {
  const paramsFromRoute = useParams<{ bookingId: string }>();
  const params = useSearchParams();
  const [bookingId, setBookingId] = useState(paramsFromRoute.bookingId ?? "");
  useEffect(() => {
    const match = window.location.pathname.match(/\/account\/verification\/([^/]+)/);
    if (match?.[1]) setBookingId(decodeURIComponent(match[1]));
  }, []);
  if (!bookingId) return <p role="status" className="p-8 text-white/60">Loading verification…</p>;
  return <VerificationProgress bookingId={bookingId} checkoutSessionId={params.get("session_id")} presentation="page" />;
}
export default function VerificationPage() {
  return <Suspense fallback={<p role="status" className="p-8 text-white/60">Loading verification…</p>}><Inner /></Suspense>;
}
