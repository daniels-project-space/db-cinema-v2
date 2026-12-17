import { buildTiers, quote } from "../../shared/rentalPricing";

const LEGACY_WEBSITE_PRICE_INCREASE = 1.227;
export const WEBSITE_PRICE_POLICY_VERSION = 11;
const DAILY_PRICE_REDUCTION = 0.9;
const THREE_DAY_PRICE_REDUCTION = 0.9;
const PREVIOUS_DAILY_PRICE_REDUCTION = 0.9;
const PREVIOUS_THREE_DAY_PRICE_REDUCTION = 0.9;
export const WEBSITE_PRICE_DISCOUNTS = {
  daily: 0,
  day3: 0.10,
  day7: 0.30,
  day14: 0.35,
  day30: 0.40,
} as const;

export const WEBSITE_PRICE_KEYS = ["daily", "day3", "day7", "day14", "day30"] as const;
type PriceKey = (typeof WEBSITE_PRICE_KEYS)[number];
type PriceFactorKey = PriceKey | "day3Total" | "day7Total";

export type WebsitePriceLadder = {
  daily: number;
  day3?: number;
  day3Total?: number;
  day7?: number;
  day7Total?: number;
  day14?: number;
  day30?: number;
};

export type WebsitePriceFactors = Partial<Record<PriceFactorKey, number>>;

const roundPenny = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const RUNG_DAYS: Record<PriceKey, number> = {
  daily: 1,
  day3: 3,
  day7: 7,
  day14: 14,
  day30: 30,
};

function effectiveRates(pricing: WebsitePriceLadder): Record<PriceKey, number> {
  const tiers = buildTiers({ daily: pricing.daily });
  return Object.fromEntries(
    WEBSITE_PRICE_KEYS.map((key) => [
      key,
      pricing[key] ?? tiers.find((tier) => tier.days === RUNG_DAYS[key])!.perDay,
    ]),
  ) as Record<PriceKey, number>;
}

function factorFromRates(sourceRate: number, targetRate: number, fallbackFactor: number): number {
  return sourceRate > 0
    ? Math.round((targetRate / sourceRate) * 1_000_000_000_000) / 1_000_000_000_000
    : fallbackFactor;
}

function sourceThreeDayTotal(pricing: WebsitePriceLadder): number {
  return quote({ daily: effectiveRates(pricing).daily }, 3).total;
}

function sourceSevenDayTotal(pricing: WebsitePriceLadder): number {
  return quote({ daily: effectiveRates(pricing).daily }, 7).total;
}

function factorFromVisibleRate(sourceRate: number, baselineRate: number): number {
  const visibleRate = Math.ceil(roundPenny(baselineRate));
  const targetRate = roundPenny(visibleRate * LEGACY_WEBSITE_PRICE_INCREASE);
  if (sourceRate > 0 && targetRate <= 0) {
    throw new Error("Cannot establish a positive website price from the displayed source rate");
  }
  return sourceRate > 0
    ? Math.round((targetRate / sourceRate) * 1_000_000_000_000) / 1_000_000_000_000
    : LEGACY_WEBSITE_PRICE_INCREASE;
}

export function websitePriceFactors(
  source: WebsitePriceLadder,
  savedFactors?: WebsitePriceFactors,
  visibleBaseline: WebsitePriceLadder = source,
): WebsitePriceFactors {
  const factors: WebsitePriceFactors = {};
  const sourceRates = effectiveRates(source);
  const baselineRates = effectiveRates(visibleBaseline);
  const sourceDaily = sourceRates.daily;
  const savedDaily = savedFactors?.daily;
  const dailyFactor = savedDaily ?? factorFromVisibleRate(sourceDaily, baselineRates.daily);
  const targetDaily = sourceDaily > 0
    ? Math.ceil(roundPenny(sourceDaily * dailyFactor))
    : 0;
  const source3dayTotal = sourceThreeDayTotal(source);
  const target3dayTotal = savedFactors?.day3Total === undefined
    ? quote({ daily: targetDaily }, 3).total
    : undefined;
  const day3TotalFactor = savedFactors?.day3Total ?? factorFromRates(
    source3dayTotal,
    target3dayTotal!,
    dailyFactor,
  );
  const source7dayTotal = sourceSevenDayTotal(source);
  const target7dayTotal = savedFactors?.day7Total === undefined
    ? quote({ daily: targetDaily }, 7).total
    : undefined;
  const day7TotalFactor = savedFactors?.day7Total ?? factorFromRates(
    source7dayTotal,
    target7dayTotal!,
    dailyFactor,
  );
  if (!Number.isFinite(day3TotalFactor) || day3TotalFactor <= 0 || !Number.isFinite(day7TotalFactor) || day7TotalFactor <= 0) {
    throw new Error("Invalid stored website duration total price factor");
  }
  for (const key of WEBSITE_PRICE_KEYS) {
    const value = sourceRates[key];
    if (!Number.isFinite(value) || value < 0) throw new Error(`Invalid ${key} source price`);
    const saved = savedFactors?.[key];
    if (saved !== undefined && (!Number.isFinite(saved) || saved <= 0)) {
      throw new Error(`Invalid stored website ${key} price factor`);
    }
    const discount = WEBSITE_PRICE_DISCOUNTS[key];
    const targetRate = key === "daily"
      ? targetDaily
      : Math.ceil(roundPenny(targetDaily * (1 - discount)));
    factors[key] = key === "daily"
      ? dailyFactor
      : value > 0
        ? Math.round((targetRate / value) * 1_000_000_000_000) / 1_000_000_000_000
        : dailyFactor * (1 - discount);
  }
  factors.day3Total = day3TotalFactor;
  factors.day7Total = day7TotalFactor;
  return factors;
}

export function websitePriceFactorsForPolicy(
  source: WebsitePriceLadder,
  savedFactors?: WebsitePriceFactors,
  savedPolicyVersion?: number,
  currentVisiblePricing?: WebsitePriceLadder,
): WebsitePriceFactors {
  if (savedPolicyVersion === WEBSITE_PRICE_POLICY_VERSION) {
    if (!savedFactors || WEBSITE_PRICE_KEYS.some((key) => savedFactors[key] === undefined) || savedFactors.day3Total === undefined || savedFactors.day7Total === undefined) {
      throw new Error("Stored website price factors are incomplete for the active policy");
    }
    return websitePriceFactors(source, savedFactors);
  }

  if (savedPolicyVersion === 5 && !currentVisiblePricing) {
    throw new Error("Website price policy v5 needs provenance review before applying the daily reduction");
  }

  // Migrate from the price renters currently see, rather than compounding an
  // older markup or discount against Rental Manager's source rate.
  if (currentVisiblePricing) {
    const sourceDaily = effectiveRates(source).daily;
    const visibleDaily = effectiveRates(currentVisiblePricing).daily;
    if (!Number.isFinite(sourceDaily) || sourceDaily < 0 || !Number.isFinite(visibleDaily) || visibleDaily < 0) {
      throw new Error("Invalid daily price while migrating website price policy");
    }
    const alreadyReduced = savedPolicyVersion === 10;
    const targetDaily = Math.ceil(roundPenny(visibleDaily * (alreadyReduced ? 1 : DAILY_PRICE_REDUCTION)));
    const dailyFactor = factorFromRates(sourceDaily, targetDaily, LEGACY_WEBSITE_PRICE_INCREASE);
    const source3dayTotal = sourceThreeDayTotal(source);
    const visible3dayTotal = quote(currentVisiblePricing, 3).total;
    const target3dayTotal = Math.ceil(roundPenny(visible3dayTotal * (alreadyReduced ? 1 : THREE_DAY_PRICE_REDUCTION)));
    const day3TotalFactor = factorFromRates(source3dayTotal, target3dayTotal, dailyFactor);
    const source7dayTotal = sourceSevenDayTotal(source);
    const target7dayTotal = quote({ daily: targetDaily }, 7).total;
    const day7TotalFactor = factorFromRates(source7dayTotal, target7dayTotal, dailyFactor);
    return websitePriceFactors(source, { daily: dailyFactor, day3Total: day3TotalFactor, day7Total: day7TotalFactor }, currentVisiblePricing);
  }

  const previousFactors = websitePriceFactors(source, {
    ...(savedFactors?.daily === undefined ? {} : { daily: savedFactors.daily }),
    ...(savedFactors?.day3Total === undefined ? {} : { day3Total: savedFactors.day3Total }),
    ...(savedFactors?.day7Total === undefined ? {} : { day7Total: savedFactors.day7Total }),
  });
  const legacyVisiblePricing = applyWebsitePriceFactors(source, previousFactors);
  const previousVisiblePricing = !savedFactors && savedPolicyVersion === undefined
    ? {
        daily: Math.ceil(roundPenny(legacyVisiblePricing.daily * PREVIOUS_DAILY_PRICE_REDUCTION)),
        day3: legacyVisiblePricing.day3,
        day7: legacyVisiblePricing.day7,
        day14: legacyVisiblePricing.day14,
        day30: legacyVisiblePricing.day30,
        day3Total: Math.ceil(roundPenny(legacyVisiblePricing.day3Total! * PREVIOUS_THREE_DAY_PRICE_REDUCTION)),
      }
    : legacyVisiblePricing;
  const sourceDaily = effectiveRates(source).daily;
  const alreadyReduced = savedPolicyVersion === 10;
  const targetDaily = Math.ceil(roundPenny(previousVisiblePricing.daily * (alreadyReduced ? 1 : DAILY_PRICE_REDUCTION)));
  const target3dayTotal = Math.ceil(roundPenny(quote(previousVisiblePricing, 3).total * (alreadyReduced ? 1 : THREE_DAY_PRICE_REDUCTION)));
  const target7dayTotal = quote({ daily: targetDaily }, 7).total;
  const dailyFactor = factorFromRates(sourceDaily, targetDaily, previousFactors.daily!);
  const source3dayTotal = sourceThreeDayTotal(source);
  const day3TotalFactor = factorFromRates(source3dayTotal, target3dayTotal, dailyFactor);
  const source7dayTotal = sourceSevenDayTotal(source);
  const day7TotalFactor = factorFromRates(source7dayTotal, target7dayTotal, dailyFactor);
  return websitePriceFactors(source, { daily: dailyFactor, day3Total: day3TotalFactor, day7Total: day7TotalFactor });
}

export function applyWebsitePriceFactors(
  source: WebsitePriceLadder,
  factors: WebsitePriceFactors,
): WebsitePriceLadder {
  const sourceRates = effectiveRates(source);
  const dailyFactor = factors.daily;
  if (dailyFactor === undefined || !Number.isFinite(dailyFactor) || dailyFactor <= 0) {
    throw new Error("Missing website daily price factor");
  }
  const daily = Math.ceil(roundPenny(sourceRates.daily * dailyFactor));
  const day3TotalFactor = factors.day3Total;
  if (day3TotalFactor === undefined || !Number.isFinite(day3TotalFactor) || day3TotalFactor <= 0) {
    throw new Error("Missing website 3-day total price factor");
  }
  const result: Partial<WebsitePriceLadder> = {
    daily,
    day3Total: Math.ceil(roundPenny(sourceThreeDayTotal(source) * day3TotalFactor)),
  };
  const day7TotalFactor = factors.day7Total;
  if (day7TotalFactor === undefined || !Number.isFinite(day7TotalFactor) || day7TotalFactor <= 0) {
    throw new Error("Missing website 7-day total price factor");
  }
  result.day7Total = Math.ceil(roundPenny(sourceSevenDayTotal(source) * day7TotalFactor));
  for (const key of WEBSITE_PRICE_KEYS) {
    const value = sourceRates[key];
    const factor = factors[key];
    if (factor === undefined || !Number.isFinite(factor) || factor <= 0) {
      throw new Error(`Missing website price factor for ${key}`);
    }
    if (key !== "daily") {
      result[key] = Math.ceil(roundPenny(daily * (1 - WEBSITE_PRICE_DISCOUNTS[key])));
    }
  }
  return result as WebsitePriceLadder;
}
