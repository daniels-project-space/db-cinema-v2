const postcodesFromAddress = (address: string) => {
  const matches = address.toUpperCase().match(/\b(?:GIR\s?0AA|[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2})\b/g) ?? [];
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
  return /^(?:GIR\s?0AA|[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2})$/.test(value) ? value.replace(/\s/g, "") : "";
}

export function deliveryAddressMatchesPostcode(address: string, postcode: string) {
  const normalizedPostcode = normalizeDeliveryPostcode(postcode);
  return address.trim().length >= 10 && !!normalizedPostcode && normalizedPostcode === postcodeFromAddress(address);
}

export function checkoutDeliveryQuoteAddressGate(fulfilment: "pickup" | "delivery", address: string | undefined, postcode: string | undefined) {
  const fullAddressMatches = fulfilment !== "delivery" || deliveryAddressMatchesPostcode(address ?? "", postcode ?? "");
  return {
    allowIncompleteAddressEstimate: fulfilment === "delivery" && !fullAddressMatches,
    issueQuoteProof: fullAddressMatches,
    deliveryAddressRequired: fulfilment === "delivery" && !fullAddressMatches,
  };
}
