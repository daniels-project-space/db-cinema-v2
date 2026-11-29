export function waitForActiveNotificationWorker(registration: ServiceWorkerRegistration, signal: AbortSignal, timeoutMs = 15000): Promise<void> {
  return new Promise((resolve, reject) => {
    const watched = new Set<ServiceWorker>();
    let timer: ReturnType<typeof setTimeout>;
    const cleanup = () => {
      clearTimeout(timer);
      registration.removeEventListener("updatefound", check);
      signal.removeEventListener("abort", abort);
      watched.forEach(worker => worker.removeEventListener("statechange", check));
    };
    const abort = () => { cleanup(); reject(new DOMException("Notification setup cancelled", "AbortError")); };
    const check = () => {
      if (registration.active?.state === "activated") { cleanup(); resolve(); return; }
      for (const worker of [registration.installing, registration.waiting, registration.active]) {
        if (worker && !watched.has(worker)) { watched.add(worker); worker.addEventListener("statechange", check); }
      }
    };
    timer = setTimeout(() => { cleanup(); reject(new Error("Notifications took too long to initialise. Reload to try again.")); }, timeoutMs);
    registration.addEventListener("updatefound", check);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort(); else check();
  });
}
