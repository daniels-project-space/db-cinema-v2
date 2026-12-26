"use client";

import { RouteErrorFallback } from "@/components/RouteErrorFallback";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <RouteErrorFallback
      error={error}
      reset={reset}
      title="Your account couldn’t load"
      body="Your bookings, payments and verification are safe. Try again, or contact us if you need something now."
      actions={[{ label: "Back home", href: "/" }, { label: "Contact us", href: "/contact" }]}
    />
  );
}
