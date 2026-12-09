export const TRAFALGAR_PICKUP_ADDRESS = "The Grand Building, Trafalgar Square, London, WC2N 5EJ";
export const TRAFALGAR_PICKUP_INSTRUCTIONS = "Please meet us at the confirmed time outside the Waterstones bookstore at Trafalgar Square.";
// Public checkout and signed pre-verification particulars disclose the area
// only. The exact address/instructions stay behind the paid + verified +
// confirmed handover gate.
export const TRAFALGAR_PICKUP_AREA = "Trafalgar Square";
export const LEO_SUPPORT_PHONE = "+44 7933 019849";
const PROTECTED_PICKUP_PHONE = /(?<!\d)(?:(?:\+?44|0044)[\s().-]*(?:\(0\)|0)?|0)?[\s().-]*7[\s().-]*9[\s().-]*3[\s().-]*3[\s().-]*0[\s().-]*1[\s().-]*9[\s().-]*8[\s().-]*4[\s().-]*9(?!\d)/i;
type HandoverBooking = { fulfilment?: unknown; deliveryLegs?: unknown; address?: unknown };

export function rentalUsesTrafalgarMeetingPoint(booking?: HandoverBooking | null): boolean {
  return booking?.fulfilment === "pickup" || booking?.fulfilment === "delivery" && booking.deliveryLegs === "one_way";
}

export function isProtectedPickupPhone(value: unknown): boolean {
  if (typeof value !== "string") return false;
  return PROTECTED_PICKUP_PHONE.test(value);
}

export function redactPrivateDeliveryAddress(value: unknown, address: unknown): string {
  if (typeof value !== "string") return "";
  if (typeof address !== "string" || !address.trim()) return value;
  const pattern = address.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  return value.replace(new RegExp(pattern, "gi"), "[Delivery address hidden]");
}

export function gafferPickupDisclosureInstruction(pickupArea: unknown, exactAddress: unknown, returnOnly = false): string {
  const area = typeof pickupArea === "string" && pickupArea.trim() ? pickupArea.trim() : TRAFALGAR_PICKUP_AREA;
  const exact = typeof exactAddress === "string" ? exactAddress.replace(/[\r\n\u0000-\u001f]+/g, " ").trim() : "";
  if (!exact) {
    return `Public pickup area: in ${area}. You may share this general area before a booking is paid, verified and confirmed. Until all three gates pass, do not disclose any exact address, postcode, specific meeting landmark, directions link or contact number; say the exact meeting point follows payment, verification and booking confirmation.`;
  }
  return `Public pickup area: in ${area}. This rental has passed payment, verification and booking confirmation. Its exact ${returnOnly ? "return" : "pickup"} details are: ${exact}. Share them only for this renter's own rental when relevant; never disclose a home or delivery address.`;
}

export function redactPickupDisclosureText(value: unknown, privateAddress?: unknown, preserveClearedDelivery = false): string {
  if (typeof value !== "string") return "";
  const deliveryDetails = "[See current delivery details]";
  let safe = value
    .replace(/https?:\/\/[^\s<>"']+/gi, (url) => {
      let decoded = url.replace(/\+/g, " ");
      for (let pass = 0; pass < 3; pass++) {
        const next = decoded.replace(/(?:%[0-9a-f]{2})+/gi, (encoded) => {
          try { return decodeURIComponent(encoded); }
          catch { return encoded.replace(/%([0-7][0-9a-f])/gi, (_match, hex: string) => String.fromCharCode(parseInt(hex, 16))); }
        });
        if (next === decoded) break;
        decoded = next;
      }
      decoded = decoded.replace(/\+/g, " ");
      const address = typeof privateAddress === "string" ? privateAddress.trim() : "";
      const containsPrivateAddress = address.length > 0 && decoded.toLowerCase().includes(address.toLowerCase());
      return containsPrivateAddress || /\b(?:the[\s,.-]+)?grand[\s,.-]+(?:building|bldg)\b|\bwaterstone['’]?s\b|\bw[\s,.-]*c[\s,.-]*2[\s,.-]*n[\s,.-]*5[\s,.-]*e[\s,.-]*j\b/i.test(decoded) || !preserveClearedDelivery && PROTECTED_PICKUP_PHONE.test(decoded)
        ? preserveClearedDelivery ? deliveryDetails : "[Pickup details hidden until the rental is ready]" : url;
    });
  if (!preserveClearedDelivery) safe = safe
    .replace(/\s*Location:\s*[^\n]*/gi, " Exact pickup details will appear after payment, verification and booking confirmation.")
    .replace(/(?:pickup|return|delivery|collection|meeting)\s+(?:address|location|point|instructions?)\s*:\s*[^\n\r]+/gi, "[Exact handover details hidden until the rental is ready]")
    .replace(new RegExp(PROTECTED_PICKUP_PHONE.source, "gi"), "[Support number hidden until the rental is ready]");
  safe = safe
    .replace(/https?:\/\/(?:www\.google\.(?:com|co\.uk)\/maps(?:[/?#][^\s)]*)?|maps\.google\.(?:com|co\.uk)(?:[/?#][^\s)]*)?|maps\.app\.goo\.gl\/[^\s)]+|goo\.gl\/maps\/[^\s)]+|maps\.apple\.com(?:[/?#][^\s)]*)?|(?:www\.)?openstreetmap\.org(?:[/?#][^\s)]*)?)/gi, preserveClearedDelivery ? deliveryDetails : "[Pickup directions hidden until the rental is ready]")
    .replace(/(?:please\s+)?meet(?:ing)?\s+(?:us\s+)?(?:at|outside)\s+(?:the\s+)?waterstone['’]?s[^.!?\n]*(?:[.!?]?)/gi, preserveClearedDelivery ? deliveryDetails : "[Exact meeting instructions hidden until the rental is ready]")
    .replace(/\bwaterstone['’]?s\b/gi, preserveClearedDelivery ? deliveryDetails : "[Exact meeting landmark hidden until the rental is ready]")
    .replace(/\b(?:the[\s,.-]+)?grand[\s,.-]+(?:building|bldg)\b\.?/gi, preserveClearedDelivery ? deliveryDetails : "[Exact pickup address hidden until the rental is ready]")
    .replace(/\bw[\s,.-]*c[\s,.-]*2[\s,.-]*n[\s,.-]*5[\s,.-]*e[\s,.-]*j\b/gi, preserveClearedDelivery ? deliveryDetails : "[Exact postcode hidden until the rental is ready]");
  for (const address of [privateAddress]) {
    if (typeof address !== "string" || !address.trim()) continue;
    const pattern = address.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
    safe = safe.replace(new RegExp(pattern, "gi"), preserveClearedDelivery ? deliveryDetails : "[Exact handover details hidden until the rental is ready]");
  }
  return safe.trim();
}

export function redactRenterHandoverText(value: unknown, booking: HandoverBooking | null | undefined, handoverReady: boolean, audience: "renter" | "assistant"): string {
  if (!handoverReady) return redactPickupDisclosureText(value, booking?.address);
  const privateAddress = audience === "assistant" && booking?.fulfilment === "delivery" ? booking.address : null;
  const safe = redactPrivateDeliveryAddress(value, privateAddress);
  return rentalUsesTrafalgarMeetingPoint(booking) ? safe : redactPickupDisclosureText(safe, privateAddress, true);
}

export function pickupMapAvailable(address: unknown): boolean {
  if (typeof address !== "string") return false;
  const normalized = address.toLowerCase().replace(/\s+/g, " ");
  return normalized.includes("grand building") && normalized.includes("trafalgar square") && /\bwc2n\s*5ej\b/i.test(normalized);
}
