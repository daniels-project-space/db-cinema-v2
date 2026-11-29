export const DIDIT_WEBHOOK_MAX_BYTES = 1_000_000;

export async function readDiditWebhookBody(request: Request): Promise<string | null> {
  const declaredLength = request.headers.get("content-length");
  if (declaredLength && /^\d+$/.test(declaredLength) && Number(declaredLength) > DIDIT_WEBHOOK_MAX_BYTES) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let body = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) return body + decoder.decode();
      bytes += chunk.value.byteLength;
      if (bytes > DIDIT_WEBHOOK_MAX_BYTES) {
        void reader.cancel().catch(() => {});
        return null;
      }
      body += decoder.decode(chunk.value, { stream: true });
    }
  } catch {
    void reader.cancel().catch(() => {});
    return null;
  } finally {
    reader.releaseLock();
  }
}
