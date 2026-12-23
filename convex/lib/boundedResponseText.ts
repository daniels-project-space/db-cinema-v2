/** Read an untrusted provider response without buffering beyond its byte limit. */
export async function boundedResponseText(response: Response, maxBytes: number): Promise<string> {
  const declared = response.headers.get("content-length");
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 ||
    (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > maxBytes)) || !response.body) {
    void response.body?.cancel().catch(() => undefined);
    throw Error("Invalid provider response.");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        void reader.cancel().catch(() => undefined);
        throw Error("Invalid provider response.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}
