"use client";

import { RouteErrorFallback } from "@/components/RouteErrorFallback";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <RouteErrorFallback
      error={error}
      reset={reset}
      title="Your basket couldn’t load"
      body="Your saved items are still on this device. Try again, or keep browsing gear while we sort it."
      actions={[{ label: "Browse gear", href: "/gear" }, { label: "Contact us", href: "/contact" }]}
    />
  );
}
