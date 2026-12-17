/** Public sender/reply address. The OAuth mailbox may be a Gmail alias owner. */
export const BUSINESS_GMAIL_ADDRESS = "info@dbcinemarentals.com";
/** Google account that owns the DB Cinema mailbox and its verified send-as alias. */
export const BUSINESS_GMAIL_ACCOUNT_EMAIL = "dbcinemarentals@gmail.com";

/**
 * Accept the underlying business Gmail account and the older dedicated alias
 * mailbox while keeping all public mail addressed from BUSINESS_GMAIL_ADDRESS.
 */
export function isBusinessGmailAccountEmail(value: string | null | undefined): boolean {
  const email = String(value ?? "").trim().toLowerCase();
  return email === BUSINESS_GMAIL_ACCOUNT_EMAIL || email === BUSINESS_GMAIL_ADDRESS;
}

/** Gmail must have accepted the public sender alias before we claim mail is ready. */
export function hasVerifiedBusinessGmailSenderAlias(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const alias = value as { sendAsEmail?: unknown; verificationStatus?: unknown; isPrimary?: unknown };
  return typeof alias.sendAsEmail === "string" && alias.sendAsEmail.trim().toLowerCase() === BUSINESS_GMAIL_ADDRESS &&
    (alias.verificationStatus === "accepted" || alias.isPrimary === true);
}
