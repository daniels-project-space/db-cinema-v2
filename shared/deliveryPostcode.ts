const UK_POSTCODE_PATTERN = String.raw`(?:GIR\s*0AA|[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})`;
const wholePostcode = new RegExp(`^${UK_POSTCODE_PATTERN}$`);
const addressPostcodes = new RegExp(String.raw`\b${UK_POSTCODE_PATTERN}\b`, "gi");

const postcodesFromAddress = (address: string) => {
  const matches = address.toUpperCase().match(addressPostcodes) ?? [];
  return new Set(matches.map(match => match.replace(/\s/g, "")));
};

export const postcodeFromAddress = (address: string) => {
  const postcodes = postcodesFromAddress(address);
  return postcodes.size === 1 ? [...postcodes][0] : "";
};

export function deliveryAddressHasConflictingPostcode(address: string, postcode: string) {
  const postcodes = postcodesFromAddress(address);
  return postcodes.size > 0 && (postcodes.size !== 1 || !postcodes.has(normalizeDeliveryPostcode(postcode)));
}

export function normalizeDeliveryPostcode(postcode: string) {
  const value = postcode.trim().toUpperCase();
  return wholePostcode.test(value) ? value.replace(/\s/g, "") : "";
}

export function formatDeliveryPostcode(postcode: string) {
  const normalized = normalizeDeliveryPostcode(postcode);
  return normalized ? `${normalized.slice(0, -3)} ${normalized.slice(-3)}` : "";
}

export function deliveryAddressMatchesPostcode(address: string, postcode: string) {
  const normalizedPostcode = normalizeDeliveryPostcode(postcode);
  const street = address.replace(addressPostcodes, " ");
  return address.trim().length >= 10 && /\p{L}/u.test(street) &&
    !!normalizedPostcode && normalizedPostcode === postcodeFromAddress(address);
}

export function checkoutDeliveryAddress(address: string, postcode: string): string | undefined {
  const formattedPostcode = formatDeliveryPostcode(postcode);
  if (!formattedPostcode || !address.trim()) return undefined;
  const candidate = postcodesFromAddress(address).size === 0
    ? `${address.trim()}, ${formattedPostcode}`
    : address;
  return deliveryAddressMatchesPostcode(candidate, formattedPostcode) ? candidate : undefined;
}

export function checkoutDeliveryQuoteAddressGate(fulfilment: "pickup" | "delivery", address: string | undefined, postcode: string | undefined) {
  const fullAddressMatches = fulfilment !== "delivery" || deliveryAddressMatchesPostcode(address ?? "", postcode ?? "");
  return {
    allowIncompleteAddressEstimate: fulfilment === "delivery" && !fullAddressMatches,
    issueQuoteProof: fullAddressMatches,
    deliveryAddressRequired: fulfilment === "delivery" && !fullAddressMatches,
  };
}
