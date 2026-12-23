import { MEMBERSHIP_TERMS_VERSION } from "./membership";

/** Preserve the wording of previously accepted membership versions. */
export function membershipBenefitDisclosure(sections: string[][], version: string): string[][] {
  if (version !== MEMBERSHIP_TERMS_VERSION) return sections;
  const updated: Record<string, (text: string) => string> = {
    "Monthly credit": text => text.replace(
      "Weekend and delivery benefits begin after the first booking is confirmed.",
      "Weekend deals require an active paid subscription and a clean completed rental. Delivery benefits require a clean completed rental and active membership; subscription-backed benefits also require a successful paid billing period. A paid first-month credit may still apply to the original rental at checkout as described above."
    ),
    "Weekend deals": text => "Weekend deals require an active paid Pro or Studio subscription and a clean completed rental. " + text,
    "Delivery": text => "Delivery benefits require active membership and a clean completed rental. Subscription-backed benefits also require a successful paid billing period. " + text,
  };
  return sections.map(([title, text]) => [title, updated[title]?.(text) ?? text]);
}
