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
  const premises = address.replace(addressPostcodes, " ");
  const letterCount = premises.match(/\p{L}/gu)?.length ?? 0;
  const hasPremises = letterCount >= 3 || (letterCount >= 2 && /\p{N}/u.test(premises));
  return address.trim().length >= 10 && hasPremises &&
    !!normalizedPostcode && normalizedPostcode === postcodeFromAddress(address);
}

export function checkoutDeliveryAddress(address: string, postcode: string): string | undefined {
  const formattedPostcode = formatDeliveryPostcode(postcode);
  if (!formattedPostcode || !address.trim()) return undefined;
  const hasPostcode = postcodesFromAddress(address).size > 0;
  // A single word could be a named property or just a locality. Let the renter
  // include the postcode explicitly for a named property instead of guessing.
  if (!hasPostcode && (address.match(/[\p{L}\p{N}]+/gu)?.length ?? 0) < 2) return undefined;
  const candidate = hasPostcode ? address : `${address.trim()}, ${formattedPostcode}`;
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
