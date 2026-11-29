export async function checkoutRecoveryGuestToken(id: string, consentAt: number, sessionId: string, email: string, secret: string): Promise<string> {
  if (!secret) throw new Error("Guest basket reminder links are not configured.");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const payload = `dbc-guest-checkout-recovery-v1|${id}|${consentAt}|${sessionId}|${email}`;
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)));
  return Array.from(signature, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function equalRecoveryTokens(candidate: string, expected: string): boolean {
  if (!/^[a-f0-9]{64}$/.test(candidate) || !/^[a-f0-9]{64}$/.test(expected)) return false;
  let difference = 0;
  for (let index = 0; index < candidate.length; index += 1) difference |= candidate.charCodeAt(index) ^ expected.charCodeAt(index);
  return difference === 0;
}

export function checkoutRecoveryLinkSecret(): string {
  return process.env.CHECKOUT_RECOVERY_SECRET?.trim() || process.env.INVOICE_SECRET?.trim() || "";
}
