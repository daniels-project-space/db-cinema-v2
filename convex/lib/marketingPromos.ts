import { z } from "zod";

export const marketingPromoCreateSchema = z
  .object({
    projectId: z.string().trim().min(1).max(200),
    campaignId: z.string().trim().min(1).max(100),
    campaignName: z.string().trim().min(2).max(100),
    code: z.string().trim().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{2,39}$/),
    type: z.enum(["percent", "fixed"]),
    value: z.number().finite().positive().max(1_000),
    minSubtotal: z.number().finite().min(0).max(100_000).optional(),
    expiry: z.number().int().positive().optional(),
    onceOnly: z.boolean().optional(),
    tags: z.array(z.string().trim().min(1).max(32)).max(12),
    offerSlug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(48),
  })
  .strict()
  .superRefine((offer, context) => {
    if (offer.type === "percent" && offer.value > 50) {
      context.addIssue({
        code: "custom",
        path: ["value"],
        message: "Percentage offers may not exceed 50%.",
      });
    }
    if (offer.code.toLowerCase().startsWith("dbc-")) {
      context.addIssue({
        code: "custom",
        path: ["code"],
        message: "That code prefix is reserved by the product.",
      });
    }
  });

export type MarketingPromoCreateInput = z.infer<typeof marketingPromoCreateSchema>;

export function normalizeMarketingPromoCreate(
  value: unknown,
): MarketingPromoCreateInput & { code: string; campaignId: string; tags: string[]; onceOnly: boolean } {
  const offer = marketingPromoCreateSchema.parse(value);
  return {
    ...offer,
    code: offer.code.toLowerCase(),
    campaignId: offer.campaignId.toLowerCase(),
    campaignName: offer.campaignName.trim(),
    tags: [...new Set(offer.tags.map((tag) => tag.trim().toLowerCase()))],
    onceOnly: offer.onceOnly === true,
  };
}

export function marketingPromoCredentialsMatch(args: {
  token: string;
  projectId: string;
  expectedToken?: string;
  expectedProjectId?: string;
}): boolean {
  const expectedToken = args.expectedToken ?? "";
  const expectedProjectId = args.expectedProjectId ?? "";
  if (
    !/^[A-Za-z0-9_-]{32,160}$/.test(args.token) ||
    !/^[A-Za-z0-9_-]{32,160}$/.test(expectedToken) ||
    !expectedProjectId ||
    args.projectId !== expectedProjectId
  ) {
    return false;
  }

  const actual = new TextEncoder().encode(args.token);
  const expected = new TextEncoder().encode(expectedToken);
  let difference = actual.length ^ expected.length;
  const length = Math.max(actual.length, expected.length);
  for (let index = 0; index < length; index += 1) {
    difference |= (actual[index] ?? 0) ^ (expected[index] ?? 0);
  }
  return difference === 0;
}

export type MarketingPromoRecord = {
  code: string;
  type: "percent" | "fixed";
  value: number;
  minSubtotal?: number;
  expiry?: number;
  onceOnly?: boolean;
  active: boolean;
  usedCount?: number;
  marketingCampaignId?: string;
  marketingCampaignName?: string;
  marketingTags?: string[];
  marketingOfferSlug?: string;
};

export function toMarketingPromoOffer(promo: MarketingPromoRecord) {
  return {
    code: promo.code,
    type: promo.type,
    value: promo.value,
    minSubtotal: promo.minSubtotal ?? null,
    expiry: promo.expiry ?? null,
    onceOnly: promo.onceOnly === true,
    active: promo.active,
    campaignId: promo.marketingCampaignId ?? promo.code,
    campaignName: promo.marketingCampaignName ?? promo.code,
    tags: promo.marketingTags ?? [],
    ...(promo.marketingOfferSlug ? { offerSlug: promo.marketingOfferSlug } : {}),
    redemptionCount: promo.usedCount ?? 0,
    redemptionCountCapped: false,
  };
}
