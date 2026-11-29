import { bestCompat, parseMounts } from "../convex/lib/mount";

export function alternativeLensMountFit(candidateMount: string | null | undefined, requiredMounts: string[], requireAll = false): "native" | "adapter" | "unknown" | "incompatible" {
  const candidates = parseMounts(candidateMount).filter(mount => mount !== "any");
  const required = requiredMounts.flatMap(mount => parseMounts(mount)).filter(mount => mount !== "any");
  if (requireAll && requiredMounts.some(mount => !parseMounts(mount).length || parseMounts(mount).includes("any"))) return "unknown";
  if (!candidates.length || !required.length) return "unknown";
  if (!requireAll) return bestCompat(candidates, required);
  const fits = required.map(mount => bestCompat(candidates, [mount]));
  if (fits.includes("incompatible")) return "incompatible";
  if (fits.includes("unknown")) return "unknown";
  return fits.includes("adapter") ? "adapter" : "native";
}
