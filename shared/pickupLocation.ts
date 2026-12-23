// Public checkout and signed pre-verification particulars disclose the area
// only. The exact address/instructions stay behind the paid + verified +
// confirmed handover gate.
export const TRAFALGAR_PICKUP_AREA = "Trafalgar Square";
type HandoverBooking = { fulfilment?: unknown; deliveryLegs?: unknown; address?: unknown };

// Browser-side transcript redaction must not contain the private pickup
// address, landmark or team phone as literals. Server code passes approved
// handover details dynamically after checking the booking gates.
const UK_PHONE_LIKE = /(?<!\d)(?:(?:\+?44|0044)[\s().-]*(?:\(0\)[\s().-]*)?|0[\s().-]*)?7(?:[\s().-]*\d){9}(?!\d)/i;
const UK_POSTCODE_LIKE = /\b(?:[A-Z][\s.-]*){1,2}\d[\s.-]*[A-Z\d]?[\s.-]*\d[\s.-]*(?:[A-Z][\s.-]*){2}\b/gi;

export function rentalUsesTrafalgarMeetingPoint(booking?: HandoverBooking | null): boolean {
  return booking?.fulfilment === "pickup" || booking?.fulfilment === "delivery" && booking.deliveryLegs === "one_way";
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
      let containsNamedPlaceSearch = false;
      try {
        const parsed = new URL(decoded);
        for (const [key, queryValue] of parsed.searchParams) {
          if (/^(?:q|query|search|destination|daddr|address|location|place)$/i.test(key) && /\b[A-Z][a-z]{3,}\b/.test(queryValue)) containsNamedPlaceSearch = true;
        }
      } catch { /* malformed links are handled as plain text below */ }
      const containsPostcode = new RegExp(UK_POSTCODE_LIKE.source, "i").test(decoded);
      return containsPrivateAddress || containsNamedPlaceSearch || containsPostcode || /waterstone(?:s|['’]s)|\/maps(?:[/?#]|$)|\b(?:pickup|collection|return)\b.{0,50}\b(?:address|postcode|directions?)\b/i.test(decoded) || !preserveClearedDelivery && UK_PHONE_LIKE.test(decoded)
        ? preserveClearedDelivery ? deliveryDetails : "[Pickup details hidden until the rental is ready]" : url;
    });
  safe = safe.replace(/\s*Location:\s*[^\n]*/gi,
    preserveClearedDelivery ? ` ${deliveryDetails}` : " Exact pickup details will appear after payment, verification and booking confirmation.");
  if (!preserveClearedDelivery) safe = safe
    .replace(new RegExp(UK_PHONE_LIKE.source, "gi"), "[Support number hidden until the rental is ready]")
    .replace(UK_POSTCODE_LIKE, "[Exact postcode hidden until the rental is ready]");
  else safe = safe.split(/\r?\n/).map((line) => /^\s*delivery\s+(?:address|location)\s*:/i.test(line) ? line
    : line.replace(new RegExp(UK_POSTCODE_LIKE.source, "gi"), deliveryDetails)).join("\n");
  safe = safe.replace(/(?:pickup|return|collection|meeting)\s+(?:address|location|point|instructions?)\s*:\s*[^\n\r]+/gi,
    preserveClearedDelivery ? deliveryDetails : "[Exact handover details hidden until the rental is ready]");
  if (!preserveClearedDelivery) safe = safe.replace(/delivery\s+(?:address|location|point|instructions?)\s*:\s*[^\n\r]+/gi, "[Exact handover details hidden until the rental is ready]");
  safe = safe
    .replace(/https?:\/\/(?:www\.google\.(?:com|co\.uk)\/maps(?:[/?#][^\s)]*)?|maps\.google\.(?:com|co\.uk)(?:[/?#][^\s)]*)?|maps\.app\.goo\.gl\/[^\s)]+|goo\.gl\/maps\/[^\s)]+|maps\.apple\.com(?:[/?#][^\s)]*)?|(?:www\.)?openstreetmap\.org(?:[/?#][^\s)]*)?)/gi, preserveClearedDelivery ? deliveryDetails : "[Pickup directions hidden until the rental is ready]")
    .replace(/(?:please\s+)?meet(?:ing)?\s+(?:us\s+)?outside\s+[^.!?\n]*(?:[.!?]?)/gi, preserveClearedDelivery ? deliveryDetails : "[Exact meeting instructions hidden until the rental is ready]")
    .replace(/\b(?:meet|collect|pickup|return)\s+(?:us\s+)?at\s+((?:the\s+)?[A-Z][A-Za-z'’]*(?:\s+[A-Z][A-Za-z'’]*){0,3})\b[^.!?\n]*/gi, (match, destination: string) => {
      if (destination.trim().replace(/^the\s+/i, "").toLowerCase() === TRAFALGAR_PICKUP_AREA.toLowerCase()) return match;
      return preserveClearedDelivery ? deliveryDetails : "[Exact meeting instructions hidden until the rental is ready]";
    })
    .replace(/\b(?:landmark|meeting point)\s*(?:is|:)\s*[^.!?\n]+/gi, preserveClearedDelivery ? deliveryDetails : "[Exact pickup landmark hidden until the rental is ready]")
    .replace(/\b(?:pickup|pick[ -]?up|collection|return|handover|meeting)\s+(?:point|place|location|landmark|spot)\s*(?:is|:|=)\s*[^.!?\n]+/gi, (match) =>
      /(?:is|:|=)\s*(?:in\s+)?Trafalgar Square\s*$/i.test(match) ? match : preserveClearedDelivery ? deliveryDetails : "[Exact pickup landmark hidden until the rental is ready]")
    .replace(/\bwaterstone(?:s|['’]s)\b/gi, preserveClearedDelivery ? deliveryDetails : "[Exact pickup landmark hidden until the rental is ready]")
    .replace(/\b(?:the\s+)?[A-Z][\w'’]*(?:(?:\s+|-)[A-Z][\w'’]*){0,3}(?:\s+|-)(?:building|bldg|tower|bookstore|bookshop|hotel|entrance)\b/gi, preserveClearedDelivery ? deliveryDetails : "[Exact pickup landmark hidden until the rental is ready]")
    .replace(/(\[(?:See current delivery details|Exact pickup landmark|Exact postcode|Exact handover details)[^\]]*\]\.?\s*)[A-Z][A-Za-z'’-]{3,}\.(?=\s*(?:Call|Phone|Tel\b))/gi, "$1");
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
