/** Private handover details. Keep this module out of browser-facing imports. */
export const TRAFALGAR_PICKUP_ADDRESS = "The Grand Building, Trafalgar Square, London, WC2N 5EJ";
export const TRAFALGAR_PICKUP_INSTRUCTIONS = "Please meet us at the confirmed time outside the Waterstones bookstore at Trafalgar Square.";
export const LEO_SUPPORT_PHONE = "+44 7933 019849";

const PROTECTED_PICKUP_PHONE = /(?<!\d)(?:(?:\+?44|0044)[\s().-]*(?:\(0\)|0)?|0)?[\s().-]*7[\s().-]*9[\s().-]*3[\s().-]*3[\s().-]*0[\s().-]*1[\s().-]*9[\s().-]*8[\s().-]*4[\s().-]*9(?!\d)/i;

export function isProtectedPickupPhone(value: unknown): boolean {
  return typeof value === "string" && PROTECTED_PICKUP_PHONE.test(value);
}

export function pickupMapAvailable(address: unknown): boolean {
  if (typeof address !== "string") return false;
  const normalized = address.toLowerCase().replace(/\s+/g, " ");
  return normalized.includes("grand building") && normalized.includes("trafalgar square") && /\bwc2n\s*5ej\b/i.test(normalized);
}
