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
