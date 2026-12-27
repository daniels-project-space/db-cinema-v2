"use client";

import { RouteErrorFallback } from "@/components/RouteErrorFallback";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <RouteErrorFallback
      error={error}
      reset={reset}
      title="Something went wrong"
      body="That one is on us, not you. Try again, and if it keeps happening reach us from the contact page."
      actions={[{ label: "Back home", href: "/" }, { label: "Contact us", href: "/contact" }]}
    />
  );
}
