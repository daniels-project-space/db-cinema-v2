type RetryStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export async function isPublishedUploadMismatch(response: Response): Promise<boolean> {
  if (response.status !== 409) return false;
  try {
    const body = await response.json();
    return body !== null && typeof body === "object" && body.code === "published_upload_mismatch";
  } catch { return false; }
}

export async function attachmentSourceIdentity(sourceDigest: string, name: string, contentType: string): Promise<string> {
  const identity = new TextEncoder().encode(JSON.stringify([sourceDigest, name, contentType]));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", identity));
  return Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
}

function storageKey(scope: string, sourceDigest: string, clean: boolean): string {
  return `dbc-chat-upload-v1:${encodeURIComponent(scope)}:${clean ? "clean" : "original"}:${sourceDigest}`;
}

export function attachmentRetryKey(storage: RetryStorage | null, scope: string, sourceDigest: string, clean: boolean, create: () => string, legacyDigest?: string): string {
  const key = storageKey(scope, sourceDigest, clean);
  try {
    const saved = storage?.getItem(key);
    if (saved && /^[a-f0-9]{32}$/.test(saved)) return saved;
    if (legacyDigest && legacyDigest !== sourceDigest) {
      const legacyKey = storageKey(scope, legacyDigest, clean);
      const legacy = storage?.getItem(legacyKey);
      if (legacy && /^[a-f0-9]{32}$/.test(legacy)) {
        try {
          storage?.setItem(key, legacy);
          if (storage?.getItem(key) === legacy) storage.removeItem(legacyKey);
        } catch {}
        return legacy;
      }
    }
  } catch {}
  const value = create();
  try { storage?.setItem(key, value); } catch {}
  return value;
}

export function clearAttachmentRetryKey(storage: RetryStorage | null, scope: string, sourceDigest: string, clean: boolean, expected: string, legacyDigest?: string): void {
  const key = storageKey(scope, sourceDigest, clean);
  try { if (storage?.getItem(key) === expected) storage.removeItem(key); } catch {}
  if (legacyDigest && legacyDigest !== sourceDigest) {
    const legacyKey = storageKey(scope, legacyDigest, clean);
    try { if (storage?.getItem(legacyKey) === expected) storage.removeItem(legacyKey); } catch {}
  }
}
