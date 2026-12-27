/**
 * Canonical camera-MODEL identity for inventory reconciliation against the rental
 * manager. Disambiguates look-alikes (fx3 ≠ fx30, a7iii ≠ a7iv, a7 ≠ a7r) so a
 * catalogue listing for a body the shop doesn't physically own (per RMv2 items)
 * can be flagged as a phantom. Returns null when no camera model is recognised.
 */
export function camModel(s: string): string | null {
  let t = " " + String(s || "").toLowerCase().replace(/cannon/g, "canon") + " ";
  t = t.replace(/[^a-z0-9]+/g, " ");
  if (/\bvenice\b/.test(t)) return "venice";
  if (/\balexa\b|\bamira\b/.test(t)) return "alexa";
  if (/\bfx ?30\b/.test(t)) return "fx30";
  if (/\bfx ?3\b/.test(t)) return "fx3";
  if (/\bfx ?6\b/.test(t)) return "fx6";
  if (/\bfx ?9\b/.test(t)) return "fx9";
  if (/\ba7s ?(iii|3)\b/.test(t)) return "a7siii";
  if (/\ba7s ?(ii|2)\b/.test(t)) return "a7sii";
  if (/\ba7 ?r\b|\ba7r\b/.test(t)) return "a7r"; // any A7R (not owned)
  if (/\ba7 ?(iv|4)\b/.test(t) || /\ba7iv\b/.test(t)) return "a7iv";
  if (/\ba7 ?(iii|3)\b/.test(t)) return "a7iii";
  if (/\ba7 ?(v|5)\b/.test(t)) return "a7v";
  if (/\ba7 ?(ii|2)\b/.test(t)) return "a7ii";
  if (/\ba6\d00\b/.test(t)) return "a6x00";
  if (/\ba1\b/.test(t)) return "a1";
  if (/\ba9\b/.test(t)) return "a9";
  if (/\bc ?70\b/.test(t)) return "c70";
  if (/\bc ?(100|200|300|500)\b/.test(t)) return "c-cine";
  if (/\br5c\b/.test(t)) return "r5c";
  if (/\br ?5\b/.test(t)) return "r5";
  if (/\br ?6\b/.test(t)) return "r6";
  if (/komodo/.test(t)) return "komodo";
  if (/raptor|\bred ?(helium|gemini|monstro|raven|v ?raptor)/.test(t)) return "red-other";
  if (/bmpcc ?4k|pocket ?4k|bmpcc4k/.test(t)) return "bmpcc4k"; // 4K (shop owns the 6K, not 4K)
  if (/bmpcc|pocket cinema|6k ?pro|6k ?g2/.test(t)) return "bmpcc";
  if (/\bs5\b|s5 ?ii|s1h|\bgh ?[567]\b/.test(t)) return "s5";
  if (/x100|\bx-?t\d\b/.test(t)) return "x100";
  if (/osmo|gopro|hero|insta ?360|action/.test(t)) return "actioncam";
  if (/ronin 4d/.test(t)) return "ronin4d";
  if (/mavic ?4|air ?4/.test(t)) return "drone-new"; // newer drones not in the owned list
  if (/inspire|mavic|air ?3|mini ?4|avata|\bdrone\b|fpv|\bneo\b/.test(t)) return "drone";
  return null;
}

/** True when a listing's advertised camera model is absent from its mapped
 * physical components, e.g. an "FX3" listing mapped only to an A7S III unit.
 * Such a mapping is never evidence of owned stock for that listing. */
export function cameraModelMismatch(title: string, components: readonly { name: string }[]): boolean {
  const advertised = camModel(title);
  if (!advertised) return false;
  const mapped = components.map((component) => camModel(component.name)).filter((model): model is string => model !== null);
  return mapped.length > 0 && !mapped.includes(advertised);
}
