/** Preserve the caller's email body; the business mailbox owns its signature. */
export function brandedEmailHtml(html: string): string {
  return String(html ?? "");
}
