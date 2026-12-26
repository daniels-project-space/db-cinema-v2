"use client";

import { RouteErrorFallback } from "@/components/RouteErrorFallback";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <RouteErrorFallback
      error={error}
      reset={reset}
      title="Checkout hit a snag"
      body="Your basket is saved and you have not been charged by this error. Try again, or review your basket: anything no longer available is removed for you."
      actions={[{ label: "Review basket", href: "/cart" }, { label: "Contact us", href: "/contact" }]}
    />
  );
}
