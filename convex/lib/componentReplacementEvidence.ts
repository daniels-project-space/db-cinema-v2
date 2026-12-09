import { v, type Infer } from "convex/values";

type SourceComponent = { masterItemId: string; qty: number };

export const componentReplacementEvidenceValidator = v.object({
  version: v.literal(1),
  checkoutAvailable: v.literal(false),
  reviewedSubstitutions: v.array(v.object({
    originalMasterItemId: v.string(),
    replacementMasterItemId: v.string(),
    declaredMissingOriginal: v.optional(v.object({
      descriptorId: v.string(), label: v.string(), quantityPerKit: v.number(),
      sourceUrl: v.string(), sourceExcerpt: v.string(),
    })),
    quantityPerKit: v.number(),
    priceAdjustmentPence: v.number(),
    extensionAdjustmentPence: v.optional(v.array(v.number())),
    replacementSizeScore: v.number(),
    reviewedAt: v.number(),
    weights: v.array(v.object({ masterItemId: v.string(), weightGrams: v.number() })),
    replacementInventory: v.object({
      masterItemId: v.string(), active: v.literal(true), quantityOwned: v.number(), replacementCost: v.number(),
      name: v.optional(v.string()),
    }),
  })),
});

export function validatedComponentReplacementEvidence(
  value: unknown,
  components: SourceComponent[],
): Infer<typeof componentReplacementEvidenceValidator> | undefined {
  if (!value || typeof value !== "object" ||
      !("version" in value) || value.version !== 1 ||
      !("checkoutAvailable" in value) || value.checkoutAvailable !== false ||
      !("reviewedSubstitutions" in value) || !Array.isArray(value.reviewedSubstitutions) ||
      value.reviewedSubstitutions.length > 25) return undefined;
  const quantities = new Map<string, number>();
  for (const component of components) {
    if (typeof component.masterItemId !== "string" || !component.masterItemId || !Number.isSafeInteger(component.qty) || component.qty < 1) return undefined;
    const total = (quantities.get(component.masterItemId) ?? 0) + component.qty;
    if (!Number.isSafeInteger(total)) return undefined;
    quantities.set(component.masterItemId, total);
  }
  const pairs = new Set<string>();
  for (const rule of value.reviewedSubstitutions) {
    const missing = rule?.declaredMissingOriginal;
    const inventory = rule?.replacementInventory;
    const declared = missing && /^declared:[a-z0-9][a-z0-9_-]{0,100}$/.test(missing.descriptorId) && missing.descriptorId === rule.originalMasterItemId &&
      typeof missing.label === "string" && missing.label.trim().length > 1 && missing.label.length <= 200 && Number.isSafeInteger(missing.quantityPerKit) && missing.quantityPerKit === rule.quantityPerKit &&
      typeof missing.sourceUrl === "string" && /^https:\/\/[^\s]+$/i.test(missing.sourceUrl) && missing.sourceUrl.length <= 1000 && typeof missing.sourceExcerpt === "string" && missing.sourceExcerpt.trim().length >= 10 && missing.sourceExcerpt.length <= 1000 && !quantities.has(missing.descriptorId);
    if (!rule || typeof rule.originalMasterItemId !== "string" || typeof rule.replacementMasterItemId !== "string" || !rule.replacementMasterItemId || rule.originalMasterItemId === rule.replacementMasterItemId ||
        !Number.isSafeInteger(rule.quantityPerKit) || rule.quantityPerKit < 1 || (missing ? !declared : rule.quantityPerKit > (quantities.get(rule.originalMasterItemId) ?? 0)) ||
        !Number.isSafeInteger(rule.priceAdjustmentPence) || (rule.extensionAdjustmentPence !== undefined && (!Array.isArray(rule.extensionAdjustmentPence) || rule.extensionAdjustmentPence.length !== 30 || rule.extensionAdjustmentPence.some((amount: any) => !Number.isSafeInteger(amount) || Math.abs(amount) > 100000000))) || !Number.isSafeInteger(rule.replacementSizeScore) || rule.replacementSizeScore < 1 || rule.replacementSizeScore > 5 || !Number.isSafeInteger(rule.reviewedAt) || rule.reviewedAt < 1 || rule.reviewedAt > Date.now() || !Array.isArray(rule.weights) ||
        inventory?.masterItemId !== rule.replacementMasterItemId || inventory?.active !== true ||
        !Number.isSafeInteger(inventory?.quantityOwned) || inventory.quantityOwned < rule.quantityPerKit + (quantities.get(rule.replacementMasterItemId) ?? 0) ||
        !Number.isFinite(inventory?.replacementCost) || inventory.replacementCost <= 0) return undefined;
    if (inventory.name !== undefined && (typeof inventory.name !== "string" ||
        !inventory.name.trim() || inventory.name.length > 200 || /[\u0000-\u001f\u007f]/.test(inventory.name) ||
        !Number.isSafeInteger(Math.round(inventory.replacementCost * 100)) ||
        Math.abs(inventory.replacementCost * 100 - Math.round(inventory.replacementCost * 100)) > 1e-7)) return undefined;
    const key = JSON.stringify([rule.originalMasterItemId, rule.replacementMasterItemId]);
    if (pairs.has(key)) return undefined;
    pairs.add(key);
    const required = new Set([...quantities.keys(), rule.replacementMasterItemId]);
    if (rule.weights.length !== required.size || new Set(rule.weights.map((weight: any) => weight?.masterItemId)).size !== required.size ||
        rule.weights.some((weight: any) => !required.has(weight?.masterItemId) || !Number.isSafeInteger(weight.weightGrams) || weight.weightGrams < 1)) return undefined;
  }
  return { version: 1 as const, checkoutAvailable: false as const, reviewedSubstitutions: value.reviewedSubstitutions.map((rule: any) => ({
    originalMasterItemId: rule.originalMasterItemId, replacementMasterItemId: rule.replacementMasterItemId,
    ...(rule.declaredMissingOriginal ? { declaredMissingOriginal: { descriptorId: rule.declaredMissingOriginal.descriptorId, label: rule.declaredMissingOriginal.label, quantityPerKit: rule.declaredMissingOriginal.quantityPerKit, sourceUrl: rule.declaredMissingOriginal.sourceUrl, sourceExcerpt: rule.declaredMissingOriginal.sourceExcerpt } } : {}),
    quantityPerKit: rule.quantityPerKit, priceAdjustmentPence: rule.priceAdjustmentPence, replacementSizeScore: rule.replacementSizeScore, reviewedAt: rule.reviewedAt,
    ...(rule.extensionAdjustmentPence ? { extensionAdjustmentPence: rule.extensionAdjustmentPence } : {}),
    replacementInventory: {
      masterItemId: rule.replacementInventory.masterItemId, active: true as const,
      quantityOwned: rule.replacementInventory.quantityOwned, replacementCost: rule.replacementInventory.replacementCost,
      ...(rule.replacementInventory.name === undefined ? {} : { name: rule.replacementInventory.name.trim() }),
    },
    weights: rule.weights.map((weight: any) => ({ masterItemId: weight.masterItemId, weightGrams: weight.weightGrams })),
  })) };
}
