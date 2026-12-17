export async function fetchRentalDocument(
  url: string,
  token: string,
  controller: AbortController,
  kind: "pdf" | "calendar",
  onResponse?: (response: Response) => void,
  requestHeaders?: HeadersInit,
  request?: Pick<RequestInit, "method" | "body">,
): Promise<Blob> {
  const { signal } = controller;
  const timer = setTimeout(() => controller.abort(new DOMException("Document timed out", "TimeoutError")), 20_000);
  const expectedType = kind === "pdf" ? "application/pdf" : "text/calendar";
  const signature = kind === "pdf" ? "%PDF-" : "BEGIN:VCALENDAR";
  const read = async () => {
    const response = await fetch(url, {
      ...request,
      headers: requestHeaders ?? { Authorization: `Bearer ${token}` },
      cache: "no-store",
      redirect: "error",
      signal,
    });
    signal.throwIfAborted();
    onResponse?.(response);
    const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (!response.ok || type !== expectedType) throw new Error("Document unavailable");
    const blob = await response.blob();
    const firstBytes = await blob.slice(0, signature.length).text();
    signal.throwIfAborted();
    if (firstBytes !== signature) throw new Error("Document unavailable");
    return blob;
  };
  let onAbort: (() => void) | undefined;
  try {
    signal.throwIfAborted();
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener("abort", onAbort, { once: true });
    });
    return await Promise.race([read(), aborted]);
  } finally {
    clearTimeout(timer);
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}
