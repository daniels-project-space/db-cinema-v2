"use client";

import { RouteErrorFallback } from "@/components/RouteErrorFallback";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <RouteErrorFallback
      error={error}
      reset={reset}
      title="This item couldn’t load"
      body="The gear page failed to open. Try again, or browse the rest of the catalogue."
      actions={[{ label: "Browse all gear", href: "/gear" }, { label: "Contact us", href: "/contact" }]}
    />
  );
}
