import { deliveryAddressHasConflictingPostcode, normalizeDeliveryPostcode } from "../../shared/deliveryPostcode";
import { billingAddressContainsPostcode } from "../../shared/checkoutBillingPostcode";

const UK_POSTCODE = /\b(GIR\s?0AA|[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2})\b/i;

const normalize = (value: string) => value.replace(/\s+/g, "").toUpperCase();

export function checkoutBillingAddress(address: string, postcode: string) {
  const base = address.trim();
  const code = postcode.trim();
  if (!code) return { address: base, conflict: false };
  if (normalizeDeliveryPostcode(code) && deliveryAddressHasConflictingPostcode(base, code))
    return { address: base, conflict: true };
  const existing = base.match(UK_POSTCODE)?.[1];
  if (existing && UK_POSTCODE.test(code) && normalize(existing) !== normalize(code))
    return { address: base, conflict: true };
  if (existing && normalize(existing) === normalize(code)) return { address: base, conflict: false };
  if (billingAddressContainsPostcode(base, code)) return { address: base, conflict: false };
  return { address: [base, code].filter(Boolean).join(", "), conflict: false };
}
