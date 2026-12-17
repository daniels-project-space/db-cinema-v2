/** Gmail normalizes MIME line endings and appends a final newline. */
export function normalizeGmailReplyContent(text: string) {
  return text.replace(/\r\n?/g, "\n").trim();
}

export async function gmailReplyContentDigest(text: string) {
  const content = new TextEncoder().encode(normalizeGmailReplyContent(text));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", content));
  return Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
}
