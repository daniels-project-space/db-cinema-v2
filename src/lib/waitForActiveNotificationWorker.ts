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

const BROWSER_READ_TIMEOUT = 15_000;

export function readPushService<T>(request: Promise<T>, signal: AbortSignal, timeoutMessage: string) {
  return new Promise<T>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    };
    const abort = () => { cleanup(); reject(new DOMException("Notification setup cancelled", "AbortError")); };
    const timer = setTimeout(() => { cleanup(); reject(new Error(timeoutMessage)); }, BROWSER_READ_TIMEOUT);
    // Keep a handler on the browser promise even if this read times out.
    // The setup generation protects against late results.
    void request.then(value => { cleanup(); resolve(value); }, error => { cleanup(); reject(error); });
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  });
}
