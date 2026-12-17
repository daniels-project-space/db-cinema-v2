import { normalizeDeliveryPostcode, postcodeFromAddress } from "./deliveryPostcode";

export function isCheckoutBillingPostcode(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const postcode = value.trim();
  return postcode.length >= 2 && postcode.length <= 40 &&
    !/[\p{Cc}\p{Cf}]/u.test(postcode) && (postcode.match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= 2;
}

export function billingAddressContainsPostcode(address: string, postcode: string): boolean {
  const normalize = (value: string) => value.replace(/\s+/g, "").toUpperCase();
  const compact = normalize(postcode);
  if (!compact) return false;
  const ukPostcode = normalizeDeliveryPostcode(postcode);
  if (ukPostcode) return postcodeFromAddress(address) === ukPostcode;
  return address.split(/[,\n]/).some(part => normalize(part) === compact);
}

export function billingAddressHasStreetOrLocality(address: string, postcode: string): boolean {
  const normalize = (value: string) => value.replace(/[^\p{L}\p{N}]+/gu, "").toUpperCase();
  const code = normalize(postcode);
  const compact = normalize(address);
  return code ? compact.replaceAll(code, "").length > 0 : compact.length > 0;
}
