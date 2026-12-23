import { checkoutDeliveryAddress, formatDeliveryPostcode } from "./deliveryPostcode";

/** Read the structured address supplied by the renter. Legacy free-text requests have no address. */
export function requestedRentalDeliveryAddress(detail: unknown): string | undefined {
  if (typeof detail !== "string") return undefined;
  const match = /^Delivery address:\s*([^\n]+(?:\n(?!Postcode:)[^\n]+)*)\nPostcode:\s*([^\n]+)$/i.exec(detail.trim());
  if (!match) return undefined;
  const postcode = formatDeliveryPostcode(match[2]);
  return postcode ? checkoutDeliveryAddress(match[1].trim(), postcode) : undefined;
}
