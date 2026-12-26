"use client";

import { useEffect } from "react";
import { reportClientError } from "@/lib/reportClientError";

const NOISE = /^(?:Script error\.?|ResizeObserver loop (?:limit exceeded|completed with undelivered notifications)\.?)$/;

/** Reports uncaught window errors and unhandled promise rejections (silent dead buttons). */
export function ClientErrorReporter() {
  useEffect(() => {
    const onError = (event: ErrorEvent) => {
      if (NOISE.test(event.message ?? "")) return;
      reportClientError("window", event.error ?? event.message);
    };
    const onRejection = (event: PromiseRejectionEvent) => reportClientError("unhandledrejection", event.reason);
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  return null;
}
