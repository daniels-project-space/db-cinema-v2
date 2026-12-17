export function isStripeCheckoutReference(value: unknown): value is string {
  return typeof value === "string" && value.length <= 255 && /^cs_[A-Za-z0-9_]+$/.test(value);
}
