export function isCheckoutPhone(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const phone = value.trim();
  if (!phone || phone.length > 40 || !/^\+?[0-9(). -]+$/.test(phone)) return false;
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15;
}

export function firstDialablePhone(...values: unknown[]): string | null {
  const phone = values.find(isCheckoutPhone);
  return phone?.trim() ?? null;
}

/** Prepare a validated number for a tel: link without changing the saved or
 * displayed number. An explicitly parenthesized trunk zero is optional for
 * domestic dialling and is omitted after an international country prefix. */
export function phoneDialTarget(value: unknown): string | null {
  if (!isCheckoutPhone(value)) return null;
  const phone = value.trim().replace(/^(\+\d{1,3}|00\d{1,3})[\s.\-]*\(\s*0\s*\)/, "$1");
  const target = phone.replace(/[^\d+]/g, "");
  return /^\+?\d+$/.test(target) ? target : null;
}
