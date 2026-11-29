export function gafferDeliveryLegExplanation(legs: unknown): string {
  if (legs === "one_way") return "The recorded option is delivery to the renter; return is in person in Trafalgar Square. Return collection is not included. This does not establish payment or confirmation.";
  if (legs === "round_trip") return "The recorded option is delivery and return collection. This does not establish payment or confirmation.";
  return "The delivery leg is not recorded; do not assume return collection or an in-person return.";
}
