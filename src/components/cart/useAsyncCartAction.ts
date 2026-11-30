"use client";

import { useRef, useState } from "react";

export function useAsyncCartAction() {
  const running = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setPending(true);
    setError(null);
    try {
      await action();
    } catch {
      setError("Couldn’t confirm the update. Check your basket before trying again.");
    } finally {
      running.current = false;
      setPending(false);
    }
  }

  return { pending, error, run };
}
