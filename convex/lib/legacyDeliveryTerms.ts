import { deliveryQuoteTerms, deliveryQuoteTermsVersion } from "../../shared/rentalDeliveryQuote";

const PREVIOUS_CHAT_DELIVERY_TERMS_VERSION = "2026-11-chat-delivery-v2";
const PRIOR_CHAT_DELIVERY_TERMS_VERSION = "2026-11-chat-delivery-v3";
const LEGACY_CHAT_DELIVERY_TERMS_VERSION = "2026-11-chat-delivery-v1";
const LEGACY_DELIVERY_BASE_VERSION = "2026-10-delivery-v2";
const LEGACY_DELIVERY_BASE_TEXT = "Delivery uses an agreed third-party courier. Times are estimates and may be affected by traffic. The final delivery price is shown in your accepted quotation. Courier delays do not remove statutory rights; tell us promptly so we can assess the delay and available remedy.";

export function supportsDeliveryQuoteTerms(baseVersion: string, baseText: string, version: string, text: string, deliveryLegs: "one_way" | "round_trip" | "collection_only") {
  if (version === deliveryQuoteTermsVersion(baseVersion) && text === deliveryQuoteTerms(baseText, deliveryLegs)) return true;
  // Preserve the exact wording of previously issued v3 quotes, including collection-only quotes.
  if (baseVersion === LEGACY_DELIVERY_BASE_VERSION && baseText === LEGACY_DELIVERY_BASE_TEXT && version === `${baseVersion}+${PRIOR_CHAT_DELIVERY_TERMS_VERSION}`) {
    const legs = deliveryLegs === "one_way"
      ? "This quote covers delivery to your address only. Return the equipment at the agreed time in Trafalgar Square. We will share the exact meeting point after payment, verification and booking confirmation."
      : deliveryLegs === "collection_only" ? "This quote covers courier collection from your existing delivery address at the agreed return time. Your existing delivery remains unchanged." : "This quote covers courier delivery to your address and courier collection at the agreed return time.";
    return text === `${baseText} ${legs}`;
  }
  if (deliveryLegs === "collection_only") return false;
  if (baseVersion !== LEGACY_DELIVERY_BASE_VERSION || baseText !== LEGACY_DELIVERY_BASE_TEXT) return false;
  const previousVersion = `${LEGACY_DELIVERY_BASE_VERSION}+${PREVIOUS_CHAT_DELIVERY_TERMS_VERSION}`;
  const previousLegs = deliveryLegs === "one_way"
    ? ["This quote covers delivery to your address only. You must return the equipment at the agreed return time to The Grand Building, Trafalgar Square, London, WC2N 5EJ. Please meet us at the confirmed time outside the Waterstones bookstore in Trafalgar Square."]
    : ["This quote covers courier delivery to your address and courier collection at the agreed return time."];
  if (version === previousVersion && previousLegs.some(legText => text === `${baseText} ${legText}`)) return true;
  const legacyVersion = `${LEGACY_DELIVERY_BASE_VERSION}+${LEGACY_CHAT_DELIVERY_TERMS_VERSION}`;
  const legacyLegs = deliveryLegs === "one_way"
    ? [
      "This quote covers delivery to your address only. Return the equipment at the agreed time in Trafalgar Square. The exact meeting point is shared after payment, verification and booking confirmation.",
      "This quote covers delivery to your address only. You must return the equipment at the agreed return time to The Grand Building, Trafalgar Square, London, WC2N 5EJ. Please meet us outside the Waterstones bookstore at Trafalgar Square at the confirmed time.",
    ]
    : ["This quote covers courier delivery to your address and courier collection at the agreed return time."];
  return version === legacyVersion && legacyLegs.some(legText => text === `${LEGACY_DELIVERY_BASE_TEXT} ${legText}`);
}
